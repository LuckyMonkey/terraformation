// The deployment record: what CloudFormation would answer about the deployed stacks (describe-stacks: ids, status,
// outputs, tags, templates), with every reference resolved to the value its platform stand-in really has, plus the
// list of resources the platform adaptors must create (buckets, queues, tables, notifications).
// Apps that discover their deployment through describe-stacks (AWS Studio does) then find a completed deployment,
// served by the wrap's CloudFormation adaptor, without changing a line.
// Physical names follow CloudFormation's own rule when a template gives none: <stack>-<logical id>-<suffix>, here with
// a stable hash suffix, so the same assembly always gives the same names (and the adaptors create exactly those).
import { createHash } from 'node:crypto';
import { Resolver, NO_VALUE } from './resolve.mjs';

const hash = (s, n = 12) => createHash('sha256').update(s).digest('hex').slice(0, n);
const TOKEN = /\$\{tfm:([^}]+)\}/g;
const LIMITS = { 'AWS::S3::Bucket': 63, 'AWS::SQS::Queue': 80, 'AWS::Lambda::Function': 64, 'AWS::IAM::Role': 64,
  'AWS::DynamoDB::Table': 255, 'AWS::DynamoDB::GlobalTable': 255, 'AWS::Logs::LogGroup': 512, 'AWS::StepFunctions::StateMachine': 80, 'AWS::SNS::Topic': 256 };
const NAME_PROPERTY = { 'AWS::S3::Bucket': 'BucketName', 'AWS::SQS::Queue': 'QueueName', 'AWS::Lambda::Function': 'FunctionName',
  'AWS::IAM::Role': 'RoleName', 'AWS::DynamoDB::Table': 'TableName', 'AWS::DynamoDB::GlobalTable': 'TableName',
  'AWS::Logs::LogGroup': 'LogGroupName', 'AWS::Cognito::UserPool': 'UserPoolName', 'AWS::StepFunctions::StateMachine': 'StateMachineName', 'AWS::Events::EventBus': 'Name', 'AWS::SNS::Topic': 'TopicName' };

