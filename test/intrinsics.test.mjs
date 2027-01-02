import test from 'node:test';
import assert from 'node:assert/strict';
import { intrinsic } from '../runtime/intrinsics.mjs';
import { runMachine } from '../runtime/state-machine-runner.mjs';
import { analyzeMachine } from '../src/targets/phase3.mjs';

// Examples and constraints: https://docs.aws.amazon.com/step-functions/latest/dg/intrinsic-functions.html
// and https://states-language.net/spec.html#appendix-b-list-of-jsonpath-intrinsic-functions
const input = { name: 'Foo', someJson: { random: 'abcdefg' }, escaped: '{"foo":"bar"}', inputArray: [1,2,3,4,5,6,7,8,9], lookingFor: 5, index: 5, data: 'Data to encode', base64: 'RGF0YSB0byBlbmNvZGU=', json1: { a: { a1: 1 }, b: 2 }, json2: { a: { a3: 1 }, c: 3 }, text: 'This.is+a,test=string', splitter: '.+,=' };
const cases = {
  Format: [["'Your name is {}, year {}', $.name, 2020", 'Your name is Foo, year 2020'], ["'Hello {}', 'world'", 'Hello world'], ["'constant'", 'constant']],
  StringToJson: [["$.escaped", { foo: 'bar' }], ["'null'", null], ["'42'", 42]],
  JsonToString: [['$.someJson', '{"random":"abcdefg"}'], ['$.inputArray', '[1,2,3,4,5,6,7,8,9]'], ['$.name', '"Foo"']],
  Array: [["'Foo', 2020, $.someJson, null", ['Foo', 2020, { random: 'abcdefg' }, null]], ['', []], ['$.index', [5]]],
  ArrayPartition: [['$.inputArray, 4', [[1,2,3,4],[5,6,7,8],[9]]], ['States.Array(), 2', []], ['States.Array(1, 2, 3), 2', [[1,2],[3]]]],
  ArrayContains: [['$.inputArray, $.lookingFor', true], ['$.inputArray, 10', false], ["States.Array('a', 'b'), 'a'", true]],
  ArrayRange: [['1, 9, 2', [1,3,5,7,9]], ['3, 1, -1', [3,2,1]], ['1, 1, 1', [1]]],
  ArrayGetItem: [['$.inputArray, $.index', 6], ['$.inputArray, 0', 1], ["States.Array('a'), 0", 'a']],
  ArrayLength: [['$.inputArray', 9], ['States.Array()', 0], ['States.Array(1, 2)', 2]],
  ArrayUnique: [['States.Array(1,2,3,3,4)', [1,2,3,4]], ['States.Array()', []], ['States.Array($.someJson, $.someJson)', [{ random: 'abcdefg' }]]],
  Base64Encode: [['$.data', 'RGF0YSB0byBlbmNvZGU='], ["''", ''], ["'a'", 'YQ==']],
  Base64Decode: [['$.base64', 'Data to encode'], ["''", ''], ["'YQ=='", 'a']],
  // The documented SHA-1 example omits a digit; this is the actual SHA-1 digest.
  Hash: [["'input data', 'SHA-1'", 'aaff4a450a104cd177d28d18d74485e8cae074b7'], ["'', 'MD5'", 'd41d8cd98f00b204e9800998ecf8427e'], ["'abc', 'SHA-256'", 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad']],
  JsonMerge: [['$.json1, $.json2, false', { a: { a3: 1 }, b: 2, c: 3 }], ['$.json2, $.json1, false', { a: { a1: 1 }, c: 3, b: 2 }], ['$.someJson, $.someJson, false', { random: 'abcdefg' }]],
  MathRandom: [['1, 2', 1], ['-1, 0', -1], ['5, 6, 42', 5]],
  MathAdd: [['111, -1', 110], ['1, 2', 3], ['-4, 3', -1]],
  StringSplit: [['$.text, $.splitter', ['This','is','a','test','string']], ["'1,2,3,4,5', ','", ['1','2','3','4','5']], ["'one', ','", ['one']]],
  UUID: [['', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/], ['', /^[0-9a-f-]{36}$/], ['', /^[0-9a-f-]{36}$/]],
};
for (const [name, rows] of Object.entries(cases)) for (const [args, expected] of rows) test(`States.${name}(${args})`, () => {
  const actual = intrinsic(`States.${name}(${args})`, input);
  if (expected instanceof RegExp) assert.match(actual, expected); else assert.deepEqual(actual, expected);
});

test('parser handles escaping, paths, context, nesting and deterministic seeds', () => {
  assert.deepEqual(intrinsic("States.Array('it\\'s', $.items[0]['a b'], $$.Map.Item.Value, null, true, -1.5e2)", { items: [{ 'a b': 7 }] }, { Map: { Item: { Value: 'v' } } }), ["it's", 7, 'v', null, true, -150]);
  assert.equal(intrinsic("States.Format('\\{literal\\} {}', 'ok')", {}), '{literal} ok');
  assert.deepEqual(intrinsic('States.Array('.repeat(10) + '1' + ')'.repeat(10), {}), [[[[[[[[[[1]]]]]]]]]]);
  assert.equal(intrinsic('States.MathRandom(1, 999, 123)', {}), intrinsic('States.MathRandom(1, 999, 123)', {}));
});

for (const expression of [
  "States.Format('{}')", "States.Format('{}', $.someJson)", "States.Format('{', 1)",
  "States.StringToJson('bad')", 'States.StringToJson(1)', 'States.JsonToString()',
  'States.ArrayPartition(1, 2)', 'States.ArrayPartition($.inputArray, 0)', 'States.ArrayContains(1, 2)',
  'States.ArrayRange(1, 5, 0)', 'States.ArrayRange(1, 1001, 1)', 'States.ArrayRange(1, 3, null)',
  'States.ArrayGetItem($.inputArray, 100)', 'States.ArrayLength(1)', 'States.ArrayUnique(1)',
  'States.Base64Encode($.long)', 'States.Base64Decode($.long)', "States.Base64Decode('!')",
  "States.Hash($.long, 'SHA-1')", "States.Hash('x', 'SHA-3')", 'States.JsonMerge($.json1, $.json2, true)',
  'States.JsonMerge(1, $.json2, false)', 'States.MathRandom(3, 3)', 'States.MathRandom(1, null)',
  'States.MathAdd(2147483648, 1)', 'States.MathAdd(null, 1)', "States.StringSplit('a', '')", 'States.UUID(1)',
  'States.Unknown()', 'States.Array($.missing)', 'States.Array($.inputArray[*])', "States.Array('open\\", 'States.Array(1,)'
]) test(`intrinsic failure: ${expression}`, () => assert.throws(() => intrinsic(expression, { ...input, long: 'x'.repeat(10001) }), { name: 'States.IntrinsicFailure' }));
test('nesting beyond ten is rejected', () => assert.throws(() => intrinsic('States.Array('.repeat(11) + '1' + ')'.repeat(11), {}), { name: 'States.IntrinsicFailure' }));
test('array input size limit applies to partition and contains', () => {
  for (const expression of ['States.ArrayPartition($.large, 1)', 'States.ArrayContains($.large, 1)'])
    assert.throws(() => intrinsic(expression, { large: ['x'.repeat(256 * 1024)] }), { name: 'States.IntrinsicFailure' });
});

test('mapper and runner support intrinsics in Parameters and Map ItemSelector', async () => {
  const definition = { StartAt: 'Map', States: { Map: { Type: 'Map', ItemsPath: '$.items', ItemSelector: { 'value.$': "States.Format('{}:{}', $$.Map.Item.Index, $$.Map.Item.Value)" }, ItemProcessor: { StartAt: 'P', States: { P: { Type: 'Pass', Parameters: { 'result.$': 'States.Array($.value, States.MathAdd(1, 2))' }, End: true } } }, End: true } } };
  assert.deepEqual(analyzeMachine(definition).problems, []);
  assert.deepEqual((await runMachine({ definition }, { items: ['a', 'b'] })).output, [{ result: ['0:a', 3] }, { result: ['1:b', 3] }]);
  definition.States.Map.ItemSelector['value.$'] = 'States.Array($.items[*])';
  assert.match(analyzeMachine(definition).problems[0], /intrinsic function/);
});
test('runner reports intrinsic failures', async () => {
  const definition = { StartAt: 'P', States: { P: { Type: 'Pass', Parameters: { 'x.$': 'States.ArrayRange(1, 3, 0)' }, End: true } } };
  assert.equal((await runMachine({ definition }, {})).error, 'States.IntrinsicFailure');
});
test('legacy Map Parameters use item context and failures can be caught by Map', async () => {
  const definition = { StartAt: 'M', States: { M: { Type: 'Map', Parameters: { 'value.$': 'States.Array($$.Map.Item.Value)' }, Iterator: { StartAt: 'P', States: { P: { Type: 'Pass', End: true } } }, Catch: [{ ErrorEquals: ['States.IntrinsicFailure'], Next: 'Caught' }], End: true }, Caught: { Type: 'Succeed' } } };
  assert.deepEqual(analyzeMachine(definition).problems, []);
  assert.deepEqual((await runMachine({ definition }, ['a'])).output, [{ value: ['a'] }]);
  definition.States.M.Parameters['value.$'] = 'States.ArrayGetItem($$.Map.Item.Value, 2)';
  const result = await runMachine({ definition }, [[]]);
  assert.equal(result.status, 'SUCCEEDED');
  assert.equal(result.output.Error, 'States.IntrinsicFailure');
});
