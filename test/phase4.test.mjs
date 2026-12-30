import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { startGateway } from '../runtime/websocket-gateway.mjs';

function wire(op, data = '', fin = true) {
  const b = Buffer.from(data), mask = randomBytes(4), h = Buffer.alloc(b.length < 126 ? 2 : b.length < 65536 ? 4 : 10);
  h[0] = (fin ? 128 : 0) | op;
  if (b.length < 126) h[1] = 128 | b.length; else if (b.length < 65536) { h[1] = 254; h.writeUInt16BE(b.length, 2); } else { h[1] = 255; h.writeBigUInt64BE(BigInt(b.length), 2); }
  const body = Buffer.from(b); for (let i = 0; i < body.length; i++) body[i] ^= mask[i % 4]; return Buffer.concat([h, mask, body]);
}
async function client(port, token = 'yes') {
  const socket = net.connect(port, '127.0.0.1'); let buffer = Buffer.alloc(0), waiters = [];
  socket.on('data', b => { buffer = Buffer.concat([buffer, b]); for (const f of waiters.splice(0)) f(); });
  const ready = async check => { for (let i = 0; i < 100; i++) { const result = check(); if (result) return result; await Promise.race([new Promise(r => waiters.push(r)), new Promise(r => setTimeout(r, 20))]); } throw new Error('socket timeout'); };
  await new Promise(r => socket.once('connect', r));
  socket.write(`GET /live?token=${token} HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\n\r\n`);
  const response = await ready(() => { const n = buffer.indexOf('\r\n\r\n'); if (n < 0) return null; const s = buffer.subarray(0, n).toString(); buffer = buffer.subarray(n + 4); return s; });
  const next = () => ready(() => { if (buffer.length < 2) return null; let n = buffer[1] & 127, o = 2; if (n === 126) { if (buffer.length < 4) return null; n = buffer.readUInt16BE(2); o = 4; } if (n === 127) { if (buffer.length < 10) return null; n = Number(buffer.readBigUInt64BE(2)); o = 10; } if (buffer.length < o + n) return null; const v = { op: buffer[0] & 15, body: buffer.subarray(o, o + n) }; buffer = buffer.subarray(o + n); return v; });
  return { socket, response, next, send: (op, data, fin) => socket.write(wire(op, data, fin)) };
}
const pause = ms => new Promise(r => setTimeout(r, ms));
const api = { name: 'test', stages: ['live'], routeSelectionExpression: '$request.body.action', routes: [
  { routeKey: '$connect', workload: 'connect', authorization: { type: 'request', workload: 'auth' } },
  { routeKey: '$disconnect', workload: 'disconnect' }, { routeKey: '$default', workload: 'default' },
  { routeKey: 'notify', workload: 'notify', routeResponse: true }
] };

