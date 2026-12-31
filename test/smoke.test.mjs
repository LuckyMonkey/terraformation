import test from 'node:test';
import assert from 'node:assert/strict';
import { readAssembly } from '../src/assembly.mjs';
import { Resolver } from '../src/resolve.mjs';
import { mapFridge } from '../src/targets/fridge.mjs';
import { buildGraph } from '../src/graph.mjs';
import { writePlan } from '../src/write.mjs';
import { DNS_LABEL } from '../src/targets/fridge.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

test('prod assembly has 279 resources and a deterministic phase 1 plan', async () => {
  const assembly = await readAssembly('fixtures/task-board/prod');
  const plan = mapFridge(assembly);
  assert.equal(assembly.stacks.length, 13);
  assert.equal(plan.rows.length, 279);
  assert.equal(new Set(plan.rows.map(r => `${r.stack}/${r.logicalId}`)).size, 279);
  assert.ok(plan.rows.some(r => r.type === 'AWS::RDS::DBInstance' && r.outcome === 'mapped'));
  assert.ok(plan.rows.some(r => r.type === 'AWS::Lambda::Function' && r.outcome === 'mapped'));
  assert.ok(plan.rows.some(r => r.type === 'AWS::Cognito::UserPool' && r.outcome === 'mapped'));
  assert.ok(plan.rows.some(r => r.type === 'AWS::StepFunctions::StateMachine' && r.detail.includes('phase 3')));
  assert.ok(plan.rows.some(r => r.type === 'AWS::BedrockAgentCore::Gateway' && r.outcome === 'not-mapped'));
  assert.ok(plan.rows.some(r => r.type === 'AWS::ApiGatewayV2::Api' && r.detail.includes('phase 2')));
});

test('resolver handles intrinsic functions and reports context', async () => {
  const assembly = await readAssembly('fixtures/task-board/prod'); const stack = assembly.stacks[0]; const resolver = new Resolver(assembly);
  const ctx = resolver.ctx(stack, 'Example', 'Resources.Example.Properties.Value');
  assert.equal(resolver.resolve({ 'Fn::Join': ['-', ['a', { 'Fn::Select': [1, ['b', 'c']] }]] }, ctx), 'a-c');
  assert.equal(resolver.resolve({ 'Fn::Split': [',', 'a,b'] }, ctx).length, 2);
  assert.equal(resolver.resolve({ 'Fn::Base64': 'hello' }, ctx), 'aGVsbG8=');
  assert.match(resolver.resolve({ Ref: 'AWS::Region' }, ctx), /^[a-z-]+-\d$/);
  assert.throws(() => resolver.resolve({ Ref: 'Missing' }, ctx), /task-board-prod-NetworkStack\/Example at Resources\.Example\.Properties\.Value/);
});

test('resolver handles conditions, substitution, pseudo values, and cross-stack exports', () => {
  const assembly = { stacks: [
    { name: 'Base', environment: 'aws://123456789012/eu-west-1', template: { Resources: { Bucket: { Type: 'AWS::S3::Bucket' } }, Outputs: { BucketName: { Value: { Ref: 'Bucket' }, Export: { Name: 'SharedBucket' } } } } },
    { name: 'App', environment: 'aws://123456789012/eu-west-1', template: { Parameters: { Mode: { Default: 'prod' } }, Conditions: { IsProd: { 'Fn::Equals': [{ Ref: 'Mode' }, 'prod'] } }, Resources: { Thing: { Type: 'Custom::Thing', Properties: { Value: { 'Fn::If': ['IsProd', { 'Fn::Sub': ['${Prefix}-${AWS::Region}', { Prefix: 'ok' }] }, 'no'] }, Imported: { 'Fn::ImportValue': 'SharedBucket' } } } } } }
  ] };
  const resolver = new Resolver(assembly); const ctx = resolver.ctx(assembly.stacks[1], 'Thing', 'Resources.Thing.Properties');
  assert.equal(resolver.resolve(assembly.stacks[1].template.Resources.Thing.Properties.Value, ctx), 'ok-eu-west-1');
  assert.equal(resolver.resolve(assembly.stacks[1].template.Resources.Thing.Properties.Imported, ctx), '${tfm:Base/Bucket}');
  assert.deepEqual(resolver.resolve({ 'Fn::GetAZs': 'eu-west-1' }, ctx), ['eu-west-1a', 'eu-west-1b', 'eu-west-1c']);
  const graph = buildGraph(assembly); assert.ok(graph.edges.some(e => e.kind === 'ImportValue'));
});

