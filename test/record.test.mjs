import test from 'node:test';
import assert from 'node:assert/strict';
import { readAssembly } from '../src/assembly.mjs';
import { deploymentRecord } from '../src/record.mjs';

for (const deployment of ['dev', 'prod']) {
  test(`deployment record for the ${deployment} fixture is complete and deterministic`, async () => {
    const assembly = await readAssembly(`fixtures/task-board/${deployment}`);
    const a = deploymentRecord(assembly), b = deploymentRecord(await readAssembly(`fixtures/task-board/${deployment}`));
    delete a.fill; delete b.fill;
    assert.deepEqual(a, b);
    assert.deepEqual(a.unresolved, []);
    assert.deepEqual(a.missingParameters, []);
    assert.equal(a.stacks.length, assembly.stacks.length);
    for (const stack of a.stacks) {
      assert.equal(stack.StackStatus, 'CREATE_COMPLETE');
      assert.match(stack.StackId, /^arn:aws:cloudformation:[a-z0-9-]+:\d{12}:stack\/[A-Za-z][A-Za-z0-9-]*\/[0-9a-f-]{36}$/);
      for (const o of stack.Outputs) assert.ok(!o.OutputValue.includes('${tfm:'), `${stack.StackName} ${o.OutputKey}`);
    }
    for (const bucket of a.provision.buckets) assert.match(bucket.name, /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/);
    for (const queue of a.provision.queues) assert.ok(queue.name.length <= 80);
  });
}

test('a given client id flows into outputs that reference the client', async () => {
  const assembly = await readAssembly('fixtures/task-board/dev');
  const clients = assembly.stacks.flatMap(st => Object.entries(st.template.Resources ?? {}).filter(([, r]) => r.Type === 'AWS::Cognito::UserPoolClient').map(([id]) => `${st.name}/${id}`));
  if (!clients.length) return;
  const r = deploymentRecord(assembly, { cognitoClientIds: { [clients[0]]: 'fridgeclient0000000000000' } });
  assert.equal(r.cognito.clients[clients[0]], 'fridgeclient0000000000000');
});

test('an endpoint mapping rewrites outputs that point at the mapped AWS URL, and only those', async () => {
  const assembly = await readAssembly('fixtures/task-board/dev');
  const plain = deploymentRecord(assembly);
  const urlOutput = plain.stacks.flatMap(s => s.Outputs).find(o => /^https:\/\/[^/]+\.amazoncognito\.com/.test(o.OutputValue));
  if (!urlOutput) return;
  const base = urlOutput.OutputValue.match(/^https:\/\/[^/]+/)[0];
  const mapped = deploymentRecord(assembly, { endpoints: { [base]: 'https://signin.example.test/' } });
  const after = mapped.stacks.flatMap(s => s.Outputs).find(o => o.OutputKey === urlOutput.OutputKey);
  assert.equal(after.OutputValue, 'https://signin.example.test' + urlOutput.OutputValue.slice(base.length));
  const others = (r) => r.stacks.flatMap(s => s.Outputs).filter(o => !o.OutputValue.startsWith(base) && !o.OutputValue.startsWith('https://signin.example.test'));
  assert.deepEqual(others(mapped), others(plain));
});
