import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findRoute } from '../src/run.mjs';

async function start(dir = 'fixtures/local', args = []) {
  const child = spawn(process.execPath, ['src/cli.mjs', 'run', dir, '--json', ...args], { env: { ...process.env, TFM_TEST_CALLER_SECRET: 'should-not-leak' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '', out = ''; child.stderr.on('data', b => err += b); child.stdout.on('data', b => out += b);
  const info = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error(`startup timeout: ${err}`)), 5000);
    child.stdout.on('data', () => { if (out.includes('\n')) { clearTimeout(timer); resolve(JSON.parse(out.split('\n')[0])); } });
    child.once('exit', code => { clearTimeout(timer); reject(Error(`exited ${code}: ${err}`)); });
  });
  return { child, info, errors: () => err };
}
async function stop(child) { if (child.exitCode !== null || child.signalCode !== null) return; const exit = once(child, 'exit'); child.kill('SIGTERM'); let timer; try { await Promise.race([exit, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('shutdown exceeded five seconds')), 5000); })]); } finally { clearTimeout(timer); } }

test('local HTTP uses v2 events, isolates the environment, recovers crashes, times out and stops', async () => {
  const run = await start(); const base = run.info.addresses.find(a => a.resource === 'local-api').address;
  try {
    assert.match(base, /^http:\/\/127\.0\.0\.1:/);
    const response = await fetch(base + '/hello?a=1&a=2', { method: 'POST', headers: { 'X-Test': 'value', cookie: 'a=1; b=2' }, body: 'hi' });
    const data = await response.json(); assert.equal(data.message, 'hello'); assert.equal(data.hook, 'hook-value'); assert.equal(data.callerSecret, null);
    assert.equal(data.event.version, '2.0'); assert.equal(data.event.rawPath, '/hello'); assert.equal(data.event.rawQueryString, 'a=1&a=2'); assert.deepEqual(data.event.queryStringParameters, { a: '1,2' }); assert.equal(data.event.headers['x-test'], 'value'); assert.deepEqual(data.event.cookies, ['a=1', 'b=2']); assert.equal(data.event.body, 'hi'); assert.equal(data.event.isBase64Encoded, false);
    const json = await (await fetch(base + '/json', { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: '{"é":1}' })).json(); assert.deepEqual(JSON.parse(json.event.body), { é: 1 }); assert.equal(json.event.isBase64Encoded, false);
    const bytes = await (await fetch(base + '/bytes', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: Buffer.from([0, 255]) })).json(); assert.equal(bytes.event.isBase64Encoded, true); assert.deepEqual([...Buffer.from(bytes.event.body, 'base64')], [0, 255]);
    const bare = await fetch(base + '/bare'); assert.equal(bare.status, 200); assert.equal(bare.headers.get('content-type'), 'application/json'); assert.deepEqual(await bare.json(), { items: [1, 2] });
    assert.match(run.errors(), /^\[[^\]]+\] asked for \/bare$/m);
    const binary = await fetch(base + '/binary'); assert.equal(binary.status, 201); assert.deepEqual([...new Uint8Array(await binary.arrayBuffer())], [0, 255, 42]); assert.deepEqual(binary.headers.getSetCookie(), ['x=1', 'y=2']);
    assert.equal((await fetch(base + '/big', { method: 'POST', body: Buffer.alloc(6 * 1024 * 1024 + 1) })).status, 413);
    assert.equal((await fetch(base + '/crash')).status, 502);
    assert.equal((await fetch(base + '/again')).status, 200);
    const started = Date.now(); assert.equal((await fetch(base + '/hang')).status, 502); assert.ok(Date.now() - started < 4000);
    assert.equal((await fetch(base + '/again')).status, 200);
    assert.match(run.errors(), /exited/); assert.match(run.errors(), /timed out/);
    const children = (await fs.readFile(`/proc/${run.child.pid}/task/${run.child.pid}/children`, 'utf8')).trim().split(/\s+/).filter(Boolean).map(Number);
    const taskRoot = await fs.readlink(`/proc/${children[0]}/cwd`);
    await stop(run.child);
    await assert.rejects(fs.stat(taskRoot), { code: 'ENOENT' });
    for (const pid of children) await assert.rejects(fs.stat(`/proc/${pid}`), { code: 'ENOENT' });
  } finally { await stop(run.child); }
});

