import { randomInt } from 'node:crypto';
import { localAws } from './local-aws.mjs';
import { calledTriggers } from './local-cognito.mjs';

// What part A creates, with the attributes a template can ask for. A GlobalTable is what CDK's TableV2 makes: locally one table without replicas.
export const provisionable = {
  'AWS::DynamoDB::Table': ['Arn', 'StreamArn'], 'AWS::DynamoDB::GlobalTable': ['Arn', 'StreamArn', 'TableId'],
  'AWS::SNS::Topic': ['TopicArn', 'TopicName'], 'AWS::SNS::Subscription': [],
  'AWS::SecretsManager::Secret': ['Id'], 'AWS::SSM::Parameter': ['Value', 'Type'],
  'AWS::Cognito::UserPool': ['Arn', 'ProviderName', 'ProviderURL'], 'AWS::Cognito::UserPoolClient': [], 'AWS::Cognito::UserPoolDomain': [],
  'AWS::SQS::Queue': ['Arn', 'QueueName', 'QueueUrl'], 'AWS::S3::Bucket': ['Arn'],
};
const sorted = value => Array.isArray(value) ? value.map(sorted).sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, sorted(value[k])])) : value;
const equal = (a,b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const pick = (object, keys) => Object.fromEntries(keys.filter(k => object[k] !== undefined).map(k => [k, object[k]]));

// SNS takes attributes as numbered pairs.
const entries = attributes => Object.fromEntries(Object.entries(attributes).flatMap(([k, v], i) => [[`Attributes.entry.${i + 1}.key`, k], [`Attributes.entry.${i + 1}.value`, typeof v === 'object' ? JSON.stringify(v) : String(v)]]));

export async function provision(assembly, plan, record, config) {
  const client = localAws(config), created = [], existing = [], unavailable = [], values = new Map(), issuers = {};
  const given = config.values ?? {};
  const all = assembly.stacks.flatMap(stack => Object.entries(stack.template.Resources ?? {}).filter(([,r]) => Object.hasOwn(provisionable, r.Type) && (!r.Condition || plan.resolver.condition(r.Condition, plan.resolver.ctx(stack, 'condition')))).map(([id, resource]) => ({ stack, id, resource, key: `${stack.name}/${id}` })));
  for (const item of all) if (Object.hasOwn(given, item.key)) values.set(item.key, {Ref:String(given[item.key])});
  const active = all.filter(item => !Object.hasOwn(given, item.key));
  const fill = value => {
    if (typeof value === 'string') return record.fill(value.replace(/\$\{tfm:([^}]+)\}/g, (whole, token) => { const dot = token.indexOf('.', token.lastIndexOf('/')); const key = dot < 0 ? token : token.slice(0,dot), attr = dot < 0 ? 'Ref' : token.slice(dot+1); return given[token] ?? values.get(key)?.[attr] ?? whole; }));
    if (Array.isArray(value)) return value.map(fill);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) => [k, fill(v)]));
    return value;
  };
  const props = item => fill(plan.resolver.resolve(item.resource.Properties ?? {}, plan.resolver.ctx(item.stack, item.id)));
  const entry = item => record.stacks.find(s => s.StackName === (item.stack.properties.stackName ?? item.stack.name)).Resources.find(r => r.LogicalResourceId === item.id);
  const mismatch = item => { throw Error(`${item.key}: existing resource has different configuration`); };
  const absent = e => ['ResourceNotFoundException', 'QueueDoesNotExist', 'AWS.SimpleQueueService.NonExistentQueue', 'NotFound', 'NoSuchBucket', '404'].includes(e.code);
  for (const item of active.filter(x => x.resource.Type.startsWith('AWS::DynamoDB::'))) {
    const p = props(item), name = entry(item).PhysicalResourceId;
    if (item.resource.Type === 'AWS::DynamoDB::GlobalTable') {
      const elsewhere = (p.Replicas ?? []).length - 1, scaled = (p.BillingMode ?? 'PROVISIONED') === 'PROVISIONED';
      if (elsewhere > 0) unavailable.push({ resource: item.key, reason: `${elsewhere} replica${elsewhere > 1 ? 's' : ''} in other regions: one local table is made` });
      if (scaled) unavailable.push({ resource: item.key, reason: 'capacity settings: the local table has 5 read and 5 write units' });
      const units = scaled ? { ProvisionedThroughput: { ReadCapacityUnits: 5, WriteCapacityUnits: 5 } } : {};
      Object.assign(p, units);
      if (p.GlobalSecondaryIndexes) p.GlobalSecondaryIndexes = p.GlobalSecondaryIndexes.map(x => ({ ...pick(x, ['IndexName', 'KeySchema', 'Projection']), ...units }));
    }
    if (p.TimeToLiveSpecification?.Enabled) unavailable.push({ resource: item.key, reason: 'DynamoDB time to live is not configured locally' });
    const input = { TableName: name, ...pick(p, ['AttributeDefinitions','KeySchema','GlobalSecondaryIndexes','LocalSecondaryIndexes','BillingMode','ProvisionedThroughput','StreamSpecification']) };
    if (input.StreamSpecification) input.StreamSpecification = { StreamEnabled: true, StreamViewType: input.StreamSpecification.StreamViewType };
    let table, exists = true;
    try { table = (await client.call('dynamodb', 'DescribeTable', { TableName: name })).Table; } catch (e) { if (!absent(e)) throw e; exists = false; table = (await client.call('dynamodb', 'CreateTable', input)).TableDescription; }
    for (let i = 0; table.TableStatus !== 'ACTIVE'; i++) { if (i >= 120) throw Error(`${item.key}: table did not become ACTIVE`); await new Promise(r => setTimeout(r, 500)); table = (await client.call('dynamodb', 'DescribeTable', { TableName: name })).Table; }
    const throughput = x => x ? pick(x, ['ReadCapacityUnits', 'WriteCapacityUnits']) : undefined;
    const indexShape = list => (list ?? []).map(x => ({ ...pick(x, ['IndexName','KeySchema','Projection']), ...(input.BillingMode !== 'PAY_PER_REQUEST' && x.ProvisionedThroughput ? { ProvisionedThroughput: throughput(x.ProvisionedThroughput) } : {}) }));
    if ((input.ProvisionedThroughput && !equal(throughput(input.ProvisionedThroughput), throughput(table.ProvisionedThroughput))) || !equal(input.KeySchema, table.KeySchema) || !equal(input.AttributeDefinitions, table.AttributeDefinitions) || !equal(indexShape(input.GlobalSecondaryIndexes), indexShape(table.GlobalSecondaryIndexes)) || !equal(indexShape(input.LocalSecondaryIndexes), indexShape(table.LocalSecondaryIndexes)) || (input.BillingMode ?? 'PROVISIONED') !== (table.BillingModeSummary?.BillingMode ?? 'PROVISIONED') || !equal(input.StreamSpecification ?? { StreamEnabled: false }, table.StreamSpecification ?? { StreamEnabled: false })) mismatch(item);
    values.set(item.key, { Ref: table.TableName, Arn: table.TableArn, ...(table.TableId ? { TableId: table.TableId } : {}), ...(table.LatestStreamArn ? { StreamArn: table.LatestStreamArn } : {}) }); (exists ? existing : created).push(item.key);
  }
  const queues = [];
  for (const item of active.filter(x => x.resource.Type === 'AWS::SQS::Queue')) {
    const p = props(item), name = entry(item).Attributes.QueueName;
    const mapping = ['VisibilityTimeout','MessageRetentionPeriod','DelaySeconds','MaximumMessageSize','ReceiveMessageWaitTimeSeconds','FifoQueue','ContentBasedDeduplication','DeduplicationScope','FifoThroughputLimit','KmsMasterKeyId','KmsDataKeyReusePeriodSeconds','SqsManagedSseEnabled','RedriveAllowPolicy'];
    const attributes = Object.fromEntries(mapping.filter(k => p[k] !== undefined).map(k => [k, typeof p[k] === 'object' ? JSON.stringify(p[k]) : String(p[k])]));
    let url, exists = true;
    try { url = (await client.call('sqs', 'GetQueueUrl', { QueueName: name })).QueueUrl; } catch (e) { if (!absent(e)) throw e; exists = false; url = (await client.call('sqs', 'CreateQueue', { QueueName: name, Attributes: attributes })).QueueUrl; }
    const got = (await client.call('sqs', 'GetQueueAttributes', { QueueUrl: url, AttributeNames: ['All'] })).Attributes;
    const defaults = { VisibilityTimeout: '30', MessageRetentionPeriod: '345600', DelaySeconds: '0', ReceiveMessageWaitTimeSeconds: '0', FifoQueue: 'false', ContentBasedDeduplication: 'false' };
    // The default message size is left out: AWS raised it, and stand-ins differ.
    if (exists) for (const [k,v] of Object.entries({ ...defaults, ...attributes })) if ((got[k] ?? (k === 'FifoQueue' || k === 'ContentBasedDeduplication' ? 'false' : undefined)) !== v) mismatch(item);
    values.set(item.key, { Ref: url, QueueUrl: url, Arn: got.QueueArn, QueueName: name }); queues.push({ item, url, exists, got }); (exists ? existing : created).push(item.key);
  }
  for (const {item, url, exists, got} of queues) {
    const redrive = props(item).RedrivePolicy;
    if (redrive) { if (exists && (!got.RedrivePolicy || !equal({ ...JSON.parse(got.RedrivePolicy), maxReceiveCount: String(JSON.parse(got.RedrivePolicy).maxReceiveCount) }, { ...redrive, maxReceiveCount: String(redrive.maxReceiveCount) }))) mismatch(item); if (!exists) await client.call('sqs', 'SetQueueAttributes', { QueueUrl: url, Attributes: { RedrivePolicy: JSON.stringify(redrive) } }); }
    else if (got.RedrivePolicy) mismatch(item);
  }
  for (const item of active.filter(x => x.resource.Type === 'AWS::S3::Bucket')) {
    const p = props(item), name = entry(item).PhysicalResourceId; let exists = true;
    const ignored = Object.keys(p).filter(k => k !== 'BucketName');
    if (ignored.length) unavailable.push({ resource: item.key, reason: `S3 bucket properties are not configured locally: ${ignored.join(', ')}` });
    try { await client.call('s3', 'HeadBucket', { Bucket: name }); } catch (e) { if (!absent(e)) throw e; exists = false; await client.call('s3', 'CreateBucket', { Bucket: name }); }
    values.set(item.key, { Ref: name, Arn: `arn:aws:s3:::${name}` }); (exists ? existing : created).push(item.key);
  }
  const secrets = new Map(), sensitive = new Set(), poolsById = new Map(), clientPools = new Map(), rotating = new Set();
  const poolKeys = ['UsernameAttributes','AliasAttributes','AutoVerifiedAttributes','Policies','Schema','MfaConfiguration'];
  const clientKeys = ['ExplicitAuthFlows','RefreshTokenValidity','AccessTokenValidity','IdTokenValidity','TokenValidityUnits','AllowedOAuthFlows','AllowedOAuthScopes','AllowedOAuthFlowsUserPoolClient','CallbackURLs','LogoutURLs','DefaultRedirectURI','SupportedIdentityProviders'];
  const reportIgnored = (item, p, keys) => { const ignored = Object.keys(p).filter(k => !keys.includes(k) && p[k] !== false); if (ignored.length) unavailable.push({resource:item.key, reason:`Cognito properties not configured locally: ${ignored.join(', ')}`}); };
  // Compare only requested fields; service responses also contain defaults and metadata.
  const matches = (want, got) => Array.isArray(want) ? Array.isArray(got) && want.length === got.length && want.every(x => got.some(y => matches(x,y))) : want && typeof want === 'object' ? !!got && Object.entries(want).every(([k,v]) => matches(v,got[k])) : want === got;
  for (const item of active.filter(x => x.resource.Type === 'AWS::Cognito::UserPool')) {
    const p = props(item), name = p.UserPoolName ?? entry(item).PhysicalResourceId;
    reportIgnored(item,p,['UserPoolName','LambdaConfig',...poolKeys]);
    const others = Object.keys(p.LambdaConfig ?? {}).filter(k => ![...calledTriggers, 'PreTokenGenerationConfig'].includes(k)); if (others.length) unavailable.push({resource:item.key, reason:`Cognito triggers not called locally: ${others.join(', ')}`});
    let pools = [], token; do { const page = await client.call('cognito-idp','ListUserPools',{MaxResults:60,...(token ? {NextToken:token} : {})}); pools.push(...(page.UserPools ?? []).filter(x => x.Name === name)); token = page.NextToken; } while (token);
    if (pools.length > 1) throw Error(`${item.key}: multiple user pools have the same name`);
    const exists = pools.length > 0, input = {PoolName:name,...pick(p,poolKeys)};
    const pool = exists ? (await client.call('cognito-idp','DescribeUserPool',{UserPoolId:pools[0].Id})).UserPool : (await client.call('cognito-idp','CreateUserPool',input)).UserPool;
    const wanted = pick(p,poolKeys); if (wanted.Schema) { wanted.SchemaAttributes = wanted.Schema; delete wanted.Schema; }
    // Cognito gives a custom attribute back as custom:<name>.
    if (exists && (!matches({...wanted, SchemaAttributes:undefined}, {...pool, SchemaAttributes:undefined}) || (wanted.SchemaAttributes && !wanted.SchemaAttributes.every(x => (pool.SchemaAttributes ?? []).some(y => matches(x,y) || matches({...x,Name:`custom:${x.Name}`},y)))))) mismatch(item);
    const region = String(item.stack.environment ?? '').split('/').pop();
    const provider = `cognito-idp.${region && region !== 'unknown-region' ? region : 'us-east-1'}.amazonaws.com/${pool.Id}`, issuer = `https://${provider}`;
    values.set(item.key,{Ref:pool.Id, Arn:pool.Arn, ProviderName:provider, ProviderURL:issuer});
    const tokenConfig = p.LambdaConfig?.PreTokenGenerationConfig;
    poolsById.set(pool.Id, {resource:item.key, region:provider.split('.')[1], triggers:{...pick(p.LambdaConfig ?? {}, calledTriggers), ...(tokenConfig ? {PreTokenGeneration:tokenConfig.LambdaArn} : {})}, tokenVersion:/^V([123])_0$/.exec(tokenConfig?.LambdaVersion)?.[1] ?? '1', issuer});
    issuers[issuer] = `${config.AWS_ENDPOINT_URL.replace(/\/$/,'')}/${pool.Id}`;
    (exists ? existing : created).push(item.key);
  }
  for (const item of active.filter(x => x.resource.Type === 'AWS::Cognito::UserPoolClient')) {
    const p = props(item), name = p.ClientName ?? entry(item).PhysicalResourceId;
    reportIgnored(item,p,['UserPoolId','ClientName',...clientKeys]);
    let clients = [], token; do { const page = await client.call('cognito-idp','ListUserPoolClients',{UserPoolId:p.UserPoolId,MaxResults:60,...(token ? {NextToken:token} : {})}); clients.push(...(page.UserPoolClients ?? []).filter(x => x.ClientName === name)); token = page.NextToken; } while (token);
    if (clients.length > 1) throw Error(`${item.key}: multiple user pool clients have the same name`);
    const exists = clients.length > 0, input = {UserPoolId:p.UserPoolId,ClientName:name,...pick(p,clientKeys)};
    const clientInfo = exists ? (await client.call('cognito-idp','DescribeUserPoolClient',{UserPoolId:p.UserPoolId,ClientId:clients[0].ClientId})).UserPoolClient : (await client.call('cognito-idp','CreateUserPoolClient',input)).UserPoolClient;
    if (exists && !matches(pick(p,clientKeys),clientInfo)) mismatch(item);
    clientPools.set(clientInfo.ClientId, p.UserPoolId); if (p.RefreshTokenRotation?.Feature === 'ENABLED') rotating.add(clientInfo.ClientId); values.set(item.key,{Ref:clientInfo.ClientId}); (exists ? existing : created).push(item.key);
  }
  for (const item of active.filter(x => x.resource.Type === 'AWS::Cognito::UserPoolDomain')) {
    const p = props(item); reportIgnored(item,p,['Domain','UserPoolId']);
    const found = (await client.call('cognito-idp','DescribeUserPoolDomain',{Domain:p.Domain})).DomainDescription;
    const exists = !!found?.Domain; if (exists && found.UserPoolId !== p.UserPoolId) mismatch(item);
    if (!exists) await client.call('cognito-idp','CreateUserPoolDomain',{Domain:p.Domain,UserPoolId:p.UserPoolId});
    values.set(item.key,{Ref:p.Domain}); (exists ? existing : created).push(item.key);
  }
  const seeds = [];
  for (const [key, users] of Object.entries(config.users ?? {})) {
    if (!Array.isArray(users) || !all.some(x => x.key === key && x.resource.Type === 'AWS::Cognito::UserPool') || !values.get(key)?.Ref) throw Error(`config users: invalid pool ${key}`);
    for (const user of users) {
      if (typeof user?.email !== 'string' || typeof user.password !== 'string' || (user.attributes !== undefined && (typeof user.attributes !== 'object' || user.attributes === null || Array.isArray(user.attributes)))) throw Error(`config users: invalid user for ${key}`);
      sensitive.add(user.password);
      seeds.push([key, values.get(key).Ref, user]);
    }
  }
  // Makes the users that are not there yet. `around` calls the triggers of a pool for them, as for people who sign up.
  const seed = async around => {
    for (const [key, UserPoolId, user] of seeds) {
      const Username = user.email, UserAttributes = Object.entries({...(user.attributes ?? {}),email:user.email,email_verified:'true'}).map(([Name,Value]) => ({Name,Value:String(Value)}));
      try { await client.call('cognito-idp','AdminGetUser',{UserPoolId,Username}); continue; } catch (e) { if (e.code !== 'UserNotFoundException') throw Error(`${key}: user request failed`); }
      try { await around?.before(UserPoolId, Username, UserAttributes); } catch (e) { throw Error(`${key}: ${e.message}`); }
      try {
        await client.call('cognito-idp','AdminCreateUser',{UserPoolId,Username,MessageAction:'SUPPRESS',UserAttributes});
        await client.call('cognito-idp','AdminSetUserPassword',{UserPoolId,Username,Password:user.password,Permanent:true});
      } catch { throw Error(`${key}: user request failed`); }
      // Without its PostConfirmation the app does not know the user: take it away, so that the next start tries again.
      try { await around?.after(UserPoolId, Username); } catch (e) { await client.call('cognito-idp','AdminDeleteUser',{UserPoolId,Username}).catch(() => {}); throw Error(`${key}: ${e.message}`); }
    }
  };

  for (const item of active.filter(x => x.resource.Type === 'AWS::SNS::Topic')) {
    const p = props(item), name = p.TopicName ?? entry(item).PhysicalResourceId;
    let prior = [], token;
    do { const page = await client.call('sns', 'ListTopics', token ? {NextToken:token} : {}); prior.push(...(page.Topics ?? [])); token = page.NextToken; } while (token);
    const topic = await client.call('sns', 'CreateTopic', {Name:name, ...entries(pick(p, ['FifoTopic','ContentBasedDeduplication']))});
    values.set(item.key, {Ref:topic.TopicArn, TopicArn:topic.TopicArn, TopicName:name}); (prior.some(x => x.TopicArn === topic.TopicArn) ? existing : created).push(item.key);
  }
  const subscriptions = active.filter(x => x.resource.Type === 'AWS::SNS::Subscription').map(item => ({item, p:props(item)}));
  for (const item of active.filter(x => x.resource.Type === 'AWS::SNS::Topic')) for (const sub of props(item).Subscription ?? []) subscriptions.push({item, p:{...sub, TopicArn:values.get(item.key).Ref}});
  for (const {item,p} of subscriptions) {
    if (p.Protocol !== 'sqs') { unavailable.push({resource:item.key, reason:`SNS ${p.Protocol ?? 'unknown'} subscription is unavailable: only SQS delivery is supported locally`}); continue; }
    try {
      let subs = [], token;
      do { const page = await client.call('sns','ListSubscriptionsByTopic',{TopicArn:p.TopicArn, ...(token ? {NextToken:token} : {})}); subs.push(...page.Subscriptions); token = page.NextToken; } while (token);
      let sub = subs.find(x => x.Protocol === p.Protocol && x.Endpoint === p.Endpoint), exists = !!sub;
      if (!sub) {
        const input = {TopicArn:p.TopicArn, Protocol:p.Protocol, Endpoint:p.Endpoint, ReturnSubscriptionArn:'true', ...entries(pick(p, ['RawMessageDelivery','FilterPolicy','FilterPolicyScope','RedrivePolicy']))};
        sub = await client.call('sns','Subscribe',input);
      }
      if (item.resource.Type === 'AWS::SNS::Subscription') { values.set(item.key,{Ref:sub.SubscriptionArn}); (exists ? existing : created).push(item.key); }
    } catch { throw Error(`${item.key}: SNS subscription request failed`); }
  }
  for (const item of active.filter(x => x.resource.Type === 'AWS::SecretsManager::Secret')) {
    const p = props(item), name = p.Name ?? entry(item).PhysicalResourceId; let got, exists = true;
    try { got = await client.call('secretsmanager','DescribeSecret',{SecretId:name}); } catch (e) { if (!absent(e)) throw Error(`${item.key}: secret request failed`); exists = false; }
    if (!exists) {
      let value = p.SecretString;
      if (p.GenerateSecretString) {
        const g = p.GenerateSecretString, classes = [!g.ExcludeLowercase && 'abcdefghijklmnopqrstuvwxyz', !g.ExcludeUppercase && 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', !g.ExcludeNumbers && '0123456789', !g.ExcludePunctuation && `!"#$%&'()*+,-./:;<=>?@[\\]^_\`{|}~`].filter(Boolean).map(c => [...c].filter(ch => !(g.ExcludeCharacters ?? '').includes(ch)).join('')).filter(Boolean);
        const chars = classes.join('') + (g.IncludeSpace && !(g.ExcludeCharacters ?? '').includes(' ') ? ' ' : ''), length = Number(g.PasswordLength ?? 32), required = g.RequireEachIncludedType === false ? [] : classes;
        if (!Number.isInteger(length) || length < 1 || length > 4096 || !chars || required.length > length) throw Error(`${item.key}: invalid secret generation settings`);
        const result = required.map(c => c[randomInt(c.length)]); while (result.length < length) result.push(chars[randomInt(chars.length)]);
        for (let i=result.length-1;i>0;i--) { const j=randomInt(i+1); [result[i],result[j]]=[result[j],result[i]]; }
        value = result.join('');
        if (g.SecretStringTemplate !== undefined || g.GenerateStringKey !== undefined) { try { const template = JSON.parse(g.SecretStringTemplate); if (!template || Array.isArray(template) || typeof template !== 'object' || !g.GenerateStringKey) throw Error(); template[g.GenerateStringKey] = value; value = JSON.stringify(template); } catch { throw Error(`${item.key}: invalid secret template`); } }
      }
      if (value) { sensitive.add(value); try { const parsed = JSON.parse(value); if (parsed && typeof parsed === 'object') for (const v of Object.values(parsed)) if (typeof v === 'string' && v) sensitive.add(v); } catch {} }
      try { got = await client.call('secretsmanager','CreateSecret',{Name:name, ...(value !== undefined ? {SecretString:value} : {})}); } catch { throw Error(`${item.key}: secret request failed`); }
    }
    values.set(item.key,{Ref:got.ARN, Id:got.ARN}); secrets.set(name,got.ARN); secrets.set(got.ARN,got.ARN); (exists ? existing : created).push(item.key);
  }
  for (const item of active.filter(x => x.resource.Type === 'AWS::SSM::Parameter')) {
    const p = props(item), name = p.Name ?? entry(item).PhysicalResourceId;
    if (!['String','StringList'].includes(p.Type)) { unavailable.push({resource:item.key, reason:'only String and StringList parameters are supported'}); continue; }
    let got, exists = true; try { got = (await client.call('ssm','GetParameter',{Name:name})).Parameter; } catch (e) { if (!absent(e) && e.code !== 'ParameterNotFound') throw Error(`${item.key}: parameter request failed`); exists = false; }
    if (exists && (got.Value !== p.Value || got.Type !== p.Type)) mismatch(item);
    if (!exists) { try { await client.call('ssm','PutParameter',{Name:name, Type:p.Type, Value:p.Value}); } catch { throw Error(`${item.key}: parameter request failed`); } }
    values.set(item.key,{Ref:name, Value:p.Value, Type:p.Type}); (exists ? existing : created).push(item.key);
  }
  return { created, existing, unavailable, values, secrets, sensitive, issuers, pools: poolsById, clients: clientPools, rotating, seed };
}
