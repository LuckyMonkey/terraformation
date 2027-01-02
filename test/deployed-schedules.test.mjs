import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { startMachines } from '../src/local-machines.mjs';
import { startSchedule } from '../runtime/schedule-service.mjs';

const att = name => ({ 'Fn::GetAtt': [name, 'Arn'] });
const close = server => new Promise(resolve => server.close(resolve));

test('plan schedules mapped targets and reports patterns and conditional targets', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-schedule-plan-'));
  try {
    const input = path.join(dir, 'input'); await fs.cp('fixtures/local', input, { recursive: true });
    const file = path.join(input, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    stack.Conditions = { Off: { 'Fn::Equals': [1, 2] } };
    const machine = { Type: 'AWS::StepFunctions::StateMachine', Properties: { Definition: { StartAt: 'A', States: { A: { Type: 'Succeed' } } } } };
    stack.Resources.Machine = machine; stack.Resources.Off = { ...machine, Condition: 'Off' };
    stack.Resources.Timed = { Type: 'AWS::Events::Rule', Properties: { ScheduleExpression: 'rate(1 minute)', Targets: [{ Id: 'machine', Arn: att('Machine'), InputPath: '$.detail' }, { Id: 'lambda', Arn: att('Function') }, { Id: 'off', Arn: att('Off') }, { 'Fn::If': ['Off', { Id: 'conditional', Arn: att('Machine') }, { Ref: 'AWS::NoValue' }] }] } };
    stack.Resources.Pattern = { Type: 'AWS::Events::Rule', Properties: { EventPattern: { source: ['x'] }, Targets: [{ Id: 'm', Arn: att('Machine') }] } };
    stack.Resources.Once = { Type: 'AWS::Scheduler::Schedule', Properties: { ScheduleExpression: 'at(2099-01-01T00:00:00)', Target: { Arn: att('Machine'), Input: '{"x":1}' } } };
    await fs.writeFile(file, JSON.stringify(stack));
    execFileSync(process.execPath, ['src/cli.mjs', 'plan', input, '--out', dir, '--deployment', 'out']);
    const root = path.join(dir, 'out'), report = await fs.readFile(path.join(root, 'REPORT.md'), 'utf8');
    assert.match(report, /\| Timed \|[^\n]*mapped[^\n]*target off switched off by its condition/);
    assert.match(report, /\| Timed \|[^\n]*target 4 switched off by its condition/);
    assert.match(report, /\| Pattern \|[^\n]*not-mapped[^\n]*event pattern/);
    assert.match(report, /\| Machine \|[^\n]*EventBridge rule Local\/Timed starts it in deployment[^\n]*schedule Local\/Once starts it in deployment|\| Machine \|[^\n]*schedule Local\/Once starts it in deployment[^\n]*EventBridge rule Local\/Timed starts it in deployment/);
    const files = (await fs.readdir(path.join(root, 'workloads'))).filter(f => f.startsWith('schedule-') && f.endsWith('.deploy.json'));
    assert.equal(files.length, 3);
    const containers = await Promise.all(files.map(async f => JSON.parse(await fs.readFile(path.join(root, 'workloads', f))).spec.template.spec.containers[0]));
    const entries = containers.map(c => Object.fromEntries(c.env.map(e => [e.name, e.value ?? e.valueFrom])));
    const machines = entries.filter(e => JSON.parse(e.TFM_SCHEDULE_JSON).target.kind === 'machine');
    assert.equal(machines.length, 2);
    for (const e of machines) { assert.match(e.TFM_TARGET_URL, /^http:\/\/sfn-/); assert.match(e.AWS_ACCESS_KEY_ID.secretKeyRef.name, /^sfn-.*-auth$/); assert.equal(e.AWS_SECRET_ACCESS_KEY.secretKeyRef.name, e.AWS_ACCESS_KEY_ID.secretKeyRef.name); }
    const lambda = entries.find(e => JSON.parse(e.TFM_SCHEDULE_JSON).target.kind === 'lambda');
    assert.match(lambda.TFM_TARGET_URL, /\/invoke$/); assert.equal(lambda.AWS_ACCESS_KEY_ID, undefined);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('deployed rules apply each input form and sign machine starts', async () => {
  const arn = 'arn:aws:states:us-east-1:111111111111:stateMachine:test', seen = [];
  const machine = { arn, type: 'EXPRESS', tasks: { T: 'function' }, definition: { StartAt: 'T', States: { T: { Type: 'Task', Resource: 'function', End: true } } } };
  const service = await startMachines([machine], async (_, input) => { seen.push(input); return input; });
  try {
    const event = { detail: { n: 7 }, time: '2026-01-01T00:00:00Z' };
    for (const [input, expected] of [[{ Input: '{"constant":1}' }, { constant: 1 }], [{ InputPath: '$.detail' }, { n: 7 }], [{ InputTransformer: { InputPathsMap: { n: '$.detail.n' }, InputTemplate: '{"value":<n>}' } }, { value: 7 }], [{}, event]]) {
      let rule;
      startSchedule({ type: 'AWS::Events::Rule', name: 'S/R', title: 'R', arn: 'arn:rule', account: '111111111111', target: { kind: 'machine', arn }, properties: { ScheduleExpression: 'rate(1 minute)', Targets: [{ Arn: arn, ...input }] } }, { endpoint: service.url, region: 'us-east-1', credentials: { accessKeyId: 'test-key', secretAccessKey: 'test-secret' }, clocks: rules => { [rule] = rules; return () => {}; } });
      await rule.targets[0].send(rule.targets[0].payload(event, Date.now()));
      for (let i = 0; i < 100 && seen.length === 0; i++) await new Promise(resolve => setTimeout(resolve, 5));
      assert.deepEqual(seen.shift(), expected);
    }
    let rule;
    startSchedule({ type: 'AWS::Events::Rule', name: 'S/R', title: 'R', arn: 'arn:rule', target: { kind: 'machine', arn }, properties: { ScheduleExpression: 'rate(1 minute)', Targets: [{ Arn: arn }] } }, { endpoint: service.url, region: 'us-east-1', credentials: { accessKeyId: 'wrong', secretAccessKey: 'wrong' }, clocks: rules => { [rule] = rules; return () => {}; } });
    await assert.rejects(rule.targets[0].send({}), /HTTP 403/);
  } finally { service.stop(); await close(service.server); }
});

test('a deployed one-time schedule fires on the clock and delivers scheduler context', async () => {
  let receive;
  const received = new Promise(resolve => { receive = resolve; });
  const server = http.createServer(async (req, res) => { let body = ''; for await (const chunk of req) body += chunk; receive(JSON.parse(body)); res.end('{}'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const when = new Date(Date.now() + 2000).toISOString().slice(0, 19), arn = 'arn:aws:scheduler:us-east-1:111111111111:schedule/default/once';
  const stop = startSchedule({ type: 'AWS::Scheduler::Schedule', name: 'S/Once', title: 'once', arn, account: '111111111111', target: { kind: 'lambda', arn: 'lambda' }, properties: { ScheduleExpression: `at(${when})`, Target: { Arn: 'lambda', Input: '{"at":"<aws.scheduler.scheduled-time>","arn":"<aws.scheduler.schedule-arn>"}' } } }, { endpoint: `http://127.0.0.1:${server.address().port}/invoke`, region: 'us-east-1' });
  try {
    const timeout = AbortSignal.timeout(5000);
    const value = await Promise.race([received, new Promise((_, reject) => timeout.addEventListener('abort', () => reject(Error('schedule did not fire')), { once: true }))]);
    assert.deepEqual(value, { at: `${when}Z`, arn });
  } finally { stop(); await close(server); }
});
