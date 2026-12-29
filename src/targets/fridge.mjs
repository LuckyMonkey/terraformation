import { createHash } from 'node:crypto';
import { Resolver } from '../resolve.mjs';

export const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;

export function kebab(value) {
  return String(value).replace(/[A-Fa-f0-9]{8}(?=[A-Z][a-z])|[A-Fa-f0-9]{8}$/, '')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2').replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase()
    .replace(/\b([a-z0-9]+)(-\1)+\b/g, '$1') || 'workload';
}
function shortHash(value) { return createHash('sha256').update(value).digest('hex').slice(0, 8); }
function key(stack, id) { return `${stack.name}/${id}`; }
function ctx(resolver, item) { return resolver.ctx(item.stack, item.id, `Resources.${item.id}.Properties`); }
function resourcesOf(assembly) {
  const result = new Map();
  for (const stack of assembly.stacks) for (const [id, r] of Object.entries(stack.template.Resources ?? {})) result.set(key(stack, id), { stack, id, r });
  return result;
}
function references(value, found = []) {
  if (Array.isArray(value)) value.forEach(v => references(v, found));
  else if (value && typeof value === 'object') {
    if (value.Ref) found.push(value.Ref);
    if (value['Fn::GetAtt']) found.push(Array.isArray(value['Fn::GetAtt']) ? value['Fn::GetAtt'][0] : String(value['Fn::GetAtt']).split('.')[0]);
    Object.values(value).forEach(v => references(v, found));
  }
  return found;
}
function customHelpers(resources) {
  const result = new Map();
  for (const item of resources.values()) {
    if (!item.r.Type?.startsWith('Custom::') && item.r.Type !== 'AWS::CloudFormation::CustomResource') continue;
    for (const target of references(item.r.Properties?.ServiceToken)) {
      const handler = resources.get(`${item.stack.name}/${target}`);
      if (!handler || handler.r.Type !== 'AWS::Lambda::Function') continue;
      result.set(key(handler.stack, handler.id), key(item.stack, item.id));
      const marker = handler.id.toLowerCase().indexOf('providerframework');
      if (marker < 0) continue;
      const prefix = handler.id.slice(0, marker).toLowerCase();
      for (const sibling of resources.values()) if (sibling.stack.name === item.stack.name && sibling.r.Type === 'AWS::Lambda::Function' && sibling.id.toLowerCase().startsWith(`${prefix}providerframework`)) result.set(key(sibling.stack, sibling.id), key(item.stack, item.id));
    }
  }
  return result;
}
function nameFactory() {
  const used = new Map();
  return (logicalId, identity) => {
    const base = kebab(logicalId).slice(0, 63).replace(/-+$/, '') || 'workload';
    if (!used.has(base)) { used.set(base, identity); return base; }
    const suffix = shortHash(identity); let name = `${base.slice(0, 63 - suffix.length - 1)}-${suffix}`; let n = 2;
    while ([...used.keys()].includes(name)) name = `${base.slice(0, 63 - suffix.length - String(n).length - 2)}-${suffix}-${n++}`;
    used.set(name, identity); return name;
  };
}

