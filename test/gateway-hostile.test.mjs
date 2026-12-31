// Found in review: what a hostile or unlucky client can do to the gateway.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { startGateway } from '../runtime/websocket-gateway.mjs';

const allow = { principalId: 'person-1', policyDocument: { Statement: [{ Effect: 'Allow', Action: 'execute-api:Invoke', Resource: '*' }] }, context: { user: 'u1' } };
const api = { name: 'shop', endpoint: 'wss://abc123.execute-api.local', stages: ['live'], routeSelectionExpression: '$request.body.action', routes: [
  { routeKey: '$connect', workload: 'connect', authorization: { type: 'request', workload: 'auth' } },
  { routeKey: '$disconnect', workload: 'disconnect' }, { routeKey: '$default', workload: 'default' }] };
const pause = ms => new Promise(r => setTimeout(r, ms));
const until = async (check, ms = 3000) => { for (const end = Date.now() + ms; Date.now() < end; await pause(10)) if (check()) return true; return false; };
async function start(auth = allow, options = {}) {
  const calls = [], g = await startGateway(api, { secret: 's', host: '127.0.0.1', port: 0, managementPort: 0, ...options, invoke: async (w, e) => { calls.push([w, e]); if (w === 'auth') return auth; if (w === 'connect' && options.slow) await pause(options.slow); return {}; } });
  return { g, calls, port: g.server.address().port };
}
function raw(port, path = '/live', host = 'evil.example') {
  const s = net.connect({ port, host: '127.0.0.1', allowHalfOpen: true }); s.on('error', () => {}); s.text = ''; s.on('data', b => { s.text += b.toString('latin1'); });
  s.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\r\n\r\n`); return s;
}
const wire = (first, data = '') => { const b = Buffer.from(data); return Buffer.concat([Buffer.from([first, 128 | b.length, 0, 0, 0, 0]), b]); };
const open = async port => { const s = raw(port); assert.ok(await until(() => s.text.includes('101 Switching'))); return s; };

test('an address that is not a URL is refused, and the gateway lives on', async () => {
  const { g, port } = await start(), crashes = [], note = e => crashes.push(e); process.on('unhandledRejection', note);
  try { const s = raw(port, '//'); assert.ok(await until(() => s.text.includes(' 400 '))); (await open(port)).destroy(); assert.equal(crashes.length, 0); } finally { process.off('unhandledRejection', note); await g.close(); }
});
test('a message cannot choose $connect or $disconnect', async () => {
  const { g, calls, port } = await start();
  try { const s = await open(port); s.write(wire(0x81, '{"action":"$connect"}')); s.write(wire(0x81, '{"action":"$disconnect"}')); assert.ok(await until(() => calls.filter(c => c[0] === 'default').length === 2)); assert.equal(calls.filter(c => c[0] === 'connect').length, 1); assert.equal(calls.filter(c => c[0] === 'disconnect').length, 0); s.destroy(); } finally { await g.close(); }
});
test('functions get the API\'s own host name, and who signed in, with every event', async () => {
  const { g, calls, port } = await start();
  try { const s = await open(port); s.write(wire(0x81, '\ufeff{}')); s.write(wire(0x88)); assert.ok(await until(() => calls.some(c => c[0] === 'disconnect')));
    for (const [w, e] of calls) assert.equal(e.requestContext.domainName, 'abc123.execute-api.local', w);
    for (const [w, e] of calls.filter(c => c[0] !== 'auth')) assert.deepEqual(e.requestContext.authorizer, { user: 'u1', principalId: 'person-1' }, w);
    assert.equal(calls.find(c => c[0] === 'default')[1].body, '\ufeff{}'); } finally { await g.close(); }
});
test('a policy with a part we do not understand is a refusal', async () => {
  for (const s of [{ Effect: 'Allow', Action: '*', Resource: '*', Condition: { IpAddress: {} } }, { Effect: 'Deny', NotAction: 's3:*', Resource: '*' }, { Effect: 'Deny', Action: 'execute-api:Invok?', Resource: '*' }]) {
    const { g, port } = await start({ policyDocument: { Statement: [allow.policyDocument.Statement[0], s] } });
    try { const c = raw(port); assert.ok(await until(() => c.text.includes(' HTTP') || c.text.includes('HTTP/1.1'))); assert.match(c.text, /403/); } finally { await g.close(); }
  }
});
test('endless empty fragments end the connection', async () => {
  const { g, port } = await start();
  try { const s = await open(port); s.write(wire(0x01)); s.write(Buffer.concat(Array(5000).fill(wire(0x00)))); assert.ok(await until(() => g.connections.size === 0)); } finally { await g.close(); }
});
test('a client that ignores the close frame is cut off', async () => {
  const { g, port } = await start(allow, { closeMs: 200 }), held = () => new Promise(r => g.server.getConnections((_, n) => r(n)));
  try { const s = await open(port); s.write(wire(0x82, 'x')); assert.ok(await until(() => g.connections.size === 0)); assert.equal(await held(), 1); await pause(500); assert.equal(await held(), 0); } finally { await g.close(); }
});
test('a client that leaves while $connect runs still gets its $disconnect', async () => {
  const { g, calls, port } = await start(allow, { slow: 150 });
  try { const s = raw(port); assert.ok(await until(() => calls.some(c => c[0] === 'connect'))); s.destroy(); assert.ok(await until(() => calls.some(c => c[0] === 'disconnect'), 1500)); assert.equal(g.connections.size, 0); } finally { await g.close(); }
});
