import { readFilter } from '../topics.mjs';
import { createHash } from 'node:crypto';

export function planTopics(plan, record, { deploy = true } = {}) {
  const items = plan.assembly.stacks.flatMap(stack => Object.entries(stack.template.Resources ?? {}).map(([id, r]) => ({ stack, id, r })));
  const on = i => !i.r.Condition || plan.resolver.condition(i.r.Condition, plan.resolver.ctx(i.stack, i.id));
  const all = type => items.filter(i => i.r.Type === type && on(i));
  const props = i => record.fill(plan.resolver.resolve(i.r.Properties ?? {}, plan.resolver.ctx(i.stack, i.id)));
  const rec = i => record.stacks.find(s => s.StackName === (i.stack.properties.stackName ?? i.stack.name)).Resources.find(r => r.LogicalResourceId === i.id);
  const row = i => plan.rows.find(r => r.stack === i.stack.name && r.logicalId === i.id);
  const set = (i, detail, outcome = 'not-mapped') => Object.assign(row(i), { outcome, detail });
  for (const i of items) if (/^AWS::SNS::(Topic|Subscription|TopicPolicy)$/.test(i.r.Type) && !on(i)) set(i, 'switched off by its condition');
  const topics = all('AWS::SNS::Topic');
  const descriptions = topics.map(i => {
    const p = props(i), arn = rec(i).PhysicalResourceId;
    return { stack: i.stack.name, logicalId: i.id, name: rec(i).Attributes.TopicName, arn, fifo: p.FifoTopic === true || arn.endsWith('.fifo'), subscriptions: [] };
  });
  const byArn = new Map(descriptions.map(t => [t.arn, t]));
  const subscriptions = all('AWS::SNS::Subscription').map(i => ({ i, p: props(i), inline: false }));
  for (const i of topics) for (const p of props(i).Subscription ?? []) subscriptions.push({ i, p: { ...p, TopicArn: rec(i).PhysicalResourceId }, inline: true });
  for (const { i, p, inline } of subscriptions) {
    const topic = byArn.get(p.TopicArn);
    let reason, filter = p.FilterPolicy ?? null, target = null;
    if (!topic) reason = 'subscription topic is not in the assembly';
    else if (topic.fifo) reason = 'FIFO topics are not supported locally';
    else if (!['sqs', 'lambda'].includes(p.Protocol)) reason = `SNS ${p.Protocol ?? 'unknown'} subscription protocol is not supported locally`;
    else if (p.FilterPolicyScope && p.FilterPolicyScope !== 'MessageAttributes') reason = 'SNS filters on the message body are not supported locally';
    else {
      const read = readFilter(filter); reason = read.reason; if (!reason) filter = read.filter;
      if (!reason && p.Protocol === 'sqs') {
        const queue = plan.queues.find(q => q.arn === p.Endpoint);
        if (queue) target = { stack: queue.stack, logicalId: queue.logicalId, queue: queue.name };
      } else if (!reason) {
        const fn = all('AWS::Lambda::Function').find(f => rec(f).Attributes.Arn === p.Endpoint);
        const workload = fn && plan.workloads.find(w => w.stack === fn.stack.name && w.logicalId === fn.id);
        if (workload) target = { stack: fn.stack.name, logicalId: fn.id, workload: workload.name };
      }
      if (!reason && !target) reason = `SNS ${p.Protocol} subscription target is not mapped`;
    }
    if (topic) topic.subscriptions.push({ stack: i.stack.name, logicalId: i.id, inline, protocol: p.Protocol ?? null, endpoint: p.Endpoint ?? null, target, filter, raw: p.RawMessageDelivery === true || p.RawMessageDelivery === 'true', ...(reason ? { reason } : {}) });
    if (!inline) set(i, reason ?? 'supported subscription');
  }
  const served = descriptions.filter(t => !t.fifo && t.subscriptions.some(s => !s.reason && s.target));
  const identity = plan.assembly.stacks.map(s => s.name).sort().join('/');
  const name = `topics-${createHash('sha256').update(identity).digest('hex').slice(0, 8)}`;
  for (const i of topics) {
    const topic = byArn.get(rec(i).PhysicalResourceId), reasons = [...new Set(topic.subscriptions.map(s => s.reason).filter(Boolean))];
    if (topic.fifo) reasons.unshift('FIFO topics are not supported locally');
    if (served.includes(topic)) set(i, `topic workload ${name}${reasons.length ? `; not served: ${reasons.join('; ')}` : ''}`, 'mapped');
    else set(i, reasons.join('; ') || 'no supported subscriptions');
  }
  for (const { i, inline } of subscriptions) {
    if (inline) continue;
    const subscription = descriptions.flatMap(t => t.subscriptions).find(s => s.stack === i.stack.name && s.logicalId === i.id);
    if (subscription && !subscription.reason) set(i, `topic workload ${name}`, 'mapped');
  }
  for (const i of all('AWS::SNS::TopicPolicy')) {
    const targets = props(i).Topics;
    set(i, Array.isArray(targets) && targets.length && targets.every(arn => byArn.has(arn))
      ? 'topic policy is not enforced'
      : 'topic policy is not enforced; references a topic not in the assembly');
  }
  if (topics.length) plan.topics = descriptions;
  if (!served.length || !deploy) return;
  const stack = topics.find(i => i.stack.name === served[0].stack).stack;
  const region = String(stack.environment ?? '').split('/')[3] || 'us-east-1';
  const secret = `${name}-auth`;
  const queue = served.flatMap(t => t.subscriptions).find(s => !s.reason && s.protocol === 'sqs');
  const mappedQueue = queue && plan.queues.find(q => q.arn === queue.endpoint);
  const suffix = mappedQueue && `/${queue.endpoint.split(':')[4]}/${mappedQueue.name}`;
  const queueEndpoint = mappedQueue?.url.endsWith(suffix) ? mappedQueue.url.slice(0, -suffix.length) : record.fill(`https://sqs.${region}.amazonaws.com`);
  plan.workloads.push({ name, stack: stack.name, logicalId: served[0].logicalId, kind: 'topics', image: 'fridge-node:24', command: ['node', '/tfm/topic-service.mjs'], environment: { TFM_TOPICS_JSON: JSON.stringify({ topics: served }), AWS_REGION: region, AWS_ENDPOINT_URL_SQS: queueEndpoint }, secretEnv: { AWS_ACCESS_KEY_ID: { name: secret, key: 'access-key-id' }, AWS_SECRET_ACCESS_KEY: { name: secret, key: 'secret-access-key' } }, service: { ports: [{ name: 'topics', port: 8080, protocol: 'TCP' }] }, volumes: [], scaleToZero: false });
  const arns = served.map(t => t.arn), address = `http://${name}:8080`;
  for (const w of plan.workloads.filter(w => w.kind === 'lambda')) {
    const env = record.fill(w.environment ?? {});
    if (!Object.hasOwn(env, 'AWS_ENDPOINT_URL_SNS') && !Object.hasOwn(w.secretEnv ?? {}, 'AWS_ENDPOINT_URL_SNS') && Object.values(env).some(v => typeof v === 'string' && served.some(t => v.includes(t.arn) || v === t.name))) w.environment.AWS_ENDPOINT_URL_SNS = address;
  }
  for (const machine of plan.machines) if (Object.values(machine.tasks).some(t => t?.service === 'sns' && arns.includes(t.topic))) {
    machine.environment ??= {};
    if (!Object.hasOwn(machine.environment, 'AWS_ENDPOINT_URL_SNS')) machine.environment.AWS_ENDPOINT_URL_SNS = address;
  }
}
