import { readFilter } from '../topics.mjs';

// A description for local use, not a platform adapter.
export function planTopics(plan, record) {
  const items = plan.assembly.stacks.flatMap(stack => Object.entries(stack.template.Resources ?? {}).map(([id, r]) => ({ stack, id, r })));
  const on = i => !i.r.Condition || plan.resolver.condition(i.r.Condition, plan.resolver.ctx(i.stack, i.id));
  const all = type => items.filter(i => i.r.Type === type && on(i));
  const props = i => record.fill(plan.resolver.resolve(i.r.Properties ?? {}, plan.resolver.ctx(i.stack, i.id)));
  const rec = i => record.stacks.find(s => s.StackName === (i.stack.properties.stackName ?? i.stack.name)).Resources.find(r => r.LogicalResourceId === i.id);
  const row = i => plan.rows.find(r => r.stack === i.stack.name && r.logicalId === i.id);
  const set = (i, detail) => Object.assign(row(i), { outcome: 'not-mapped', detail });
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
    if (!inline) set(i, reason ?? 'available in the local run; not yet deployed: no platform topic adapter');
  }
  for (const i of topics) {
    const topic = byArn.get(rec(i).PhysicalResourceId), reasons = [...new Set(topic.subscriptions.map(s => s.reason).filter(Boolean))];
    if (topic.fifo) reasons.unshift('FIFO topics are not supported locally');
    set(i, `${reasons.length ? `${[...new Set(reasons)].join('; ')}; ` : 'available in the local run; '}not yet deployed: no platform topic adapter`);
  }
  for (const i of all('AWS::SNS::TopicPolicy')) {
    const targets = props(i).Topics;
    set(i, Array.isArray(targets) && targets.length && targets.every(arn => byArn.has(arn))
      ? 'topic policy is not enforced locally; not yet deployed: no platform topic adapter'
      : 'topic policy references a topic not in the assembly');
  }
  if (topics.length) plan.topics = descriptions;
}