export function mapFridge(assembly, options = {}) {
  const resolver = options.resolver ?? new Resolver(assembly, options);
  const resources = resourcesOf(assembly); const helperTargets = customHelpers(resources); const makeName = nameFactory();
  const rows = [], workloads = [], volumes = [], storage = [], secrets = [], allowedConnections = [];
  const cognito = { issuer: null, clientId: null, callbackUrls: [], logoutUrls: [], oauthScopes: [], oauthFlows: [], supportedIdentityProviders: [] };
  const mapped = new Set();
  const row = (item, outcome, detail) => rows.push({ stack: item.stack.name, logicalId: item.id, type: item.r.Type, outcome, detail });
  const addWorkload = (item, spec) => { const workload = { name: makeName(item.id, key(item.stack, item.id)), stack: item.stack.name, logicalId: item.id, ...spec }; workloads.push(workload); mapped.add(key(item.stack, item.id)); return workload; };

  for (const item of resources.values()) {
    if (item.r.Type !== 'AWS::Lambda::Function' || helperTargets.has(key(item.stack, item.id))) continue;
    const p = resolver.resolve(item.r.Properties ?? {}, ctx(resolver, item)); const code = p.Code ?? {};
    const source = code.S3Key ?? code.ImageUri ?? ''; const asset = String(source).replace(/\.zip$/, '').split(':').pop() || null;
    addWorkload(item, { kind: 'lambda', image: 'fridge-node:24', handler: p.Handler ?? 'index.handler', runtime: p.Runtime ?? null, asset, environment: p.Environment?.Variables ?? {}, memory: p.MemorySize ?? 128, service: {}, volumes: [], scaleToZero: true });
    row(item, 'mapped', `Lambda workload ${kebab(item.id)}`);
  }
  for (const item of resources.values()) {
    if (item.r.Type !== 'AWS::ECS::TaskDefinition') continue;
    const p = resolver.resolve(item.r.Properties ?? {}, ctx(resolver, item));
    for (const [index, container] of (p.ContainerDefinitions ?? []).entries()) {
      const suffix = String(container.Name ?? '').toLowerCase() === 'main' ? '' : `-${container.Name ?? index + 1}`;
      const child = { ...item, id: `${item.id.replace(/[A-Fa-f0-9]{8}$/, '')}${suffix}` };
      addWorkload(child, { source: item.id, kind: 'ecs', image: container.Image, command: container.EntryPoint ?? null, args: container.Command ?? null, handler: null, runtime: null, asset: null, environment: Object.fromEntries((container.Environment ?? []).map(e => [e.Name, e.Value])), memory: container.Memory ?? container.MemoryReservation ?? p.Memory ?? null, cpu: container.Cpu ?? p.Cpu ?? null, service: { ports: (container.PortMappings ?? []).map(port => ({ port: port.ContainerPort, protocol: port.Protocol ?? 'tcp' })) }, volumes: [], scaleToZero: false });
    }
    row(item, 'mapped', `ECS workload(s) from ${kebab(item.id)}; containers without EntryPoint use the image entrypoint`);
  }
  for (const item of resources.values()) {
    if (item.r.Type !== 'AWS::RDS::DBInstance') continue;
    const p = resolver.resolve(item.r.Properties ?? {}, ctx(resolver, item)); const name = makeName(item.id, key(item.stack, item.id)); const volume = `${name}-data`; const secret = `${name}-password`;
    volumes.push({ name: volume, type: 'persistent', size: p.AllocatedStorage ?? null }); secrets.push({ name: secret, keys: ['password'], generated: true });
    addWorkload(item, { name, kind: 'postgres', image: 'postgres:16', handler: null, runtime: null, asset: null, environment: { POSTGRES_DB: p.DBName ?? null, POSTGRES_USER: p.MasterUsername ?? null }, passwordSecret: secret, memory: null, service: { ports: [{ port: p.Port ?? 5432, protocol: 'tcp' }] }, volumes: [volume], scaleToZero: false });
    row(item, 'mapped', `Postgres workload ${name}`);
  }
  for (const item of resources.values()) if (item.r.Type === 'AWS::S3::Bucket') {
    const name = makeName(item.id, key(item.stack, item.id)); const bucket = `\${tfm:${item.stack.name}/${item.id}}`;
    volumes.push({ name, type: 'storage', bucket }); storage.push({ name, bucket, adapter: 's3' }); mapped.add(key(item.stack, item.id)); row(item, 'mapped', `storage volume ${name}`);
  }
  for (const item of resources.values()) {
    const itemKey = key(item.stack, item.id);
    if (item.r.Type === 'AWS::Cognito::UserPool') { cognito.issuer = `https://\${tfm:${item.stack.name}/${item.id}.domain}/`; mapped.add(itemKey); row(item, 'mapped', 'keyclognito configuration'); }
    if (item.r.Type === 'AWS::Cognito::UserPoolClient') { const p = resolver.resolve(item.r.Properties ?? {}, ctx(resolver, item)); Object.assign(cognito, { clientId: `\${tfm:${item.stack.name}/${item.id}}`, callbackUrls: p.CallbackURLs ?? [], logoutUrls: p.LogoutURLs ?? [], oauthScopes: p.AllowedOAuthScopes ?? [], oauthFlows: p.AllowedOAuthFlows ?? [], supportedIdentityProviders: p.SupportedIdentityProviders ?? [] }); mapped.add(itemKey); row(item, 'mapped', 'keyclognito configuration'); }
    if (item.r.Type === 'AWS::Cognito::UserPoolDomain') { mapped.add(itemKey); row(item, 'mapped', 'keyclognito configuration'); }
  }
  for (const item of resources.values()) {
    const itemKey = key(item.stack, item.id); if (mapped.has(itemKey) || rows.some(r => r.stack === item.stack.name && r.logicalId === item.id)) continue;
    let outcome = 'not-mapped'; let detail = 'not supported in phase 1; phase 2';
    if (helperTargets.has(itemKey)) { outcome = 'folded'; detail = `custom resource handler; into ${helperTargets.get(itemKey)}`; }
    else if (item.r.Type === 'AWS::EC2::SecurityGroupIngress') { const p = resolver.resolve(item.r.Properties ?? {}, ctx(resolver, item)); allowedConnections.push({ description: p.Description ?? item.id, protocol: p.IpProtocol ?? 'all', fromPort: p.FromPort ?? null, toPort: p.ToPort ?? null, source: p.SourceSecurityGroupId ?? p.CidrIp ?? null, destination: p.GroupId ?? null }); outcome = 'folded'; detail = 'network note; allowed connection'; }
    else if (item.r.Type.startsWith('AWS::EC2::')) { outcome = 'folded'; detail = 'network note'; }
    else if (['AWS::IAM::Role', 'AWS::IAM::Policy', 'AWS::Logs::LogGroup', 'AWS::Lambda::Permission', 'AWS::CDK::Metadata'].includes(item.r.Type)) { outcome = 'folded'; detail = 'workload or platform target'; }
    else if (item.r.Type === 'AWS::ECS::Cluster') { outcome = 'folded'; detail = 'ECS task workloads'; }
    else if (item.r.Type === 'AWS::RDS::DBSubnetGroup') { outcome = 'folded'; detail = 'Postgres workload'; }
    else if (item.r.Type.startsWith('AWS::SecretsManager::')) { outcome = 'folded'; detail = 'generated Kubernetes Secret for RDS workload'; }
    else if (item.r.Type === 'AWS::S3::BucketPolicy') { outcome = 'folded'; detail = 'S3 storage adapter'; }
    else if (item.r.Type.startsWith('AWS::ApiGatewayV2::') || item.r.Type.startsWith('AWS::CloudFront::')) detail = 'router/static site mapping is phase 2';
    else if (item.r.Type === 'AWS::StepFunctions::StateMachine') detail = 'state-machine runner is phase 3';
    else if (item.r.Type.startsWith('AWS::BedrockAgentCore::')) detail = 'AWS-only service has no phase 1 mapping';
    else if (item.r.Type.startsWith('Custom::') || item.r.Type === 'AWS::CloudFormation::CustomResource') detail = 'deploy-time hooks are phase 3';
    row(item, outcome, detail);
  }
  rows.sort((a, b) => a.stack.localeCompare(b.stack) || a.logicalId.localeCompare(b.logicalId));
  return { resolver, helperTargets, rows, workloads, volumes, storage, secrets, cognito, allowedConnections, graphNotes: { network: rows.some(r => r.detail.includes('network note')) }, assembly };
}
