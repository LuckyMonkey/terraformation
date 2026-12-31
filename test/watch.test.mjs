import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readAssembly } from '../src/assembly.mjs';
import { watchLocal } from '../src/watch.mjs';
import { startTriggers } from '../src/triggers.mjs';
import { standin } from './standin.mjs';

// A temporary folder of our own: other test files run at the same time and have copies too.
const own = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-watch-test-')); process.env.TMPDIR = own;
test.after(() => fs.rm(own, { recursive: true, force: true }));
const until = async (check, what = 'condition') => { for (let i = 0; i < 400; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 25)); } assert.fail(`never: ${what}`); };
const ref = id => ({ Ref: id }), att = (id, a) => ({ 'Fn::GetAtt': [id, a] }), join = (...parts) => ({ 'Fn::Join': ['', parts] });
// The workers of this process that are alive, from /proc.
const workers = () => readdirSync('/proc').filter(p => { if (!/^\d+$/.test(p)) return false; try { const f = readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' '); return f[1] === String(process.pid) && f[0] !== 'Z'; } catch { return false; } }).length;
const copies = () => readdirSync(os.tmpdir()).filter(n => n.startsWith('tfm-run-'));

// An app in a folder of its own. `edit` changes its template on disk; reloads are waited for by their line.
async function app(change = () => {}, config = {}, from = 'fixtures/local') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-watched-')); await fs.cp(from, dir, { recursive: true });
  const file = path.join(dir, 'stack.json'), template = JSON.parse(await fs.readFile(file, 'utf8')), lines = [], had = copies();
  const save = () => fs.writeFile(file, JSON.stringify(template)); change(template.Resources); await save();
  const code = (text, asset = 'local') => fs.mkdir(path.join(dir, `asset.${asset}`), { recursive: true }).then(() => fs.writeFile(path.join(dir, `asset.${asset}/index.cjs`), text));
  const x = { dir, file, template, r: template.Resources, lines, save, code, held: [],
    async start() { x.run = await watchLocal(await readAssembly(dir), config, { say: l => lines.push(l), quiet: 60 }); x.base = x.run.result.addresses.find(a => a.resource === 'local-api')?.address; return x; },
    edit: async f => { f(x.r); await save(); }, said: text => until(() => lines.some(l => l.includes(text)), `${text} in\n${lines.join('\n')}`),
    get: async (p = '/', o) => { const a = await fetch(x.base + p, o); return `${a.status} ${await a.text()}`; },
    async close() { await x.run?.close(); await fs.rm(dir, { recursive: true, force: true }); assert.equal(workers(), 0); assert.deepEqual(copies().filter(n => !had.includes(n)), []); } };
  return x;
}
const says = text => `exports.handler = async () => ({ statusCode: 200, body: ${JSON.stringify(text)} });\n`;
const only = (...keep) => r => { for (const id of Object.keys(r)) if (!keep.includes(id)) delete r[id]; r.Function.Properties.Environment = { Variables: {} }; };
const http1 = only('Function', 'Api', 'Integration', 'Route', 'Stage');

test('new code answers at the same address, and a call in hand ends on the old code', async () => {
  const gate = http.createServer((q, r) => x.held.push(r)); gate.listen(0, '127.0.0.1').unref(); await once(gate, 'listening');
  const waits = v => `exports.handler = async e => { if (e.rawPath === '/wait') await fetch('http://127.0.0.1:${gate.address().port}/'); return { statusCode: 200, body: '${v}' }; };`;
  const x = await app(r => { http1(r); r.Function.Properties.Timeout = 20; });
  try {
    await x.code(waits('old')); await x.start(); assert.equal(await x.get(), '200 old');
    const slow = x.get('/wait'); await until(() => x.held.length === 1); await x.code(waits('new')); await x.said('Local/Function: new code');
    assert.equal(await x.get(), '200 new'); assert.equal(workers(), 2); x.held[0].end('go'); assert.equal(await slow, '200 old'); await until(() => workers() === 1, 'the old worker leaves');
  } finally { await x.close(); gate.closeAllConnections(); gate.close(); }
});

