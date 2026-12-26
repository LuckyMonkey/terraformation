#!/usr/bin/env node
import { readAssembly } from './assembly.mjs';
import { mapFridge } from './targets/fridge.mjs';
import { writePlan, report } from './write.mjs';

const [, , command, assemblyDir, ...args] = process.argv;
function option(name, fallback) { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; }
if (!['plan', 'report'].includes(command) || !assemblyDir) { console.error('usage: terraformation plan <assembly-dir> --target fridge --out <dir> [--deployment <name>] | report <assembly-dir>'); process.exitCode = 2; }
else {
  try {
    const assembly = await readAssembly(assemblyDir); const plan = mapFridge(assembly);
    if (command === 'report') process.stdout.write(report(plan));
    else { if (option('--target', 'fridge') !== 'fridge') throw new Error('only --target fridge is supported'); const root = await writePlan(plan, option('--out', 'out'), option('--deployment', 'default'), { environment: option('--environment', 'dev') }); process.stdout.write(`${root}\n`); }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

