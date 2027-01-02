import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { runMachine } from '../runtime/state-machine-runner.mjs';
import { analyzeMachine } from '../src/targets/phase3.mjs';

const resource = 'arn:aws:lambda:eu-west-2:222222222222:function:f';
const task = options => ({ Type: 'Task', Resource: resource, End: true, ...options });
const machine = (state, extra = {}) => ({ definition: { StartAt: 'T', States: { T: state }, ...extra }, tasks: { T: 'f' } });
function clock() {
  const timers = [];
  const sleep = (ms, signal) => new Promise(resolve => {
    const timer = { ms, signal, fire: resolve }; timers.push(timer);
    signal.addEventListener('abort', resolve, { once: true });
  });
  return { timers, sleep };
}

test('Task deadline is caught, cancels the invocation and prevents late transitions', async () => {
  const c = clock(); let signal, finish;
  const m = machine(task({ TimeoutSeconds: 2, HeartbeatSeconds: 1, Catch: [{ ErrorEquals: ['States.Timeout'], Next: 'Caught' }] }));
  m.definition.States.Caught = { Type: 'Pass', End: true };
  const run = runMachine(m, {}, { sleep: c.sleep, invoke: (w, input, options) => { signal = options.signal; return new Promise(resolve => { finish = resolve; }); } });
  assert.equal(c.timers[0].ms, 2000); c.timers[0].fire();
  const result = await run;
  assert.equal(result.status, 'SUCCEEDED'); assert.equal(result.output.Error, 'States.Timeout');
  assert.ok(signal.aborted); assert.ok(c.timers[0].signal.aborted);
  finish('late'); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(result.history, ['T', 'Caught']);
});

test('machine deadline stops nested work and cannot be caught by a Task', async () => {
  const c = clock(); let signal;
  const branch = { StartAt: 'T', States: { T: task({ Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Caught' }] }), Caught: { Type: 'Pass', End: true } } };
  const m = { definition: { TimeoutSeconds: 3, StartAt: 'P', States: { P: { Type: 'Parallel', Branches: [branch, branch], End: true } } }, tasks: {} };
  const signals = [];
  const run = runMachine(m, {}, { sleep: c.sleep, invoke: (w, input, options) => { signal = options.signal; signals.push(signal); return new Promise(() => {}); } });
  assert.equal(signals.length, 2); assert.equal(c.timers[0].ms, 3000); c.timers[0].fire();
  const result = await run;
  assert.equal(result.status, 'FAILED'); assert.equal(result.error, 'States.Timeout');
  assert.ok(signals.every(s => s.aborted)); assert.ok(c.timers[0].signal.aborted);
  assert.deepEqual(result.history, ['P', 'T', 'T']);
});

test('successful tasks and executions cancel deadlines and heartbeat creates no timer', async () => {
  const c = clock(), m = machine(task({ TimeoutSeconds: 5, HeartbeatSeconds: 1 }), { TimeoutSeconds: 10 });
  assert.deepEqual(analyzeMachine(m.definition).problems, []);
  const result = await runMachine(m, {}, { sleep: c.sleep, invoke: async () => 'done' });
  assert.equal(result.output, 'done'); assert.deepEqual(c.timers.map(t => t.ms), [10000, 5000]);
  assert.ok(c.timers.every(t => t.signal.aborted));
});

test('mapping rejects invalid time limits and heartbeat longer than task timeout', () => {
  for (const value of [0, -1, 1.5, '2', null]) {
    assert.match(analyzeMachine(machine(task({ TimeoutSeconds: value })).definition).problems.join(), /invalid TimeoutSeconds/);
    assert.match(analyzeMachine(machine(task({ HeartbeatSeconds: value })).definition).problems.join(), /invalid HeartbeatSeconds/);
    assert.match(analyzeMachine(machine(task({}), { TimeoutSeconds: value }).definition).problems.join(), /invalid TimeoutSeconds/);
  }
  assert.match(analyzeMachine(machine(task({ TimeoutSeconds: 2, HeartbeatSeconds: 2 })).definition).problems.join(), /HeartbeatSeconds must be less/);
});

test('a Task timeout can be retried with a fresh invocation and deadline', async () => {
  const c = clock(), signals = [];
  const m = machine(task({ TimeoutSeconds: 2, Retry: [{ ErrorEquals: ['States.Timeout'], IntervalSeconds: 1, MaxAttempts: 1 }] }));
  const run = runMachine(m, {}, { sleep: c.sleep, invoke: (w, input, { signal }) => { signals.push(signal); return signals.length === 1 ? new Promise(() => {}) : Promise.resolve('retried'); } });
  c.timers[0].fire();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(c.timers[1].ms, 1000); c.timers[1].fire();
  const result = await run;
  assert.equal(result.output, 'retried'); assert.equal(signals.length, 2); assert.ok(signals.every(s => s.aborted));
  assert.ok(c.timers[0].signal.aborted); assert.ok(c.timers[2].signal.aborted);
});

test('completed executions leave no real deadline timers keeping Node alive', () => {
  const code = `import { runMachine } from './runtime/state-machine-runner.mjs';
    const definition = { TimeoutSeconds: 60, StartAt: 'T', States: { T: { Type: 'Task', Resource: 'f', TimeoutSeconds: 30, End: true } } };
    await runMachine({ definition, tasks: {} }, {}, { invoke: async () => 'ok' });`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: new URL('..', import.meta.url), timeout: 2000, encoding: 'utf8' });
  assert.equal(result.error, undefined); assert.equal(result.status, 0, result.stderr);
});
