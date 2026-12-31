import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { readAssembly } from '../src/assembly.mjs';
import { runLocal } from '../src/run.mjs';
// The workers of this process that are alive, from /proc.
const workers = () => readdirSync('/proc').filter(p => { if (!/^\d+$/.test(p)) return false; try { const f = readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' '); return f[1] === String(process.pid) && f[0] !== 'Z'; } catch { return false; } }).length;
async function setup(timeout = 2) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-load-')); await fs.cp('fixtures/local', dir, { recursive: true });
  const f = path.join(dir, 'stack.json'), s = JSON.parse(await fs.readFile(f));
  for (const id of ['HookHandler','TestProviderframework','Hook','SocketFunction','SocketApi','SocketIntegration','SocketRoute','SocketStage']) delete s.Resources[id];
  s.Resources.Function.Properties.Environment = { Variables: { VERSION: 'old' } }; s.Resources.Function.Properties.Timeout = timeout; await fs.writeFile(f, JSON.stringify(s));
  const held = []; const gate = http.createServer((q, r) => held.push(r)); gate.listen(0, '127.0.0.1'); await once(gate, 'listening');
  await fs.writeFile(path.join(dir, 'asset.local/index.cjs'), `exports.handler = async e => { if (e.rawPath === '/wait') await fetch('http://127.0.0.1:${gate.address().port}/'); return { statusCode: 200, body: process.env.VERSION }; };`);
  await fs.cp(path.join(dir, 'asset.local'), path.join(dir, 'asset.next'), { recursive: true });
  const run = await runLocal(await readAssembly(dir)), base = run.result.addresses.find(a => a.resource === 'local-api').address;
  return { dir, run, base, held, waitHeld: async n => { for (let i = 0; i < 200 && held.length < n; i++) await new Promise(r => setTimeout(r, 10)); assert.equal(held.length, n); }, close: async () => { await run.close(); gate.closeAllConnections(); gate.close(); await fs.rm(dir, { recursive: true, force: true }); } };
}
const next = v => ({ asset: 'next', environment: { VERSION: v } });
const soon = async (f, want) => { for (let i = 0; i < 150; i++) { if (f() === want) return; await new Promise(r => setTimeout(r, 20)); } assert.equal(f(), want); };

// Replacing a function while it is being called.
test('three calls on the old one, let go one at a time; the old one stays until the last', async () => { const x = await setup(20); try {
  const p = [1,2,3].map(() => fetch(x.base + '/wait').then(r => r.text())); await x.waitHeld(3);
  assert.equal((await x.run.replaceFunction('Function', next('n1'))).ok, true); assert.equal(await (await fetch(x.base)).text(), 'n1'); assert.equal(workers(), 2);
  x.held[0].end('go'); x.held[1].end('go'); await Promise.race(p); await new Promise(r => setTimeout(r, 100)); assert.equal(workers(), 2); x.held[2].end('go');
  assert.deepEqual(await Promise.all(p), ['old','old','old']); await soon(workers, 1); } finally { await x.close(); } assert.equal(workers(), 0); });

test('a call that times out on the old one closes it, the new one lives', async () => { const x = await setup(1); try {
  const p = fetch(x.base + '/wait'); await x.waitHeld(1); assert.equal((await x.run.replaceFunction('Function', next('n1'))).ok, true);
  assert.ok((await p).status >= 500); await soon(workers, 1); assert.equal(await (await fetch(x.base)).text(), 'n1'); } finally { await x.close(); } assert.equal(workers(), 0); });

test('ten replacements under steady calls: each answer is one of the versions, never an error', async () => { const x = await setup(20); try {
  let stop = false; const seen = new Set(), bad = []; const caller = async () => { while (!stop) { const r = await fetch(x.base); (r.status === 200 ? seen : bad).add?.(await r.text()) ?? bad.push(r.status); } };
  const callers = [caller(), caller(), caller()]; for (let i = 1; i <= 10; i++) assert.equal((await x.run.replaceFunction('Function', next('v' + i))).ok, true);
  assert.equal(await (await fetch(x.base)).text(), 'v10'); stop = true; await Promise.all(callers); assert.deepEqual(bad, []); await soon(workers, 1); } finally { await x.close(); } assert.equal(workers(), 0); });

test('good then bad: says no, still answers', async () => { const x = await setup(); try {
  const a = await x.run.replaceFunction('Function', next('good')); const b = await x.run.replaceFunction('Function', { asset: '../../etc' }); const c = await x.run.replaceFunction('Nope', next('q'));
  assert.deepEqual([a.ok, b.ok, c.ok], [true, false, false]); assert.equal(await (await fetch(x.base)).text(), 'good'); } finally { await x.close(); } });
