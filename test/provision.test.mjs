import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, createHmac } from 'node:crypto';
import { readAssembly } from '../src/assembly.mjs';
import { runLocal } from '../src/run.mjs';
import { localAws } from '../src/local-aws.mjs';

async function standin() {
  const tables = new Map(), queues = new Map(), buckets = new Set(), requests = [];
  const server = http.createServer(async (req,res) => {
    const fail = (code, status = 400) => { res.writeHead(status, {'content-type':'application/x-amz-json-1.0'}); res.end(JSON.stringify({__type: code})); };
    try {
      assert.match(req.headers.authorization ?? '', /^AWS4-HMAC-SHA256 Credential=test-key\//); assert.ok(req.headers['x-amz-date']);
      const data = []; for await (const chunk of req) data.push(chunk); const body = Buffer.concat(data).toString();
      const sha = x => createHash('sha256').update(x).digest('hex'), hmac = (k,x) => createHmac('sha256',k).update(x).digest();
      const auth = /^AWS4-HMAC-SHA256 Credential=test-key\/(\d{8})\/us-east-1\/(dynamodb|sqs|s3)\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(req.headers.authorization); assert.ok(auth);
      const names = auth[3].split(';'), canonical = names.map(n => `${n}:${req.headers[n]}\n`).join('');
      const request = [req.method,req.url,'',canonical,auth[3],sha(body)].join('\n'), scope = `${auth[1]}/us-east-1/${auth[2]}/aws4_request`;
      const key = hmac(hmac(hmac(hmac('AWS4test-secret',auth[1]),'us-east-1'),auth[2]),'aws4_request');
      assert.equal(auth[4],hmac(key,`AWS4-HMAC-SHA256\n${req.headers['x-amz-date']}\n${scope}\n${sha(request)}`).toString('hex'));
      if (req.method === 'HEAD' || req.method === 'PUT') { const name = decodeURIComponent(req.url.slice(1)); assert.ok(name); if (req.method === 'HEAD' && !buckets.has(name)) { res.writeHead(404).end(); return; } if (req.method === 'PUT') buckets.add(name); res.end(); return; }
      assert.equal(req.method, 'POST'); assert.equal(req.headers['content-type'], 'application/x-amz-json-1.0');
      const target = req.headers['x-amz-target']; assert.match(target ?? '', /^(DynamoDB_20120810|AmazonSQS)\.(DescribeTable|CreateTable|GetQueueUrl|CreateQueue|GetQueueAttributes|SetQueueAttributes)$/);
      const [service, op] = target.split('.'), p = JSON.parse(body); requests.push(op); let out;
      if (service === 'DynamoDB_20120810') {
        assert.ok(p.TableName); assert.ok(['DescribeTable','CreateTable'].includes(op));
        if (op === 'DescribeTable') { if (!tables.has(p.TableName)) return fail('ResourceNotFoundException'); out = {Table: tables.get(p.TableName)}; }
        else { assert.ok(Array.isArray(p.KeySchema) && Array.isArray(p.AttributeDefinitions)); if (p.StreamSpecification) assert.equal(p.StreamSpecification.StreamEnabled, true); const table = {...p, TableStatus:'ACTIVE', TableArn:`arn:local:table/${p.TableName}`, ...(p.StreamSpecification ? {LatestStreamArn:'arn:local:stream'} : {}), BillingModeSummary:{BillingMode:p.BillingMode ?? 'PROVISIONED'}}; tables.set(p.TableName,table); out = {TableDescription:table}; }
      } else {
        assert.ok(['GetQueueUrl','CreateQueue','GetQueueAttributes','SetQueueAttributes'].includes(op));
        if (op === 'GetQueueUrl') { if (!queues.has(p.QueueName)) return fail('QueueDoesNotExist'); out = {QueueUrl: queues.get(p.QueueName).url}; }
        if (op === 'CreateQueue') { assert.ok(p.QueueName && p.Attributes); if (p.Attributes.FifoQueue === 'true') assert.ok(p.QueueName.endsWith('.fifo')); assert.equal(p.Attributes.RedrivePolicy, undefined); const url = `http://127.0.0.1:${server.address().port}/queue/${p.QueueName}`; queues.set(p.QueueName,{url,attrs:{VisibilityTimeout:'30',MessageRetentionPeriod:'345600',DelaySeconds:'0',MaximumMessageSize:'1048576',ReceiveMessageWaitTimeSeconds:'0', ...p.Attributes,QueueArn:`arn:local:sqs:${p.QueueName}`}}); out = {QueueUrl:url}; }
        if (op === 'GetQueueAttributes' || op === 'SetQueueAttributes') { const queue = [...queues.values()].find(q => q.url === p.QueueUrl); assert.ok(queue); if (op === 'GetQueueAttributes') { assert.deepEqual(p.AttributeNames,['All']); out = {Attributes:queue.attrs}; } else { assert.ok(p.Attributes.RedrivePolicy); Object.assign(queue.attrs,p.Attributes); out = {}; } }
      }
      res.writeHead(200, {'content-type':'application/x-amz-json-1.0'}).end(JSON.stringify(out));
    } catch (e) { res.writeHead(400).end(JSON.stringify({__type:'InvalidRequest'})); }
  });
  await new Promise(r => server.listen(0,'127.0.0.1',r)); return {server, url:`http://127.0.0.1:${server.address().port}`, requests};
}

test('provisions resources, preserves returned references and checks existing shapes', async () => {
  const fake = await standin(), dir = await fs.mkdtemp(path.join(os.tmpdir(),'tfm-provision-')); let running;
  const oldHome = process.env.HOME, oldKey = process.env.AWS_ACCESS_KEY_ID, oldSecret = process.env.AWS_SECRET_ACCESS_KEY;
  await fs.mkdir(path.join(dir, '.aws')); await fs.writeFile(path.join(dir, '.aws', 'credentials'), '[default]\naws_access_key_id=file-decoy\naws_secret_access_key=file-secret\n');
  process.env.HOME = dir; process.env.AWS_ACCESS_KEY_ID = 'env-decoy'; process.env.AWS_SECRET_ACCESS_KEY = 'env-secret';
  try {
    await fs.cp('fixtures/local', dir, {recursive:true}); const file = path.join(dir,'stack.json'), stack = JSON.parse(await fs.readFile(file));
    stack.Resources.Table = {Type:'AWS::DynamoDB::Table',Properties:{TableName:'test-table',BillingMode:'PAY_PER_REQUEST',AttributeDefinitions:[{AttributeName:'id',AttributeType:'S'}],KeySchema:[{AttributeName:'id',KeyType:'HASH'}],StreamSpecification:{StreamViewType:'NEW_IMAGE'}}};
    stack.Resources.Queue = {Type:'AWS::SQS::Queue',Properties:{QueueName:'work.fifo',FifoQueue:true,RedrivePolicy:{deadLetterTargetArn:{'Fn::GetAtt':['Later','Arn']},maxReceiveCount:3}}};
    stack.Resources.Later = {Type:'AWS::SQS::Queue',Properties:{QueueName:'dead.fifo',FifoQueue:true}};
    stack.Resources.Everywhere = {Type:'AWS::DynamoDB::GlobalTable',Properties:{TableName:'global-table',AttributeDefinitions:[{AttributeName:'id',AttributeType:'S'}],KeySchema:[{AttributeName:'id',KeyType:'HASH'}],GlobalSecondaryIndexes:[{IndexName:'by',KeySchema:[{AttributeName:'id',KeyType:'HASH'}],Projection:{ProjectionType:'ALL'},WriteProvisionedThroughputSettings:{}}],WriteProvisionedThroughputSettings:{},Replicas:[{Region:'us-east-1'},{Region:'eu-west-2'}]}};
    stack.Resources.Bucket = {Type:'AWS::S3::Bucket',Properties:{BucketName:'test-bucket'}};
    Object.assign(stack.Resources.Function.Properties.Environment.Variables,{TABLE:{Ref:'Table'},STREAM:{'Fn::GetAtt':['Table','StreamArn']},QUEUE:{Ref:'Queue'},QUEUE_ARN:{'Fn::GetAtt':['Queue','Arn']},BUCKET:{Ref:'Bucket'}});
    await fs.writeFile(file,JSON.stringify(stack)); await fs.appendFile(path.join(dir,'asset.local/index.cjs'), "\nexports.handler = () => ({statusCode:200,body:JSON.stringify(['TABLE','STREAM','QUEUE','QUEUE_ARN','BUCKET'].map(k=>process.env[k]))});\n");
    const assembly = await readAssembly(dir), config = {provision:true,AWS_ENDPOINT_URL:fake.url};
    running = await runLocal(assembly,config); assert.equal(running.result.provision.created.length,5); assert.equal(running.result.unavailable.filter(x => x.resource.endsWith('/Everywhere')).length, 2);
    const response = await (await fetch(running.result.addresses.find(a=>a.resource === 'local-api').address+'/')).json();
    assert.deepEqual(response,['test-table','arn:local:stream',`${fake.url}/queue/work.fifo`,'arn:local:sqs:work.fifo','test-bucket']);
    assert.ok(fake.requests.lastIndexOf('CreateQueue') < fake.requests.indexOf('SetQueueAttributes'));
    await running.close(); running = await runLocal(assembly,config); assert.equal(running.result.provision.existing.length,5); await running.close(); running = null;
    assembly.stacks[0].template.Resources.Table.Properties.KeySchema[0].AttributeName = 'other'; await assert.rejects(runLocal(assembly,config), /Table: existing resource has different configuration/);
  } finally { for (const [key,value] of Object.entries({HOME:oldHome,AWS_ACCESS_KEY_ID:oldKey,AWS_SECRET_ACCESS_KEY:oldSecret})) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } await running?.close(); await new Promise(r=>fake.server.close(r)); await fs.rm(dir,{recursive:true,force:true}); }
});

test('client refuses redirects and AWS hosts, and signs with fixed credentials', async () => {
  const server = http.createServer((req,res) => { assert.match(req.headers.authorization,/Credential=test-key\//); res.writeHead(302,{location:'http://127.0.0.1:1/'}).end(); }); await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const previous = process.env.AWS_ACCESS_KEY_ID; process.env.AWS_ACCESS_KEY_ID = 'decoy-secret';
  try { const client = localAws({AWS_ENDPOINT_URL:`http://127.0.0.1:${server.address().port}`}); await assert.rejects(client.call('sqs','GetQueueUrl',{QueueName:'private-input'}), e=>/sqs GetQueueUrl: RequestFailed/.test(e.message) && !e.message.includes('private-input')); assert.throws(()=>localAws({AWS_ENDPOINT_URL:'https://sqs.amazonaws.com',allowedEndpoints:['sqs.amazonaws.com']}), /forbidden/); }
  finally { if (previous === undefined) delete process.env.AWS_ACCESS_KEY_ID; else process.env.AWS_ACCESS_KEY_ID = previous; await new Promise(r=>server.close(r)); }
});
