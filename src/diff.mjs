// The assembly reader captures content hashes; comparison does not access the filesystem.
const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
};
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const category = type => {
  if (type === 'AWS::Lambda::Function') return 'functions';
  if (['AWS::ApiGatewayV2::Route', 'AWS::ApiGateway::Method', 'AWS::Lambda::Url'].includes(type)) return 'routes';
  if (['AWS::Lambda::EventSourceMapping', 'AWS::Events::Rule', 'AWS::Scheduler::Schedule'].includes(type)) return 'triggers';
  if (type === 'AWS::StepFunctions::StateMachine') return 'stateMachines';
  if (['AWS::ApiGatewayV2::Authorizer', 'AWS::ApiGateway::Authorizer'].includes(type)) return 'authorizers';
  return 'otherResources';
};
export function diffAssemblies(before, after) {
  const result = { functions: [], functionsCode: [], functionsSettings: [], routes: [], triggers: [], stateMachines: [], authorizers: [], otherResources: [] };
  const entries = assembly => new Map(assembly.stacks.flatMap(stack => Object.entries(stack.template.Resources ?? {}).map(([id, resource]) => [`${stack.name}/${id}`, { stack: stack.name, logicalId: id, resource }])));
  const a = entries(before), b = entries(after);
  const keys = [...new Set([...a.keys(), ...b.keys()])].sort((x, y) => { const left = a.get(x) ?? b.get(x), right = a.get(y) ?? b.get(y); return left.stack.localeCompare(right.stack) || left.logicalId.localeCompare(right.logicalId); });
  const emit = (item, change) => ({ stack: item.stack, logicalId: item.logicalId, change });
  for (const key of keys) {
    const old = a.get(key), next = b.get(key);
    if (old?.resource.Type === 'AWS::Lambda::Function' && next?.resource.Type === 'AWS::Lambda::Function') {
      const p = old.resource.Properties ?? {}, q = next.resource.Properties ?? {};
      const oldHash = before.assetHashes?.[key], newHash = after.assetHashes?.[key];
      if (oldHash !== undefined && newHash !== undefined ? oldHash !== newHash : !equal(p.Code, q.Code)) result.functionsCode.push({ stack: old.stack, logicalId: old.logicalId });
      const settings = [...new Set([...Object.keys(p), ...Object.keys(q)])].filter(k => k !== 'Code' && !equal(p[k], q[k])).sort();
      if (settings.length) result.functionsSettings.push({ stack: old.stack, logicalId: old.logicalId, keys: settings });
      continue;
    }
    if (old && next && old.resource.Type === next.resource.Type) {
      if (!equal(old.resource, next.resource)) result[category(old.resource.Type)].push(emit(old, 'changed'));
    } else {
      if (old) result[category(old.resource.Type)].push(emit(old, 'removed'));
      if (next) result[category(next.resource.Type)].push(emit(next, 'added'));
    }
  }
  return result;
}
