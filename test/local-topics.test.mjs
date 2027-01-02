import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createHash, createHmac } from 'node:crypto';
import { startTopics } from '../src/local-topics.mjs';
import { readAssembly } from '../src/assembly.mjs';
import { runLocal } from '../src/run.mjs';

async function request(url, form) {
  const body = new URLSearchParams(form).toString(), stamp = new Date().toISOString().replace(/[:-]|\.\d{3}/g, ''), day = stamp.slice(0, 8);
  const hash = x => createHash('sha256').update(x).digest('hex'), mac = (k, x) => createHmac('sha256', k).update(x).digest();
  const headers = { host: new URL(url).host, 'content-type': 'application/x-www-form-urlencoded', 'x-amz-date': stamp }, names = Object.keys(headers).sort(), scope = `${day}/us-east-1/sns/aws4_request`;
  const canonical = ['POST', '/', '', names.map(k => `${k}:${headers[k]}\n`).join(''), names.join(';'), hash(body)].join('\n');
  const key = mac(mac(mac(mac('AWS4test-secret', day), 'us-east-1'), 'sns'), 'aws4_request');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=test-key/${scope}, SignedHeaders=${names.join(';')}, Signature=${mac(key, `AWS4-HMAC-SHA256\n${stamp}\n${scope}\n${hash(canonical)}`).toString('hex')}`;
  const response = await fetch(url, { method: 'POST', headers, body }); return { status: response.status, body: await response.text() };
}
async function call(url, op, input) {
  const body = JSON.stringify(input), stamp = new Date().toISOString().replace(/[:-]|\.\d{3}/g, ''), day = stamp.slice(0,8), host = new URL(url).host;
  const hash = x => createHash('sha256').update(x).digest('hex'), mac = (k,x) => createHmac('sha256',k).update(x).digest();
  const headers = { host, 'content-type':'application/x-amz-json-1.0', 'x-amz-date':stamp, 'x-amz-target':`AWSStepFunctions.${op}` }, names = Object.keys(headers).sort();
  const request = ['POST','/','',names.map(k=>`${k}:${headers[k]}\n`).join(''),names.join(';'),hash(body)].join('\n'), scope = `${day}/us-east-1/states/aws4_request`;
  const key = mac(mac(mac(mac('AWS4test-secret',day),'us-east-1'),'states'),'aws4_request');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=test-key/${scope}, SignedHeaders=${names.join(';')}, Signature=${mac(key,`AWS4-HMAC-SHA256\n${stamp}\n${scope}\n${hash(request)}`).toString('hex')}`;
  const response = await fetch(url,{method:'POST',headers,body}); return { status: response.status, body: await response.json() };
}

const until = async check => { for (let i = 0; i < 100; i++) { if (check()) return; await new Promise(r => setTimeout(r, 20)); } assert.fail('delivery did not finish'); };

test('topic endpoint delivers filters and raw queues, retries failures, handles batches and stops', async () => {
  const got = [], reports = [], arn = 'arn:aws:sns:us-east-1:111111111111:t'; let tries = 0;
  const subscriptions = [
    { name: 'lambda', arn: 'sub1', protocol: 'lambda', endpoint: 'fn', target: 'fn' },
    { name: 'excluded', arn: 'sub2', protocol: 'lambda', endpoint: 'no', target: 'no', filter: { kind: ['other'] } },
    { name: 'queue', arn: 'sub3', protocol: 'sqs', endpoint: 'queue', target: 'queue', raw: true },
    { name: 'broken', arn: 'sub4', protocol: 'lambda', endpoint: 'bad', target: 'bad' }
  ];
  const server = await startTopics(new Map([[arn, { name: 'S/Topic', arn, subscriptions }]]), async (target, event) => { if (target === 'bad') { tries++; throw Error('secret message'); } got.push([target, event]); }, async (target, body) => got.push([target, body]), x => reports.push(x));
  try {
    const fields = { TopicArn: arn, Message: 'private', 'MessageAttributes.entry.1.Name': 'kind', 'MessageAttributes.entry.1.Value.DataType': 'String', 'MessageAttributes.entry.1.Value.StringValue': 'yes' };
    assert.equal((await request(server.url, { Action: 'Publish', ...fields })).status, 200);
    await until(() => reports.length === 1); assert.equal(tries, 4); assert.match(reports[0], /S\/Topic.*broken/); assert.doesNotMatch(reports[0], /private|secret/);
    assert.equal(got.length, 2); assert.equal(got.find(x => x[0] === 'fn')[1].Records[0].Sns.Message, 'private'); assert.equal(got.find(x => x[0] === 'queue')[1].body, 'private');
    const batch = await request(server.url, { Action: 'PublishBatch', TopicArn: arn, 'PublishBatchRequestEntries.member.1.Id': 'ok', 'PublishBatchRequestEntries.member.1.Message': 'hello', 'PublishBatchRequestEntries.member.2.Id': 'bad' });
    assert.equal(batch.status, 200); assert.match(batch.body, /<Successful><member><Id>ok/); assert.match(batch.body, /<Failed><member><Id>bad/);
    assert.match((await request(server.url, { Action: 'GetTopicAttributes', TopicArn: arn })).body, /TopicArn/);
    assert.match((await request(server.url, { Action: 'ListSubscriptionsByTopic', TopicArn: arn })).body, /sub1/);
    assert.equal((await request(server.url, { Action: 'Publish', TopicArn: 'missing', Message: 'x' })).status, 400);
  } finally { server.stop(); await new Promise(r => server.server.close(r)); }
  await assert.rejects(fetch(server.url)); assert.equal(server.running(), 0);
});

