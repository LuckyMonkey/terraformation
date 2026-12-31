import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { startGateway } from '../runtime/websocket-gateway.mjs';
import { sign } from './sigv4-signing-helper.mjs';
const api = { name: 'test', stages: ['live'], routes: [] };
const credentials = { accessKeyId: 'test-key', secretAccessKey: 'test-secret', region: 'us-east-1' };
function request(port, path, headers, method = 'GET', body = '') { return new Promise((resolve, reject) => { const r = http.request({ host: '127.0.0.1', port, path, method, headers }, res => { let data = ''; res.on('data', b => data += b); res.on('end', () => resolve({ status: res.statusCode, type: res.headers['x-amzn-errortype'], data })); }); r.on('error', reject); r.end(body); }); }
test('published SHA-256 empty payload value', () => { assert.equal(createHash('sha256').update('').digest('hex'), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'); });
test('management verifies signed requests and rejects altered requests', async () => {
  const g = await startGateway(api, { credentials, invoke: async () => ({}), host: '127.0.0.1', port: 0, managementPort: 0 });
  try {
    const port = g.management.address().port, host = `127.0.0.1:${port}`, path = '/live/%40connections/missing?a=1&b=2';
    const signed = sign({ path, host, method: 'POST', body: 'hello' });
    let delivered; g.connections.set('present', { closed: false, send: b => { delivered = b; return true; }, close() { this.closed = true; } });
    const livePath = '/live/%40connections/present'; assert.equal((await request(port, livePath, sign({ path: livePath, host, method: 'POST', body: 'hello' }), 'POST', 'hello')).status, 200); assert.equal(delivered.subarray(2).toString(), 'hello');
    let r = await request(port, path, signed, 'POST', 'hello'); assert.equal(r.status, 410); assert.equal(r.type, 'GoneException');
    for (const [p, h, body] of [[path, signed, 'changed'], [path.replace('missing','other'), signed, 'hello'], [path.replace('a=1','a=2'), signed, 'hello'], [path, { ...signed, host: 'other' }, 'hello'], [path, { ...signed, 'x-amz-date': '20200101T000000Z' }, 'hello'], [path, sign({ path, host, method: 'POST', body: 'hello', unsignedHost: true }), 'hello'], [path, sign({ path, host, method: 'POST', body: 'hello', region: 'eu-west-1' }), 'hello'], [path, sign({ path, host, method: 'POST', body: 'hello', date: new Date(Date.now() - 301000) }), 'hello'], [path, { host, authorization: 'x'.repeat(5000) }, 'hello'], [path, { host, authorization: 'malformed' }, 'hello'], [path, { ...signed, 'x-amz-security-token': 'token' }, 'hello'], [path, { ...signed, 'x-amz-date': [signed['x-amz-date'], signed['x-amz-date']] }, 'hello']]) assert.equal((await request(port, p, h, 'POST', body)).status, 403);
    r = await request(port, path, signed, 'POST', 'x'.repeat(131073)); assert.equal(r.status, 413); assert.equal(r.type, 'PayloadTooLargeException');
  } finally { await g.close(); }
});
test('missing authorizer identity is refused before invocation', async () => {
  let calls = 0; const a = { ...api, routes: [{ routeKey: '$connect', authorization: { type: 'request', workload: 'auth', identitySource: ['$request.header.Auth', '$request.querystring.token'] } }] };
  const g = await startGateway(a, { secret: 's', invoke: async () => { calls++; }, host: '127.0.0.1', port: 0, managementPort: 0 });
  try { const s = net.connect(g.server.address().port, '127.0.0.1'); const response = await new Promise(resolve => { s.on('data', b => resolve(b.toString())); s.write('GET /live HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\r\n\r\n'); }); assert.match(response, /401/); assert.equal(calls, 0); s.destroy(); } finally { await g.close(); }
});
test('message invocation failure sends the AWS error with matching request ID', async () => {
  let event; const a = { ...api, routes: [{ routeKey: '$default', workload: 'fail' }] };
  const g = await startGateway(a, { secret: 's', invoke: async (_w, e) => { event = e; throw Error('failed'); }, host: '127.0.0.1', port: 0, managementPort: 0 });
  const s = net.connect(g.server.address().port, '127.0.0.1');
  try {
    let buf = Buffer.alloc(0); s.on('data', b => { buf = Buffer.concat([buf, b]); });
    s.write('GET /live HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\r\n\r\n');
    for (let i = 0; i < 100 && buf.indexOf('\r\n\r\n') < 0; i++) await new Promise(r => setTimeout(r, 10));
    const end = buf.indexOf('\r\n\r\n'); assert.ok(end >= 0); buf = buf.subarray(end + 4);
    s.write(Buffer.from([0x81, 0x82, 0, 0, 0, 0, 0x7b, 0x7d]));
    for (let i = 0; i < 100 && (!buf[1] || buf.length < 2 + (buf[1] & 127)); i++) await new Promise(r => setTimeout(r, 10));
    const offset = (buf[1] & 127) === 126 ? 4 : 2; const length = offset === 4 ? buf.readUInt16BE(2) : buf[1] & 127; const answer = JSON.parse(buf.subarray(offset, offset + length).toString());
    assert.deepEqual(answer, { message: 'Internal server error', connectionId: event.requestContext.connectionId, requestId: event.requestContext.requestId });
  } finally { s.destroy(); await g.close(); }
});
test('callback functions receive matching secret references and conflicts preserve their environment', async () => {
  const fs = await import('node:fs/promises'), os = await import('node:os'), path = await import('node:path'), { execFileSync } = await import('node:child_process');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-p5-'));
  try {
    const fixture = path.join(dir, 'fixture'); await fs.cp('fixtures/corner-shop', fixture, { recursive: true });
    const output = path.join(dir, 'out');
    const plan = name => execFileSync(process.execPath, ['src/cli.mjs', 'plan', fixture, '--out', output, '--deployment', name]);
    plan('first');
    const read = async (name, file) => JSON.parse(await fs.readFile(path.join(output, name, 'workloads', file), 'utf8'));
    const env = d => d.spec.template.spec.containers[0].env;
    const gateway = env(await read('first', 'ws-socket-api-2c0c4dae.deploy.json'));
    const fn = env(await read('first', 'notify-fn.deploy.json'));
    for (const key of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY']) assert.deepEqual(fn.find(x => x.name === key).valueFrom, gateway.find(x => x.name === key).valueFrom);
    assert.equal(env(await read('first', 'connect-fn.deploy.json')).some(x => x.name === 'AWS_ACCESS_KEY_ID'), false);
    const template = path.join(fixture, 'corner-shop-RealtimeStack.template.json'), data = JSON.parse(await fs.readFile(template, 'utf8'));
    const target = Object.values(data.Resources).find(r => r.Type === 'AWS::Lambda::Function' && Object.keys(r.Properties.Environment?.Variables ?? {}).some(k => k === 'CALLBACK_URL'));
    assert.ok(target); target.Properties.Environment.Variables.AWS_ACCESS_KEY_ID = 'existing'; await fs.writeFile(template, JSON.stringify(data));
    plan('conflict'); const conflict = env(await read('conflict', 'notify-fn.deploy.json'));
    assert.equal(conflict.find(x => x.name === 'AWS_ACCESS_KEY_ID').value, 'existing'); assert.equal(conflict.some(x => x.name === 'AWS_SECRET_ACCESS_KEY'), false);
    assert.match(await fs.readFile(path.join(output, 'conflict', 'REPORT.md'), 'utf8'), /callback credential conflict/);
    assert.match(conflict.find(x => x.name === 'CALLBACK_URL').value, /^https:/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('a connection id with escaped characters is found, and odd paths are not', async () => {
  const g = await startGateway(api, { credentials, invoke: async () => ({}), host: '127.0.0.1', port: 0, managementPort: 0 });
  try {
    const port = g.management.address().port, host = `127.0.0.1:${port}`, got = [];
    g.connections.set('a=3/+x', { closed: false, send: b => { got.push(b); return true; }, close() {} });
    const post = path => request(port, path, sign({ path, host, method: 'POST', body: 'hi' }), 'POST', 'hi');
    assert.equal((await post('/live/%40connections/a%3D3%2F%2Bx')).status, 200); // as the AWS SDK writes it
    assert.equal((await post('/@connections/a%3D3%2F%2Bx')).status, 200);
    assert.equal(got.length, 2);
    for (const path of ['/', '/live', '/live/%40connections', '/live/%40connections/', '/other/%40connections/a%3D3%2F%2Bx', '/live/%40connections/a%3D3/%2Bx', '//%40connections/a%3D3%2F%2Bx', '/live/%40connections/%ZZ']) assert.equal((await post(path)).status, 404, path);
  } finally { await g.close(); }
});
