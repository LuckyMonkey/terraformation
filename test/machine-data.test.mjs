import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeMachine } from '../src/targets/phase3.mjs';
import { runMachine } from '../runtime/state-machine-runner.mjs';

const lambda = 'arn:aws:lambda:eu-west-1:000000000000:function:f';
test('paths, context and result selectors work together across Task, Parallel and Map', async () => {
  const branch = { StartAt: 'T', States: { T: { Type: 'Task', Resource: lambda, Parameters: { 'selected.$': "$['odd name'][0]", 'state.$': '$$.State.Name' }, ResultSelector: { 'answer.$': '$.values[0]', 'id.$': '$$.Execution.Id' }, End: true } } };
  const definition = { StartAt: 'P', States: {
    P: { Type: 'Parallel', Branches: [branch], ResultSelector: { 'item.$': '$[0].answer', 'execution.$': '$$.Execution.Input' }, ResultPath: "$['parallel result']", Next: 'M' },
    M: { Type: 'Map', ItemsPath: '$.items', ItemSelector: { 'value.$': "$$.Map.Item.Value['x y'][0]", 'index.$': '$$.Map.Item.Index', 'context.$': '$$', 'intrinsic.$': "States.Array($$.Map.Item.Value['x y'][0], $$.StateMachine.Id)" }, ItemProcessor: { StartAt: 'Inside', States: { Inside: { Type: 'Pass', End: true } } }, ResultSelector: { 'first.$': '$[0]', 'name.$': '$$.State.Name' }, ResultPath: '$.items[0]', End: true }
  } };
  assert.deepEqual(analyzeMachine(definition).problems, []);
  const input = { 'odd name': [7], items: [{ 'x y': [42] }] };
  const result = await runMachine({ definition, arn: 'machine-arn', tasks: { 'P/Branches/0/T': 'f' } }, input, { execution: { id: 'execution-id', name: 'run', startTime: '2027-01-01T00:00:00.000Z' }, invoke: async (_, payload) => ({ values: [payload.selected + 1] }) });
  assert.equal(result.status, 'SUCCEEDED', JSON.stringify(result));
  assert.deepEqual(result.output['parallel result'], { item: 8, execution: input });
  const first = result.output.items[0].first;
  assert.deepEqual([first.value, first.index, first.intrinsic], [42, 0, [42, 'machine-arn']]);
  assert.deepEqual(first.context.Execution, { Id: 'execution-id', Input: input, StartTime: '2027-01-01T00:00:00.000Z', Name: 'run' });
  assert.equal(first.context.State.Name, 'M'); assert.equal(first.context.Map.Item.Value['x y'][0], 42);
  assert.equal(result.output.items[0].name, 'M');
});

test('mapper names unsupported paths in all path fields and selectors', () => {
  for (const bad of ['$.items[*]', '$.items[0:2]', '$.items[?(@.x)]', '$..x', '$.items[0,1]']) {
    const definition = { StartAt: 'T', States: { T: { Type: 'Task', Resource: lambda, InputPath: bad, ResultSelector: { 'x.$': bad }, End: true } } };
    assert.deepEqual(analyzeMachine(definition).problems, [`path ${bad} in T`]);
  }
  const definition = { StartAt: 'P', States: { P: { Type: 'Pass', ResultPath: '$$.Execution.Input', End: true } } };
  assert.deepEqual(analyzeMachine(definition).problems, ['path $$.Execution.Input in P']);
});
