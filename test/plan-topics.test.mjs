import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

test('topic plans deploy supported subscriptions and route publishers', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-topic-plan-'));
  try {
    const input = path.join(dir, 'input'); await fs.cp('fixtures/local', input, { recursive: true });
    const file = path.join(input, 'stack.json'), stack = JSON.parse(await fs.readFile(file)), r = stack.Resources;
    const att = id => ({ 'Fn::GetAtt': [id, 'Arn'] });
    r.Function.Properties.Environment = { Variables: { TOPIC: { Ref: 'Topic' }, TOPIC_NAME: { 'Fn::GetAtt': ['Topic', 'TopicName'] } } };
    r.Explicit = structuredClone(r.Function); r.Explicit.Properties.Environment.Variables.AWS_ENDPOINT_URL_SNS = 'http://explicit:1234';
    r.Unrelated = structuredClone(r.Function); r.Unrelated.Properties.Environment.Variables = { OTHER: 'unrelated' };
    r.Machine = { Type: 'AWS::StepFunctions::StateMachine', Properties: { Definition: { StartAt: 'Publish', States: { Publish: { Type: 'Task', Resource: 'arn:aws:states:::sns:publish', Parameters: { TopicArn: { Ref: 'Topic' }, Message: 'hello' }, End: true } } } } };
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
    for (const name of ['one', 'two']) execFileSync(process.execPath, ['src/cli.mjs', 'plan', input, '--out', dir, '--deployment', name, '--endpoint', 'https://sqs.us-east-1.amazonaws.com=http://queue:4566']);
    const read = (name, file) => fs.readFile(path.join(dir, name, file), 'utf8');
    assert.equal(await read('one', 'topics.json'), await read('two', 'topics.json'));
    const { topics } = JSON.parse(await read('one', 'topics.json')), topic = topics.find(t => t.logicalId === 'Topic');
    assert.ok(!topics.some(t => t.logicalId === 'Off'), 'a topic its condition switches off is not described');
    assert.equal(topic.name, 'events'); assert.match(topic.arn, /:events$/);
    assert.equal(topic.subscriptions.find(s => s.inline).target.workload, 'function');
    const sub = topic.subscriptions.find(s => s.logicalId === 'Sub');
    assert.equal(sub.target.queue, 'work'); assert.deepEqual(sub.filter, { kind: ['order'] }); assert.equal(sub.raw, true);
    const report = await read('one', 'REPORT.md');
    for (const [id, reason] of [['Email', 'protocol'], ['BadFilter', 'filter policy not supported .kind: unsupported operator unknown'], ['Body', 'message body'], ['Missing', 'target is not mapped'], ['Orphan', 'not in the assembly'], ['Fifo', 'FIFO'], ['Off', 'switched off by its condition'], ['OffSub', 'switched off by its condition'], ['Policy', 'not enforced']]) assert.match(report, new RegExp(`\\| ${id} \\|[^\\n]*not-mapped \\|[^\\n]*${reason}`));
    const main = await read('one', 'main.tf'), serviceName = main.match(/module "(topics-[a-f0-9]{8})"/)[1];
    assert.match(await read('two', 'main.tf'), new RegExp(serviceName));
    assert.match(report, new RegExp(`\\| Topic \\|[^\\n]*mapped \\| topic workload ${serviceName}; not served:.*protocol`));
    assert.match(report, new RegExp(`\\| Sub \\|[^\\n]*mapped \\| topic workload ${serviceName}`));
    const topicDeployment = JSON.parse(await read('one', `workloads/${serviceName}.deploy.json`));
    const container = topicDeployment.spec.template.spec.containers[0], topicEnv = Object.fromEntries(container.env.map(e => [e.name, e]));
    assert.equal(container.image, 'fridge-node:24'); assert.deepEqual(container.command, ['node', '/tfm/topic-service.mjs']);
    assert.deepEqual(JSON.parse(topicEnv.TFM_TOPICS_JSON.value).topics.map(t => t.logicalId), ['Topic']);
    assert.equal(topicEnv.AWS_REGION.value, 'us-east-1'); assert.equal(topicEnv.AWS_ENDPOINT_URL_SQS.value, 'http://queue:4566');
    for (const key of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY']) assert.equal(topicEnv[key].valueFrom.secretKeyRef.name, `${serviceName}-auth`);
    const svc = JSON.parse(await read('one', `workloads/${serviceName}.svc.json`)); assert.equal(svc.spec.ports[0].port, 8080);
    const deployment = JSON.parse(await read('one', 'workloads/function.deploy.json'));
    const env = Object.fromEntries(deployment.spec.template.spec.containers[0].env.map(e => [e.name, e.value]));
    assert.equal(env.TOPIC, topic.arn); assert.equal(env.TOPIC_NAME, topic.name); assert.equal(env.AWS_ENDPOINT_URL_SNS, `http://${serviceName}:8080`);
    const otherEnv = async name => Object.fromEntries(JSON.parse(await read('one', `workloads/${name}.deploy.json`)).spec.template.spec.containers[0].env.map(e => [e.name, e.value]));
    assert.equal((await otherEnv('explicit')).AWS_ENDPOINT_URL_SNS, 'http://explicit:1234'); assert.equal((await otherEnv('unrelated')).AWS_ENDPOINT_URL_SNS, undefined);
    const machines = JSON.parse(await read('one', 'machines.json')).machines; assert.equal(machines.find(m => m.logicalId === 'Machine').environment.AWS_ENDPOINT_URL_SNS, `http://${serviceName}:8080`);
    const machineName = main.match(/module "(sfn-machine-[a-f0-9]{8})"/)[1];
    const machineContainer = JSON.parse(await read('one', `workloads/${machineName}.deploy.json`)).spec.template.spec.containers[0];
    const machineEnv = Object.fromEntries(machineContainer.env.map(e => [e.name, e]));
    assert.equal(machineEnv.AWS_ENDPOINT_URL_SNS.value, `http://${serviceName}:8080`);
    assert.equal(machineEnv.AWS_ACCESS_KEY_ID.valueFrom.secretKeyRef.name, `${machineName}-auth`);
    assert.equal(JSON.parse(machineEnv.TFM_MACHINES_JSON.value).machines[0].environment.AWS_ENDPOINT_URL_SNS, `http://${serviceName}:8080`);
    const record = JSON.parse(await read('one', 'stacks.json'));
    const outputs = Object.fromEntries(record.stacks[0].Outputs.map(o => [o.OutputKey, o.OutputValue]));
    assert.equal(outputs.TopicArn, topic.arn); assert.equal(outputs.TopicName, topic.name);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('topics without supported subscriptions do not create a service or route publishers', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-topic-empty-'));
  try {
    const input = path.join(dir, 'input'); await fs.cp('fixtures/local', input, { recursive: true });
    const file = path.join(input, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    stack.Resources.Topic = { Type: 'AWS::SNS::Topic', Properties: { TopicName: 'events', Subscription: [{ Protocol: 'email', Endpoint: 'test@example.invalid' }] } };
    stack.Resources.Function.Properties.Environment = { Variables: { TOPIC: { Ref: 'Topic' } } };
    await fs.writeFile(file, JSON.stringify(stack));
    execFileSync(process.execPath, ['src/cli.mjs', 'plan', input, '--out', dir]);
    const main = await fs.readFile(path.join(dir, 'default/main.tf'), 'utf8'); assert.doesNotMatch(main, /module "topics-/);
    const report = await fs.readFile(path.join(dir, 'default/REPORT.md'), 'utf8'); assert.match(report, /\| Topic \|[^\n]*not-mapped \|[^\n]*protocol/);
    const deployment = JSON.parse(await fs.readFile(path.join(dir, 'default/workloads/function.deploy.json')));
    assert.ok(!deployment.spec.template.spec.containers[0].env.some(e => e.name === 'AWS_ENDPOINT_URL_SNS'));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