test('asset symlink outside the assembly is listed as unavailable', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-local-'));
  try {
    await fs.cp('fixtures/local', dir, { recursive: true }); const stackPath = path.join(dir, 'stack.json'); const stack = JSON.parse(await fs.readFile(stackPath)); for (const id of ['HookHandler', 'TestProviderframework', 'Hook', 'SocketFunction', 'SocketApi', 'SocketIntegration', 'SocketRoute', 'SocketStage']) delete stack.Resources[id]; delete stack.Resources.Function.Properties.Environment.Variables.HOOK_ANSWER; await fs.writeFile(stackPath, JSON.stringify(stack)); await fs.rm(path.join(dir, 'asset.local'), { recursive: true }); await fs.symlink(path.resolve('fixtures/local/asset.local'), path.join(dir, 'asset.local'));
    const run = await start(dir);
    try { assert.equal(run.info.functions[0].available, false); assert.match(run.info.unavailable[0].reason, /outside assembly/); } finally { await stop(run.child); }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('WebSocket route answers through the signed management API', async () => {
  const run = await start();
  try {
    const url = run.info.addresses.find(a => a.resource === 'local-socket').address;
    const ws = new WebSocket(url);
    const message = new Promise((resolve, reject) => { ws.addEventListener('open', () => ws.send('{}')); ws.addEventListener('message', event => resolve(event.data)); ws.addEventListener('error', reject); });
    const got = await Promise.race([message, new Promise((_, reject) => setTimeout(() => reject(Error('WebSocket timeout')), 4000))]); if (got !== 'socket-answer') console.error(run.errors()); assert.equal(got, 'socket-answer');
    ws.close();
  } finally { await stop(run.child); }
});


test('external imports are denied by Node permissions', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-import-'));
  const outside = path.join(process.cwd(), `.tfm-outside-${process.pid}.cjs`);
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    await fs.writeFile(outside, "module.exports = 'escaped'");
    const file = path.join(dir, 'asset.local/index.cjs');
    await fs.appendFile(file, `\nexports.escape = () => require('../../${path.basename(outside)}');\n`);
    const stackPath = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(stackPath));
    stack.Resources.Function.Properties.Handler = 'index.cjs.escape';
    await fs.writeFile(stackPath, JSON.stringify(stack));
    const run = await start(dir);
    try { const base = run.info.addresses.find(a => a.resource === 'local-api').address; assert.equal((await fetch(base)).status, 502); }
    finally { await stop(run.child); }
  } finally { await fs.rm(dir, { recursive: true, force: true }); await fs.rm(outside, { force: true }); }
});

