import { localAws } from './local-aws.mjs';

// What part A creates, with the attributes a template can ask for. A GlobalTable is what CDK's TableV2 makes: locally one table without replicas.
export const provisionable = {
  'AWS::DynamoDB::Table': ['Arn', 'StreamArn'], 'AWS::DynamoDB::GlobalTable': ['Arn', 'StreamArn', 'TableId'],
  'AWS::SQS::Queue': ['Arn', 'QueueName', 'QueueUrl'], 'AWS::S3::Bucket': ['Arn'],
};
const sorted = value => Array.isArray(value) ? value.map(sorted).sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, sorted(value[k])])) : value;
const equal = (a,b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const pick = (object, keys) => Object.fromEntries(keys.filter(k => object[k] !== undefined).map(k => [k, object[k]]));

export async function provision(assembly, plan, record, config) {
  const client = localAws(config), created = [], existing = [], unavailable = [], values = new Map();
  const all = assembly.stacks.flatMap(stack => Object.entries(stack.template.Resources ?? {}).filter(([,r]) => Object.hasOwn(provisionable, r.Type) && (!r.Condition || plan.resolver.condition(r.Condition, plan.resolver.ctx(stack, 'condition')))).map(([id, resource]) => ({ stack, id, resource, key: `${stack.name}/${id}` })));
  const fill = value => {
    if (typeof value === 'string') return record.fill(value.replace(/\$\{tfm:([^}]+)\}/g, (whole, token) => { const dot = token.indexOf('.', token.lastIndexOf('/')); const key = dot < 0 ? token : token.slice(0,dot), attr = dot < 0 ? 'Ref' : token.slice(dot+1); return values.get(key)?.[attr] ?? whole; }));
    if (Array.isArray(value)) return value.map(fill);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) => [k, fill(v)]));
    return value;
  };
  const props = item => fill(plan.resolver.resolve(item.resource.Properties ?? {}, plan.resolver.ctx(item.stack, item.id)));
  const entry = item => record.stacks.find(s => s.StackName === (item.stack.properties.stackName ?? item.stack.name)).Resources.find(r => r.LogicalResourceId === item.id);
  const mismatch = item => { throw Error(`${item.key}: existing resource has different configuration`); };
  const absent = e => ['ResourceNotFoundException', 'QueueDoesNotExist', 'AWS.SimpleQueueService.NonExistentQueue', 'NotFound', 'NoSuchBucket', '404'].includes(e.code);
  for (const item of all.filter(x => x.resource.Type.startsWith('AWS::DynamoDB::'))) {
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
  for (const item of all.filter(x => x.resource.Type === 'AWS::SQS::Queue')) {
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
  for (const item of all.filter(x => x.resource.Type === 'AWS::S3::Bucket')) {
    const p = props(item), name = entry(item).PhysicalResourceId; let exists = true;
    const ignored = Object.keys(p).filter(k => k !== 'BucketName');
    if (ignored.length) unavailable.push({ resource: item.key, reason: `S3 bucket properties are not configured locally: ${ignored.join(', ')}` });
    try { await client.call('s3', 'HeadBucket', { Bucket: name }); } catch (e) { if (!absent(e)) throw e; exists = false; await client.call('s3', 'CreateBucket', { Bucket: name }); }
    values.set(item.key, { Ref: name, Arn: `arn:aws:s3:::${name}` }); (exists ? existing : created).push(item.key);
  }
  return { created, existing, unavailable, values };
}
