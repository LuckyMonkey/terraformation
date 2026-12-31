import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { generateKeyPairSync, sign } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const issuer = 'https://identity.example';
const pair = kid => { const keys = generateKeyPairSync('rsa', { modulusLength: 2048 }); return { ...keys, jwk: { ...keys.publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }, kid }; };
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(key, claims = {}, header = {}) {
  const payload = { iss: issuer, aud: 'notes-client', sub: 'alice', exp: Math.floor(Date.now() / 1000) + 300, scope: 'notes:read', ...claims };
  const data = `${encode({ alg: 'RS256', kid: key.kid, ...header })}.${encode(payload)}`;
  return `${data}.${sign('RSA-SHA256', Buffer.from(data), key.privateKey).toString('base64url')}`;
}

test('notes app: JWT discovery, rotation, refusals, CORS, routes and hook', async () => {
  let key = pair('one'), discoveries = 0, fail = false;
  const idp = http.createServer((req, res) => {
    if (fail) { res.writeHead(503).end(); return; }
    res.setHeader('content-type', 'application/json');
    if (req.url === '/.well-known/openid-configuration') { discoveries++; res.end(JSON.stringify({ issuer, jwks_uri: `${issuer}/keys` })); }
    else if (req.url === '/keys') res.end(JSON.stringify({ keys: [key.jwk] }));
    else res.writeHead(404).end();
  });
  await new Promise(resolve => idp.listen(0, '127.0.0.1', resolve));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-test-')), config = path.join(dir, 'config.json');
  await fs.writeFile(config, JSON.stringify({ issuers: { [issuer]: `http://127.0.0.1:${idp.address().port}` } }));
  const child = spawn(process.execPath, ['src/cli.mjs', 'run', 'examples/notes', '--json', '--config', config], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = ''; child.stdout.on('data', b => stdout += b); child.stderr.on('data', b => stderr += b);
  try {
    const info = await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(Error('startup timeout')), 5000); child.stdout.on('data', () => { if (stdout.includes('\n')) { clearTimeout(timer); resolve(JSON.parse(stdout.split('\n')[0])); } }); child.once('exit', () => { clearTimeout(timer); reject(Error(stderr)); }); });
    const base = info.addresses.find(x => x.resource === 'notes-api').address;
    assert.deepEqual(await (await fetch(base + '/')).json(), { message: 'Welcome to notes' });
    assert.deepEqual(await (await fetch(base + '/notes/a%20b')).json(), { id: 'a b', text: 'A local note' });
    const call = (t, extra = {}) => fetch(base + '/me', { headers: { ...(t ? { authorization: `Bearer ${t}` } : {}), ...extra } });
    const refused = await call(null, { origin: 'https://notes.example' });
    assert.equal(refused.status, 401); assert.match(refused.headers.get('www-authenticate'), /^Bearer/); assert.deepEqual(await refused.json(), { message: 'Unauthorized' });
    assert.equal(refused.headers.get('access-control-allow-origin'), 'https://notes.example'); // or a browser hides the 401 from the page
    let response = await call(token(key), { origin: 'https://notes.example' });
    assert.equal(response.status, 200); assert.equal(response.headers.get('access-control-allow-origin'), 'https://notes.example'); assert.deepEqual(await response.json(), { subject: 'alice' });
    assert.equal(discoveries, 1);
    for (const claims of [{ iss: 'wrong' }, { aud: 'wrong' }, { exp: 1 }, { nbf: 9999999999 }, { iat: 9999999999 }]) assert.equal((await call(token(key, claims))).status, 401);
    assert.equal((await call(token(key, { scope: 'other' }))).status, 403);
    assert.equal((await call(token(key, {}, { alg: 'HS256' }))).status, 401);
    assert.equal((await call(token(pair('fake'), {}, { kid: 'one' }))).status, 401);
    assert.equal((await call(token(key, { aud: undefined, client_id: 'notes-client', scope: undefined, scp: ['notes:read'] }))).status, 200);
    const preflight = await fetch(base + '/me', { method: 'OPTIONS', headers: { origin: 'https://notes.example', 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' } });
    assert.equal(preflight.status, 204); assert.equal(preflight.headers.get('access-control-allow-methods'), 'GET,OPTIONS'); assert.equal(preflight.headers.get('access-control-allow-headers'), 'authorization');
    assert.equal((await fetch(base + '/', { headers: { origin: 'https://other.example' } })).headers.get('access-control-allow-origin'), null);
    key = pair('two'); assert.equal((await call(token(key))).status, 200); assert.equal(discoveries, 2);
    fail = true; assert.equal((await call(token(pair('three')))).status, 401);
  } finally {
    if (child.exitCode === null && child.signalCode === null) { const done = once(child, 'exit'); child.kill('SIGTERM'); await done; }
    await new Promise(resolve => idp.close(resolve)); await fs.rm(dir, { recursive: true, force: true });
  }
});

test('unsupported references are named before listeners or hooks start', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-refs-'));
  try {
    await fs.cp('examples/notes', dir, { recursive: true });
    const file = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    stack.Resources.Bucket = { Type: 'AWS::S3::Bucket', Properties: {} };
    stack.Resources.Hook.Properties.Bad = { 'Fn::GetAtt': ['Bucket', 'Imaginary'] };
    await fs.writeFile(file, JSON.stringify(stack));
    const child = spawn(process.execPath, ['src/cli.mjs', 'run', dir, '--json'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = ''; child.stdout.on('data', b => out += b); child.stderr.on('data', b => err += b);
    const [code] = await once(child, 'exit'); assert.notEqual(code, 0); assert.equal(out, ''); assert.match(err, /Notes\/Bucket\.Imaginary/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('IAM and request authorizers are refused and reported', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-auth-'));
  try {
    await fs.cp('examples/notes', dir, { recursive: true });
    const file = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    stack.Resources.Private.Properties.AuthorizationType = 'AWS_IAM';
    stack.Resources.Note.Properties.AuthorizationType = 'CUSTOM'; stack.Resources.Note.Properties.AuthorizerId = { Ref: 'Authorizer' }; stack.Resources.Authorizer.Properties.AuthorizerType = 'REQUEST';
    await fs.writeFile(file, JSON.stringify(stack));
    const child = spawn(process.execPath, ['src/cli.mjs', 'run', dir, '--json'], { stdio: ['ignore', 'pipe', 'pipe'] }); let out = '', err = '';
    child.stderr.on('data', b => err += b); child.stdout.on('data', b => out += b);
    try {
      const info = await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(Error('startup timeout')), 5000); child.stdout.on('data', () => { if (out.includes('\n')) { clearTimeout(timer); resolve(JSON.parse(out.split('\n')[0])); } }); child.once('exit', () => { clearTimeout(timer); reject(Error(err)); }); });
      assert.ok(info.unavailable.some(x => x.resource === 'Notes/Private' && /AWS_IAM/.test(x.reason)));
      assert.ok(info.unavailable.some(x => x.resource === 'Notes/Note' && /CUSTOM/.test(x.reason)));
      const base = info.addresses.find(x => x.resource === 'notes-api').address;
      assert.equal((await fetch(base + '/me')).status, 403); assert.equal((await fetch(base + '/notes/a')).status, 403);
    } finally { if (child.exitCode === null && child.signalCode === null) { const done = once(child, 'exit'); child.kill('SIGTERM'); await done; } }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
