#!/usr/bin/env node
import { readAssembly } from './assembly.mjs';
import { mapFridge } from './targets/fridge.mjs';
import { writePlan, report } from './write.mjs';
import { deploymentRecord } from './record.mjs';

const [, , command, assemblyDir, ...args] = process.argv;
function option(name, fallback) { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; }
if (!['plan', 'report'].includes(command) || !assemblyDir) { console.error('usage: terraformation plan <assembly-dir> --target fridge --out <dir> [--deployment <name>] | report <assembly-dir>'); process.exitCode = 2; }
else {
  try {
    const assembly = await readAssembly(assemblyDir); const plan = mapFridge(assembly);
    if (command === 'report') process.stdout.write(report(plan));
    else { if (option('--target', 'fridge') !== 'fridge') throw new Error('only --target fridge is supported'); const clients = assembly.stacks.flatMap(st => Object.entries(st.template.Resources ?? {}).filter(([, r]) => r.Type === 'AWS::Cognito::UserPoolClient').map(([id]) => `${st.name}/${id}`));
      const record = deploymentRecord(assembly, { cognitoClientIds: clients.length === 1 && plan.cognito?.clientId ? { [clients[0]]: plan.cognito.clientId } : {} });
      // Keyclognito's configuration takes the same ids the deployment record publishes.
      if (plan.cognito) {
        plan.cognito = record.fill(plan.cognito);
        const ids = Object.values(record.cognito.clients ?? {}), pools = Object.values(record.cognito.pools ?? {});
        if (ids.length === 1 && (!plan.cognito.clientId || /\$\{tfm:/.test(JSON.stringify(plan.cognito.clientId)) || plan.cognito.clientId === '')) plan.cognito.clientId = ids[0];
        if (pools.length === 1) plan.cognito.userPoolId = pools[0];
      }
      delete record.fill;
      const root = await writePlan(plan, option('--out', 'out'), option('--deployment', 'default'), { environment: option('--environment', 'dev'), record }); process.stdout.write(`${root}\n`); }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

