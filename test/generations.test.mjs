import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { readAssembly } from '../src/assembly.mjs';
import { runLocal } from '../src/run.mjs';

async function setup() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-generations-'));
  await fs.cp('fixtures/local', dir, { recursive: true });
  const file = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
  for (const id of ['HookHandler', 'TestProviderframework', 'Hook', 'SocketFunction', 'SocketApi', 'SocketIntegration', 'SocketRoute', 'SocketStage']) delete stack.Resources[id];
  stack.Resources.Function.Properties.Environment = { Variables: { VERSION: 'old' } };
  stack.Resources.Function.Properties.Timeout = 2;
  await fs.writeFile(file, JSON.stringify(stack));
  let release, started, oldPid; const entered = new Promise(r => started = r);
  const gate = http.createServer((req, res) => { oldPid = Number(new URL(req.url, 'http://localhost').searchParams.get('pid')); started(); release = () => res.end('go'); }); gate.listen(0, '127.0.0.1'); await once(gate, 'listening');
  const code = `exports.handler = async e => { if (e.rawPath === '/wait' || e.rawPath === '/fail') await fetch('http://127.0.0.1:${gate.address().port}/?pid=' + process.pid); if (e.rawPath === '/fail') throw Error('failure'); return {statusCode:200,body:process.env.VERSION}; };`;
  await fs.writeFile(path.join(dir, 'asset.local/index.cjs'), code);
  await fs.cp(path.join(dir, 'asset.local'), path.join(dir, 'asset.next'), { recursive: true });
  const run = await runLocal(await readAssembly(dir));
  const base = run.result.addresses.find(a => a.resource === 'local-api').address;
  return { dir, run, base, entered, oldPid: () => oldPid, release: () => release(), async close() { await run.close(); gate.closeAllConnections(); await new Promise(r => gate.close(r)); await fs.rm(dir, { recursive: true, force: true }); } };
}
async function exited(pid) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) { try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') return; throw error; } await new Promise(r => setTimeout(r, 20)); }
  assert.fail(`worker ${pid} did not exit`);
}
const next = version => ({ asset: 'next', environment: { VERSION: version } });

test('replacement preserves an in-flight worker and retires it after success or failure', async () => {
  for (const route of ['/wait', '/fail']) {
    const x = await setup();
    try {
      const pending = fetch(x.base + route); await x.entered;
      assert.deepEqual(await x.run.replaceFunction('Local/Function', next('new')), { ok: true });
      assert.equal(await (await fetch(x.base)).text(), 'new');
      x.release(); const result = await pending;
      assert.equal(result.status, route === '/fail' ? 502 : 200);
      if (route === '/wait') assert.equal(await result.text(), 'old');
      await exited(x.oldPid());
    } finally { await x.close(); }
  }
});

test('failed startup leaves the previous generation current and returns a safe reason', async () => {
  const x = await setup();
  try {
    await fs.writeFile(path.join(x.dir, 'asset.next/index.cjs'), "throw Error('private-environment-secret')");
    const result = await x.run.replaceFunction('Function', next('private-environment-secret'));
    assert.equal(result.ok, false); assert.doesNotMatch(JSON.stringify(result), /private-environment-secret/);
    assert.equal(await (await fetch(x.base)).text(), 'old');
  } finally { await x.close(); }
});

test('concurrent replacements use the last requested generation', async () => {
  const x = await setup();
  try {
    const [first, last] = await Promise.all([x.run.replaceFunction('Function', next('one')), x.run.replaceFunction('Function', next('two'))]);
    assert.equal(first.ok, false); assert.equal(last.ok, true); assert.equal(await (await fetch(x.base)).text(), 'two');
  } finally { await x.close(); }
});

test('close during replacement stops all generations', async () => {
  const x = await setup();
  try {
    const pending = fetch(x.base + '/wait').catch(() => null); await x.entered;
    const replacement = x.run.replaceFunction('Function', next('new'));
    await x.run.close(); assert.equal((await replacement).ok, false); await pending; await exited(x.oldPid());
  } finally { await x.close(); }
});

test('a retired worker is stopped when its invocation times out', async () => {
  const x = await setup();
  try {
    const pending = fetch(x.base + '/wait'); await x.entered;
    assert.equal((await x.run.replaceFunction('Function', next('new'))).ok, true);
    assert.equal((await pending).status, 502); await exited(x.oldPid()); assert.equal(await (await fetch(x.base)).text(), 'new');
  } finally { await x.close(); }
});