test('no request fails while ten versions follow each other', async () => {
  const x = await app(http1); let stop = false; const wrong = [];
  try {
    await x.code(says('v0')); await x.start();
    const callers = [1, 2, 3].map(async () => { while (!stop) { const a = await x.get().catch(e => String(e.cause ?? e)); if (!/^200 v\d+$/.test(a)) wrong.push(a); } });
    for (let i = 1; i <= 10; i++) { await x.code(says(`v${i}`)); await until(async () => await x.get() === `200 v${i}`, `v${i}`); }
    stop = true; await Promise.all(callers); assert.deepEqual(wrong, []); await until(() => workers() === 1, 'one worker left');
  } finally { stop = true; await x.close(); }
});

test('routes are added, moved and removed; an authorizer closes a route before the function runs', async () => {
  const x = await app(r => { http1(r); r.Route.Properties.RouteKey = 'GET /a'; });
  try {
    await x.code(says('one')); await x.code(says('two'), 'second'); await x.start();
    assert.deepEqual([await x.get('/a'), (await x.get('/b')).slice(0, 3)], ['200 one', '404']);
    await x.edit(r => { r.Second = structuredClone(r.Function); r.Second.Properties.Code.S3Key = 'second.zip'; r.SecondIntegration = structuredClone(r.Integration); r.SecondIntegration.Properties.IntegrationUri = att('Second', 'Arn');
      r.RouteB = structuredClone(r.Route); r.RouteB.Properties.RouteKey = 'GET /b'; r.RouteB.Properties.Target = join('integrations/', ref('SecondIntegration')); });
    await x.said('Local/RouteB: added'); assert.deepEqual([await x.get('/a'), await x.get('/b')], ['200 one', '200 two']);
    await x.edit(r => { r.Route.Properties.Target = join('integrations/', ref('SecondIntegration')); }); await x.said('Local/Route: changed'); assert.equal(await x.get('/a'), '200 two');
    await x.edit(r => { r.Lock = { Type: 'AWS::ApiGatewayV2::Authorizer', Properties: { ApiId: ref('Api'), Name: 'jwt', AuthorizerType: 'JWT', IdentitySource: ['$request.header.Authorization'], JwtConfiguration: { Issuer: 'https://issuer.example', Audience: ['a'] } } };
      Object.assign(r.RouteB.Properties, { AuthorizationType: 'JWT', AuthorizerId: ref('Lock') }); });
    await x.said('Local/Lock: added'); assert.equal((await x.get('/b')).slice(0, 3), '401');
    await x.edit(r => { delete r.Route; }); await x.said('Local/Route: removed'); assert.equal((await x.get('/a')).slice(0, 3), '404');
  } finally { await x.close(); }
});

test('what cannot be read or started changes nothing', async () => {
  const x = await app(http1);
  try {
    await x.code(says('old')); await x.start(); const failed = async n => { await until(() => x.lines.filter(l => l.startsWith('reload: nothing changed')).length >= n, `failure ${n} in ${x.lines}`); assert.equal(await x.get(), '200 old'); };
    await fs.writeFile(x.file, '{ "Resources": {'); await failed(1);
    await x.edit(r => { r.Function.Properties.Code.S3Key = 'later.zip'; }); await failed(2);
    await x.edit(r => { r.Function.Properties.Code.S3Key = 'local.zip'; r.Function.Properties.Environment.Variables.X = att('Nobody', 'Arn'); }); await failed(3);
    await x.edit(r => { r.Function.Properties.Environment.Variables = {}; }); await x.code(says('new')); await until(async () => await x.get() === '200 new', 'new');
  } finally { await x.close(); }
});