test('service signals identify environment, policy and SDK clients', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-services-'));
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    stack.Resources.Function.Properties.Environment.Variables.TABLE_ARN = 'arn:aws:dynamodb:us-east-1:123456789012:table/example';
    stack.Resources.Function.Properties.Role = { 'Fn::GetAtt': ['Role', 'Arn'] };
    stack.Resources.Role = { Type: 'AWS::IAM::Role', Properties: { AssumeRolePolicyDocument: {}, Policies: [{ PolicyName: 'test', PolicyDocument: { Statement: [{ Effect: 'Allow', Action: ['s3:GetObject'], Resource: '*' }] } }] } };
    await fs.writeFile(file, JSON.stringify(stack));
    await fs.appendFile(path.join(dir, 'asset.local/index.cjs'), "\n// @aws-sdk/client-sqs\n");
    const run = await start(dir);
    try { const entry = run.info.services.find(s => s.function.includes('-Function-')); assert.deepEqual(entry.signals.dynamodb, ['environment']); assert.deepEqual(entry.signals.s3, ['policy']); assert.deepEqual(entry.signals.sqs, ['bundle']); }
    finally { await stop(run.child); }
    const config = path.join(dir, 'config.json'); await fs.writeFile(config, JSON.stringify({ AWS_ENDPOINT_URL: 'http://127.0.0.1:9999' }));
    await fs.appendFile(path.join(dir, 'asset.local/index.cjs'), "\nexports.handler = () => ({ statusCode: 200, body: process.env.AWS_ENDPOINT_URL });\n");
    const configured = await start(dir, ['--config', config]);
    try { const entry = configured.info.services.find(s => s.function.includes('-Function-')); assert.equal(entry.warning, undefined); const base = configured.info.addresses.find(a => a.resource === 'local-api').address; assert.equal(await (await fetch(base)).text(), 'http://127.0.0.1:9999'); }
    finally { await stop(configured.child); }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('hook failures and dependency cycles stop startup with nonzero status', async () => {
  for (const mode of ['failure', 'cycle']) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-hook-'));
    try {
      await fs.cp('fixtures/local', dir, { recursive: true });
      const stackFile = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(stackFile));
      if (mode === 'cycle') stack.Resources.HookHandler.Properties.Environment = { Variables: { CYCLE: { 'Fn::GetAtt': ['Hook', 'Answer'] } } };
      else await fs.appendFile(path.join(dir, 'asset.local/index.cjs'), "\nexports.hook = () => { throw Error('private-secret-value'); };\n");
      await fs.writeFile(stackFile, JSON.stringify(stack));
      const child = spawn(process.execPath, ['src/cli.mjs', 'run', dir, '--json'], { stdio: ['ignore', 'pipe', 'pipe'] });
      let output = ''; child.stdout.on('data', b => output += b); child.stderr.on('data', b => output += b);
      const [code] = await once(child, 'exit');
      assert.notEqual(code, 0); const own = output.split('\n').filter(line => !line.startsWith('[')).join('\n'); // lines in [brackets] are the function's log
      assert.doesNotMatch(own, /private-secret-value/); if (mode === 'failure') assert.match(output, /^\[[^\]]+\] private-secret-value$/m);
      assert.match(output, mode === 'cycle' ? /cycle.*Local\/Hook/ : /function returned an error/);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  }
});

