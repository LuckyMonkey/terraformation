import test from 'node:test';
import assert from 'node:assert/strict';
import { runMachine } from '../runtime/state-machine-runner.mjs';
import { analyzeMachine } from '../src/targets/phase3.mjs';

const task = { StartAt: 'T', States: { T: { Type: 'Task', Resource: 'arn:aws:lambda:eu-west-2:222222222222:function:f', End: true } } };
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const turn = () => new Promise(resolve => setImmediate(resolve));

test('Parallel starts branches together and preserves branch order', async () => {
  const calls = [], definition = { StartAt: 'P', States: { P: { Type: 'Parallel', Branches: [task, task, task], End: true } } };
  const tasks = Object.fromEntries(Object.keys(analyzeMachine(definition).tasks).map((k, i) => [k, i]));
  const run = runMachine({ definition, tasks }, { n: 1 }, { invoke: (id, input) => { const d = deferred(); calls.push({ id, input, ...d }); return d.promise; } });
  assert.equal(calls.length, 3); assert.deepEqual(calls.map(c => c.input), [{ n: 1 }, { n: 1 }, { n: 1 }]);
  calls[2].resolve('third'); calls[0].resolve('first'); calls[1].resolve('second');
  assert.deepEqual((await run).output, ['first', 'second', 'third']);
});

test('Map limits concurrency, preserves order, and selects items using both selector forms', async () => {
  for (const field of ['ItemSelector', 'Parameters']) {
    const calls = [], definition = { StartAt: 'M', States: { M: { Type: 'Map', ItemsPath: '$.items', [field]: { 'index.$': '$$.Map.Item.Index', 'value.$': '$$.Map.Item.Value', 'extra.$': '$.extra' }, MaxConcurrency: 2, Iterator: task, End: true } } };
    assert.deepEqual(analyzeMachine(definition).problems, []);
    const run = runMachine({ definition, tasks: { 'M/ItemProcessor/T': 'w' } }, { items: ['a', 'b', 'c'], extra: 9 }, { invoke: (w, input) => { const d = deferred(); calls.push({ input, ...d }); return d.promise; } });
    assert.equal(calls.length, 2); calls[1].resolve('B'); await turn(); assert.equal(calls.length, 3);
    calls[2].resolve('C'); calls[0].resolve('A');
    assert.deepEqual((await run).output, ['A', 'B', 'C']);
    assert.deepEqual(calls.map(c => c.input), [{ index: 0, value: 'a', extra: 9 }, { index: 1, value: 'b', extra: 9 }, { index: 2, value: 'c', extra: 9 }]);
  }
});

test('Parallel and Map stop siblings on failure and Retry and Catch apply to the whole state', async () => {
  for (const type of ['Parallel', 'Map']) {
    const slow = deferred(), calls = [], branch = { StartAt: 'T', States: { T: { ...task.States.T, Next: 'After', End: undefined }, After: { Type: 'Pass', End: true } } };
    const state = type === 'Parallel' ? { Type: type, Branches: [branch, branch] } : { Type: type, ItemProcessor: branch };
    Object.assign(state, { Retry: [{ ErrorEquals: ['Oops'], MaxAttempts: 1, IntervalSeconds: 0 }], Catch: [{ ErrorEquals: ['Oops'], ResultPath: '$.error', Next: 'Caught' }], End: true });
    const definition = { StartAt: 'A', States: { A: state, Caught: { Type: 'Pass', End: true } } };
    const run = runMachine({ definition, tasks: {} }, [0, 1], { sleep: async () => {}, invoke: (w, input, { signal }) => { calls.push(signal); return calls.length % 2 ? slow.promise : Promise.reject(Object.assign(new Error('bad'), { name: 'Oops' })); } });
    const result = await run;
    assert.equal(calls.length, 4); assert.ok(calls.every(s => s.aborted));
    assert.equal(result.status, 'SUCCEEDED'); assert.equal(result.output.error.Error, 'Oops');
    slow.resolve('late'); await turn(); assert.ok(!result.history.includes('After'));
  }
});

test('Map and Parallel can nest in each other with independent task names', async () => {
  const innerMap = { StartAt: 'M', States: { M: { Type: 'Map', ItemProcessor: task, End: true } } };
  const innerParallel = { StartAt: 'P', States: { P: { Type: 'Parallel', Branches: [task, task], End: true } } };
  for (const definition of [
    { StartAt: 'P', States: { P: { Type: 'Parallel', Branches: [innerMap, innerMap], End: true } } },
    { StartAt: 'M', States: { M: { Type: 'Map', ItemProcessor: innerParallel, End: true } } },
  ]) {
    const analysis = analyzeMachine(definition); assert.deepEqual(analysis.problems, []);
    const tasks = Object.fromEntries(Object.keys(analysis.tasks).map(k => [k, k]));
    const result = await runMachine({ definition, tasks }, [1, 2], { invoke: async (w, input) => [w, input] });
    assert.equal(result.status, 'SUCCEEDED'); assert.equal(result.output.length, 2);
    assert.equal(new Set(Object.keys(tasks)).size, 2);
  }
  assert.match(analyzeMachine({ StartAt: 'M', States: { M: { Type: 'Map', ItemProcessor: { ProcessorConfig: { Mode: 'DISTRIBUTED' }, ...task }, End: true } } }).problems[0], /distributed Map/);
});

test('Map uses at most 40 workers for zero or larger concurrency and handles an empty array', async () => {
  for (const concurrency of [0, 50]) {
    const gates = [], definition = { StartAt: 'M', States: { M: { Type: 'Map', MaxConcurrency: concurrency, ItemProcessor: task, End: true } } };
    const machine = { definition, tasks: {} };
    assert.deepEqual((await runMachine(machine, [], {})).output, []);
    const run = runMachine(machine, Array.from({ length: 41 }, (_, i) => i), { invoke: () => { const d = deferred(); gates.push(d); return d.promise; } });
    assert.equal(gates.length, 40);
    gates[0].resolve(0); await turn(); assert.equal(gates.length, 41);
    gates.slice(1).forEach((gate, i) => gate.resolve(i + 1));
    assert.deepEqual((await run).output, Array.from({ length: 41 }, (_, i) => i));
  }
});
