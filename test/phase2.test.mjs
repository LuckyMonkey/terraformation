import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

async function snapshot(root, dir = root) {
  const result = {};
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) Object.assign(result, await snapshot(root, p));
    else result[path.relative(root, p)] = await fs.readFile(p, 'utf8');
  }
  return result;
}
for (const env of ['dev', 'prod']) test(`phase 2 ${env} CLI output matches golden and is deterministic`, async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-phase2-'));
  try {
    for (const name of ['first', 'second']) execFileSync(process.execPath, ['src/cli.mjs', 'plan', `fixtures/task-board/${env}`, '--out', temp, '--deployment', name]);
    const first = await snapshot(path.join(temp, 'first'));
    assert.deepEqual(first, await snapshot(path.join(temp, 'second')));
    assert.deepEqual(first, await snapshot(`golden-phase2/${env}`));
    for (const [file, content] of Object.entries(first)) {
      assert.doesNotMatch(content, /Fn::|\$\{tfm:|\[object Object\]|undefined/, file);
      if (file.startsWith('workloads/') && file.endsWith('.deploy.json')) {
        const d = JSON.parse(content); assert.match(d.metadata.name, /^[a-z0-9](?:[-a-z0-9]*[a-z0-9])?$/); assert.ok(d.metadata.name.length <= 63);
        for (const c of d.spec.template.spec.containers) for (const v of c.env ?? []) if (/password|secret/i.test(v.name)) assert.ok(!v.value, `${file}: ${v.name}`);
      }
    }
    const adapters = JSON.parse(first['adapters.json']), router = JSON.parse(first['router.json']);
    if (env === 'dev') {
      assert.equal(adapters.queues.length, 2); assert.equal(adapters.queues.find(q => q.redrive).redrive.maxReceiveCount, 5);
      assert.equal(adapters.notifications[0].arn, adapters.queues.find(q => q.redrive).arn);
    } else {
      assert.ok(first['workloads/db-migrate.deploy.json']); assert.ok(first['workloads/invocation-test-task.deploy.json']);
      const http = router.apis.find(a => a.protocol === 'HTTP'), ws = router.apis.find(a => a.protocol === 'WEBSOCKET');
      assert.equal(http.routes.find(r => r.routeKey === 'GET /graphql').workload, 'graph-ql-api');
      assert.ok(http.routes.find(r => r.routeKey === 'GET /graphql').authorization.jwks.endsWith('/.well-known/jwks.json'));
      assert.deepEqual(ws.routes.map(r => r.routeKey), ['$connect', '$default', '$disconnect', 'customAction']);
      assert.ok(ws.routes.every(r => r.workload)); assert.equal(ws.callbackUrl, `http://${ws.gateway}:8081/@connections`);
      assert.ok(router.sites[0].origins.find(o => o.storage)); assert.ok(router.functions.every(f => first[f.file]));
    }
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