test('a hook is done once, and its answer stays with the functions', async () => {
  const x = await app(r => { for (const id of Object.keys(r)) if (id.startsWith('Socket')) delete r[id]; });
  try {
    const code = await fs.readFile(path.join(x.dir, 'asset.local/index.cjs'), 'utf8');
    let asked = 0; const counter = http.createServer((q, r) => { asked++; r.end(); }); counter.listen(0, '127.0.0.1').unref(); await once(counter, 'listening');
    const withHook = `${code}\nconst answer = exports.hook; exports.hook = async e => { await fetch('http://127.0.0.1:${counter.address().port}/'); return answer(e); };\n`;
    await x.code(withHook); await x.start(); assert.equal(asked, 1); assert.equal(JSON.parse((await x.get()).slice(4)).hook, 'hook-value');
    await x.edit(r => { r.Function.Properties.Environment.Variables.MESSAGE = 'private-value'; }); await x.said('Local/Function: new settings (Environment)');
    const now = JSON.parse((await x.get()).slice(4)); assert.deepEqual([asked, now.message, now.hook], [1, 'private-value', 'hook-value']); assert.ok(!x.lines.join().includes('private-value'));
    await x.edit(r => { r.Hook.Properties.Size = 2; }); await x.said('the hook has other properties now'); assert.equal(asked, 1); counter.closeAllConnections(); counter.close();
  } finally { await x.close(); }
});

test('a WebSocket API keeps its address; clients connect again to the new version', async () => {
  const x = await app(r => { r.Function.Properties.Environment = { Variables: {} }; for (const id of ['HookHandler', 'TestProviderframework', 'Hook']) delete r[id]; });
  const talk = url => new Promise((resolve, reject) => { const ws = new WebSocket(url); ws.onopen = () => ws.send('{}'); ws.onmessage = e => resolve([ws, e.data]); ws.onerror = reject; });
  try {
    await x.start(); const url = () => x.run.result.addresses.find(a => a.resource === 'local-socket').address, before = url();
    const [ws, first] = await talk(before); assert.equal(first, 'socket-answer'); const left = new Promise(r => { ws.onclose = r; });
    await x.code((await fs.readFile(path.join(x.dir, 'asset.local/index.cjs'), 'utf8')).replace("'socket-answer'", "'second-answer'")); await x.said('Local/SocketFunction: new code'); await left;
    assert.equal(url(), before); const [again, second] = await talk(before); assert.equal(second, 'second-answer'); again.close();
  } finally { await x.close(); }
});