function stackEnv(stack) {
  const [account, region] = String(stack.environment ?? '').replace(/^aws:\/\//, '').split('/');
  return { account: /^\d{12}$/.test(account) ? account : '000000000000', region: region && region !== 'unknown-region' ? region : 'us-east-1' };
}

function generatedName(stack, id, type, fifo) {
  const limit = LIMITS[type] ?? 128, suffix = '-' + hash(`${stack.name}/${id}`, 12).toLowerCase();
  let base = `${stack.name}-${id}`;
  if (type === 'AWS::S3::Bucket') base = base.toLowerCase().replace(/[^a-z0-9-]/g, '-');
  base = base.slice(0, limit - suffix.length - (fifo ? 5 : 0)).replace(/[-.]+$/, '');
  return base + suffix + (fifo ? '.fifo' : '');
}

export function deploymentRecord(assembly, options = {}) {
  // Parameters a deploy command supplies (no Default): a Secrets Manager ARN becomes a platform secret the adaptors
  // create empty (values are set on the platform, never here); anything else must be given in options.parameters.
  const parameters = JSON.parse(JSON.stringify(options.parameters ?? {})), secrets = [], missing = [];
  for (const stack of assembly.stacks) {
    const { account, region } = stackEnv(stack);
    for (const [name, p] of Object.entries(stack.template.Parameters ?? {})) {
      if (p.Default !== undefined || parameters[stack.name]?.[name] !== undefined) continue;
      if (/secretsmanager/.test(p.AllowedPattern ?? '')) {
        const id = `${stack.name}-${name}`.slice(0, 200), arn = `arn:aws:secretsmanager:${region}:${account}:secret:${id}-${hash(id, 6)}`;
        (parameters[stack.name] ??= {})[name] = arn;
        secrets.push({ stack: stack.name, parameter: name, name: id, arn, description: p.Description ?? '' });
      } else { (parameters[stack.name] ??= {})[name] = ''; missing.push(`${stack.name}/${name}`); }
    }
  }
  options = { ...options, parameters };
  const resolver = new Resolver(assembly, options);
  const created = options.created ?? '2026-01-01T00:00:00.000Z';
  const clientIds = options.cognitoClientIds ?? {};
  const physical = new Map(), unresolved = new Set();
  const provision = { buckets: [], queues: [], tables: [], notifications: [], secrets };

  // First pass: the physical name (Ref value) and attributes of every resource.
  const attributes = new Map();
  for (const stack of assembly.stacks) {
    const { account, region } = stackEnv(stack);
    for (const [id, r] of Object.entries(stack.template.Resources ?? {})) {
      const props = r.Properties ?? {}, type = r.Type;
      const ctx = resolver.ctx(stack, id, `Resources.${id}.Properties`);
      const given = NAME_PROPERTY[type] && props[NAME_PROPERTY[type]] !== undefined ? resolver.resolve(props[NAME_PROPERTY[type]], ctx) : undefined;
      const explicit = typeof given === 'string' && !given.includes('${tfm:') ? given : undefined;
      const fifo = (type === 'AWS::SQS::Queue' && props.FifoQueue === true) || (type === 'AWS::SNS::Topic' && props.FifoTopic === true);
      let ref = explicit ?? generatedName(stack, id, type, fifo), attrs = {};
      if (type === 'AWS::S3::Bucket') attrs = { Arn: `arn:aws:s3:::${ref}`, DomainName: `${ref}.s3.amazonaws.com`,
        RegionalDomainName: `${ref}.s3.${region}.amazonaws.com`, DualStackDomainName: `${ref}.s3.dualstack.${region}.amazonaws.com`,
        WebsiteURL: `http://${ref}.s3-website-${region}.amazonaws.com` };
      else if (type === 'AWS::SQS::Queue') { const name = ref; ref = `https://sqs.${region}.amazonaws.com/${account}/${name}`;
        attrs = { Arn: `arn:aws:sqs:${region}:${account}:${name}`, QueueName: name, QueueUrl: ref }; }
      else if (type === 'AWS::SNS::Topic') { const name = ref; ref = `arn:aws:sns:${region}:${account}:${name}`; attrs = { TopicName: name }; }
      else if (type === 'AWS::Lambda::Function') attrs = { Arn: `arn:aws:lambda:${region}:${account}:function:${ref}` };
      else if (type === 'AWS::IAM::Role') attrs = { Arn: `arn:aws:iam::${account}:role/${ref}`, RoleId: 'AROA' + hash(ref, 17).toUpperCase() };
      else if (type === 'AWS::Logs::LogGroup') attrs = { Arn: `arn:aws:logs:${region}:${account}:log-group:${ref}:*` };
      else if (type === 'AWS::DynamoDB::Table' || type === 'AWS::DynamoDB::GlobalTable')
        attrs = { Arn: `arn:aws:dynamodb:${region}:${account}:table/${ref}`, StreamArn: `arn:aws:dynamodb:${region}:${account}:table/${ref}/stream/${created.slice(0, 23)}`, TableId: hash(ref, 32) };
      else if (type === 'AWS::ApiGatewayV2::Api') { ref = hash(`${stack.name}/${id}`, 10); attrs = { ApiEndpoint: `${props.ProtocolType === 'WEBSOCKET' ? 'wss' : 'https'}://${ref}.execute-api.${region}.amazonaws.com` }; }
      else if (type === 'AWS::CloudFront::Distribution') { ref = hash(`${stack.name}/${id}`, 14).toUpperCase(); attrs = { DomainName: `${ref.toLowerCase()}.cloudfront.net` }; }
      else if (type === 'AWS::CloudFront::Function') attrs = { FunctionARN: `arn:aws:cloudfront::${account}:function/${ref}` };
      else if (type === 'AWS::CloudFront::KeyValueStore') attrs = { Arn: `arn:aws:cloudfront::${account}:key-value-store/${ref}` };
      else if (type === 'AWS::Cognito::UserPool') { ref = `${region}_${hash(`${stack.name}/${id}`, 9).replace(/[0-9]/g, d => 'ABCDEFGHIJ'[d])}`;
        attrs = { Arn: `arn:aws:cognito-idp:${region}:${account}:userpool/${ref}`, ProviderName: `cognito-idp.${region}.amazonaws.com/${ref}`,
          ProviderURL: `https://cognito-idp.${region}.amazonaws.com/${ref}`, UserPoolId: ref }; }
      else if (type === 'AWS::Cognito::UserPoolClient') { const given = clientIds[`${stack.name}/${id}`]; ref = typeof given === 'string' && given && !given.includes('${tfm:') ? given : hash(`${stack.name}/${id}`, 26); attrs = { ClientId: ref, Name: props.ClientName ?? id }; }
      else if (type === 'AWS::Cognito::UserPoolDomain') { const d = resolver.resolve(props.Domain ?? id, ctx); ref = typeof d === 'string' ? d : generatedName(stack, id, type);
        attrs = { CloudFrontDistribution: `${hash(ref, 14)}.cloudfront.net` }; }
      else if (type === 'AWS::StepFunctions::StateMachine') { const name = ref; ref = `arn:aws:states:${region}:${account}:stateMachine:${name}`; attrs = { Arn: ref, Name: name }; }
      else if (type === 'AWS::Events::EventBus') { ref = explicit ?? generatedName(stack, id, type); attrs = { Arn: `arn:aws:events:${region}:${account}:event-bus/${ref}`, Name: ref }; }
      else ref = explicit ?? `${id}-${hash(`${stack.name}/${id}`, 12)}`;
      // What a stand-in really answers for an attribute (a database's host and port), given by the target.
      Object.assign(attrs, options.attributes?.[`${stack.name}/${id}`]);
      physical.set(`${stack.name}/${id}`, ref);
      attributes.set(`${stack.name}/${id}`, attrs);
    }
  }
  // Attributes no stand-in defines (an ECS cluster's Arn, a security group's GroupId) get a stable placeholder in the
  // right shape, listed as synthetic so the report shows what no adaptor backs yet.
  const synthetic = new Set();
  const typeOf = key => { const st = assembly.stacks.find(x => key.startsWith(x.name + '/')); return st?.template.Resources?.[key.slice(st.name.length + 1)]?.Type; };
  const lookup = token => {
    // An attribute name may itself contain dots (Endpoint.Address): the key ends at the first dot after the stack.
    const dot = token.indexOf('.', token.lastIndexOf('/')), key = dot < 0 ? token : token.slice(0, dot), attr = dot < 0 ? '' : token.slice(dot + 1);
    if (!attr) return physical.get(token);
    const a = attributes.get(key);
    if (a && a[attr] !== undefined) return a[attr];
    if (!physical.has(key)) return undefined;
    synthetic.add(token);
    const st = assembly.stacks.find(x => key.startsWith(x.name + '/')), { account, region } = stackEnv(st);
    const [, service = 'unknown', kind = 'resource'] = String(typeOf(key)).split('::');
    if (attr === 'Arn' || attr.endsWith('Arn')) return `arn:aws:${service.toLowerCase()}:${region}:${account}:${kind.toLowerCase()}/${physical.get(key)}`;
    return `${attr.replace(/[^A-Za-z0-9]/g, '').toLowerCase()}-${hash(token, 17)}`;
  };
  const endpoints = Object.entries(options.endpoints ?? {}).sort((a, b) => b[0].length - a[0].length);
  const endpoint = v => { for (const [from, to] of endpoints) if (v === from || v.startsWith(from.replace(/\/$/, '') + '/')) return to.replace(/\/$/, '') + v.slice(from.replace(/\/$/, '').length); return v; };
  const fill = value => {
    if (typeof value === 'string') return endpoint(value.replace(TOKEN, (m, token) => { const v = lookup(token); if (v === undefined) { unresolved.add(token); return ''; } return String(v); }));
    if (Array.isArray(value)) return value.map(fill);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v)]));
    return value;
  };

  // Endpoints: an AWS URL a stand-in really serves elsewhere (Cognito's hosted UI at the app's public sign-in origin).
  // Each output value starting with a mapped prefix is rewritten to the fridge URL, so the app reads where to go.
  // Second pass: stacks as describe-stacks returns them, and what the adaptors must create.
  const stacks = [];
  for (const stack of assembly.stacks) {
    const { account, region } = stackEnv(stack);
    const outputs = [];
    for (const [key, o] of Object.entries(stack.template.Outputs ?? {})) {
      const ctx = resolver.ctx(stack, '<output>', `Outputs.${key}`);
      if (o.Condition && !resolver.condition(o.Condition, ctx)) continue;
      const value = fill(resolver.resolve(o.Value, ctx));
      if (value === NO_VALUE) continue;
      const out = { OutputKey: key, OutputValue: endpoint(Array.isArray(value) ? value.join(',') : String(value)) };
      if (o.Description) out.Description = o.Description;
      if (o.Export?.Name !== undefined) out.ExportName = String(fill(resolver.resolve(o.Export.Name, ctx)));
      outputs.push(out);
    }
    const tags = stack.properties.tags;
    stacks.push({
      StackName: stack.properties.stackName ?? stack.name,
      StackId: `arn:aws:cloudformation:${region}:${account}:stack/${stack.properties.stackName ?? stack.name}/${[8, 4, 4, 4, 12].map((n, i) => hash(`${stack.name}#${i}`, n)).join('-')}`,
      Description: stack.template.Description,
      CreationTime: created, LastUpdatedTime: created, StackStatus: 'CREATE_COMPLETE', DisableRollback: false,
      Parameters: Object.entries(stack.template.Parameters ?? {}).map(([k, p]) => ({ ParameterKey: k, ParameterValue: String(options.parameters?.[stack.name]?.[k] ?? p.Default ?? '') })),
      Outputs: outputs,
      Tags: Array.isArray(tags) ? tags : Object.entries(tags ?? {}).map(([Key, Value]) => ({ Key, Value: String(Value) })),
      DriftInformation: { StackDriftStatus: 'NOT_CHECKED' },
      templateFile: stack.properties.templateFile,
      Resources: Object.entries(stack.template.Resources ?? {}).filter(([, r]) => r.Type !== 'AWS::CDK::Metadata')
        .map(([id, r]) => ({ LogicalResourceId: id, PhysicalResourceId: endpoint(physical.get(`${stack.name}/${id}`)), ResourceType: r.Type, Attributes: Object.fromEntries(Object.entries(attributes.get(`${stack.name}/${id}`)).map(([k, v]) => [k, endpoint(v)])) }))
    });

    for (const [id, r] of Object.entries(stack.template.Resources ?? {})) {
      const p = fill(resolver.resolve(r.Properties ?? {}, resolver.ctx(stack, id, `Resources.${id}.Properties`)));
      const name = physical.get(`${stack.name}/${id}`), a = attributes.get(`${stack.name}/${id}`);
      const base = { stack: stack.name, logicalId: id };
      if (r.Type === 'AWS::S3::Bucket') provision.buckets.push({ ...base, name, cors: p.CorsConfiguration?.CorsRules ?? [], versioning: p.VersioningConfiguration?.Status === 'Enabled' });
      if (r.Type === 'AWS::SQS::Queue') provision.queues.push({ ...base, name: a.QueueName, url: endpoint(a.QueueUrl), arn: a.Arn, fifo: p.FifoQueue === true,
        visibilityTimeout: p.VisibilityTimeout ?? 30, messageRetentionPeriod: p.MessageRetentionPeriod ?? 345600,
        redrive: p.RedrivePolicy ? { deadLetterTargetArn: p.RedrivePolicy.deadLetterTargetArn, maxReceiveCount: p.RedrivePolicy.maxReceiveCount } : null });
      if (r.Type === 'AWS::DynamoDB::Table' || r.Type === 'AWS::DynamoDB::GlobalTable') provision.tables.push({ ...base, name,
        keySchema: p.KeySchema ?? [], attributeDefinitions: p.AttributeDefinitions ?? [], globalSecondaryIndexes: p.GlobalSecondaryIndexes ?? [], localSecondaryIndexes: p.LocalSecondaryIndexes ?? [], billingMode: p.BillingMode ?? 'PROVISIONED',
        ttlAttribute: p.TimeToLiveSpecification?.Enabled ? p.TimeToLiveSpecification.AttributeName : null, stream: p.StreamSpecification?.StreamViewType ?? null });
      if (r.Type === 'Custom::S3BucketNotifications') {
        const cfg = p.NotificationConfiguration ?? {};
        for (const q of cfg.QueueConfigurations ?? []) provision.notifications.push({ ...base, bucket: p.BucketName, events: q.Events ?? [], target: 'sqs', arn: q.QueueArn, filter: q.Filter ?? null });
        for (const f of cfg.LambdaFunctionConfigurations ?? []) provision.notifications.push({ ...base, bucket: p.BucketName, events: f.Events ?? [], target: 'lambda', arn: f.LambdaFunctionArn, filter: f.Filter ?? null });
      }
    }
  }
  // The values other generated files need to agree on (Keyclognito's client id and pool id, for one).
  const cognito = {};
  for (const [key, value] of physical) {
    const type = assembly.stacks.find(st => key.startsWith(st.name + '/'))?.template.Resources?.[key.slice(key.indexOf('/') + 1)]?.Type;
    if (type === 'AWS::Cognito::UserPoolClient') (cognito.clients ??= {})[key] = value;
    if (type === 'AWS::Cognito::UserPool') (cognito.pools ??= {})[key] = value;
  }
  return { version: 1, stacks, provision, cognito, unresolved: [...unresolved].sort(), synthetic: [...synthetic].sort(), missingParameters: missing, fill };
}