test('JSON startup prints one line without hook data', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-secret-'));
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    await fs.appendFile(path.join(dir, 'asset.local/index.cjs'), "\nexports.hook = () => ({ Data: { Answer: 'private-hook-secret' } });\n");
    const child = spawn(process.execPath, ['src/cli.mjs', 'run', dir, '--json'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = ''; child.stdout.on('data', b => out += b); child.stderr.on('data', b => err += b);
    try {
      await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(Error('startup timeout')), 5000); child.stdout.on('data', () => { if (out.includes('\n')) { clearTimeout(timer); resolve(); } }); child.once('exit', () => reject(Error(err))); });
      assert.equal(out.trim().split('\n').length, 1); assert.doesNotMatch(out + err, /private-hook-secret/); JSON.parse(out);
    } finally { await stop(child); }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('hook inputs and function environments resolve local URLs and hook answers in order', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-refs-'));
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    stack.Resources.Url = { Type: 'AWS::Lambda::Url', Properties: { TargetFunctionArn: { 'Fn::GetAtt': ['Function', 'Arn'] }, AuthType: 'NONE' } };
    stack.Resources.Second = { Type: 'Custom::Local', Properties: { ServiceToken: { 'Fn::GetAtt': ['TestProviderframework', 'Arn'] }, Input: 'second-answer' } };
    stack.Resources.Hook.Properties.Input = { 'Fn::GetAtt': ['Second', 'Answer'] };
    stack.Resources.Hook.Properties.Url = { 'Fn::GetAtt': ['Url', 'FunctionUrl'] };
    stack.Resources.Function.Properties.Environment.Variables.FUNCTION_URL = { 'Fn::GetAtt': ['Url', 'FunctionUrl'] };
    stack.Resources.Function.Properties.Environment.Variables.HOOK_URL = { 'Fn::GetAtt': ['Hook', 'Url'] };
    stack.Resources.Function.Properties.Environment.Variables.API_URL = { 'Fn::GetAtt': ['Api', 'ApiEndpoint'] };
    await fs.writeFile(file, JSON.stringify(stack));
    await fs.appendFile(path.join(dir, 'asset.local/index.cjs'), `\nexports.hook = event => ({ Data: { Answer: event.ResourceProperties.Input, Url: event.ResourceProperties.Url } });\nexports.handler = () => ({ statusCode: 200, body: JSON.stringify({ answer: process.env.HOOK_ANSWER, url: process.env.FUNCTION_URL, hookUrl: process.env.HOOK_URL, api: process.env.API_URL }) });\n`);
    const run = await start(dir);
    try {
      const api = run.info.addresses.find(a => a.resource === 'local-api').address;
      const url = run.info.addresses.find(a => a.resource === 'Local/Url').address;
      const value = await (await fetch(api)).json();
      assert.deepEqual(value, { answer: 'second-answer', url, hookUrl: url, api });
      assert.equal((await fetch(url)).status, 200);
    } finally { await stop(run.child); }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('asset entries cannot link outside their asset', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-link-'));
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    for (const id of ['HookHandler', 'TestProviderframework', 'Hook', 'SocketFunction', 'SocketApi', 'SocketIntegration', 'SocketRoute', 'SocketStage']) delete stack.Resources[id];
    delete stack.Resources.Function.Properties.Environment.Variables.HOOK_ANSWER;
    await fs.writeFile(file, JSON.stringify(stack));
    await fs.symlink(path.join(dir, 'stack.json'), path.join(dir, 'asset.local/escape'));
    const run = await start(dir);
    try { assert.equal(run.info.functions[0].available, false); assert.match(run.info.unavailable[0].reason, /entry leaves asset folder/); }
    finally { await stop(run.child); }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('unresolved function attribute is reported before startup', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-unresolved-'));
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    stack.Resources.Function.Properties.Environment.Variables.BAD = { 'Fn::GetAtt': ['Function', 'Missing'] };
    await fs.writeFile(file, JSON.stringify(stack));
    const child = spawn(process.execPath, ['src/cli.mjs', 'run', dir, '--json'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = ''; child.stdout.on('data', b => out += b); child.stderr.on('data', b => err += b);
    const [code] = await once(child, 'exit'); assert.notEqual(code, 0); assert.equal(out, ''); assert.match(err, /Local\/Function\.Missing/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('SIGINT removes the copied asset and stops its child', async () => {
  const run = await start();
  try {
    const base = run.info.addresses.find(a => a.resource === 'local-api').address;
    await fetch(base);
    const pids = (await fs.readFile(`/proc/${run.child.pid}/task/${run.child.pid}/children`, 'utf8')).trim().split(/\s+/).filter(Boolean).map(Number);
    const root = await fs.readlink(`/proc/${pids[0]}/cwd`), exited = once(run.child, 'exit');
    run.child.kill('SIGINT'); let timer; try { await Promise.race([exited, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('SIGINT shutdown exceeded five seconds')), 5000); })]); } finally { clearTimeout(timer); }
    await assert.rejects(fs.stat(root), { code: 'ENOENT' });
    for (const pid of pids) await assert.rejects(fs.stat(`/proc/${pid}`), { code: 'ENOENT' });
  } finally { await stop(run.child); }
});

test('routes match as API Gateway does: exact, parameters, proxy, $default; a method before ANY', () => {
  const routes = ['$default', 'ANY /items/{id}', 'GET /items/{id}', 'GET /items/new', 'GET /files/{proxy+}', 'ANY /{proxy+}', 'POST /items'].map(routeKey => ({ routeKey }));
  const at = (method, path) => { const f = findRoute(routes, method, path); return [f?.route.routeKey, f?.pathParameters]; };
  assert.deepEqual(at('GET', '/items/new'), ['GET /items/new', undefined]);
  assert.deepEqual(at('GET', '/items/a%20b'), ['GET /items/{id}', { id: 'a b' }]);
  assert.deepEqual(at('PUT', '/items/7'), ['ANY /items/{id}', { id: '7' }]);
  assert.deepEqual(at('GET', '/files/a/b.txt'), ['GET /files/{proxy+}', { proxy: 'a/b.txt' }]);
  assert.deepEqual(at('POST', '/items'), ['POST /items', undefined]);
  assert.deepEqual(at('GET', '/'), ['$default', undefined]);
  assert.deepEqual(at('GET', '/items/%ZZ'), ['$default', undefined]);
  assert.equal(findRoute([{ routeKey: 'GET /a' }], 'POST', '/a'), undefined);
});