test('queue, secret and new resources: each message is handled once across reloads', async () => {
  const fake = await standin(), x = await app(r => { r.Secret = { Type: 'AWS::SecretsManager::Secret', Properties: { Name: 's', GenerateSecretString: { PasswordLength: 24 } } }; r.ApiFunction.Properties.Environment.Variables.SECRET = join('{{resolve:secretsmanager:', ref('Secret'), ':SecretString:::}}'); },
    { provision: true, AWS_ENDPOINT_URL: fake.url }, 'examples/orders');
  try {
    const file = path.join(x.dir, 'asset.orders/index.cjs'), code = (await fs.readFile(file, 'utf8')).replace('exports.api = async event => {', "exports.api = async event => { if (event.rawPath === '/env') return { statusCode: 200, body: [process.env.SECRET?.length, process.env.QUEUE, process.env.TABLE, VERSION].join() };");
    let asked = []; const seen = http.createServer((q, r) => { asked.push(q.url.slice(1)); r.end(); }); seen.listen(0, '127.0.0.1').unref(); await once(seen, 'listening');
    const version = n => fs.writeFile(file, `const VERSION = ${n};\n${code.replace('exports.process = async event => {', `exports.process = async event => { for (const r of event.Records) await fetch('http://127.0.0.1:${seen.address().port}/' + r.body);`)}`);
    await version(1); await x.start(); x.base = x.run.result.addresses[0].address; const env = (await x.get('/env')).split(','); assert.equal(env[0], '200 24'); assert.ok(env[1].startsWith('http'));
    const ids = []; let stop = false; const sender = (async () => { while (!stop) { const a = await fetch(x.base + '/orders', { method: 'POST', body: '{}' }); ids.push((await a.json()).id); } })();
    for (const n of [2, 3, 4]) { await version(n); await until(async () => (await x.get('/env')).endsWith(`,${n}`), `version ${n}`); }
    await x.edit(r => { r.More = { Type: 'AWS::SQS::Queue', Properties: { QueueName: 'more' } }; delete r.Secret; delete r.ApiFunction.Properties.Environment.Variables.SECRET; }); await x.said('Local/More: added'); await x.said('Local/Secret: removed; what it holds is kept');
    stop = true; await sender; assert.ok(fake.queues.has('more')); await until(() => asked.length >= ids.length, `all ${ids.length} messages`); await new Promise(r => setTimeout(r, 100)); assert.deepEqual(asked.toSorted(), ids.toSorted());
    await x.edit(r => { delete r.Mapping; }); await x.said('Local/Mapping: removed'); await fetch(x.base + '/orders', { method: 'POST', body: '{}' }); await new Promise(r => setTimeout(r, 100)); assert.equal(asked.length, ids.length); assert.equal(fake.queues.get('orders').messages.length, 1);
    seen.closeAllConnections(); seen.close();
  } finally { await x.close(); await new Promise(r => fake.server.close(r)); }
});

test('a stream goes on where the run before stopped, also in the middle of a batch that fails', async () => {
  const fake = await standin(), config = { AWS_ENDPOINT_URL: fake.url }, arn = 'arn:aws:dynamodb:us-east-1:123:table/t/stream/z', mapping = [{ name: 'm', kind: 'stream', arn, start: 'TRIM_HORIZON', batchSize: 1, retries: 50, function: 'f' }];
  const record = n => ({ eventID: String(n), dynamodb: { SequenceNumber: String(n) } }), one = [], two = []; let stop;
  try {
    fake.streams.set(arn, [{ id: 'one', records: [1, 2, 3].map(record) }]);
    stop = startTriggers(mapping, config, async (_n, e) => { const id = e.Records[0].eventID; one.push(id); if (id === '2') throw Error('not yet'); }); await until(() => one.includes('2')); const places = await stop();
    stop = startTriggers(mapping, config, async (_n, e) => { two.push(e.Records[0].eventID); }, places); await until(() => two.length >= 2); await stop(); stop = null; assert.deepEqual([one[0], two], ['1', ['2', '3']]);
  } finally { await stop?.(); await new Promise(r => fake.server.close(r)); }
});

test('two changes during a reload end in the last one; closing during a reload leaves nothing', async () => {
  const x = await app(http1);
  try {
    await x.code(says('v0')); await x.start(); for (let i = 1; i <= 12; i++) { await x.code(says(`v${i}`)); await new Promise(r => setTimeout(r, 35)); } await until(async () => await x.get() === '200 v12', 'v12');
    await x.code(says('late')); await new Promise(r => setTimeout(r, 65)); await x.run.close(); await assert.rejects(fetch(x.base));
  } finally { await x.close(); }
});

test('the command: --watch reloads, without it nothing is watched, SIGTERM ends both', async () => {
  for (const args of [['--watch'], []]) {
    const x = await app(http1); let child;
    try {
      await x.code(says('old')); child = spawn(process.execPath, ['src/cli.mjs', 'run', x.dir, '--json', ...args], { stdio: ['ignore', 'pipe', 'pipe'] }); let out = '', err = ''; child.stdout.on('data', d => out += d); child.stderr.on('data', d => err += d);
      await until(() => out.includes('\n')); x.base = JSON.parse(out).addresses[0].address; await x.code(says('new'));
      if (args.length) { await until(async () => await x.get() === '200 new', 'new'); assert.match(err, /^reload: Local\/Function: new code$/m); } else { await new Promise(r => setTimeout(r, 700)); assert.equal(await x.get(), '200 old'); }
      const ended = once(child, 'exit'); child.kill('SIGTERM'); assert.deepEqual(await ended, [0, null]); child = null;
    } finally { child?.kill('SIGKILL'); await x.close(); }
  }
});
