// Phase 3: deploy-time hooks (custom resources) and state machines.
// A hook is mapped only when the function that does its work is a mapped workload; a state machine only when the
// runner (runtime/state-machine-runner.mjs) implements every state it uses and every task has a mapped target.
// Everything else keeps the outcome not-mapped, with the reason in plain words.
import { kebab } from './fridge.mjs';
import { intrinsic, parsePath } from '../../runtime/intrinsics.mjs';
import { planTopics } from './topics.mjs';
import { createHash } from 'node:crypto';
import { readRule } from '../schedules.mjs';

const isCustom = type => type.startsWith('Custom::') || type === 'AWS::CloudFormation::CustomResource';
const TOKEN = /\$\{tfm:([^}]+)\}/g;
const tokensIn = value => [...new Set([...JSON.stringify(value ?? null).matchAll(TOKEN)].map(m => m[1]))].sort();
const tokenKey = token => { const dot = token.indexOf('.', token.lastIndexOf('/')); return dot < 0 ? token : token.slice(0, dot); };
const LAMBDA_ARN = /arn:aws:lambda:[a-z0-9-]+:\d{12}:function:[A-Za-z0-9_-]+/;

// What the runner implements. Anything outside these lists makes a machine not-mapped.
const COMMON = ['Type', 'Comment', 'Next', 'End', 'InputPath', 'OutputPath'];
const FIELDS = {
  Pass: ['Result', 'ResultPath', 'Parameters'], Task: ['Resource', 'Parameters', 'ResultPath', 'ResultSelector', 'Retry', 'Catch', 'TimeoutSeconds', 'HeartbeatSeconds'],
  Choice: ['Choices', 'Default'], Wait: ['Seconds', 'SecondsPath'], Succeed: [], Fail: ['Error', 'Cause'],
  Parallel: ['Branches', 'Parameters', 'ResultPath', 'ResultSelector', 'Retry', 'Catch'],
  Map: ['ItemsPath', 'ItemSelector', 'Parameters', 'MaxConcurrency', 'ItemProcessor', 'Iterator', 'ResultPath', 'ResultSelector', 'Retry', 'Catch'],
};
export const COMPARISONS = ['StringEquals', 'NumericEquals', 'NumericGreaterThan', 'NumericGreaterThanEquals', 'NumericLessThan', 'NumericLessThanEquals', 'BooleanEquals', 'IsPresent', 'IsNull'];
export const LAMBDA_INVOKE = 'arn:aws:states:::lambda:invoke';
const DYNAMODB = /^arn:aws:states:::dynamodb:(getItem|putItem|updateItem|deleteItem)$/;

