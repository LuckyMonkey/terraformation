import http from 'node:http';
import fs from 'node:fs';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { TextDecoder } from 'node:util';

const MAX = 128 * 1024, decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const validText = b => { try { return decoder.decode(b); } catch { return null; } };
function frame(op, data = Buffer.alloc(0)) {
  data = Buffer.from(data); const n = data.length;
  const h = Buffer.alloc(n < 126 ? 2 : n < 65536 ? 4 : 10); h[0] = 0x80 | op;
  if (n < 126) h[1] = n; else if (n < 65536) { h[1] = 126; h.writeUInt16BE(n, 2); } else { h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([h, data]);
}
const codeValid = n => n >= 1000 && n < 5000 && ![1004, 1005, 1006, 1015].includes(n) && !(n >= 1016 && n < 3000);

// Servers can be given ephemeral ports and an invoke function for local integration tests.
export async function startGateway(api, { secret, invoke, host = '0.0.0.0', port = 8080, managementPort = 8081, maxConnections = 10000, idleMs = 600000, totalMs = 7200000, closeMs = 5000 } = {}) {
  if (!secret) throw new Error('TFM_WEBSOCKET_SECRET is required');
  if (!invoke) throw new Error('invoke is required');
  const sockets = new Set();
  let pending = 0;
  const connections = new Map(), stages = api.stages?.length ? api.stages : ['$default'];
  const route = key => api.routes.find(r => r.routeKey === key);
  // The API's own name, never the caller's Host header: functions build the address of @connections from it.
  const domainName = /^wss?:\/\/([^/]+)/.exec(api.endpoint ?? '')?.[1] ?? 'localhost';
  const management = http.createServer((req, res) => {
    const supplied = Buffer.from(req.headers['x-tfm-secret'] ?? ''), expected = Buffer.from(secret);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) { res.writeHead(403).end(); return; }
    const match = /^\/@connections\/([^/?]+)$/.exec(req.url);
    if (!match) { res.writeHead(404).end(); return; }
    const c = connections.get(match[1]);
    if (!c || c.closed) { res.writeHead(410).end(); return; }
    if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ConnectedAt: new Date(c.connectedAt).toISOString(), LastActiveAt: new Date(c.lastActive).toISOString(), Identity: { SourceIp: c.ip } })); return; }
    if (req.method === 'DELETE') { c.close(1001); res.writeHead(200).end(); return; }
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    let chunks = [], length = 0, tooLarge = false;
    req.on('data', b => { length += b.length; if (length > MAX) tooLarge = true; else chunks.push(b); });
    req.on('end', () => { if (tooLarge) { res.writeHead(413).end(); return; } if (c.closed) { res.writeHead(410).end(); return; } const b = Buffer.concat(chunks); if (!c.send(frame(validText(b) === null ? 2 : 1, b))) { res.writeHead(503).end(); return; } res.writeHead(200).end(); });
  });
  const server = http.createServer((req, res) => res.writeHead(404).end());
  server.on('upgrade', async (req, socket, head) => {
    sockets.add(socket); socket.once('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let url; try { url = new URL(req.url, 'http://localhost'); } catch { socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); return; }
    const stage = stages.find(s => url.pathname === (s === '$default' ? '/' : `/${s}`));
    const key = req.headers['sec-websocket-key'];
    if (!stage || req.method !== 'GET' || req.headers.upgrade?.toLowerCase() !== 'websocket' || !String(req.headers.connection).toLowerCase().split(/\s*,\s*/).includes('upgrade') || req.headers['sec-websocket-version'] !== '13' || !key || !/^[A-Za-z0-9+/]{22}==$/.test(key) || connections.size + pending >= maxConnections) { socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); return; }
    const id = randomUUID(), connectedAt = Date.now(), ip = socket.remoteAddress;
    let identity;                                     // what the authorizer said about the caller: goes with every later event
    const context = (routeKey, eventType) => ({ routeKey, eventType, connectionId: id, stage, connectedAt, requestTimeEpoch: Date.now(), domainName, apiId: api.name, identity: { sourceIp: ip }, ...(identity ? { authorizer: identity } : {}) });
    const queryStringParameters = Object.fromEntries(url.searchParams);
    const connectEvent = { requestContext: context('$connect', 'CONNECT'), headers: req.headers, queryStringParameters };
    pending++; socket.pause();                        // nothing the client does now may pass unheard: read again below
    try {
      const auth = route('$connect')?.authorization;
      if (auth) {
        if (auth.type !== 'request' || !auth.workload) throw new Error('unsupported authorizer');
        const methodArn = `arn:aws:execute-api:local:local:${api.name}/${stage}/$connect`;
        const result = await invoke(auth.workload, { type: 'REQUEST', methodArn, ...connectEvent });
        const statements = result?.policyDocument?.Statement;
        const matches = (patterns, value) => (Array.isArray(patterns) ? patterns : [patterns]).some(p => typeof p === 'string' && new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.') + '$', 'i').test(value));
        const applies = s => matches(s.Action, 'execute-api:Invoke') && matches(s.Resource, methodArn);
        // Conditions, NotAction and the like are not evaluated here, so a policy that uses them is refused, not guessed at.
        const known = s => ['Allow', 'Deny'].includes(s?.Effect) && Object.keys(s).every(k => ['Sid', 'Effect', 'Action', 'Resource'].includes(k));
        if (!Array.isArray(statements) || !statements.every(known) || !statements.some(s => s.Effect === 'Allow' && applies(s)) || statements.some(s => s.Effect === 'Deny' && applies(s))) throw new Error('unauthorized');
        identity = result.context ?? {}; connectEvent.requestContext.authorizer = identity;
      }
      if (route('$connect')?.workload) { const result = await invoke(route('$connect').workload, connectEvent); if (result?.statusCode >= 400) throw new Error('connection rejected'); }
    } catch { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; } finally { pending--; }
    const goodbye = () => { const r = route('$disconnect'); if (r?.workload) void invoke(r.workload, { requestContext: context('$disconnect', 'DISCONNECT') }).catch(() => {}); };
    if (socket.destroyed || socket.readableEnded) { goodbye(); socket.destroy(); return; }      // left while $connect ran: the function still hears about it
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
    let buffer = Buffer.alloc(0), parts = [], size = 0, opcode = 0, done = false, queuedBytes = 0, queuedCount = 0, queue = Promise.resolve();
    const c = { connectedAt, lastActive: connectedAt, ip, closed: false, send: b => { if (c.closed || socket.destroyed || socket.writableLength + b.length > MAX * 2) return false; socket.write(b); return true; }, close: (code = 1000, reason = '') => { if (c.closed) return; const b = Buffer.alloc(2); b.writeUInt16BE(code); c.send(frame(8, Buffer.concat([b, Buffer.from(reason)]))); socket.end(); finish(); } };
    function finish() { if (done) return; done = true; c.closed = true; connections.delete(id); clearTimeout(idle); clearTimeout(total); setTimeout(() => socket.destroy(), closeMs).unref(); goodbye(); }
    let idle; const reset = () => { clearTimeout(idle); c.lastActive = Date.now(); idle = setTimeout(() => c.close(1001), idleMs); }; reset();
    const total = setTimeout(() => c.close(1001), totalMs); connections.set(id, c);
    socket.on('close', finish); socket.on('end', finish);
    const message = (op, payload) => {
      if (op === 2) { c.close(1003); return; }
      const body = validText(payload); if (body === null) { c.close(1007); return; }
      let chosen = '$default'; try { const value = JSON.parse(body); const match = /^\$request\.body\.([\w.-]+)$/.exec(api.routeSelectionExpression ?? ''); const v = match?.[1].split('.').reduce((o, k) => o?.[k], value); if (v !== undefined && !String(v).startsWith('$') && route(String(v))) chosen = String(v); } catch {}
      const r = route(chosen); if (!r?.workload) return;
      if (queuedBytes + payload.length > MAX || queuedCount >= 100) { c.close(1013); return; }
      queuedBytes += payload.length; queuedCount++;
      queue = queue.then(async () => { const result = await invoke(r.workload, { requestContext: context(chosen, 'MESSAGE'), body, isBase64Encoded: false }); if (r.routeResponse && result?.body != null && !c.closed) { const b = Buffer.from(String(result.body)); if (b.length <= MAX && !c.send(frame(1, b))) c.close(1011); } }).catch(() => {}).finally(() => { queuedBytes -= payload.length; queuedCount--; });
    };
    function consume(chunk) {
      if (done) return; reset(); buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 2) {
        const a = buffer[0], b = buffer[1], fin = !!(a & 128), op = a & 15; let len = b & 127, offset = 2;
        if ((a & 112) || !(b & 128) || ![0, 1, 2, 8, 9, 10].includes(op)) { c.close(1002); return; }
        if (len === 126) { if (buffer.length < 4) return; len = buffer.readUInt16BE(2); offset = 4; if (len < 126) { c.close(1002); return; } }
        else if (len === 127) { if (buffer.length < 10) return; const n = buffer.readBigUInt64BE(2); if (n < 65536n) { c.close(1002); return; } if (n > BigInt(MAX)) { c.close(1009); return; } len = Number(n); offset = 10; }
        if (op >= 8 && (!fin || len > 125)) { c.close(1002); return; }
        if (len > MAX || (op < 8 && size + len > MAX)) { c.close(1009); return; }
        if (buffer.length < offset + 4 + len) return;
        const mask = buffer.subarray(offset, offset + 4), payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + len)); buffer = buffer.subarray(offset + 4 + len); for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
        if (op === 8) { if (len === 1 || (len >= 2 && (!codeValid(payload.readUInt16BE(0)) || validText(payload.subarray(2)) === null))) { c.close(len >= 2 && validText(payload.subarray(2)) === null ? 1007 : 1002); return; } c.close(len >= 2 ? payload.readUInt16BE(0) : 1000); return; }
        if (op === 9) { if (!c.send(frame(10, payload))) c.close(1011); continue; } if (op === 10) continue;
        if ((op === 0 && !opcode) || (op !== 0 && opcode)) { c.close(1002); return; }
        if (op) opcode = op; parts.push(payload); size += len; if (parts.length > 1024) { c.close(1008); return; }
        if (fin) { const data = Buffer.concat(parts); const current = opcode; parts = []; size = 0; opcode = 0; message(current, data); }
      }
    }
    socket.on('data', consume); if (head.length) consume(head); socket.resume();
  });
  await new Promise((resolve, reject) => { management.once('error', reject); management.listen(managementPort, host, resolve); });
  try { await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); }); } catch (e) { management.close(); throw e; }
  return { server, management, connections, close: async () => { for (const c of connections.values()) c.close(1001); for (const socket of sockets) socket.destroy(); await Promise.all([new Promise(r => server.close(r)), new Promise(r => management.close(r))]); } };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const data = process.env.TFM_WEBSOCKET_API ? JSON.parse(process.env.TFM_WEBSOCKET_API) : JSON.parse(fs.readFileSync(process.env.TFM_ROUTER ?? '/tfm/router.json', 'utf8')).apis.find(a => a.name === process.env.TFM_WEBSOCKET_NAME);
  const template = process.env.TFM_WORKLOAD_URL ?? 'http://{workload}:8080/invoke';
  const invoke = async (workload, event) => { const r = await fetch(template.replace('{workload}', workload), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event), signal: AbortSignal.timeout(29000) }); if (!r.ok) throw new Error(`invoke HTTP ${r.status}`); return r.json(); };
  const gateway = await startGateway(data, { secret: process.env.TFM_WEBSOCKET_SECRET, invoke, port: Number(process.env.PORT ?? 8080), managementPort: Number(process.env.TFM_MANAGEMENT_PORT ?? 8081) });
  console.log(`WebSocket gateway listening on ${gateway.server.address().port}; management on ${gateway.management.address().port}`);
}