async function filesIn(directory) {
  const result = [];
  async function visit(current) {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await visit(full); else result.push(path.relative(directory, full));
    }
  }
  await visit(directory); return result.sort();
}
async function snapshot(directory) {
  const result = new Map();
  for (const file of await filesIn(directory)) result.set(file, await fs.readFile(path.join(directory, file), 'utf8'));
  return result;
}

test('both fixtures match their goldens and remain deterministic', async () => {
  for (const deployment of ['dev', 'prod']) {
    const assembly = await readAssembly(`fixtures/task-board/${deployment}`); const plan = mapFridge(assembly);
    const first = await fs.mkdtemp(path.join(os.tmpdir(), 'terraformation-')); const second = await fs.mkdtemp(path.join(os.tmpdir(), 'terraformation-'));
    await writePlan(plan, first, deployment, { environment: deployment }); await writePlan(plan, second, deployment, { environment: deployment });
    assert.deepEqual(await snapshot(path.join(first, deployment)), await snapshot(path.join(second, deployment)));
    assert.deepEqual(await snapshot(path.join(first, deployment)), await snapshot(`test/golden/${deployment}`));
  }
});

test('generated names are DNS-1123 labels and unique', async () => {
  const plan = mapFridge(await readAssembly('fixtures/task-board/prod'));
  assert.equal(new Set(plan.workloads.map(w => w.name)).size, plan.workloads.length);
  for (const workload of plan.workloads) assert.ok(workload.name.length <= 63 && DNS_LABEL.test(workload.name), workload.name);
});

test('output has no unresolved CloudFormation values and RDS uses a generated Secret', async () => {
  const assembly = await readAssembly('fixtures/task-board/prod'); const plan = mapFridge(assembly); const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'terraformation-'));
  await writePlan(plan, dir, 'prod', { environment: 'prod' });
  for (const file of await filesIn(path.join(dir, 'prod'))) {
    const text = await fs.readFile(path.join(dir, 'prod', file), 'utf8');
    assert.doesNotMatch(text, /undefined|\[object Object\]|Fn::|\bRef\b|image"\s*:\s*null/);
  }
  const rds = plan.workloads.find(w => w.kind === 'postgres'); assert.ok(rds); assert.ok(rds.volumes.length); assert.ok(rds.passwordSecret);
  const deployment = JSON.parse(await fs.readFile(path.join(dir, 'prod/workloads', `${rds.name}.deploy.json`)));
  const password = deployment.spec.template.spec.containers[0].env.find(e => e.name === 'POSTGRES_PASSWORD');
  assert.deepEqual(password.valueFrom.secretKeyRef, { name: rds.passwordSecret, key: 'password' });
  assert.doesNotMatch(await fs.readFile(path.join(dir, 'prod/main.tf'), 'utf8'), /POSTGRES_PASSWORD|password/);
});

test('lambda runner invokes a fixture handler over HTTP', async () => {
  const port = 0; const child = spawn(process.execPath, ['runtime/lambda-runner.mjs'], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), TFM_TASK_ROOT: path.resolve('fixtures/lambda-runner'), TFM_HANDLER: 'index.handler' }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const actualPort = await new Promise((resolve, reject) => { let output = ''; const timer = setTimeout(() => reject(new Error('runner did not start')), 3000); child.on('error', reject); child.once('exit', code => reject(new Error(`runner exited ${code}`))); child.stdout.on('data', chunk => { output += chunk; const match = output.match(/listening on (\d+)/); if (match) { clearTimeout(timer); resolve(Number(match[1])); } }); });
    const response = await fetch(`http://127.0.0.1:${actualPort}/invoke`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hello: 'world' }) });
    assert.equal(response.status, 200); assert.deepEqual(await response.json(), { echoed: { hello: 'world' }, functionName: 'terraformation-lambda' });
  } finally { child.kill('SIGTERM'); }
});