// Reads a state machine definition: which function each Task calls, and what the runner cannot do.
export function analyzeMachine(definition) {
  const problems = [], tasks = {};
  const path = (value, where, reference = false) => { if (value !== null && value !== undefined && (!parsePath(value) || (reference && parsePath(value).context))) problems.push(`path ${value} in ${where}`); };
  const parameters = (value, where) => {
    for (const [k, v] of Object.entries(value ?? {})) {
      if (k.endsWith('.$')) {
        if (String(v).startsWith('States.')) {
          try { intrinsic(v, null, { [Symbol.for('terraformation.intrinsic.validation')]: true }); }
          catch (error) { problems.push(`intrinsic function ${v} in ${where}: ${error.message}`); }
        } else if (typeof v !== 'string' || !parsePath(v)) problems.push(`path ${v} in ${where}`);
      }
      else if (v && typeof v === 'object') parameters(v, where);
    }
  };
  const rule = (r, where) => {
    for (const k of ['And', 'Or']) if (r[k]) return r[k].forEach(x => rule(x, where));
    if (r.Not) return rule(r.Not, where);
    path(r.Variable, where);
    const used = Object.keys(r).filter(k => !['Variable', 'Next', 'Comment'].includes(k));
    if (used.length !== 1 || !COMPARISONS.includes(used[0])) problems.push(`comparison ${used.join('+') || '(none)'} in ${where}`);
  };
  function graph(definition, prefix = '', depth = 0) {
    if (depth > 32) { problems.push('state machine nesting exceeds 32'); return; }
    if (definition.TimeoutSeconds !== undefined && (prefix || !Number.isSafeInteger(definition.TimeoutSeconds) || definition.TimeoutSeconds <= 0)) problems.push(`invalid TimeoutSeconds ${prefix ? `in ${prefix}` : 'on machine'}`);
    if (definition.QueryLanguage && definition.QueryLanguage !== 'JSONPath') problems.push(`${definition.QueryLanguage} query language`);
    if (!definition.States?.[definition.StartAt]) problems.push('StartAt names no state');
    for (const [name, state] of Object.entries(definition.States ?? {})) {
      const key = prefix + name;
      if (state.QueryLanguage && state.QueryLanguage !== 'JSONPath') problems.push(`${state.QueryLanguage} query language on ${key}`);
      const allowed = FIELDS[state.Type];
      if (!allowed) { problems.push(`${state.Type} state (${name})`); continue; }
      for (const field of Object.keys(state)) if (field !== 'QueryLanguage' && !COMMON.includes(field) && !allowed.includes(field)) problems.push(`${field} on ${name}`);
      for (const field of ['InputPath', 'OutputPath', 'ResultPath', 'SecondsPath', 'ItemsPath']) path(state[field], name, field === 'ResultPath');
      parameters(state.Parameters, name);
      parameters(state.ItemSelector, name);
      parameters(state.ResultSelector, name);
      for (const c of state.Catch ?? []) path(c.ResultPath, name, true);
      for (const c of state.Choices ?? []) rule(c, name);
      if (state.Type === 'Parallel') {
        if (!Array.isArray(state.Branches) || !state.Branches.length) problems.push(`invalid Branches on ${name}`);
        else state.Branches.forEach((branch, i) => graph(branch, `${key}/Branches/${i}/`, depth + 1));
      }
      if (state.Type === 'Map') {
        const processor = state.ItemProcessor ?? state.Iterator;
        if (processor?.ProcessorConfig?.Mode && processor.ProcessorConfig.Mode !== 'INLINE') problems.push(`distributed Map (${name})`);
        else if (!processor) problems.push(`missing ItemProcessor or Iterator on ${name}`);
        else graph(processor, `${key}/ItemProcessor/`, depth + 1);
        if (state.MaxConcurrency !== undefined && (!Number.isInteger(state.MaxConcurrency) || state.MaxConcurrency < 0)) problems.push(`invalid MaxConcurrency on ${name}`);
      }
      if (state.Type !== 'Task') continue;
      for (const field of ['TimeoutSeconds', 'HeartbeatSeconds']) if (state[field] !== undefined && (!Number.isSafeInteger(state[field]) || state[field] <= 0)) problems.push(`invalid ${field} on ${name}`);
      if (state.HeartbeatSeconds !== undefined && state.TimeoutSeconds !== undefined && state.HeartbeatSeconds >= state.TimeoutSeconds) problems.push(`HeartbeatSeconds must be less than TimeoutSeconds on ${name}`);
      const resource = String(state.Resource ?? '');
      if (resource.includes('.waitForTaskToken')) { tasks[key] = null; problems.push(`callback task (${key}): waitForTaskToken is not supported`); }
      else if (/^arn:[^:]+:states:[^:]*:[^:]*:activity:/.test(resource)) { tasks[key] = null; problems.push(`activity task (${key}) is not supported`); }
      else if (resource === 'arn:aws:states:::sqs:sendMessage') { tasks[key] = { service: 'sqs', operation: 'sendMessage', queue: Object.hasOwn(state.Parameters ?? {}, 'QueueUrl.$') ? null : state.Parameters?.QueueUrl }; }
      else if (resource === 'arn:aws:states:::sns:publish') { tasks[key] = { service: 'sns', operation: 'publish', topic: Object.hasOwn(state.Parameters ?? {}, 'TopicArn.$') ? null : state.Parameters?.TopicArn }; }
      else if (DYNAMODB.test(resource)) { tasks[key] = { operation: DYNAMODB.exec(resource)[1], table: Object.hasOwn(state.Parameters ?? {}, 'TableName.$') ? null : state.Parameters?.TableName }; }
      else if (resource === LAMBDA_INVOKE) {
        tasks[key] = LAMBDA_ARN.exec(String(state.Parameters?.FunctionName ?? ''))?.[0] ?? null;
        if (!tasks[key]) problems.push(`task ${key} does not call a mapped function`);
      }
      else if (LAMBDA_ARN.test(resource)) tasks[key] = LAMBDA_ARN.exec(resource)[0];
      else { tasks[key] = null; problems.push(`service integration ${resource || '(none)'} (${name})`); }
    }
  }
  graph(definition);
  return { tasks, problems: [...new Set(problems)] };
}