test('local run publishes from a function and invokes another function', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-topic-test-')); let run;
  const seen = [], sink = http.createServer(async (req, res) => { let body = ''; for await (const c of req) body += c; seen.push(JSON.parse(body)); res.end(); });
  await new Promise(r => sink.listen(0, '127.0.0.1', r));
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    for (const id of Object.keys(stack.Resources)) if (!['Function', 'Api', 'Integration', 'Route', 'Stage'].includes(id)) delete stack.Resources[id];
    const r = stack.Resources, att = id => ({ 'Fn::GetAtt': [id, 'Arn'] });
    r.Function.Properties.Timeout = 5; r.Function.Properties.Environment = { Variables: { TOPIC: { Ref: 'Topic' }, SINK: `http://127.0.0.1:${sink.address().port}` } };
    r.Receiver = structuredClone(r.Function); r.Receiver.Properties.Handler = 'index.cjs.receiver';
    r.Failing = structuredClone(r.Function); r.Failing.Properties.Handler = 'index.cjs.failing';
    r.Machine = { Type: 'AWS::StepFunctions::StateMachine', Properties: { StateMachineName: 'topic-machine', StateMachineType: 'EXPRESS', Definition: { StartAt: 'Publish', States: { Publish: { Type: 'Task', Resource: 'arn:aws:states:::sns:publish', Parameters: { TopicArn: { Ref: 'Topic' }, Message: 'machine' }, End: true } } } } };
    r.Topic = { Type: 'AWS::SNS::Topic', Properties: { TopicName: 'local-events' } };
    r.Queue = { Type: 'AWS::SQS::Queue', Properties: { QueueName: 'local-queue' } };
    r.QueueSub = { Type: 'AWS::SNS::Subscription', Properties: { TopicArn: { Ref: 'Topic' }, Protocol: 'sqs', Endpoint: att('Queue'), RawMessageDelivery: true } };
    r.FailSub = { Type: 'AWS::SNS::Subscription', Properties: { TopicArn: { Ref: 'Topic' }, Protocol: 'lambda', Endpoint: att('Failing') } };
    r.Excluded = { Type: 'AWS::SNS::Subscription', Properties: { TopicArn: { Ref: 'Topic' }, Protocol: 'lambda', Endpoint: att('Receiver'), FilterPolicy: { kind: ['no'] } } };
    r.BodyFilter = { Type: 'AWS::SNS::Subscription', Properties: { TopicArn: { Ref: 'Topic' }, Protocol: 'lambda', Endpoint: att('Receiver'), FilterPolicyScope: 'MessageBody' } };
    r.Email = { Type: 'AWS::SNS::Subscription', Properties: { TopicArn: { Ref: 'Topic' }, Protocol: 'email', Endpoint: 'a@example.invalid' } };
    r.Fifo = { Type: 'AWS::SNS::Topic', Properties: { TopicName: 'fifo.fifo', FifoTopic: true } };
    r.Subscription = { Type: 'AWS::SNS::Subscription', Properties: { TopicArn: { Ref: 'Topic' }, Protocol: 'lambda', Endpoint: att('Receiver') } };
    await fs.writeFile(file, JSON.stringify(stack));
    await fs.writeFile(path.join(dir, 'asset.local/index.cjs'), `const { createHash, createHmac } = require('node:crypto');\n${request.toString()}\nexports.handler = async () => ({statusCode: 200, body: JSON.stringify(await request(process.env.AWS_ENDPOINT_URL_SNS, {Action:'Publish', TopicArn:process.env.TOPIC, Message:'hello'}))});\nexports.receiver = async e => { await fetch(process.env.SINK, {method:'POST', body:JSON.stringify(e)}); };
exports.failing = async () => { await fetch(process.env.SINK, {method:'POST', body:JSON.stringify({failed:true})}); throw Error('secret failure'); };`);
    run = await runLocal(await readAssembly(dir), { values: { 'Local/Queue': `http://127.0.0.1:${sink.address().port}/queue` } });
    assert.deepEqual(run.result.unavailable.filter(x => /Topic|Subscription|QueueSub|Excluded/.test(x.resource)), []);
    assert.match(run.result.unavailable.find(x => x.resource === 'Local/BodyFilter').reason, /message body/);
    assert.match(run.result.unavailable.find(x => x.resource === 'Local/Email').reason, /protocol/);
    assert.match(run.result.unavailable.find(x => x.resource === 'Local/Fifo').reason, /FIFO/);
    const answer = await (await fetch(run.result.addresses.find(x => x.resource === 'local-api').address)).json(); assert.equal(answer.status, 200);
    await until(() => seen.length >= 6); assert.equal(seen.find(x => x.Records).Records[0].Sns.Message, 'hello'); assert.equal(seen.find(x => x.MessageBody).MessageBody, 'hello'); assert.equal(seen.filter(x => x.failed).length, 4);
    const sf = run.result.addresses.find(x => x.resource === 'StepFunctions').address;
    const execution = await call(sf, 'StartSyncExecution', { stateMachineArn: 'arn:aws:states:us-east-1:111111111111:stateMachine:topic-machine', input: '{}' });
    assert.equal(execution.body.status, 'SUCCEEDED'); await until(() => seen.length >= 12); assert.equal(seen.filter(x => x.failed).length, 8);
    assert.equal(seen.find(x => x.MessageBody === 'machine').MessageBody, 'machine');
  } finally { await run?.close(); await new Promise(r => sink.close(r)); await fs.rm(dir, { recursive: true, force: true }); }
});
