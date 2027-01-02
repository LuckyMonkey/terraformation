import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const close = server => new Promise(resolve => server.close(resolve));

test('machine plans give each mapped machine its own stable workload and disclose its starters', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-machine-plan-'));
  try {
    const input = path.join(dir, 'input'); await fs.cp('fixtures/local', input, { recursive: true });
    const file = path.join(input, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    const machine = { Type: 'AWS::StepFunctions::StateMachine', Properties: { Definition: { StartAt: 'A', States: { A: { Type: 'Succeed' } } } } };
    stack.Resources.One = machine; stack.Resources.Two = structuredClone(machine);
    stack.Resources.Bad = { Type: 'AWS::StepFunctions::StateMachine', Properties: { Definition: { StartAt: 'A', States: { A: { Type: 'Task', Resource: 'unsupported', End: true } } } } };
    stack.Resources.Rule = { Type: 'AWS::Events::Rule', Properties: { ScheduleExpression: 'rate(1 minute)', Targets: [{ Arn: { Ref: 'One' }, Id: 'one' }] } };
    stack.Resources.Function.Properties.Environment = { Variables: { MACHINE: { Ref: 'One' } } };
    await fs.writeFile(file, JSON.stringify(stack));
    for (const name of ['one', 'two']) execFileSync(process.execPath, ['src/cli.mjs', 'plan', input, '--out', dir, '--deployment', name]);
    const read = (deployment, file) => fs.readFile(path.join(dir, deployment, file), 'utf8');
    const main = await read('one', 'main.tf'), names = [...main.matchAll(/module "(sfn-[^"]+)"/g)].map(m => m[1]);
    assert.equal(names.length, 2); assert.notEqual(names[0], names[1]); assert.equal(main, await read('two', 'main.tf'));
    const machines = JSON.parse(await read('one', 'machines.json')).machines;
    for (const name of names) {
      const container = JSON.parse(await read('one', `workloads/${name}.deploy.json`)).spec.template.spec.containers[0];
      assert.deepEqual(container.command, ['node', '/tfm/state-machine-runner.mjs']);
      const env = Object.fromEntries(container.env.map(e => [e.name, e.value]));
      assert.equal(JSON.parse(env.TFM_MACHINES_JSON).machines.length, 1);
      assert.ok(machines.some(m => m.logicalId === JSON.parse(env.TFM_MACHINES_JSON).machines[0].logicalId));
      assert.equal(JSON.parse(await read('one', `workloads/${name}.svc.json`)).spec.ports[0].port, 8080);
    }
    const report = await read('one', 'REPORT.md');
    assert.match(report, /\| One \|[^\n]*EventBridge rules[^\n]*only in a local run[^\n]*functions[^\n]*only in a local run/);
    assert.match(report, /\| Bad \|[^\n]*not-mapped/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('runner uses its JSON description, health endpoint, task endpoint and supplied credentials', async () => {
  const requests = [];
  const backend = http.createServer(async (req, res) => { let body = ''; for await (const c of req) body += c; requests.push({ headers: req.headers, body: JSON.parse(body) }); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); });
  await listen(backend);
  const portServer = http.createServer(); await listen(portServer); const port = portServer.address().port; await close(portServer);
  const machine = { name: 'test', definition: { StartAt: 'Put', States: { Put: { Type: 'Task', Resource: 'arn:aws:states:::dynamodb:putItem', Parameters: { TableName: 'table', Item: { pk: { S: 'x' } } }, End: true } } }, tasks: { Put: { operation: 'putItem', table: 'table' } } };
  const child = spawn(process.execPath, ['runtime/state-machine-runner.mjs'], { env: { ...process.env, PORT: String(port), TFM_MACHINES: '/missing', TFM_MACHINES_JSON: JSON.stringify({ machines: [machine] }), AWS_ENDPOINT_URL_DYNAMODB: `http://127.0.0.1:${backend.address().port}`, AWS_REGION: 'eu-west-2', AWS_ACCESS_KEY_ID: 'example-key', AWS_SECRET_ACCESS_KEY: 'example-secret' }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', code => reject(Error(`runner exited ${code}`))); });
    const base = `http://127.0.0.1:${port}`;
    assert.equal(await (await fetch(`${base}/healthz`)).text(), 'ok');
    const result = await (await fetch(`${base}/executions`, { method: 'POST', body: JSON.stringify({ input: {} }) })).json();
    assert.equal(result.status, 'SUCCEEDED'); assert.equal(requests[0].body.TableName, 'table');
    assert.match(requests[0].headers.authorization, /Credential=example-key\/\d{8}\/eu-west-2\/dynamodb\//);
  } finally { child.kill(); await new Promise(resolve => child.once('exit', resolve)); await close(backend); }
});
