import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readAssembly } from '../src/assembly.mjs';
import { diffAssemblies } from '../src/diff.mjs';

const resource = (Type, Properties = {}) => ({ Type, Properties });
const assembly = resources => ({ stacks: [{ name: 'Z', template: { Resources: resources } }] });

test('compares captured asset contents even when the asset name stays the same', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-diff-'));
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const before = await readAssembly(dir);
    await fs.appendFile(path.join(dir, 'asset.local/index.cjs'), '\n// changed');
    const after = await readAssembly(dir), result = diffAssemblies(before, after);
    assert.ok(result.functionsCode.some(x => x.logicalId === 'Function'));
    assert.deepEqual(diffAssemblies(after, after).functionsCode, []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('reports categories, changes and settings keys in order without values', () => {
  const fn = env => resource('AWS::Lambda::Function', { Code: { S3Key: 'asset.zip' }, Environment: { Variables: { SECRET: env } }, Timeout: 3 });
  const before = assembly({ F: fn('secret-before'), Route: resource('AWS::ApiGatewayV2::Route', { RouteKey: 'GET /' }), Trigger: resource('AWS::Lambda::EventSourceMapping'), Machine: resource('AWS::StepFunctions::StateMachine'), Auth: resource('AWS::ApiGatewayV2::Authorizer'), Other: resource('AWS::S3::Bucket') });
  const after = assembly({ F: fn('secret-after'), Route: resource('AWS::ApiGatewayV2::Route', { RouteKey: 'POST /' }), NewTrigger: resource('AWS::Lambda::EventSourceMapping'), Machine: resource('AWS::StepFunctions::StateMachine', { DefinitionString: '{}' }), NewAuth: resource('AWS::ApiGatewayV2::Authorizer'), Other: resource('AWS::S3::Bucket', { VersioningConfiguration: {} }), Extra: resource('AWS::S3::Bucket') });
  const d = diffAssemblies(before, after);
  assert.deepEqual(d.functionsSettings, [{ stack: 'Z', logicalId: 'F', keys: ['Environment'] }]);
  assert.deepEqual(d.routes.map(x => x.change), ['changed']);
  assert.deepEqual(d.triggers.map(x => x.change), ['added', 'removed']);
  assert.deepEqual(d.stateMachines.map(x => x.change), ['changed']);
  assert.deepEqual(d.authorizers.map(x => x.change), ['removed', 'added']);
  assert.deepEqual(d.otherResources.map(x => x.change), ['added', 'changed']);
  assert.doesNotMatch(JSON.stringify(d), /secret-before|secret-after/);
});

test('object key order does not change any comparison', () => {
  const before = assembly({ F: resource('AWS::Lambda::Function', { Code: { A: 1, B: 2 }, Environment: { Variables: { A: 'a', B: 'b' } } }), X: resource('AWS::S3::Bucket', { A: 1, B: 2 }) });
  const after = assembly({ X: resource('AWS::S3::Bucket', { B: 2, A: 1 }), F: resource('AWS::Lambda::Function', { Environment: { Variables: { B: 'b', A: 'a' } }, Code: { B: 2, A: 1 } }) });
  assert.ok(Object.values(diffAssemblies(before, after)).every(x => x.length === 0));
});
