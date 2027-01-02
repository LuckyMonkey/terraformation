import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

test('topic plans describe local subscriptions and report each limitation without claiming deployment', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-topic-plan-'));
  try {
    const input = path.join(dir, 'input'); await fs.cp('fixtures/local', input, { recursive: true });
    const file = path.join(input, 'stack.json'), stack = JSON.parse(await fs.readFile(file)), r = stack.Resources;
    const att = id => ({ 'Fn::GetAtt': [id, 'Arn'] });
    r.Function.Properties.Environment = { Variables: { TOPIC: { Ref: 'Topic' }, TOPIC_NAME: { 'Fn::GetAtt': ['Topic', 'TopicName'] } } };
    r.Queue = { Type: 'AWS::SQS::Queue', Properties: { QueueName: 'work' } };
    r.Topic = { Type: 'AWS::SNS::Topic', Properties: { TopicName: 'events', Subscription: [{ Protocol: 'lambda', Endpoint: att('Function') }] } };
    r.Sub = { Type: 'AWS::SNS::Subscription', Properties: { TopicArn: { Ref: 'Topic' }, Protocol: 'sqs', Endpoint: att('Queue'), FilterPolicy: { kind: ['order'] }, RawMessageDelivery: true } };
    r.Email = { Type: 'AWS::SNS::Subscription', Properties: { TopicArn: { Ref: 'Topic' }, Protocol: 'email', Endpoint: 'test@example.invalid' } };
    r.BadFilter = { Type: 'AWS::SNS::Subscription', Properties: { TopicArn: { Ref: 'Topic' }, Protocol: 'lambda', Endpoint: att('Function'), FilterPolicy: { kind: [{ unknown: 'x' }] } } };
    r.Body = { Type: 'AWS::SNS::Subscription', Properties: { TopicArn: { Ref: 'Topic' }, Protocol: 'lambda', Endpoint: att('Function'), FilterPolicyScope: 'MessageBody' } };
    r.Missing = { Type: 'AWS::SNS::Subscription', Properties: { TopicArn: { Ref: 'Topic' }, Protocol: 'sqs', Endpoint: 'unknown' } };
    r.Orphan = { Type: 'AWS::SNS::Subscription', Properties: { TopicArn: 'unknown', Protocol: 'sqs', Endpoint: att('Queue') } };
    r.Fifo = { Type: 'AWS::SNS::Topic', Properties: { FifoTopic: true } };
    stack.Conditions = { Never: { 'Fn::Equals': ['a', 'b'] } };
    r.Off = { Type: 'AWS::SNS::Topic', Condition: 'Never', Properties: { TopicName: 'off' } };
    r.OffSub = { Type: 'AWS::SNS::Subscription', Condition: 'Never', Properties: { TopicArn: { Ref: 'Off' }, Protocol: 'lambda', Endpoint: att('Function') } };
    r.Policy = { Type: 'AWS::SNS::TopicPolicy', Properties: { Topics: [{ Ref: 'Topic' }], PolicyDocument: {} } };
    stack.Outputs = { TopicArn: { Value: { Ref: 'Topic' } }, TopicName: { Value: { 'Fn::GetAtt': ['Topic', 'TopicName'] } } };
    await fs.writeFile(file, JSON.stringify(stack));
    for (const name of ['one', 'two']) execFileSync(process.execPath, ['src/cli.mjs', 'plan', input, '--out', dir, '--deployment', name]);
    const read = (name, file) => fs.readFile(path.join(dir, name, file), 'utf8');
    assert.equal(await read('one', 'topics.json'), await read('two', 'topics.json'));
    const { topics } = JSON.parse(await read('one', 'topics.json')), topic = topics.find(t => t.logicalId === 'Topic');
    assert.ok(!topics.some(t => t.logicalId === 'Off'), 'a topic its condition switches off is not described');
    assert.equal(topic.name, 'events'); assert.match(topic.arn, /:events$/);
    assert.equal(topic.subscriptions.find(s => s.inline).target.workload, 'function');
    const sub = topic.subscriptions.find(s => s.logicalId === 'Sub');
    assert.equal(sub.target.queue, 'work'); assert.deepEqual(sub.filter, { kind: ['order'] }); assert.equal(sub.raw, true);
    const report = await read('one', 'REPORT.md');
    for (const [id, reason] of [['Email', 'protocol'], ['BadFilter', 'filter policy not supported .kind: unsupported operator unknown'], ['Body', 'message body'], ['Missing', 'target is not mapped'], ['Orphan', 'not in the assembly'], ['Fifo', 'FIFO'], ['Off', 'switched off by its condition'], ['OffSub', 'switched off by its condition'], ['Policy', 'not enforced locally']]) assert.match(report, new RegExp(`\\| ${id} \\|[^\\n]*${reason}`));
    assert.match(report, /\| Sub \|[^\n]*not-mapped \| available in the local run; not yet deployed/);
    const deployment = JSON.parse(await read('one', 'workloads/function.deploy.json'));
    const env = Object.fromEntries(deployment.spec.template.spec.containers[0].env.map(e => [e.name, e.value]));
    assert.equal(env.TOPIC, topic.arn); assert.equal(env.TOPIC_NAME, topic.name);
    const record = JSON.parse(await read('one', 'stacks.json'));
    const outputs = Object.fromEntries(record.stacks[0].Outputs.map(o => [o.OutputKey, o.OutputValue]));
    assert.equal(outputs.TopicArn, topic.arn); assert.equal(outputs.TopicName, topic.name);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
