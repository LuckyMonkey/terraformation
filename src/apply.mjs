// apply --dry-run: for every mapped resource, the stand-in it lands on, the plan file that carries it, and the exact
// configuration that stand-in would be given. It reads the same plan `terraformation plan` writes and changes
// nothing: no file is written, nothing is contacted. A mapped resource with no configuration is an error here, so
// "mapped" can never mean "mentioned".
import { deployment, service } from './write.mjs';

const COGNITO = {
  'AWS::Cognito::UserPool': ['issuer', 'userPoolId'],
  'AWS::Cognito::UserPoolClient': ['clientId', 'callbackUrls', 'logoutUrls', 'oauthScopes', 'oauthFlows', 'supportedIdentityProviders'],
  'AWS::Cognito::UserPoolDomain': ['hostedUiUrl'],
};

function standIn(plan, record, row) {
  const same = x => x.stack === row.stack && x.logicalId === row.logicalId, key = `${row.stack}/${row.logicalId}`;
  const pick = (object, names) => Object.fromEntries(names.filter(n => object[n] !== undefined).map(n => [n, object[n]]));
  const workloads = plan.workloads.filter(w => w.stack === row.stack && (w.source ?? w.logicalId) === row.logicalId);
  if (workloads.length) return { standIn: workloads[0].kind === 'postgres' ? 'postgres workload' : `${workloads[0].kind} workload`,
    files: ['main.tf', ...workloads.flatMap(w => [`workloads/${w.name}.deploy.json`, `workloads/${w.name}.svc.json`])],
    config: workloads.map(w => ({ module: w.name, image: w.image, scaleToZero: w.scaleToZero, deployment: deployment(w), service: service(w),
      ...(w.passwordSecret ? { generatedSecret: plan.secrets.find(s => s.name === w.passwordSecret), dataVolumes: plan.volumes.filter(v => w.volumes.includes(v.name)) } : {}) })) };
  if (row.type === 'AWS::S3::Bucket') { const bucket = record.provision.buckets.find(same); return bucket && { standIn: 'storage volume behind the S3 adapter', files: ['storage.json', 'stacks.json'], config: { volume: plan.storage.find(s => s.bucket === bucket.name)?.name ?? null, adapter: 's3', ...pick(bucket, ['name', 'cors', 'versioning']) } }; }
  if (row.type === 'AWS::Cognito::UserPoolDomain') return { standIn: 'keyclognito', files: ['keyclognito.json', 'stacks.json'], config: { domain: record.stacks.flatMap(s => s.Resources).find(r => r.LogicalResourceId === row.logicalId && r.ResourceType === row.type)?.PhysicalResourceId ?? null, hostedUiUrl: plan.cognito.hostedUiUrl ?? null } };
  if (COGNITO[row.type]) return { standIn: 'keyclognito', files: ['keyclognito.json'], config: pick(plan.cognito, COGNITO[row.type]) };
  if (row.type === 'AWS::SQS::Queue') { const queue = plan.queues.find(same); return queue && { standIn: 'queue adapter', files: ['adapters.json'], config: queue }; }
  if (row.type.startsWith('AWS::DynamoDB::')) { const table = plan.tables.find(same); return table && { standIn: 'DynamoDB adapter', files: ['adapters.json'], config: table }; }
  if (row.type === 'Custom::S3BucketNotifications') { const list = plan.notifications.filter(same); return { standIn: 'S3 adapter notifications', files: ['adapters.json'], config: list }; }
  if (plan.hooks?.some(same)) return { standIn: 'deploy-time hook', files: ['hooks.json'], config: plan.hooks.find(same) };
  if (plan.machines?.some(same)) return { standIn: 'state-machine runner', files: ['machines.json'], config: plan.machines.find(same) };
  const source = plan.sources?.get(key);
  if (source && row.type === 'AWS::ApiGatewayV2::Api') return { standIn: source.protocol === 'WEBSOCKET' ? 'WebSocket gateway' : 'router', files: ['router.json'], config: source };
  if (source && row.type === 'AWS::CloudFront::Function') { const { code, ...rest } = source; return { standIn: 'router function', files: ['router.json', `functions/${plan.functions.indexOf(source)}-${source.name.replace(/[^a-zA-Z0-9_-]/g, '-')}.js`], config: { ...rest, codeBytes: Buffer.byteLength(code ?? '') } }; }
  if (source) return { standIn: row.type === 'AWS::CloudFront::Distribution' ? 'router static site' : 'router key-value store', files: ['router.json'], config: source };
  return null;
}

export function dryRun(plan, record, deploymentName = 'default') {
  const totals = {}, resources = [];
  for (const row of plan.rows) {
    totals[row.outcome] = (totals[row.outcome] ?? 0) + 1;
    if (row.outcome !== 'mapped') continue;
    const target = standIn(plan, record, row);
    if (!target) throw new Error(`${row.stack}/${row.logicalId} (${row.type}) is reported as mapped but has no stand-in configuration`);
    resources.push({ stack: row.stack, logicalId: row.logicalId, type: row.type, detail: row.detail, ...target });
  }
  return { dryRun: true, changed: [], note: 'Nothing was written or contacted. Each entry is what its stand-in would be given.', deployment: deploymentName, totals, resources,
    notMapped: plan.rows.filter(r => r.outcome === 'not-mapped').map(r => ({ stack: r.stack, logicalId: r.logicalId, type: r.type, reason: r.detail })),
    // Values in the configuration above that no stand-in defines yet (stable placeholders in the right shape).
    placeholders: record.synthetic, missingParameters: record.missingParameters };
}
