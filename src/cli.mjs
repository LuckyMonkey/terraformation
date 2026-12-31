#!/usr/bin/env node
import { readAssembly } from './assembly.mjs';
import { mapFridge } from './targets/fridge.mjs';
import { writePlan, report, dump } from './write.mjs';
import { deploymentRecord } from './record.mjs';
import { phase2 } from './targets/phase2.mjs';
import { phase3 } from './targets/phase3.mjs';
import { dryRun } from './apply.mjs';
import { watchLocal } from './watch.mjs';
import { runLocal } from './run.mjs';
import fs from 'node:fs/promises';

const USAGE = `usage: terraformation plan <assembly-dir> --target fridge --out <dir> [--deployment <name>] [--endpoint <aws-url>=<fridge-url> ...]
       terraformation apply <assembly-dir> --dry-run [--deployment <name>] [--endpoint <aws-url>=<fridge-url> ...]
       terraformation report <assembly-dir>
       terraformation run <assembly-dir> [--config <file>] [--json] [--watch]`;
const [, , command, assemblyDir, ...args] = process.argv;
function option(name, fallback) { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; }
// What the stand-ins really answer for attributes the record would otherwise invent: a database is reached at its
// workload's service name.
function standInAttributes(plan) {
  return Object.fromEntries(plan.workloads.filter(w => w.kind === 'postgres').map(w => [`${w.stack}/${w.logicalId}`,
    { 'Endpoint.Address': w.name, 'Endpoint.Port': String(w.service.ports[0]?.port ?? 5432) }]));
}
if (!['plan', 'report', 'apply', 'run'].includes(command) || !assemblyDir) { console.error(USAGE); process.exitCode = 2; }
else if (command === 'apply' && !args.includes('--dry-run')) { console.error('terraformation apply changes nothing yet: only apply --dry-run exists (it lists what each stand-in would be given).'); process.exitCode = 2; }
else {
  try {
    const assembly = await readAssembly(assemblyDir); const plan = mapFridge(assembly);
    if (command === 'run') {
      const config = option('--config') ? JSON.parse(await fs.readFile(option('--config'), 'utf8')) : {};
      const controller = new AbortController();
      const stop = () => controller.abort();
      process.once('SIGINT', stop); process.once('SIGTERM', stop);
      const running = await (args.includes('--watch') ? watchLocal : runLocal)(assembly, config, { signal: controller.signal });
      if (args.includes('--json')) console.log(JSON.stringify(running.result));
      else {
        console.log('TYPE\tRESOURCE\tVALUE');
        for (const a of running.result.addresses) console.log(`address\t${a.resource}\t${a.address}`);
        for (const f of running.result.functions) console.log(`function\t${f.name}\t${f.available ? 'ready' : 'unavailable'}`);
        for (const h of running.result.hooks) console.log(`hook\t${h.logicalId}\tcomplete`);
        if (running.result.provision) {
          for (const state of ['created', 'existing']) for (const resource of running.result.provision[state]) console.log(`${state}\t${resource}\tretained on exit`);
        }
        for (const u of running.result.unavailable) console.log(`unavailable\t${u.resource}\t${u.reason}`);
        for (const s of running.result.services) console.log(`service\t${s.function}\t${s.services.join(', ')}: ${s.endpoint ?? s.warning}`);
      }

    }
    else if (command === 'report') { const record = deploymentRecord(assembly, { attributes: standInAttributes(plan) }); phase2(plan, record); phase3(plan, record); process.stdout.write(report(plan)); }
    else { if (option('--target', 'fridge') !== 'fridge') throw new Error('only --target fridge is supported'); const clients = assembly.stacks.flatMap(st => Object.entries(st.template.Resources ?? {}).filter(([, r]) => r.Type === 'AWS::Cognito::UserPoolClient').map(([id]) => `${st.name}/${id}`));
      const endpoints = Object.fromEntries(args.flatMap((a, i) => a === '--endpoint' && args[i + 1]?.includes('=') ? [[args[i + 1].slice(0, args[i + 1].indexOf('=')), args[i + 1].slice(args[i + 1].indexOf('=') + 1)]] : []));
      const record = deploymentRecord(assembly, { endpoints, attributes: standInAttributes(plan), cognitoClientIds: clients.length === 1 && plan.cognito?.clientId ? { [clients[0]]: plan.cognito.clientId } : {} });
      // Keyclognito's configuration takes the same ids the deployment record publishes.
      if (plan.cognito) {
        plan.cognito = record.fill(plan.cognito);
        const ids = Object.values(record.cognito.clients ?? {}), pools = Object.values(record.cognito.pools ?? {});
        if (ids.length === 1 && (!plan.cognito.clientId || /\$\{tfm:/.test(JSON.stringify(plan.cognito.clientId)) || plan.cognito.clientId === '')) plan.cognito.clientId = ids[0];
        if (pools.length === 1) plan.cognito.userPoolId = pools[0];
        const domain = record.stacks.flatMap(st => st.Outputs).find(o => o.OutputKey === 'UserPoolDomainUrl')?.OutputValue;
        if (domain && !/amazoncognito\.com/.test(domain)) plan.cognito.hostedUiUrl = domain;
        const pool = plan.cognito.userPoolId, region = (record.stacks[0]?.StackId ?? '').split(':')[3] || 'us-east-1';
        if (pool && (!plan.cognito.issuer || /^https:\/\/\/?$/.test(plan.cognito.issuer))) plan.cognito.issuer = `https://cognito-idp.${region}.amazonaws.com/${pool}`;
      }
      phase2(plan, record);
      phase3(plan, record);
      for (const field of ['workloads', 'storage', 'allowedConnections']) plan[field] = record.fill(plan[field]);
      for (const w of plan.workloads.filter(w => w.kind === 'lambda')) {
        const matches = Object.entries(w.environment ?? {}).flatMap(([name, value]) => typeof value === 'string' ? (plan.websocketCallbacks ?? []).filter(c => value.startsWith(c.from)).map(callback => ({ name, value, callback })) : []);
        if (!matches.length) continue;
        const row = plan.rows.find(r => r.stack === w.stack && r.logicalId === w.logicalId);
        if (['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'].some(n => Object.hasOwn(w.environment, n) || Object.hasOwn(w.secretEnv ?? {}, n)) || new Set(matches.map(m => m.callback.secret)).size !== 1) { row.detail += '; callback credential conflict: environment unchanged'; continue; }
        for (const { name, value, callback } of matches) w.environment[name] = callback.to + value.slice(callback.from.length);
        if (!Object.hasOwn(w.environment, 'AWS_REGION') && !Object.hasOwn(w.secretEnv ?? {}, 'AWS_REGION')) w.environment.AWS_REGION = matches[0].callback.region;
        const name = matches[0].callback.secret;
        w.secretEnv = { ...w.secretEnv, AWS_ACCESS_KEY_ID: { name, key: 'access-key-id' }, AWS_SECRET_ACCESS_KEY: { name, key: 'secret-access-key' } };
      }
      delete record.fill;
      if (command === 'apply') process.stdout.write(dump(dryRun(plan, record, option('--deployment', 'default'))));
      else { const root = await writePlan(plan, option('--out', 'out'), option('--deployment', 'default'), { environment: option('--environment', 'dev'), record }); process.stdout.write(`${root}\n`); } }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