test('gateway: real clients, authorization, broadcast, fragmentation, limits and disconnect', async () => {
  const calls = [], invoke = async (w, e) => { calls.push([w, e]); if (w === 'auth') return { policyDocument: { Statement: [{ Effect: e.queryStringParameters.token === 'yes' ? 'Allow' : 'Deny', Action: 'execute-api:Invoke', Resource: '*' }] } }; if (w === 'notify') return { body: 'route answer' }; return {}; };
  await assert.rejects(startGateway(api, { invoke }), /SECRET/);
  const g = await startGateway(api, { secret: 'secret', invoke, host: '127.0.0.1', port: 0, managementPort: 0 });
  const clients = [], base = `http://127.0.0.1:${g.management.address().port}/@connections/`;
  try {
    const bad = await client(g.server.address().port, 'no'); clients.push(bad); assert.match(bad.response, /403/);
    const a = await client(g.server.address().port), b = await client(g.server.address().port); clients.push(a, b); assert.match(a.response, /101/); assert.match(b.response, /101/);
    const ids = [...g.connections.keys()]; assert.equal(ids.length, 2);
    assert.equal((await fetch(base + ids[0])).status, 403);
    const headers = { 'x-tfm-secret': 'secret' };
    assert.equal((await fetch(base + ids[0], { headers })).status, 200);
    for (const id of ids) assert.equal((await fetch(base + id, { method: 'POST', headers, body: 'broadcast' })).status, 200);
    assert.equal((await a.next()).body.toString(), 'broadcast'); assert.equal((await b.next()).body.toString(), 'broadcast');
    a.send(1, '{"action":', false); a.send(0, '"notify"}', true); assert.equal((await a.next()).body.toString(), 'route answer');
    const event = calls.find(([w]) => w === 'notify')[1]; assert.equal(event.requestContext.routeKey, 'notify'); assert.equal(event.body, '{"action":"notify"}');
    a.send(9, 'ping'); assert.equal((await a.next()).op, 10);
    a.send(1, Buffer.alloc(128 * 1024 + 1)); assert.equal((await a.next()).body.readUInt16BE(), 1009);
    b.send(1, Buffer.from([0xff])); assert.equal((await b.next()).body.readUInt16BE(), 1007);
    await pause(30); assert.equal((await fetch(base + ids[0], { headers })).status, 410);
    const c = await client(g.server.address().port); clients.push(c); const id = [...g.connections.keys()][0]; c.socket.destroy(); await pause(30); assert.equal((await fetch(base + id, { method: 'DELETE', headers })).status, 410);
    assert.equal(calls.filter(([w]) => w === 'disconnect').length, 3);
    assert.equal(calls.find(([w]) => w === 'connect')[1].queryStringParameters.token, 'yes');
  } finally { for (const c of clients) c.socket.destroy(); await g.close(); }
});

test('unreachable authorizer refuses the handshake', async () => {
  const g = await startGateway(api, { secret: 'x', invoke: async () => { throw new Error('offline'); }, host: '127.0.0.1', port: 0, managementPort: 0 });
  try { const c = await client(g.server.address().port); assert.match(c.response, /403/); c.socket.destroy(); } finally { await g.close(); }
});

test('gateway invokes the Lambda runner over HTTP and only returns configured route responses', async () => {
  const { spawn } = await import('node:child_process');
  const reserve = net.createServer(); await new Promise(r => reserve.listen(0, '127.0.0.1', r)); const port = reserve.address().port; await new Promise(r => reserve.close(r));
  const child = spawn(process.execPath, ['runtime/lambda-runner.mjs'], { env: { ...process.env, PORT: String(port), TFM_TASK_ROOT: `${process.cwd()}/fixtures/runtime`, TFM_HANDLER: 'websocket.mjs.handler' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let g, c;
  try {
    await new Promise((resolve, reject) => { const timeout = setTimeout(() => reject(new Error('runner did not start')), 3000); child.once('exit', code => reject(new Error(`runner exited ${code}`))); child.stdout.on('data', () => { clearTimeout(timeout); resolve(); }); });
    const invoke = async (_w, event) => { const r = await fetch(`http://127.0.0.1:${port}/invoke`, { method: 'POST', body: JSON.stringify(event) }); if (!r.ok) throw new Error('invoke failed'); return r.json(); };
    g = await startGateway(api, { secret: 'secret', invoke, host: '127.0.0.1', port: 0, managementPort: 0 });
    c = await client(g.server.address().port); assert.match(c.response, /101/);
    c.send(1, '{"action":"missing"}'); c.send(1, '{"action":"notify"}');
    const response = JSON.parse((await c.next()).body); assert.deepEqual(response, { route: 'notify', body: '{"action":"notify"}' });
    const id = [...g.connections.keys()][0], url = `http://127.0.0.1:${g.management.address().port}/@connections/${id}`;
    assert.equal((await fetch(url, { method: 'DELETE', headers: { 'x-tfm-secret': 'secret' } })).status, 200);
    assert.equal((await c.next()).body.readUInt16BE(), 1001);
    assert.equal((await fetch(url, { headers: { 'x-tfm-secret': 'secret' } })).status, 410);
  } finally { c?.socket.destroy(); if (g) await g.close(); child.kill('SIGTERM'); }
});
