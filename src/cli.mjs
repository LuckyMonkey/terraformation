#!/usr/bin/env node
import { readAssembly } from './assembly.mjs';
import { mapFridge } from './targets/fridge.mjs';
import { writePlan, report } from './write.mjs';
import { deploymentRecord } from './record.mjs';
import { phase2 } from './targets/phase2.mjs';

const [, , command, assemblyDir, ...args] = process.argv;
function option(name, fallback) { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; }
if (!['plan', 'report'].includes(command) || !assemblyDir) { console.error('usage: terraformation plan <assembly-dir> --target fridge --out <dir> [--deployment <name>] [--endpoint <aws-url>=<fridge-url> ...] | report <assembly-dir>'); process.exitCode = 2; }
else {
  try {
    const assembly = await readAssembly(assemblyDir); const plan = mapFridge(assembly);
    if (command === 'report') { phase2(plan, deploymentRecord(assembly)); process.stdout.write(report(plan)); }
    else { if (option('--target', 'fridge') !== 'fridge') throw new Error('only --target fridge is supported'); const clients = assembly.stacks.flatMap(st => Object.entries(st.template.Resources ?? {}).filter(([, r]) => r.Type === 'AWS::Cognito::UserPoolClient').map(([id]) => `${st.name}/${id}`));
      const endpoints = Object.fromEntries(args.flatMap((a, i) => a === '--endpoint' && args[i + 1]?.includes('=') ? [[args[i + 1].slice(0, args[i + 1].indexOf('=')), args[i + 1].slice(args[i + 1].indexOf('=') + 1)]] : []));
      const record = deploymentRecord(assembly, { endpoints, cognitoClientIds: clients.length === 1 && plan.cognito?.clientId ? { [clients[0]]: plan.cognito.clientId } : {} });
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
      for (const field of ['workloads', 'storage', 'allowedConnections']) plan[field] = record.fill(plan[field]);
      delete record.fill;
      const root = await writePlan(plan, option('--out', 'out'), option('--deployment', 'default'), { environment: option('--environment', 'dev'), record }); process.stdout.write(`${root}\n`); }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

