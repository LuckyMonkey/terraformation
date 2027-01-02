import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash, createHmac } from 'node:crypto';
import { startTopicService } from '../runtime/topic-service.mjs';
import { signedRequest } from '../runtime/websocket-gateway.mjs';

const credentials = { accessKeyId: 'example-key', secretAccessKey: 'example-secret', region: 'us-east-1' };
const arn = 'arn:aws:sns:us-east-1:000000000000:events';
const topic = { name: 'events', arn, subscriptions: [
  { stack: 'Stack', logicalId: 'Fn', protocol: 'lambda', endpoint: 'fn', target: { workload: 'fn' } },
  { stack: 'Stack', logicalId: 'Queue', protocol: 'sqs', endpoint: 'arn:aws:sqs:us-east-1:000000000000:jobs', target: { queue: 'jobs' }, raw: true }
] };
async function request(url, fields, secret = credentials.secretAccessKey) {
  const body = new URLSearchParams(fields).toString(), stamp = new Date().toISOString().replace(/[:-]|\.\d{3}/g, ''), day = stamp.slice(0, 8);
  const hash = x => createHash('sha256').update(x).digest('hex'), mac = (k, x) => createHmac('sha256', k).update(x).digest();
  const headers = { host: new URL(url).host, 'content-type': 'application/x-www-form-urlencoded', 'x-amz-date': stamp }, names = Object.keys(headers).sort(), scope = `${day}/us-east-1/sns/aws4_request`;
  const canonical = ['POST', '/', '', names.map(k => `${k}:${headers[k]}\n`).join(''), names.join(';'), hash(body)].join('\n');
  const key = mac(mac(mac(mac(`AWS4${secret}`, day), 'us-east-1'), 'sns'), 'aws4_request');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${mac(key, `AWS4-HMAC-SHA256\n${stamp}\n${scope}\n${hash(canonical)}`).toString('hex')}`;
  const response = await fetch(url, { method: 'POST', headers, body }); return { status: response.status, body: await response.text() };
}
const wait = async fn => { for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 10)); } assert.fail('timed out'); };

test('deployable service signs queue requests, invokes workloads, retries and bounds deliveries', async () => {
  let attempts = 0, seenQueue, release, received; const times = [];
  const standin = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c); const body = Buffer.concat(chunks);
    if (req.url === '/invoke') { attempts++; times.push(Date.now()); received = JSON.parse(body); if (attempts < 4) { res.writeHead(500).end(); return; } await new Promise(r => { release = r; }); res.end('{}'); }
    else { assert.ok(signedRequest(req, body, credentials, 'sqs')); seenQueue = JSON.parse(body); res.setHeader('content-type', 'application/json'); res.end('{}'); }
  });
  await new Promise(r => standin.listen(0, '127.0.0.1', r));
  const endpoint = `http://127.0.0.1:${standin.address().port}`;
  const service = await startTopicService([topic], { credentials, endpoint, workloadUrl: `${endpoint}/invoke`, host: '127.0.0.1', port: 0, maxPending: 2, retryMs: 20 });
  try {
    assert.equal((await fetch(`${service.url}/healthz`)).status, 200);
    assert.equal((await request(service.url, { Action: 'Publish', TopicArn: arn, Message: 'hello' }, 'wrong')).status, 400);
    assert.equal((await request(service.url, { Action: 'Publish', TopicArn: arn, Message: 'hello' })).status, 200);
    await wait(() => attempts === 4 && seenQueue && release);
    assert.ok(times[1] - times[0] >= 15 && times[2] - times[1] >= 30 && times[3] - times[2] >= 65);
    assert.equal(received.Records[0].Sns.Message, 'hello'); assert.equal(seenQueue.MessageBody, 'hello'); assert.match(seenQueue.QueueUrl, /\/000000000000\/jobs$/);
    // One running invocation leaves insufficient capacity for the next two deliveries.
    assert.match((await request(service.url, { Action: 'Publish', TopicArn: arn, Message: 'again' })).body, /Throttled/);
    assert.match((await request(service.url, { Action: 'GetTopicAttributes', TopicArn: arn })).body, /TopicArn/);
    assert.match((await request(service.url, { Action: 'ListSubscriptionsByTopic', TopicArn: arn })).body, /Queue/);
    const drain = service.drain(1000); assert.equal((await fetch(`${service.url}/healthz`)).status, 503); release(); await drain; assert.equal(service.running(), 0);
  } finally { release?.(); service.stop(); await new Promise(r => service.server.close(r)); await new Promise(r => standin.close(r)); }
});

