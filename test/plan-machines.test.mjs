import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createHash, createHmac } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';

async function call(url, op, input, { region = 'us-east-1', key: id = 'test-key', secret = 'test-secret' } = {}) {
  const body = JSON.stringify(input), stamp = new Date().toISOString().replace(/[:-]|\.\d{3}/g, ''), day = stamp.slice(0,8), host = new URL(url).host;
  const hash = x => createHash('sha256').update(x).digest('hex'), mac = (k,x) => createHmac('sha256',k).update(x).digest();
  const headers = { host, 'content-type':'application/x-amz-json-1.0', 'x-amz-date':stamp, 'x-amz-target':`AWSStepFunctions.${op}` }, names = Object.keys(headers).sort();
  const request = ['POST','/','',names.map(k=>`${k}:${headers[k]}\n`).join(''),names.join(';'),hash(body)].join('\n'), scope = `${day}/${region}/states/aws4_request`;
  const key = mac(mac(mac(mac(`AWS4${secret}`,day),region),'states'),'aws4_request');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${id}/${scope}, SignedHeaders=${names.join(';')}, Signature=${mac(key,`AWS4-HMAC-SHA256\n${stamp}\n${scope}\n${hash(request)}`).toString('hex')}`;
  const response = await fetch(url,{method:'POST',headers,body}); return { status: response.status, body: await response.json() };
}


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
    stack.Resources.Function.Properties.Environment = { Variables: { MACHINE: { Ref: 'One' }, OTHER: { Ref: 'Two' } } };
    stack.Resources.Explicit = structuredClone(stack.Resources.Function);
    stack.Resources.Explicit.Properties.Environment.Variables.AWS_ENDPOINT_URL_SFN = 'http://custom:8080';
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
      assert.equal(JSON.parse(env.TFM_MACHINES_JSON).machines.length, 2);
      assert.ok(machines.some(m => m.arn === env.TFM_MACHINE_ARN));
      assert.ok(machines.some(m => m.logicalId === JSON.parse(env.TFM_MACHINES_JSON).machines[0].logicalId));
      assert.equal(JSON.parse(await read('one', `workloads/${name}.svc.json`)).spec.ports[0].port, 8080);
    }
    const lambdaFile = (await fs.readdir(path.join(dir, 'one', 'workloads'))).find(f => f.endsWith('.deploy.json') && !f.startsWith('sfn-') && !f.startsWith('explicit'));
    const lambda = JSON.parse(await read('one', `workloads/${lambdaFile}`)).spec.template.spec.containers[0];
    const lambdaEnv = Object.fromEntries(lambda.env.map(e => [e.name, e.value ?? e.valueFrom]));
    assert.equal(lambdaEnv.AWS_ENDPOINT_URL_SFN, `http://${names[0]}:8080`);
    assert.equal(lambdaEnv.AWS_REGION, 'us-east-1');
    assert.equal(lambdaEnv.AWS_ACCESS_KEY_ID.secretKeyRef.name, `${names[0]}-auth`);
    const explicitFiles = await fs.readdir(path.join(dir, 'one', 'workloads'));
    const explicitFile = explicitFiles.find(f => f.startsWith('explicit') && f.endsWith('.deploy.json'));
    const explicit = JSON.parse(await read('one', `workloads/${explicitFile}`)).spec.template.spec.containers[0];
    assert.equal(explicit.env.find(e => e.name === 'AWS_ENDPOINT_URL_SFN').value, 'http://custom:8080');
    const report = await read('one', 'REPORT.md');
    assert.match(report, /\| One \|[^\n]*functions[^\n]*Step Functions SDK[^\n]*EventBridge rule Local\/Rule starts it in deployment/);
    assert.match(report, /\| Bad \|[^\n]*not-mapped/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('runner uses its JSON description, health endpoint, task endpoint and supplied credentials', async () => {
  const requests = [];
  const backend = http.createServer(async (req, res) => { let body = ''; for await (const c of req) body += c; requests.push({ headers: req.headers, body: JSON.parse(body) }); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); });
  await listen(backend);
  const portServer = http.createServer(); await listen(portServer); const port = portServer.address().port; await close(portServer);
  const arn = 'arn:aws:states:eu-west-2:111111111111:stateMachine:test';
  const machine = { name: 'test', arn, type: 'EXPRESS', definition: { StartAt: 'Put', States: { Put: { Type: 'Task', Resource: 'arn:aws:states:::dynamodb:putItem', Parameters: { TableName: 'table', Item: { pk: { S: 'x' } } }, End: true } } }, tasks: { Put: { operation: 'putItem', table: 'table' } } };
  const child = spawn(process.execPath, ['runtime/state-machine-runner.mjs'], { env: { ...process.env, PORT: String(port), TFM_MACHINES: '/missing', TFM_MACHINES_JSON: JSON.stringify({ machines: [machine] }), AWS_ENDPOINT_URL_DYNAMODB: `http://127.0.0.1:${backend.address().port}`, AWS_REGION: 'eu-west-2', AWS_ACCESS_KEY_ID: 'example-key', AWS_SECRET_ACCESS_KEY: 'example-secret' }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', code => reject(Error(`runner exited ${code}`))); });
    const base = `http://127.0.0.1:${port}`;
    assert.equal(await (await fetch(`${base}/healthz`)).text(), 'ok');
    const result = await call(base, 'StartSyncExecution', { stateMachineArn: arn, input: '{}' }, { region: 'eu-west-2', key: 'example-key', secret: 'example-secret' });
    assert.equal(result.body.status, 'SUCCEEDED'); assert.equal(requests[0].body.TableName, 'table');
    assert.match(requests[0].headers.authorization, /Credential=example-key\/\d{8}\/eu-west-2\/dynamodb\//);
  } finally { child.kill(); await new Promise(resolve => child.once('exit', resolve)); await close(backend); }
});


test('deployed runner accepts signed Step Functions calls and rejects bad credentials', async () => {
  const arn = 'arn:aws:states:us-east-1:111111111111:stateMachine:one';
  const express = arn.replace(':one', ':two');
  const machines = [
    { name: 'one', arn, definition: { StartAt: 'Wait', States: { Wait: { Type: 'Wait', Seconds: 1, Next: 'End' }, End: { Type: 'Succeed' } } }, tasks: {} },
    { name: 'two', arn: express, type: 'EXPRESS', definition: { StartAt: 'End', States: { End: { Type: 'Pass', Result: { selected: 'two' }, End: true } } }, tasks: {} }
  ];
  const child = spawn(process.execPath, ['runtime/state-machine-runner.mjs'], { env: { ...process.env, PORT: '0', TFM_MACHINES_JSON: JSON.stringify({ machines }), TFM_MACHINE_ARN: express, AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: 'test-key', AWS_SECRET_ACCESS_KEY: 'test-secret', TFM_MACHINE_SHUTDOWN_MS: '100' }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const line = await new Promise((resolve, reject) => { child.stdout.once('data', data => resolve(String(data))); child.once('exit', code => reject(Error(`runner exited ${code}`))); });
    const port = Number(/listening on (\d+)/.exec(line)?.[1]);
    const url = `http://127.0.0.1:${port}`;
    assert.equal((await fetch(`${url}/executions`, { method: 'POST', body: '{"input":{}}' })).status, 403);   // no way in without a signature
    const start = await call(url, 'StartExecution', { stateMachineArn: arn, name: 'same', input: '{}' });
    assert.equal(start.status, 200);
    assert.equal((await call(url, 'StartExecution', { stateMachineArn: arn, name: 'same', input: '{}' })).body.executionArn, start.body.executionArn);
    assert.equal((await call(url, 'StartExecution', { stateMachineArn: arn, name: 'same', input: '{"x":1}' })).body.__type, 'ExecutionAlreadyExists');
    assert.equal((await call(url, 'DescribeExecution', { executionArn: start.body.executionArn })).body.status, 'RUNNING');
    assert.equal((await call(url, 'StopExecution', { executionArn: start.body.executionArn })).status, 200);
    assert.equal((await call(url, 'DescribeExecution', { executionArn: start.body.executionArn })).body.status, 'ABORTED');
    // As on AWS: a name is only answered again while its execution runs.
    assert.equal((await call(url, 'StartExecution', { stateMachineArn: arn, name: 'same', input: '{}' })).body.__type, 'ExecutionAlreadyExists');
    assert.equal((await call(url, 'StartSyncExecution', { stateMachineArn: express, input: '{}' })).body.status, 'SUCCEEDED');
    assert.equal((await call(url, 'Unsupported', {})).body.__type, 'UnknownOperationException');
    assert.equal((await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-amz-json-1.0', 'x-amz-target': 'AWSStepFunctions.StartExecution' }, body: '{}' })).status, 403);
  } finally { child.kill(); await new Promise(resolve => child.once('exit', resolve)); }
});

test('execution storage is bounded and drain waits only for the grace period', async () => {
  const { startMachines } = await import('../src/local-machines.mjs');
  const arn = 'arn:aws:states:us-east-1:111111111111:stateMachine:limit';
  const machine = { arn, definition: { StartAt: 'Wait', States: { Wait: { Type: 'Wait', Seconds: 5, End: true } } }, tasks: {} };
  const service = await startMachines([machine], () => {}, null, null, null, { maxExecutions: 1 });
  try {
    const first = await call(service.url, 'StartExecution', { stateMachineArn: arn, name: 'first' });
    assert.equal((await call(service.url, 'StartExecution', { stateMachineArn: arn, name: 'second' })).body.__type, 'ExecutionLimitExceeded');
    await call(service.url, 'StopExecution', { executionArn: first.body.executionArn });
    const second = await call(service.url, 'StartExecution', { stateMachineArn: arn, name: 'second' });
    assert.equal(second.status, 200);
    assert.equal((await call(service.url, 'DescribeExecution', { executionArn: first.body.executionArn })).body.__type, 'ExecutionDoesNotExist');
    const before = Date.now(); await service.drain(40);
    assert.ok(Date.now() - before < 1000);
    assert.equal((await call(service.url, 'DescribeExecution', { executionArn: second.body.executionArn })).body.status, 'ABORTED');
  } finally { service.stop(); await close(service.server); }
});

test('stopping an execution cancels its pending task and prevents later tasks', async () => {
  const { startMachines } = await import('../src/local-machines.mjs');
  const arn = 'arn:aws:states:us-east-1:111111111111:stateMachine:stop';
  const machine = { arn, tasks: { First: 'first', Second: 'second' }, definition: { StartAt: 'First', States: { First: { Type: 'Task', Resource: 'function', Next: 'Second' }, Second: { Type: 'Task', Resource: 'function', End: true } } } };
  let entered, release; const started = new Promise(resolve => { entered = resolve; });
  const calls = [];
  const service = await startMachines([machine], async workload => { calls.push(workload); entered(); await new Promise(resolve => { release = resolve; }); return {}; });
  try {
    const execution = await call(service.url, 'StartExecution', { stateMachineArn: arn });
    await started;
    await call(service.url, 'StopExecution', { executionArn: execution.body.executionArn });
    release();
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.deepEqual(calls, ['first']);
    assert.equal((await call(service.url, 'DescribeExecution', { executionArn: execution.body.executionArn })).body.status, 'ABORTED');
  } finally { service.stop(); await close(service.server); }
});