export function phase3(plan, record, options = {}) {
  const { assembly, resolver } = plan;
  const items = assembly.stacks.flatMap(stack => Object.entries(stack.template.Resources ?? {}).map(([id, r]) => ({ stack, id, r })));
  const key = i => `${i.stack.name}/${i.id}`;
  const raw = i => resolver.resolve(i.r.Properties ?? {}, resolver.ctx(i.stack, i.id, `Resources.${i.id}.Properties`));
  const rec = i => record.stacks.find(s => s.StackName === (i.stack.properties.stackName ?? i.stack.name)).Resources.find(r => r.LogicalResourceId === i.id);
  const row = i => plan.rows.find(r => r.stack === i.stack.name && r.logicalId === i.id);
  const outcome = (i, status, detail) => Object.assign(row(i), { outcome: status, detail });
  const byKey = new Map(items.map(i => [key(i), i]));
  const functions = new Map(items.filter(i => i.r.Type === 'AWS::Lambda::Function').map(i => [rec(i).Attributes.Arn, i]));
  const functionIn = text => functions.get(LAMBDA_ARN.exec(String(text ?? ''))?.[0]) ?? null;
  const workloadOf = i => plan.workloads.find(w => w.stack === i.stack.name && w.logicalId === i.id)?.name ?? null;
  const synthetic = new Set(record.synthetic);

  // Phase 1 wrote "phase N" into reasons; by now a type either has a stand-in or it does not.
  for (const r of plan.rows) if (r.outcome === 'not-mapped' && !isCustom(r.type) && r.type !== 'AWS::StepFunctions::StateMachine')
    r.detail = r.type.startsWith('AWS::BedrockAgentCore::') ? 'no platform stand-in: AWS-only service' : 'no platform stand-in for this type';
  const noStandIn = new Set(plan.rows.filter(r => r.outcome === 'not-mapped' && !isCustom(r.type) && r.type !== 'AWS::StepFunctions::StateMachine').map(r => `${r.stack}/${r.logicalId}`));

  plan.hooks = [];
  for (const i of items.filter(i => isCustom(i.r.Type))) {
    if (row(i).outcome !== 'not-mapped') continue;                       // phase 2 placed it (S3 notifications, auto-delete)
    if (i.r.Type === 'Custom::VpcRestrictDefaultSG') { outcome(i, 'folded', 'no-op: the platform has no VPC default security group'); continue; }
    const { ServiceToken, ...inputs } = raw(i);
    const tokenFunction = functionIn(record.fill(ServiceToken));
    if (!tokenFunction) { outcome(i, 'not-mapped', 'deploy-time hook: its ServiceToken is not a function in this assembly'); continue; }
    // Either the token is the function that does the work, or it is CDK's provider framework, which names the
    // functions that do (onEvent, and isComplete when the hook is polled).
    let protocol = 'response-url', onEvent = workloadOf(tokenFunction), isComplete = null;
    if (!onEvent) {
      const env = record.fill(raw(tokenFunction).Environment?.Variables ?? {});
      const user = functionIn(env.USER_ON_EVENT_FUNCTION_ARN), poll = functionIn(env.USER_IS_COMPLETE_FUNCTION_ARN);
      protocol = 'provider-framework'; onEvent = user && workloadOf(user); isComplete = poll ? workloadOf(poll) : null;
      if (!onEvent || (poll && !isComplete)) { outcome(i, 'not-mapped', 'deploy-time hook: its handler is provider code, not a mapped function'); continue; }
    }
    const unbackedIn = value => tokensIn(value).filter(t => noStandIn.has(tokenKey(t)));
    const unbacked = unbackedIn(inputs), names = Object.keys(inputs);
    if (names.length && names.every(n => unbackedIn(inputs[n]).length)) {
      const types = [...new Set(unbacked.map(t => byKey.get(tokenKey(t)).r.Type))].sort();
      outcome(i, 'not-mapped', `deploy-time hook: every input comes from a resource with no stand-in (${types.join(', ')})`); continue;
    }
    // Keep references to custom-resource answers for the runner; fill all other values normally.
    const hookTokens = tokensIn(inputs).filter(t => { const target = byKey.get(tokenKey(t)); return target && isCustom(target.r.Type) && t !== tokenKey(t); });
    const protectedInputs = JSON.stringify(inputs).replace(TOKEN, (match, token) => hookTokens.includes(token) ? `__TFM_HOOK_${Buffer.from(token).toString('hex')}__` : match);
    const properties = record.fill(JSON.parse(protectedInputs));
    plan.hooks.push({ name: kebab(i.id), stack: i.stack.name, logicalId: i.id, type: i.r.Type, protocol, onEvent, isComplete,
      physicalResourceId: rec(i).PhysicalResourceId, properties, dependsOn: [].concat(i.r.DependsOn ?? []).filter(d => isCustom(i.stack.template.Resources[d]?.Type ?? '')),
      // Inputs the run cannot trust yet: from a resource with no stand-in, or a placeholder no stand-in defines
      // (another hook's answer is one: the runner has it only after that hook has run).
      unbacked, placeholders: tokensIn(inputs).filter(t => synthetic.has(t) && !unbacked.includes(t)) });
    outcome(i, 'mapped', `deploy-time hook via ${onEvent}${isComplete ? ` (polled via ${isComplete})` : ''}${unbacked.length ? `; ${unbacked.length} input(s) from a resource with no stand-in` : ''}`);
  }

  plan.machines = [];
  for (const i of items.filter(i => i.r.Type === 'AWS::StepFunctions::StateMachine')) {
    if (i.r.Condition && !resolver.condition(i.r.Condition, resolver.ctx(i.stack, i.id))) { outcome(i, 'not-mapped', 'state machine switched off by its condition'); continue; }
    const p = record.fill(raw(i));
    let text = typeof p.DefinitionString === 'string' ? p.DefinitionString : p.Definition && typeof p.Definition === 'object' ? JSON.stringify(p.Definition) : null, definition = null;
    for (const [name, value] of Object.entries(p.DefinitionSubstitutions ?? {})) text = text?.replaceAll('${' + name + '}', String(value));
    try { definition = text && JSON.parse(text); } catch { /* reported below */ }
    if (!definition) { outcome(i, 'not-mapped', 'state machine: its definition is not readable from the assembly'); continue; }
    const { tasks, problems } = analyzeMachine(definition);
    const called = Object.values(tasks).filter(arn => typeof arn === 'string').map(arn => functions.get(arn) ?? null);
    const owners = new Set(called.map(f => (f && plan.helperTargets.get(key(f))) ?? null));
    // CDK's provider framework brings its own waiter machine: it shares the fate of the hook it waits for.
    if (called.length && owners.size === 1 && !owners.has(null)) { outcome(i, 'folded', `provider-framework waiter; into ${[...owners][0]}`); continue; }
    const workloads = {};
    for (const [state, arn] of Object.entries(tasks)) {
      if (arn && typeof arn === 'object') {
        if (arn.service === 'sqs') {
          const queue = plan.queues.find(q => q.url === arn.queue);
          if (queue) workloads[state] = { ...arn, stack: queue.stack, logicalId: queue.logicalId };
          else problems.push(`SQS task ${state} does not name a mapped queue`);
          continue;
        }
        if (arn.service === 'sns') {
          const topic = items.find(t => t.r.Type === 'AWS::SNS::Topic' && rec(t).PhysicalResourceId === arn.topic);
          if (topic) workloads[state] = { ...arn, stack: topic.stack.name, logicalId: topic.id };
          else problems.push(`SNS task ${state} does not name a known static topic`);
          continue;
        }
        const table = plan.tables.find(t => t.name === arn.table);
        if (table) workloads[state] = { ...arn, stack: table.stack, logicalId: table.logicalId };
        else problems.push(`DynamoDB task ${state} does not name a mapped table`);
        continue;
      }
      const f = functions.get(arn), w = f && workloadOf(f);
      if (w) workloads[state] = w; else if (arn) problems.push(`task ${state} does not call a mapped function`);
    }
    if (problems.length) { outcome(i, 'not-mapped', `state machine: the runner cannot run it: ${problems.join('; ')}`); continue; }
    const r = rec(i);
    plan.machines.push({ name: kebab(i.id), stack: i.stack.name, logicalId: i.id, arn: r.Attributes.Arn, machineName: r.Attributes.Name, type: p.StateMachineType ?? 'STANDARD', definition, tasks: workloads });
    outcome(i, 'mapped', `state machine on the runner (${Object.keys(definition.States).length} states)`);
  }
  planTopics(plan, record, options);
  for (const machine of plan.machines) {
    const i = byKey.get(`${machine.stack}/${machine.logicalId}`);
    const callers = items.filter(x => x.r.Type === 'AWS::Lambda::Function' && JSON.stringify(record.fill(raw(x).Environment?.Variables ?? {})).includes(machine.arn));
    const note = [`state machine workload sfn-${kebab(i.id).slice(0, 50).replace(/-+$/, '')}-${createHash('sha256').update(key(i)).digest('hex').slice(0, 8)}`];
    if (callers.length) note.push(`functions ${callers.map(x => `${x.stack.name}/${x.id}`).join(', ')} can start it with the Step Functions SDK`);
    outcome(i, 'mapped', note.join('; '));
    if (options.deploy === false) continue;
    const name = note[0].slice('state machine workload '.length), region = String(i.stack.environment ?? '').split('/')[3] || 'us-east-1';
    const environment = { TFM_MACHINES_JSON: JSON.stringify({ machines: plan.machines }), TFM_MACHINE_ARN: machine.arn, AWS_REGION: region, ...machine.environment };
    const tasks = plan.machines.flatMap(m => Object.values(m.tasks)), secret = `${name}-auth`;
    for (const [service, endpoint] of [['dynamodb', `https://dynamodb.${region}.amazonaws.com`], ['sqs', `https://sqs.${region}.amazonaws.com`], ['sns', `https://sns.${region}.amazonaws.com`]]) {
      if (tasks.some(t => t && typeof t === 'object' && (t.service ?? 'dynamodb') === service)) environment[`AWS_ENDPOINT_URL_${service.toUpperCase()}`] ??= record.fill(endpoint);
    }
    const unavailable = Object.entries(environment).filter(([key, value]) => key.startsWith('AWS_ENDPOINT_URL_') && Object.values(machine.tasks).some(t => t && typeof t === 'object' && (t.service ?? 'dynamodb').toUpperCase() === key.slice('AWS_ENDPOINT_URL_'.length)) && /(^|\.)amazonaws\.com(?:[/:]|$)/.test(value)).map(([key]) => key.replace('AWS_ENDPOINT_URL_', ''));
    if (unavailable.length) row(i).detail += `; ${unavailable.join(', ')} tasks need a non-AWS endpoint mapping`;
    plan.workloads.push({ name, stack: machine.stack, logicalId: machine.logicalId, kind: 'state-machine', image: 'fridge-node:24', command: ['node', '/tfm/state-machine-runner.mjs'], environment, secretEnv: { AWS_ACCESS_KEY_ID: { name: secret, key: 'access-key-id' }, AWS_SECRET_ACCESS_KEY: { name: secret, key: 'secret-access-key' } }, service: { ports: [{ name: 'http', port: 8080, protocol: 'TCP' }] }, volumes: [], scaleToZero: false });
  }
  if (options.deploy !== false && plan.machines.length) {
    const primary = plan.workloads.find(w => w.kind === 'state-machine');
    const secret = `${primary.name}-auth`;
    for (const w of plan.workloads.filter(w => w.kind === 'lambda')) {
      const env = record.fill(w.environment ?? {});
      if (!Object.values(env).some(v => typeof v === 'string' && plan.machines.some(m => v.includes(m.arn)))) continue;
      if (Object.hasOwn(env, 'AWS_ENDPOINT_URL_SFN') || Object.hasOwn(w.secretEnv ?? {}, 'AWS_ENDPOINT_URL_SFN')) continue;
      w.environment.AWS_ENDPOINT_URL_SFN = `http://${primary.name}:8080`;
      if (!Object.hasOwn(env, 'AWS_REGION') && !Object.hasOwn(w.secretEnv ?? {}, 'AWS_REGION')) w.environment.AWS_REGION = primary.environment.AWS_REGION;
      else if (env.AWS_REGION !== primary.environment.AWS_REGION) {
        const r = plan.rows.find(r => r.stack === w.stack && r.logicalId === w.logicalId);
        if (r) r.detail += '; Step Functions SDK region must match the runner region';
      }
      if (!['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'].some(k => Object.hasOwn(env, k) || Object.hasOwn(w.secretEnv ?? {}, k))) {
        w.secretEnv = { ...w.secretEnv, AWS_ACCESS_KEY_ID: { name: secret, key: 'access-key-id' }, AWS_SECRET_ACCESS_KEY: { name: secret, key: 'secret-access-key' } };
      } else {
        const r = plan.rows.find(r => r.stack === w.stack && r.logicalId === w.logicalId);
        if (r) r.detail += '; Step Functions credentials must match the runner auth Secret';
      }
    }
  }

  if (options.deploy !== false) for (const i of items.filter(i => ['AWS::Events::Rule', 'AWS::Scheduler::Schedule'].includes(i.r.Type))) {
    if (i.r.Condition && !resolver.condition(i.r.Condition, resolver.ctx(i.stack, i.id))) { outcome(i, 'not-mapped', 'schedule switched off by its condition'); continue; }
    const p = record.fill(raw(i)), scheduler = i.r.Type === 'AWS::Scheduler::Schedule';
    if (p.State === 'DISABLED') { outcome(i, 'not-mapped', 'schedule is disabled'); continue; }
    if (!p.ScheduleExpression) { outcome(i, 'not-mapped', p.EventPattern ? 'event pattern delivery is available only in a local run' : 'schedule expression is missing'); continue; }
    const targets = scheduler ? [p.Target ?? {}] : p.Targets ?? [], results = [], starters = [];
    const region = String(i.stack.environment ?? '').split('/')[3] || 'us-east-1', account = String(i.stack.environment ?? '').split('/')[2] || '000000000000';
    const title = p.Name ?? i.id, bus = String(p.EventBusName ?? 'default').split(/[:/]/).pop();
    const arn = scheduler ? `arn:aws:scheduler:${region}:${account}:schedule/${p.GroupName ?? 'default'}/${title}` : `arn:aws:events:${region}:${account}:rule/${bus === 'default' ? '' : `${bus}/`}${title}`;
    for (const [index, target] of targets.entries()) {
      if (typeof target === 'symbol') { results.push(`target ${index + 1} switched off by its condition`); continue; }
      const targetItem = items.find(x => ['AWS::Lambda::Function', 'AWS::StepFunctions::StateMachine'].includes(x.r.Type) && rec(x).Attributes.Arn === target?.Arn);
      if (targetItem?.r.Condition && !resolver.condition(targetItem.r.Condition, resolver.ctx(targetItem.stack, targetItem.id))) { results.push(`target ${target.Id ?? index + 1} switched off by its condition`); continue; }
      const machine = plan.machines.find(m => m.arn === target?.Arn), w = machine ? plan.workloads.find(w => w.kind === 'state-machine' && w.stack === machine.stack && w.logicalId === machine.logicalId) : targetItem && plan.workloads.find(w => w.kind === 'lambda' && w.stack === targetItem.stack.name && w.logicalId === targetItem.id);
      if (!w) { results.push(`target ${target?.Id ?? index + 1} has no mapped workload`); continue; }
      const properties = { ...p, ...(scheduler ? { Target: target } : { Targets: [target] }) }; delete properties.EventPattern;
      let problem;
      const rule = readRule(properties, { type: i.r.Type, name: key(i), title, arn, find: () => ({ name: w.name, send() {} }), refuse: reason => { problem = reason; } });
      if (!rule) { results.push(`target ${target?.Id ?? index + 1}: ${problem ?? 'unsupported schedule'}`); continue; }
      const name = `schedule-${kebab(i.id).slice(0, 40)}-${createHash('sha256').update(`${key(i)}/${index}`).digest('hex').slice(0, 8)}`;
      const description = { properties, type: i.r.Type, name: key(i), title, arn, account, target: { kind: machine ? 'machine' : 'lambda', arn: target.Arn } };
      plan.workloads.push({ name, stack: i.stack.name, logicalId: i.id, kind: 'schedule', image: 'fridge-node:24', command: ['node', '/tfm/schedule-service.mjs'], environment: { TFM_SCHEDULE_JSON: JSON.stringify(description), TFM_TARGET_URL: `http://${w.name}:8080/${machine ? '' : 'invoke'}`, AWS_REGION: machine ? w.environment.AWS_REGION : region }, ...(machine ? { secretEnv: w.secretEnv } : {}), service: {}, volumes: [], scaleToZero: false });
      starters.push(name);
      if (machine) row(targetItem).detail += `; ${scheduler ? 'schedule' : 'EventBridge rule'} ${key(i)} starts it in deployment`;
    }
    if (!targets.length) results.push('no targets');
    if (p.EventPattern) results.push('event pattern delivery is available only in a local run');
    outcome(i, starters.length ? 'mapped' : 'not-mapped', [...(starters.length ? [`scheduled workloads ${starters.join(', ')}`] : []), ...results].join('; '));
  }

}
