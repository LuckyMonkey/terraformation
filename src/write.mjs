import fs from 'node:fs/promises';
import path from 'node:path';

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
  return value;
}
export function dump(value) { return `${JSON.stringify(stable(value), null, 2)}\n`; }
function hcl(value) { return JSON.stringify(value); }

function mainTf(plan) {
  const modules = plan.workloads.map(w => `module ${hcl(w.name)} {
  source = "../../modules/fridge-app"
  name = ${hcl(w.name)}
  namespace = var.namespace
  environment = var.environment
  image = ${hcl(w.image)}
  deployment = jsondecode(file("workloads/${w.name}.deploy.json"))
  service = jsondecode(file("workloads/${w.name}.svc.json"))
  volumes = jsondecode(file("workloads/${w.name}.deploy.json")).spec.template.spec.volumes
}`).join('\n\n');
  return `terraform {
  required_providers {
    fridge = {
      source = "fridge.run/fridge/fridge"
    }
  }
}

provider "fridge" {
  namespace = var.namespace
  allowed_namespaces = [var.namespace]
}

variable "namespace" {
  type = string
}

variable "environment" {
  type = string
  default = "dev"
}

# backend "local" {}

${modules}
`;
}
function envEntries(workload) {
  const entries = Object.entries(workload.environment ?? {}).filter(([, value]) => value !== null && value !== undefined).map(([name, value]) => ({ name, value: String(value) }));
  if (workload.kind === 'lambda') {
    entries.push({ name: 'TFM_ASSET', value: workload.asset ?? '' }, { name: 'TFM_HANDLER', value: workload.handler ?? 'index.handler' }, { name: 'TFM_RUNTIME', value: workload.runtime ?? '' });
  }
  for (const [name, secretKeyRef] of Object.entries(workload.secretEnv ?? {})) entries.push({ name, valueFrom: { secretKeyRef } });
  if (workload.passwordSecret) entries.push({ name: 'POSTGRES_PASSWORD', valueFrom: { secretKeyRef: { name: workload.passwordSecret, key: 'password' } } });
  return entries.sort((a, b) => a.name.localeCompare(b.name));
}
export function deployment(workload) {
  const labels = { app: workload.name };
  if (workload.asset) labels['fridge.run/asset'] = workload.asset;
  if (workload.runtime) labels['fridge.run/runtime'] = workload.runtime;
  if (workload.handler) labels['fridge.run/handler'] = workload.handler;
  const container = { name: workload.name, image: workload.image, env: envEntries(workload) };
  if (workload.command) container.command = workload.command;
  if (workload.args) container.args = workload.args;
  if (workload.kind === 'lambda') { container.command = ['node', '/tfm/lambda-runner.mjs']; container.volumeMounts = [{ name: workload.asset, mountPath: '/var/task' }]; }
  const resources = {};
  if (workload.memory) resources.requests = { ...(resources.requests ?? {}), memory: `${workload.memory}Mi` };
  if (workload.cpu) resources.requests = { ...(resources.requests ?? {}), cpu: String(workload.cpu) };
  if (Object.keys(resources).length) container.resources = resources;
  const volumes = workload.asset ? [{ name: workload.asset, persistentVolumeClaim: { claimName: workload.asset } }] : workload.volumes.map(name => ({ name, persistentVolumeClaim: { claimName: name } }));
  const podLabels = { ...labels, ...(workload.scaleToZero ? { 'fridge.run/scale-to-zero': 'true' } : {}) };
  return { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: workload.name, labels }, spec: { replicas: workload.scaleToZero ? 0 : 1, selector: { matchLabels: { app: workload.name } }, template: { metadata: { labels: podLabels }, spec: { containers: [container], ...(volumes.length ? { volumes } : {}) } } } };
}
export function service(workload) { return { apiVersion: 'v1', kind: 'Service', metadata: { name: workload.name }, spec: { selector: { app: workload.name }, ports: workload.service?.ports ?? [] } }; }
export function report(plan) {
  const lines = ['# Terraformation report', '', '| Stack | Logical id | Type | Outcome | Into / reason |', '|---|---|---|---|---|'];
  for (const r of plan.rows) lines.push(`| ${r.stack} | ${r.logicalId} | ${r.type} | ${r.outcome} | ${r.detail} |`);
  const totals = new Map(), types = new Map(); for (const r of plan.rows) { totals.set(r.outcome, (totals.get(r.outcome) ?? 0) + 1); types.set(r.type, (types.get(r.type) ?? 0) + 1); }
  lines.push('', '## Totals by outcome', '', '| Outcome | Count |', '|---|---|'); for (const k of [...totals.keys()].sort()) lines.push(`| ${k} | ${totals.get(k)} |`);
  lines.push('', '## Totals by type', '', '| Type | Count |', '|---|---|'); for (const k of [...types.keys()].sort()) lines.push(`| ${k} | ${types.get(k)} |`);
  lines.push('', '## Allowed connections', '', '| Description | Protocol | Ports | Source | Destination |', '|---|---|---|---|---|');
  for (const c of plan.allowedConnections ?? []) lines.push(`| ${c.description} | ${c.protocol} | ${c.fromPort ?? ''}-${c.toPort ?? ''} | ${c.source ?? ''} | ${c.destination ?? ''} |`);
  return `${lines.join('\n')}\n`;
}
export async function writePlan(plan, outDir, deploymentName = 'default', options = {}) {
  const root = path.resolve(outDir, deploymentName); const environment = options.environment ?? 'dev';
  await fs.mkdir(path.join(root, 'workloads'), { recursive: true });
  await fs.writeFile(path.join(root, 'main.tf'), mainTf(plan));
  for (const workload of plan.workloads) {
    await fs.writeFile(path.join(root, 'workloads', `${workload.name}.deploy.json`), dump(deployment(workload)));
    await fs.writeFile(path.join(root, 'workloads', `${workload.name}.svc.json`), dump(service(workload)));
  }
  await fs.writeFile(path.join(root, 'keyclognito.json'), dump(plan.cognito));
  await fs.writeFile(path.join(root, 'storage.json'), dump({ buckets: plan.storage ?? [] }));
  if (plan.queues) {
    await fs.writeFile(path.join(root, 'adapters.json'), dump({ queues: plan.queues, tables: plan.tables, notifications: plan.notifications }));
    const functions = [];
    await fs.mkdir(path.join(root, 'functions'), { recursive: true });
    for (const [index, fn] of plan.functions.entries()) {
      const file = `functions/${index}-${fn.name.replace(/[^a-zA-Z0-9_-]/g, '-')}.js`;
      await fs.writeFile(path.join(root, file), fn.code ?? '');
      const { code, ...metadata } = fn; functions.push({ ...metadata, file });
    }
    await fs.writeFile(path.join(root, 'router.json'), dump({ apis: plan.apis, sites: plan.sites, functions, keyValueStores: plan.keyValueStores, policies: plan.sitePolicies }));
  }
  if (plan.hooks) await fs.writeFile(path.join(root, 'hooks.json'), dump({ hooks: plan.hooks }));
  if (plan.machines) await fs.writeFile(path.join(root, 'machines.json'), dump({ machines: plan.machines }));
  if (plan.topics?.length) await fs.writeFile(path.join(root, 'topics.json'), dump({ topics: plan.topics }));
  await fs.writeFile(path.join(root, 'secrets.json'), dump({ secrets: plan.secrets ?? [] }));
  if (options.record) await fs.writeFile(path.join(root, 'stacks.json'), dump(options.record));
  await fs.writeFile(path.join(root, 'REPORT.md'), report(plan));
  return root;
}
