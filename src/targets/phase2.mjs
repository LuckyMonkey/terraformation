import { createHash } from 'node:crypto';
import { kebab } from './fridge.mjs';
// Translate adapter-facing resources using the same physical identities as the deployment record.
export function phase2(plan, record) {
  const { assembly, resolver } = plan;
  const items = assembly.stacks.flatMap(stack => Object.entries(stack.template.Resources ?? {}).map(([id, r]) => ({ stack, id, r })));
  const key = i => `${i.stack.name}/${i.id}`;
  const props = i => record.fill(resolver.resolve(i.r.Properties ?? {}, resolver.ctx(i.stack, i.id, `Resources.${i.id}.Properties`)));
  const rec = i => record.stacks.find(s => s.StackName === (i.stack.properties.stackName ?? i.stack.name)).Resources.find(r => r.LogicalResourceId === i.id);
  const all = type => items.filter(i => i.r.Type === type);
  const outcome = (i, status, detail) => { const r = plan.rows.find(r => r.stack === i.stack.name && r.logicalId === i.id); if (r) Object.assign(r, { outcome: status, detail }); };
  const workloadByArn = new Map(all('AWS::Lambda::Function').flatMap(i => { const w = plan.workloads.find(w => w.stack === i.stack.name && w.logicalId === i.id); return w ? [[rec(i).Attributes.Arn, w.name]] : []; }));
  const workloadFor = uri => [...workloadByArn].find(([arn]) => String(uri ?? '').includes(arn))?.[1] ?? null;
  plan.sources = new Map();
  plan.queues = record.provision.queues;
  plan.tables = record.provision.tables;
  plan.notifications = record.provision.notifications.map(n => ({ ...n, workload: n.target === 'lambda' ? workloadFor(n.arn) : undefined }));
  for (const i of items) {
    if (['AWS::SQS::Queue', 'AWS::DynamoDB::Table', 'AWS::DynamoDB::GlobalTable'].includes(i.r.Type)) outcome(i, 'mapped', i.r.Type.includes('SQS') ? 'queue adapter' : 'DynamoDB adapter');
    if (i.r.Type === 'AWS::SQS::QueuePolicy') outcome(i, 'folded', 'queue adapter policy');
    if (i.r.Type === 'Custom::S3AutoDeleteObjects') outcome(i, 'folded', 'no-op in development');
    if (i.r.Type === 'Custom::S3BucketNotifications') outcome(i, 'mapped', 'S3 adapter notifications');
  }
  const integrations = new Map(all('AWS::ApiGatewayV2::Integration').map(i => [rec(i).PhysicalResourceId, { item: i, ...props(i) }]));
  const authorizers = new Map(all('AWS::ApiGatewayV2::Authorizer').map(i => [rec(i).PhysicalResourceId, { item: i, ...props(i) }]));
  plan.apis = all('AWS::ApiGatewayV2::Api').map(i => {
    const p = props(i), id = rec(i).PhysicalResourceId;
    const stages = all('AWS::ApiGatewayV2::Stage').filter(s => props(s).ApiId === id).map(s => props(s).StageName);
    const routes = all('AWS::ApiGatewayV2::Route').filter(r => props(r).ApiId === id).map(r => {
      const rp = props(r), integration = integrations.get(String(rp.Target ?? '').replace(/^integrations\//, ''));
      const auth = authorizers.get(rp.AuthorizerId);
      const issuer = auth?.JwtConfiguration?.Issuer?.includes('cognito-idp.') ? plan.cognito.issuer : auth?.JwtConfiguration?.Issuer;
      const authorization = auth?.AuthorizerType === 'JWT' ? { type: 'jwt', issuer, jwks: `${String(issuer ?? '').replace(/\/$/, '')}/.well-known/jwks.json`, audience: auth.JwtConfiguration?.Audience ?? [], identitySource: auth.IdentitySource ?? [], scopes: rp.AuthorizationScopes ?? [] } : auth ? { type: 'request', workload: workloadFor(auth.AuthorizerUri), identitySource: auth.IdentitySource ?? [] } : rp.AuthorizationType === 'CUSTOM' ? { type: 'request', workload: null, identitySource: [] } : null;
      const response = all('AWS::ApiGatewayV2::RouteResponse').some(x => props(x).RouteId === rec(r).PhysicalResourceId && props(x).RouteResponseKey === '$default');
      return { routeKey: rp.RouteKey, workload: workloadFor(integration?.IntegrationUri), authorization, ...(p.ProtocolType === 'WEBSOCKET' ? { routeResponse: response } : {}) };
    });
    outcome(i, 'mapped', p.ProtocolType === 'WEBSOCKET' ? 'WebSocket gateway workload' : 'HTTP router');
    const gateway = `ws-${kebab(i.id).slice(0, 45)}-${createHash('sha256').update(key(i)).digest('hex').slice(0, 8)}`;
    const api = { name: p.Name ?? id, protocol: p.ProtocolType, endpoint: rec(i).Attributes.ApiEndpoint, cors: p.CorsConfiguration ?? null, stages, routes, ...(p.ProtocolType === 'WEBSOCKET' ? { routeSelectionExpression: p.RouteSelectionExpression, callbackUrl: `http://${gateway}:8081/@connections`, gateway } : {}) };
    if (p.ProtocolType === 'WEBSOCKET') {
      plan.workloads.push({ name: gateway, stack: i.stack.name, logicalId: i.id, kind: 'websocket', image: 'fridge-node:24', command: ['node', '/tfm/websocket-gateway.mjs'], environment: { TFM_WEBSOCKET_API: JSON.stringify(api), AWS_REGION: String(i.stack.environment ?? '').split('/')[3] || 'us-east-1' }, secretEnv: { TFM_WEBSOCKET_SECRET: { name: `${gateway}-auth`, key: 'secret' }, AWS_ACCESS_KEY_ID: { name: `${gateway}-auth`, key: 'access-key-id' }, AWS_SECRET_ACCESS_KEY: { name: `${gateway}-auth`, key: 'secret-access-key' } }, service: { ports: [{ name: 'websocket', port: 8080, protocol: 'TCP' }, { name: 'management', port: 8081, protocol: 'TCP' }] }, volumes: [], scaleToZero: false });
      plan.websocketCallbacks ??= []; plan.websocketCallbacks.push({ from: `${rec(i).Attributes.ApiEndpoint.replace(/^wss:/, 'https:')}/${stages.find(s => s !== '$default') ?? ''}`.replace(/\/$/, ''), to: `http://${gateway}:8081`, secret: `${gateway}-auth`, region: String(i.stack.environment ?? '').split('/')[3] || 'us-east-1' });
    }
    return plan.sources.set(key(i), api).get(key(i));
  });
  for (const i of items.filter(i => i.r.Type.startsWith('AWS::ApiGatewayV2::') && i.r.Type !== 'AWS::ApiGatewayV2::Api')) {
    if (['AWS::ApiGatewayV2::Route', 'AWS::ApiGatewayV2::Integration', 'AWS::ApiGatewayV2::Stage', 'AWS::ApiGatewayV2::Authorizer', 'AWS::ApiGatewayV2::RouteResponse'].includes(i.r.Type)) outcome(i, 'folded', 'API gateway description');
  }
  const bucketNames = new Map(all('AWS::S3::Bucket').map(i => [rec(i).PhysicalResourceId, plan.storage.find(s => s.stack === i.stack.name && s.logicalId === i.id)?.name ?? plan.storage.find(s => s.bucket === `\${tfm:${key(i)}}`)?.name]));
  plan.functions = all('AWS::CloudFront::Function').map(i => { const p = props(i); outcome(i, 'mapped', 'router function code'); return plan.sources.set(key(i), { name: p.Name ?? i.id, arn: rec(i).Attributes.FunctionARN, code: p.FunctionCode, runtime: p.FunctionConfig?.Runtime, keyValueStores: p.FunctionConfig?.KeyValueStoreAssociations ?? [] }).get(key(i)); });
  plan.keyValueStores = all('AWS::CloudFront::KeyValueStore').map(i => { const p = props(i); outcome(i, 'mapped', 'router key-value store'); return plan.sources.set(key(i), { name: p.Name ?? i.id, arn: rec(i).Attributes.Arn, ...(p.ImportSource ? { source: p.ImportSource } : {}) }).get(key(i)); });
  plan.sites = all('AWS::CloudFront::Distribution').map(i => {
    const p = props(i).DistributionConfig ?? {}; outcome(i, 'mapped', 'router static site');
    return plan.sources.set(key(i), { domainName: rec(i).Attributes.DomainName, defaultRootObject: p.DefaultRootObject ?? null, errorResponses: p.CustomErrorResponses ?? [], origins: (p.Origins ?? []).map(o => ({ id: o.Id, domainName: o.DomainName, storage: [...bucketNames].find(([name]) => String(o.DomainName).startsWith(`${name}.s3.`))?.[1] ?? null, originPath: o.OriginPath ?? '', customOrigin: o.CustomOriginConfig ?? null })), defaultBehavior: p.DefaultCacheBehavior, behaviors: p.CacheBehaviors ?? [] }).get(key(i));
  });
  plan.sitePolicies = items.filter(i => ['AWS::CloudFront::OriginAccessControl','AWS::CloudFront::ResponseHeadersPolicy','AWS::CloudFront::OriginRequestPolicy','AWS::CloudFront::CachePolicy'].includes(i.r.Type)).map(i => { outcome(i, 'folded', 'router site policy'); return { id: rec(i).PhysicalResourceId, kind: i.r.Type.split('::').pop(), configuration: props(i) }; });
}
