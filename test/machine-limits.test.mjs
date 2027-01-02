import test from 'node:test';
import assert from 'node:assert/strict';
import { runMachine } from '../runtime/state-machine-runner.mjs';
import { analyzeMachine } from '../src/targets/phase3.mjs';

const machine = state => ({ definition: { StartAt: 'A', States: { A: state } }, tasks: {} });
const bytes = n => 'é'.repeat(n / 2);

test('input and every result are limited to 256 KiB of JSON in UTF-8', async () => {
  const pass = machine({ Type: 'Pass', End: true });
  assert.equal((await runMachine(pass, bytes(262142))).status, 'SUCCEEDED');
  assert.equal((await runMachine(pass, bytes(262144))).error, 'States.DataLimitExceeded');
  const task = machine({ Type: 'Task', Resource: 'lambda', ResultPath: null, Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Caught' }], End: true });
  task.definition.States.Caught = { Type: 'Succeed' };
  const result = await runMachine(task, {}, { invoke: async () => bytes(262144) });
  assert.equal(result.error, 'States.DataLimitExceeded');
  assert.deepEqual(result.history, ['A']);
  const parameters = machine({ Type: 'Pass', Parameters: { value: bytes(262144) }, End: true });
  assert.equal((await runMachine(parameters, {})).error, 'States.DataLimitExceeded');
  const branch = { StartAt: 'A', States: { A: { Type: 'Pass', Result: bytes(140000), End: true } } };
  const parallel = machine({ Type: 'Parallel', Branches: [branch, branch], ResultPath: null, End: true });
  assert.equal((await runMachine(parallel, {})).error, 'States.DataLimitExceeded');
  const merged = machine({ Type: 'Pass', Result: bytes(140000), ResultPath: '$.result', End: true });
  assert.equal((await runMachine(merged, { input: bytes(140000) })).error, 'States.DataLimitExceeded');
});

test('history has an independent bounded number of entries', async () => {
  const loop = machine({ Type: 'Pass', Next: 'A' });
  const result = await runMachine(loop, {}, { maxTransitions: 20, maxHistory: 3 });
  assert.equal(result.error, 'States.Runtime');
  assert.match(result.cause, /history limit/);
  assert.deepEqual(result.history, ['A', 'A', 'A']);
});

test('nested state machines have a bounded depth in analysis and execution', async () => {
  let definition = { StartAt: 'A', States: { A: { Type: 'Pass', End: true } } };
  for (let i = 0; i < 33; i++) definition = { StartAt: 'A', States: { A: { Type: 'Parallel', Branches: [definition], End: true } } };
  assert.match(analyzeMachine(definition).problems.join('; '), /nesting exceeds 32/);
  const result = await runMachine({ definition, tasks: {} }, {});
  assert.equal(result.error, 'States.Runtime');
  assert.match(result.cause, /nesting exceeds 32/);
});

test('unsupported query language, activities, callbacks and service integrations have distinct reasons', () => {
  const cases = [
    [{ StartAt: 'A', QueryLanguage: 'JSONata', States: { A: { Type: 'Succeed' } } }, /JSONata query language/],
    [{ StartAt: 'A', States: { A: { Type: 'Succeed', QueryLanguage: 'JSONata' } } }, /JSONata query language on A/],
    [machine({ Type: 'Task', Resource: 'arn:aws:states:us-east-1:000000000000:activity:work', End: true }).definition, /activity task/],
    [machine({ Type: 'Task', Resource: 'arn:aws:states:::lambda:invoke.waitForTaskToken', End: true }).definition, /callback task.*waitForTaskToken/],
    [machine({ Type: 'Task', Resource: 'arn:aws:states:::sns:publish.waitForTaskToken', End: true }).definition, /callback task.*waitForTaskToken/],
  ];
  for (const [definition, reason] of cases) assert.match(analyzeMachine(definition).problems.join('; '), reason);
});