test('process loads mounted credentials and topics, and SIGTERM drains with a deadline without logging credentials', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os'); const { join } = await import('node:path'); const { spawn } = await import('node:child_process');
  const dir = await mkdtemp(join(tmpdir(), 'topic-service-')); let started = false, release;
  const standin = http.createServer(async (req, res) => { for await (const _ of req) {} started = true; await new Promise(r => { release = r; }); res.end('{}'); });
  await new Promise(r => standin.listen(0, '127.0.0.1', r));
  const endpoint = `http://127.0.0.1:${standin.address().port}`;
  const description = join(dir, 'topics.json'), keys = join(dir, 'keys.json');
  await writeFile(description, JSON.stringify({ topics: [{ ...topic, subscriptions: [topic.subscriptions[0]] }] })); await writeFile(keys, JSON.stringify(credentials));
  const child = spawn(process.execPath, ['runtime/topic-service.mjs'], { env: { ...process.env, TFM_TOPICS: description, TFM_TOPIC_CREDENTIALS_FILE: keys, AWS_ENDPOINT_URL_SQS: endpoint, TFM_WORKLOAD_URL: `${endpoint}/invoke`, PORT: '0', TFM_TOPIC_SHUTDOWN_MS: '100' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = ''; child.stdout.on('data', b => { output += b; }); child.stderr.on('data', b => { output += b; });
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  try {
    await wait(() => /listening on \d+/.test(output));
    const port = /listening on (\d+)/.exec(output)[1], url = `http://127.0.0.1:${port}`;
    assert.equal((await request(url, { Action: 'Publish', TopicArn: arn, Message: 'secret payload' })).status, 200); await wait(() => started);
    child.kill('SIGTERM'); const result = await Promise.race([exited, new Promise((_, reject) => setTimeout(() => reject(Error('shutdown timed out')), 2000))]);
    assert.deepEqual(result, { code: 0, signal: null }); assert.doesNotMatch(output, /example-key|example-secret|secret payload/);
  } finally { if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await exited; } release?.(); standin.closeAllConnections(); await new Promise(r => standin.close(r)); await rm(dir, { recursive: true, force: true }); }
});

test('process accepts topic JSON and credentials from the environment', async () => {
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, ['runtime/topic-service.mjs'], { env: { ...process.env, TFM_TOPICS: '/nonexistent', TFM_TOPICS_JSON: JSON.stringify({ topics: [topic] }), AWS_ACCESS_KEY_ID: credentials.accessKeyId, AWS_SECRET_ACCESS_KEY: credentials.secretAccessKey, AWS_REGION: credentials.region, AWS_ENDPOINT_URL_SQS: 'http://127.0.0.1:1', PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = ''; child.stdout.on('data', b => { output += b; }); child.stderr.on('data', b => { output += b; });
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  try {
    await wait(() => /listening on \d+/.test(output));
    const url = `http://127.0.0.1:${/listening on (\d+)/.exec(output)[1]}`;
    assert.match((await request(url, { Action: 'GetTopicAttributes', TopicArn: arn })).body, /TopicArn/);
    child.kill('SIGTERM'); assert.deepEqual(await exited, { code: 0, signal: null });
  } finally { if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await exited; } }
});
