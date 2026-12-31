import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fork } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { mapFridge } from './targets/fridge.mjs';
import { deploymentRecord } from './record.mjs';
import { phase2 } from './targets/phase2.mjs';
import { phase3 } from './targets/phase3.mjs';
import { runHooks } from '../runtime/hook-runner.mjs';
import { startGateway } from '../runtime/websocket-gateway.mjs';
import { jwtVerifier, corsHeaders } from './local-http.mjs';
import { validateLocalEndpoint } from './local-endpoint.mjs';
import { localAws } from './local-aws.mjs';
import { provision, provisionable } from './provision.mjs';
import { startTriggers } from './triggers.mjs';
import { startMachines } from './local-machines.mjs';

const worker = fileURLToPath(new URL('../runtime/local-function.mjs', import.meta.url));
const limit = 6 * 1024 * 1024;
const listen = (server, port = 0) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
const close = server => new Promise(resolve => { server.close(resolve); server.closeAllConnections?.(); });
const address = server => `http://127.0.0.1:${server.address().port}`;

export async function runLocal(assembly, config = {}, { signal } = {}) {
  if (config.provision === true) validateLocalEndpoint(config);
  const plan = mapFridge(assembly), record = deploymentRecord(assembly);
  phase2(plan, record); phase3(plan, record);
  const given = givenValues(config.values);
  const children = new Set(), generations = new Map(), revisions = new Map(), replacements = new Set(), servers = [], gateways = [], answers = new Map(), unavailable = [];
  const tempRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-run-'))); // not beside the caller's package.json: it would decide how the copies load
  let sdk, stopping = false, shutdownPromise, stopTriggers, machines, serial = 0;
  const resources = new Map(assembly.stacks.flatMap(s => Object.entries(s.template.Resources ?? {}).map(([id, r]) => [`${s.name}/${id}`, r])));
  const workloads = new Map(plan.workloads.filter(w => w.kind === 'lambda').map(w => [w.name, w]));
  // Long-lived listeners consult this table at dispatch time. Replacing an entry
  // does not change the route or definition already selected by a request.
  const current = { workloads, apis: new Map(plan.apis.map(api => [api.name, api])), machines: plan.machines, mappings: new Map() };
  // Hooks the caller has done by hand, with what each would have answered. Their functions are not called.
  for (const [key, data] of Object.entries(object(config.hooksDone, 'hooksDone'))) {
    const at = plan.hooks.findIndex(h => `${h.stack}/${h.logicalId}` === key);
    if (at < 0) throw Error(`config hooksDone: ${key} is not a hook of this app`);
    plan.hooks.splice(at, 1); unavailable.push({ resource: key, reason: 'hook not run: listed in hooksDone' });
    for (const [attr, value] of Object.entries(object(data, `hooksDone ${key}`))) given.set(`${key}.${attr}`, String(value));
  }
  // Changes to what functions see in their environment: "*" for all of them, "Stack/LogicalId" for one. null removes a variable.
  const changes = object(config.environment, 'environment');
  for (const key of Object.keys(changes)) if (key !== '*' && ![...workloads.values()].some(w => `${w.stack}/${w.logicalId}` === key)) throw Error(`config environment: ${key} is not a function of this app`);
  for (const w of workloads.values()) for (const [name, value] of Object.entries({ ...object(changes['*'], 'environment *'), ...object(changes[`${w.stack}/${w.logicalId}`], 'environment') })) {
    if (value === null) delete w.environment?.[name]; else (w.environment ??= {})[name] = String(value);
  }
  const transforms = new Map(), provisioned = new Map(), sensitive = new Set();
  // Secret values this run knows are blanked in what functions print, also as they look inside JSON. Under four characters would blank ordinary text.
  const redact = text => { text = String(text); for (const value of sensitive) if (value.length) for (const form of new Set([value, JSON.stringify(value).slice(1, -1), ...value.split('\n').filter(line => line.length > 3)])) text = text.replaceAll(form, '[REDACTED]'); return text; };
  config = { ...config, issuers: { ...(config.issuers ?? {}) } };
  const verifyJwt = jwtVerifier(config.issuers);
  // What the caller gave, in place of its reference, anywhere in a value.
  const fill = value => {
    if (typeof value === 'string') {
      let result = value.replace(/\$\{tfm:([^}]+)\}/g, (whole, token) => {
        const dot = token.indexOf('.', token.lastIndexOf('/'));
        const key = dot < 0 ? token : token.slice(0, dot), answer = answers.get(key);
        const attr = dot < 0 ? 'Ref' : token.slice(dot + 1);
        if (given.has(token)) return given.get(token);
        if (provisioned.has(key)) { const value = provisioned.get(key)[attr]; if (value === undefined) throw Error(`unresolved reference ${token}`); return String(value); }
        if (plan.hooks.some(h => `${h.stack}/${h.logicalId}` === key)) {
          if (!answer || dot < 0 || !Object.hasOwn(answer.Data, token.slice(dot + 1))) throw Error(`unresolved hook reference ${token}`);
          return String(answer.Data[token.slice(dot + 1)]);
        }
        return whole;
      });
      result = record.fill(result);
      for (const [from, to] of transforms) result = result.replaceAll(from, to);
      return result;
    }
    if (Array.isArray(value)) return value.map(fill);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v)]));
    return value;
  };
  const stopChild = child => { if (!child || child.exitCode !== null || child.signalCode !== null || child.killed) return; try { process.kill(-child.pid, 'SIGKILL'); child.killed = true; } catch (error) { if (error.code !== 'ESRCH') throw error; } };
  const gone = child => Boolean(child) && (child.killed || !child.connected); // one that was just stopped can look connected for a moment
  const retire = generation => { if (generation) { generation.retired = true; if (!generation.active) stopChild(generation.child); } };
  const shutdown = async () => {
    if (shutdownPromise) return shutdownPromise;
    stopping = true;
    shutdownPromise = (async () => {
      machines?.stop();
      if (stopTriggers) await stopTriggers();
      for (const child of children) stopChild(child);
      await Promise.allSettled([...replacements]);
      const running = [...children]; for (const child of running) stopChild(child);
      await Promise.allSettled([...gateways.map(g => g.close()), ...servers.map(close), ...running.map(c => new Promise(r => { if (c.exitCode !== null || c.signalCode !== null) r(); else c.once('exit', r); }))]);
      await fs.rm(tempRoot, { recursive: true, force: true });
    })();
    return shutdownPromise;
  };
  signal?.addEventListener('abort', () => { void shutdown(); }, { once: true });
  const startGeneration = (name, w) => {
    const gen = { w, active: 0, retired: false, child: null };
    gen.ready = (async () => {
      if (stopping) throw Error('run is stopping');
      const region = plan.resolver.pseudo('AWS::Region', { stack: w.stack });
      const env = { AWS_REGION: region, AWS_DEFAULT_REGION: region, ...((config.AWS_ENDPOINT_URL || machines) ? { AWS_ACCESS_KEY_ID: 'test-key', AWS_SECRET_ACCESS_KEY: 'test-secret' } : {}), ...Object.fromEntries(Object.entries(fill(w.environment ?? {})).map(([k,v]) => [k, String(v)])) };
      Object.assign(env, w.localSecrets ?? {}, { TFM_TASK_ROOT: w.localAsset, TFM_HANDLER: w.handler, ...(Object.keys(config.issuers).length ? { TFM_ISSUERS: JSON.stringify(config.issuers) } : {}), AWS_LAMBDA_FUNCTION_NAME: w.functionName });
      if (config.AWS_ENDPOINT_URL) env.AWS_ENDPOINT_URL = String(config.AWS_ENDPOINT_URL);
      if (machines) env.AWS_ENDPOINT_URL_SFN = machines.url;
      const child = gen.child = fork(w.localWorker, [], { cwd: w.localAsset, env, execArgv: process.allowedNodeEnvironmentFlags.has('--permission') ? ['--permission', `--allow-fs-read=${w.localAsset}`, ...(sdk ? [`--allow-fs-read=${sdk}`, `--allow-fs-read=${path.join(tempRoot, 'node_modules')}`] : []), ...(process.allowedNodeEnvironmentFlags.has('--allow-net') ? ['--allow-net'] : [])] : [], detached: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] }); children.add(child); child.setMaxListeners(0);
      for (const stream of [child.stdout, child.stderr]) logLines(stream, name, redact);
      child.once('exit', (code, signal) => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} children.delete(child); if (generations.get(name) === gen) generations.delete(name); if (!stopping && !gen.retired) console.error(`${name}: function process exited (${signal ?? code}); it will restart on the next call`); });
      await new Promise((resolve, reject) => { const timer = setTimeout(() => { cleanup(); stopChild(child); reject(Error('startup timed out')); }, w.timeout * 1000); const onMessage = m => { if (m.ready) { cleanup(); resolve(); } }; const onExit = () => { cleanup(); reject(Error('function failed to start')); }; const onError = () => { cleanup(); reject(Error('function failed to start')); }; const cleanup = () => { clearTimeout(timer); child.off('message', onMessage); child.off('exit', onExit); child.off('error', onError); }; child.on('message', onMessage); child.once('exit', onExit); child.once('error', onError); });
    })();
    return gen;
  };
  const invoke = async (name, event, options = {}) => {
    if (stopping) throw Error('run is stopping');
    const w = current.workloads.get(name); if (!w || !w.localAsset) throw Error(`${name}: function unavailable`);
    let gen = generations.get(name);
    if (!gen || gen.w !== w || gone(gen.child)) { gen = startGeneration(name, w); generations.set(name, gen); }
    gen.active++;
    try {
      await gen.ready;
      if (stopping) throw Error('run is stopping');
      const child = gen.child, id = ++serial, timeout = Math.min(w.timeout, options.timeoutSeconds ?? Infinity) * 1000;
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { cleanup(); stopChild(child); reject(Object.assign(Error(`${name}: timed out`), { name: 'States.Timeout' })); }, timeout);
        const cleanup = () => { clearTimeout(timer); child.off('message', message); child.off('exit', exited); };
        const message = m => { if (m.id !== id) return; cleanup(); if (m.error) { console.error(`[${name}] ${redact(m.error)}`); reject(Object.assign(Error(`${name}: function returned an error`), { name: m.errorType ?? 'Error' })); } else resolve(m.result); };
        const exited = () => { cleanup(); reject(Error(`${name}: function crashed`)); };
        child.on('message', message); child.once('exit', exited); child.send({ id, event, timeout }, e => { if (e) { cleanup(); reject(e); } });
      });
    } catch (error) { if (generations.get(name) === gen && (!gen.child || gone(gen.child))) generations.delete(name); throw error; } finally { gen.active--; if (gen.retired && !gen.active) stopChild(gen.child); }
  };
  try {
    const root = await fs.realpath(assembly.directory);
    // AWS's Node runtimes come with the AWS SDK, so CDK leaves it out of the bundles. Here the caller says where one is: every copy sits below this folder and finds it.
    if (config.sdk !== undefined) {
      sdk = await fs.realpath(path.resolve(String(config.sdk))).catch(() => { throw Error('config sdk: no such folder'); });
      if (path.basename(sdk) !== 'node_modules' || !(await fs.stat(path.join(sdk, '@aws-sdk')).catch(() => null))?.isDirectory()) throw Error('config sdk must be a folder named node_modules that holds @aws-sdk');
      await fs.symlink(sdk, path.join(tempRoot, 'node_modules'));
    }
    let copySerial = 0;
    const prepare = async w => {
        if (!w.asset || path.isAbsolute(w.asset)) throw Error('invalid asset path');
        const asset = await fs.realpath(path.resolve(root, w.asset.startsWith('asset.') ? w.asset : `asset.${w.asset}`));
        if (!asset.startsWith(root + path.sep) || !(await fs.stat(asset)).isDirectory()) throw Error('asset folder is outside assembly or is not a directory');
        const match = /^(.*)\.([^.\/]+)$/.exec(w.handler);
        if (!match || path.isAbsolute(match[1])) throw Error('invalid handler path');
        const moduleName = /\.(?:js|mjs|cjs)$/.test(match[1]) ? match[1] : `${match[1]}.js`;
        const file = await fs.realpath(path.resolve(asset, moduleName));
        if (!file.startsWith(asset + path.sep)) throw Error('handler leaves asset folder');
        // Validate every symlink target before dereferencing it into a private copy.
        const validate = async (dir, ancestors = new Set()) => {
          const real = await fs.realpath(dir);
          if (real !== asset && !real.startsWith(asset + path.sep)) throw Error(`asset entry leaves asset folder: ${dir}`);
          if (ancestors.has(real)) throw Error(`asset symlink cycle: ${dir}`);
          const next = new Set(ancestors); next.add(real);
          for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
            const name = path.join(dir, entry.name), target = await fs.realpath(name);
            if (target !== asset && !target.startsWith(asset + path.sep)) throw Error(`asset entry leaves asset folder: ${name}`);
            const stat = await fs.stat(name);
            if (stat.isDirectory()) await validate(name, next);
            else if (!stat.isFile()) throw Error(`unsupported asset entry: ${name}`);
          }
        };
        await validate(asset);
        const copy = path.join(tempRoot, 'generation-' + (++copySerial));
        await fs.cp(asset, copy, { recursive: true, dereference: true });
        w.localWorker = path.join(copy, '.tfm-worker.mjs');
        await fs.copyFile(worker, w.localWorker);
        w.localAsset = copy;
    };
    for (const w of workloads.values()) {
      const raw = resources.get(`${w.stack}/${w.logicalId}`), p = plan.resolver.resolve(raw.Properties ?? {}, plan.resolver.ctx(w.stack, w.logicalId));
      w.timeout = Number(p.Timeout ?? 3); w.functionName = record.stacks.find(s => s.StackName === (assembly.stacks.find(st => st.name === w.stack).properties.stackName ?? w.stack)).Resources.find(r => r.LogicalResourceId === w.logicalId).PhysicalResourceId;
      if (!/^nodejs\d+\.x$/.test(w.runtime ?? '')) { unavailable.push({ resource: `${w.stack}/${w.logicalId}`, reason: `unsupported runtime ${w.runtime}` }); continue; }
      try { await prepare(w); } catch (e) { unavailable.push({ resource: `${w.stack}/${w.logicalId}`, reason: `asset unavailable: ${e.message}` }); }
    }
    const rows = plan.rows.filter(r => r.outcome === 'not-mapped').map(r => ({ resource: `${r.stack}/${r.logicalId}`, reason: r.detail }));
    unavailable.push(...rows.filter(r => resources.get(r.resource)?.Type !== 'AWS::Lambda::Url'));
    const supported = new Set(['AWS::Lambda::Function', 'AWS::ApiGatewayV2::Api', 'AWS::StepFunctions::StateMachine', ...(config.provision === true ? Object.keys(provisionable) : [])]);
    for (const r of plan.rows.filter(r => r.outcome === 'mapped' && !supported.has(r.type) && !plan.hooks.some(h => h.stack === r.stack && h.logicalId === r.logicalId))) unavailable.push({ resource: `${r.stack}/${r.logicalId}`, reason: `${r.type} is not implemented by the local runner` });
    for (const w of plan.workloads.filter(w => !['lambda','websocket'].includes(w.kind))) unavailable.push({ resource: `${w.stack}/${w.logicalId}`, reason: `${w.kind} is not run locally` });
    const result = { addresses: [], functions: [...workloads.values()].map(w => ({ name: w.functionName, workload: w.name, available: !!w.localAsset })), hooks: [], unavailable, services: [] };
    // Collect independent signals without printing environment values or policy contents.
    for (const w of workloads.values()) {
      const signals = new Map();
      const add = (service, source) => { if (!service || ['logs', 'execute-api'].includes(service)) return; const sources = signals.get(service) ?? new Set(); sources.add(source); signals.set(service, sources); };
      const env = JSON.stringify(w.environment ?? {});
      for (const match of env.matchAll(/(?:arn:aws(?:-[a-z]+)?:|\b)(dynamodb|s3|sqs|sns|secretsmanager|ssm|bedrock|lambda|kinesis)(?::|[_.-])/gi)) add(match[1].toLowerCase(), 'environment');
      const stack = assembly.stacks.find(st => st.name === w.stack), raw = resources.get(`${w.stack}/${w.logicalId}`);
      const role = raw.Properties?.Role, roleId = role?.['Fn::GetAtt']?.[0] ?? role?.Ref;
      const attached = Object.values(stack.template.Resources ?? {}).filter(r => ['AWS::IAM::Policy', 'AWS::IAM::ManagedPolicy'].includes(r.Type) && JSON.stringify(r.Properties?.Roles ?? []).includes(`"${roleId}"`));
      const policies = JSON.stringify([stack.template.Resources?.[roleId]?.Properties?.Policies ?? [], ...attached.map(r => r.Properties?.PolicyDocument)]);
      for (const m of policies.matchAll(/\b([a-z0-9-]+):(?:\*|[A-Za-z][A-Za-z0-9*]*)/gi)) add(m[1].toLowerCase(), 'policy');
      const scan = async dir => { for (const e of await fs.readdir(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) await scan(p); else if (/\.(?:js|cjs|mjs|json)$/.test(e.name)) { const data = await fs.readFile(p, 'utf8'); for (const m of data.matchAll(/@aws-sdk\/client-([a-z0-9-]+)/gi)) add(m[1].toLowerCase(), 'bundle'); } } };
      if (w.localAsset) await scan(w.localAsset);
      if (signals.size) result.services.push({ function: w.functionName, services: [...signals.keys()].sort(), signals: Object.fromEntries([...signals].map(([k,v]) => [k, [...v].sort()])), endpoint: config.AWS_ENDPOINT_URL ? 'configured' : null, ...(config.AWS_ENDPOINT_URL ? {} : { warning: 'No AWS_ENDPOINT_URL configured; service calls may reach AWS or fail.' }) });
    }
    for (const entry of result.services) console.error(`${entry.function}: ${Object.entries(entry.signals).map(([name, sources]) => `${name} (${sources.join(', ')})`).join(', ')}${entry.warning ? `: ${entry.warning}` : ''}`);
    // Validate the hook dependency graph, including the environments of hook handlers.
    const hookByKey = new Map(plan.hooks.map(h => [`${h.stack}/${h.logicalId}`, h]));
    const refs = value => [...JSON.stringify(value ?? '').matchAll(/\$\{tfm:([^}]+)\}|__TFM_HOOK_([0-9a-f]+)__/g)].map(m => m[1] ?? Buffer.from(m[2], 'hex').toString());
    const missing = new Map(); // reference -> who asks for it; all of them are reported together
    const validateRefs = (owner, value, gateway = false) => {
      for (const ref of refs(value)) {
        if (given.has(ref)) continue;
        const dot = ref.indexOf('.', ref.lastIndexOf('/')), key = dot < 0 ? ref : ref.slice(0, dot), attr = dot < 0 ? '' : ref.slice(dot + 1);
        const type = resources.get(key)?.Type;
        const stack = assembly.stacks.find(s => key.startsWith(`${s.name}/`));
        const entry = stack && record.stacks.find(s => s.StackName === (stack.properties.stackName ?? stack.name)).Resources.find(r => r.LogicalResourceId === key.slice(stack.name.length + 1));
        const gatewayResource = gateway && (type?.startsWith('AWS::ApiGatewayV2::') || ['AWS::Cognito::UserPool', 'AWS::Cognito::UserPoolClient', 'AWS::Cognito::UserPoolDomain', 'AWS::Logs::LogGroup'].includes(type));
        const valid = hookByKey.has(key) ? !!attr : type === 'AWS::StepFunctions::StateMachine' ? !attr || ['Arn', 'Name'].includes(attr) : type === 'AWS::Lambda::Function' ? !attr || attr === 'Arn' : type === 'AWS::Lambda::Url' ? attr === 'FunctionUrl' : type === 'AWS::ApiGatewayV2::Api' ? !attr || attr === 'ApiEndpoint' : config.provision === true && Object.hasOwn(provisionable, type) ? !attr || provisionable[type].includes(attr) : gatewayResource ? !attr || Object.hasOwn(entry?.Attributes ?? {}, attr) : false;
        if (!valid) missing.set(ref, [...missing.get(ref) ?? [], owner]);
      }
    };
    for (const w of workloads.values()) validateRefs(`${w.stack}/${w.logicalId}`, w.environment);
    for (const stack of assembly.stacks) for (const [id, resource] of Object.entries(stack.template.Resources ?? {})) {
      if (resource.Type.startsWith('AWS::ApiGatewayV2::') || resource.Type === 'AWS::Lambda::Url') validateRefs(`${stack.name}/${id}`, plan.resolver.resolve(resource.Properties ?? {}, plan.resolver.ctx(stack, id)), true);
    }
    for (const h of plan.hooks) {
      const stack = assembly.stacks.find(s => s.name === h.stack), raw = resources.get(`${h.stack}/${h.logicalId}`);
      validateRefs(`${h.stack}/${h.logicalId}`, plan.resolver.resolve(raw.Properties ?? {}, plan.resolver.ctx(stack, h.logicalId)));
      validateRefs(`${h.stack}/${h.logicalId}`, h.properties);
    }
    if (missing.size) {
      const [[first, [owner]]] = missing;
      throw Error(missing.size === 1 ? `${owner}: unresolved reference ${first}` : [`${owner}: unresolved reference ${first}, and ${missing.size - 1} more. Give each under "values" in the --config file if you run it yourself:`,
        ...[...missing].map(([ref, owners]) => `  "${ref}": "...",  asked for by ${[...new Set(owners)].slice(0, 3).join(', ')}${new Set(owners).size > 3 ? ` and ${new Set(owners).size - 3} more` : ''}`)].join('\n'));
    }
    if (config.provision === true) {
      const provisionResult = await provision(assembly, plan, record, config);
      for (const key of [...provisionResult.created, ...provisionResult.existing]) for (let i=unavailable.length-1; i>=0; i--) if (unavailable[i].resource === key) unavailable.splice(i,1);
      for (const [issuer, endpoint] of Object.entries(provisionResult.issuers)) if (!Object.hasOwn(config.issuers, issuer)) config.issuers[issuer] = endpoint;
      for (const value of provisionResult.sensitive) sensitive.add(value);
      for (const [key, value] of provisionResult.values) provisioned.set(key, value);
      for (const w of workloads.values()) {
        for (const [property, original] of Object.entries(w.environment ?? {})) {
          if (typeof original !== 'string' || !original.includes('{{resolve:secretsmanager:')) continue;
          const raw = fill(original);
          let output = '', at = 0;
          for (const match of raw.matchAll(/\{\{resolve:secretsmanager:(.*?):SecretString(?::([^:}]*))?(?::([^:}]*))?(?::([^:}]*))?\}\}/g)) {
            const secret = provisionResult.secrets.get(match[1]);
            if (!secret) throw Error(`${w.stack}/${w.logicalId}: Environment.Variables.${property}: secret unavailable`);
            let value;
            try { const response = await localAws(config).call('secretsmanager','GetSecretValue',{SecretId:secret, ...(match[3] ? {VersionStage:match[3]} : {}), ...(match[4] ? {VersionId:match[4]} : {})}); value = response.SecretString; if (match[2]) value = JSON.parse(value)[match[2]]; if (typeof value !== 'string') throw Error(); } catch { throw Error(`${w.stack}/${w.logicalId}: Environment.Variables.${property}: secret unavailable`); }
            sensitive.add(value);
            output += raw.slice(at,match.index) + value; at = match.index + match[0].length;
          }
          output += raw.slice(at); if (output.includes('{{resolve:secretsmanager:')) throw Error(`${w.stack}/${w.logicalId}: Environment.Variables.${property}: secret unavailable`);
          w.environment[property] = output;
        }
      }
      result.provision = { created: provisionResult.created, existing: provisionResult.existing, unavailable, retainedOnExit: true };
      unavailable.push(...provisionResult.unavailable);
    }
    if (plan.machines.length) { machines = await startMachines(() => current.machines, invoke); servers.push(machines.server); result.addresses.push({ resource: 'StepFunctions', address: machines.url }); }
    const deps = new Map();
    for (const h of plan.hooks) {
      const key = `${h.stack}/${h.logicalId}`, dependencies = new Set((h.dependsOn ?? []).map(id => `${h.stack}/${id}`));
      for (const ref of [...refs(h.properties), ...[h.onEvent, h.isComplete].flatMap(name => refs(workloads.get(name)?.environment))]) {
        const dot = ref.indexOf('.', ref.lastIndexOf('/')), target = dot < 0 ? ref : ref.slice(0, dot);
        if (hookByKey.has(target)) dependencies.add(target);
        else if (ref.includes('/') && !resources.has(target)) throw Error(`${key}: unresolved reference ${ref}`);
      }
      deps.set(key, dependencies);
    }
    const done = new Set(), visiting = new Set();
    const visit = key => { if (done.has(key)) return; if (visiting.has(key)) throw Error(`hook dependency cycle at ${key}`); visiting.add(key); for (const dep of deps.get(key) ?? []) { if (!hookByKey.has(dep)) throw Error(`${key}: missing hook dependency ${dep}`); visit(dep); } visiting.delete(key); done.add(key); };
    for (const key of hookByKey.keys()) visit(key);
    // runHooks understands same-stack dependencies; visit cross-stack dependencies explicitly below.
    const orderedHooks = [...done].map(key => hookByKey.get(key));
    for (const api of plan.apis.filter(a => a.protocol === 'WEBSOCKET')) {
      const credentials = { accessKeyId: randomBytes(16).toString('hex'), secretAccessKey: randomBytes(32).toString('hex'), region: plan.websocketCallbacks.find(c => c.secret === `${api.gateway}-auth`)?.region ?? 'us-east-1' };
      machines?.credentials.push(credentials);
      const gateway = await startGateway(api, { credentials, invoke, getApi: () => current.apis.get(api.name), host: '127.0.0.1', port: config.ports?.[api.name] ?? 0, managementPort: 0 }); gateways.push(gateway);
      const callback = plan.websocketCallbacks.find(c => c.secret === `${api.gateway}-auth`), management = address(gateway.management);
      transforms.set(callback.from, management); transforms.set(api.endpoint, address(gateway.server).replace('http:', 'ws:'));
      for (const w of workloads.values()) if (Object.values(record.fill(w.environment)).some(v => typeof v === 'string' && v.startsWith(callback.from))) {
        if (w.localSecrets || ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'].some(k => Object.hasOwn(w.environment, k))) { w.localAsset = null; unavailable.push({ resource: `${w.stack}/${w.logicalId}`, reason: 'conflicting WebSocket management credentials' }); const entry = result.functions.find(f => f.workload === w.name); entry.available = false; continue; }
        w.localSecrets = { AWS_ACCESS_KEY_ID: credentials.accessKeyId, AWS_SECRET_ACCESS_KEY: credentials.secretAccessKey, ...(!Object.hasOwn(w.environment, 'AWS_REGION') ? { AWS_REGION: credentials.region } : {}) };
      }
      result.addresses.push({ resource: api.name, address: address(gateway.server).replace('http:', 'ws:') + '/' + (api.stages?.[0] === '$default' ? '' : api.stages?.[0] ?? '') });
    }
    // Recover original route authorization properties without changing the plan output.
    for (const stack of assembly.stacks) for (const [id, resource] of Object.entries(stack.template.Resources ?? {})) if (['AWS::Events::Rule', 'AWS::Scheduler::Schedule'].includes(resource.Type)) {
      const targets = JSON.stringify(resource.Properties?.Targets ?? resource.Properties?.Target ?? []);
      if ([...resources].some(([key, r]) => r.Type === 'AWS::StepFunctions::StateMachine' && (targets.includes(`\"${key.split('/').at(-1)}\"`) || targets.includes(record.fill(`\${tfm:${key}}`))))) {
        const key = `${stack.name}/${id}`; for (let i = unavailable.length - 1; i >= 0; i--) if (unavailable[i].resource === key) unavailable.splice(i, 1);
        unavailable.push({ resource: key, reason: 'EventBridge rules and schedules targeting state machines are not run locally' });
      }
    }
    const properties = (stack, id, resource) => fill(plan.resolver.resolve(resource.Properties ?? {}, plan.resolver.ctx(stack, id)));
    const all = assembly.stacks.flatMap(stack => Object.entries(stack.template.Resources ?? {}).map(([id, resource]) => ({ stack, id, resource })));
    const physical = item => record.stacks.find(s => s.StackName === (item.stack.properties.stackName ?? item.stack.name)).Resources.find(r => r.LogicalResourceId === item.id).PhysicalResourceId;
    const authorizers = new Map(all.filter(x => x.resource.Type === 'AWS::ApiGatewayV2::Authorizer').map(x => [physical(x), properties(x.stack, x.id, x.resource)]));
    for (const item of all.filter(x => x.resource.Type === 'AWS::ApiGatewayV2::Route')) {
      const p = properties(item.stack, item.id, item.resource), api = plan.apis.find(a => a.protocol === 'HTTP' && a.endpoint && a.endpoint.includes(`://${p.ApiId}.`));
      const route = api?.routes.find(r => r.routeKey === p.RouteKey); if (!route) continue;
      const auth = authorizers.get(p.AuthorizerId);
      if (p.AuthorizationType === 'AWS_IAM' || p.AuthorizationType === 'CUSTOM') route.authorization = { type: 'unsupported' };
      else if (p.AuthorizationType === 'JWT' || auth?.AuthorizerType === 'JWT') route.authorization = auth?.AuthorizerType === 'JWT' ? { type: 'jwt', issuer: auth.JwtConfiguration?.Issuer, audience: auth.JwtConfiguration?.Audience ?? [], identitySource: auth.IdentitySource ?? [], scopes: p.AuthorizationScopes ?? [] } : { type: 'unsupported' };
      else if (p.AuthorizationType && p.AuthorizationType !== 'NONE') route.authorization = { type: 'unsupported' };
      if (route.authorization && route.authorization.type !== 'jwt') unavailable.push({ resource: `${item.stack.name}/${item.id}`, reason: `authorization ${p.AuthorizationType ?? auth?.AuthorizerType ?? 'unknown'} is not supported` });
    }
    for (const api of plan.apis.filter(a => a.protocol === 'HTTP')) {
      const server = http.createServer((req, res) => { const selected = current.apis.get(api.name); if (!selected) { res.writeHead(404).end(); return; } void handleHttp(req, res, selected.routes, invoke, selected.cors, verifyJwt); }); await listen(server, config.ports?.[api.name] ?? 0); servers.push(server);
      transforms.set(api.endpoint, address(server)); result.addresses.push({ resource: api.name, address: address(server) });
    }
    for (const stack of assembly.stacks) for (const [id, resource] of Object.entries(stack.template.Resources ?? {})) if (resource.Type === 'AWS::Lambda::Url') {
      const p = record.fill(plan.resolver.resolve(resource.Properties ?? {}, plan.resolver.ctx(stack, id))); const target = [...workloads.values()].find(w => p.TargetFunctionArn?.includes(w.functionName));
      if (!target || p.AuthType !== 'NONE') { unavailable.push({ resource: `${stack.name}/${id}`, reason: 'function URL target or authorization is unsupported' }); continue; }
      const server = http.createServer((req, res) => void handleHttp(req, res, [{ routeKey: '$default', workload: target.name }], invoke)); await listen(server, config.ports?.[id] ?? 0); servers.push(server); transforms.set(record.fill(`\${tfm:${stack.name}/${id}.FunctionUrl}`), address(server)); result.addresses.push({ resource: `${stack.name}/${id}`, address: address(server) });
    }
    if (stopping) throw Error('run stopped');
    const hookResults = await runHooks(orderedHooks.map(h => ({ ...h, properties: fill(h.properties) })), { invoke, safeMessages: true, onResult: (hook, answer) => answers.set(`${hook.stack}/${hook.logicalId}`, answer) });
    for (const hook of hookResults) { const h = plan.hooks.find(x => x.name === hook.name && x.logicalId === hook.logicalId); answers.set(`${h.stack}/${h.logicalId}`, hook); result.hooks.push({ name: hook.name, logicalId: hook.logicalId }); }
    if (stopping || shutdownPromise) throw Error('run stopped');
    if (config.provision === true) {
      const mappings = [];
      for (const { stack, id, resource } of all.filter(x => x.resource.Type === 'AWS::Lambda::EventSourceMapping')) {
        if (resource.Condition && !plan.resolver.condition(resource.Condition, plan.resolver.ctx(stack, id))) continue;
        const name = `${stack.name}/${id}`;
        const remove = () => { for (let i = unavailable.length - 1; i >= 0; i--) if (unavailable[i].resource === name) unavailable.splice(i, 1); };
        remove();
        const p = fill(plan.resolver.resolve(resource.Properties ?? {}, plan.resolver.ctx(stack, id)));
        const unsupported = Object.keys(p).filter(k => !['FunctionName','EventSourceArn','Enabled','BatchSize','StartingPosition','MaximumRetryAttempts','FunctionResponseTypes'].includes(k));
        if (unsupported.length) unavailable.push({ resource: name, reason: `unsupported mapping settings: ${unsupported.join(', ')}` });
        if (p.FilterCriteria || p.Enabled === false) continue;
        const target = [...workloads.values()].find(w => w.functionName === p.FunctionName || p.FunctionName?.endsWith(`:function:${w.functionName}`) || w.name === p.FunctionName);
        const source = [...provisioned.values()].find(v => v.Arn === p.EventSourceArn || v.StreamArn === p.EventSourceArn);
        const kind = source?.QueueUrl ? 'sqs' : source?.StreamArn === p.EventSourceArn ? 'stream' : null;
        if (!kind || !target?.localAsset || (kind === 'stream' && !['LATEST','TRIM_HORIZON'].includes(p.StartingPosition))) { unavailable.push({ resource: name, reason: 'unsupported source, function, or starting position' }); continue; }
        if ((p.FunctionResponseTypes ?? []).some(x => x !== 'ReportBatchItemFailures') || (kind === 'stream' && p.FunctionResponseTypes?.length)) { unavailable.push({ resource: name, reason: 'unsupported function response type' }); continue; }
        const batchSize = Number(p.BatchSize ?? (kind === 'sqs' ? 10 : 100));
        if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > (kind === 'sqs' ? 10000 : 1000)) { unavailable.push({ resource: name, reason: 'invalid batch size' }); continue; }
        const retries = p.MaximumRetryAttempts === undefined || Number(p.MaximumRetryAttempts) < 0 ? 5 : Number(p.MaximumRetryAttempts);
        if (kind === 'stream' && (p.MaximumRetryAttempts === undefined || Number(p.MaximumRetryAttempts) < 0)) unavailable.push({ resource: name, reason: 'stream retries limited to 5 when MaximumRetryAttempts is unset or unlimited' });
        mappings.push({ name, kind, function: target.name, arn: p.EventSourceArn, url: source.QueueUrl, region: p.EventSourceArn.split(':')[3], batchSize, start: p.StartingPosition, retries, partial: p.FunctionResponseTypes?.includes('ReportBatchItemFailures') });
      }
      current.mappings = new Map(mappings.map(mapping => [mapping.name, mapping]));
      stopTriggers = startTriggers(mappings, config, invoke, name => current.mappings.get(name));
    }
    // nextDefinition is a workload-shaped object; omitted fields retain their current values.
    const replaceFunction = (logicalId, nextDefinition) => {
      const operation = (async () => {
        let gen, reason = 'replacement asset unavailable';
        try {
          if (stopping) return { ok: false, reason: 'run is stopping' };
          const matches = [...current.workloads.values()].filter(w => `${w.stack}/${w.logicalId}` === logicalId || w.logicalId === logicalId);
          if (matches.length !== 1) return { ok: false, reason: 'function not found or ambiguous' };
          const old = matches[0], name = old.name, revision = (revisions.get(name) ?? 0) + 1; revisions.set(name, revision);
          const w = { ...old, ...nextDefinition, name, stack: old.stack, logicalId: old.logicalId, functionName: old.functionName, localAsset: undefined, localWorker: undefined };
          if (!/^nodejs\d+\.x$/.test(w.runtime ?? '')) return { ok: false, reason: 'unsupported runtime' };
          await prepare(w);
          if (stopping || revisions.get(name) !== revision) return { ok: false, reason: stopping ? 'run is stopping' : 'replacement superseded' };
          reason = 'replacement worker failed to start';
          gen = startGeneration(name, w); await gen.ready;
          if (stopping || revisions.get(name) !== revision) { retire(gen); return { ok: false, reason: stopping ? 'run is stopping' : 'replacement superseded' }; }
          const previous = generations.get(name); current.workloads.set(name, w); generations.set(name, gen); retire(previous);
          return { ok: true };
        } catch { if (gen) retire(gen); return { ok: false, reason }; }
      })();
      replacements.add(operation); operation.finally(() => replacements.delete(operation));
      return operation;
    };
    return { result, close: shutdown, replaceFunction };
  } catch (error) { await shutdown(); throw error; }
}

function object(value, name) {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(`config ${name} must be an object`);
  return value;
}

// Addresses and names of what the caller runs beside this app: "Stack/LogicalId.Attribute", or "Stack/LogicalId" for a Ref.
function givenValues(values) {
  values = object(values, 'values');
  for (const [key, value] of Object.entries(values)) if (!key.includes('/') || !['string', 'number'].includes(typeof value)) throw Error(`config values: ${key} must name Stack/LogicalId.Attribute and hold a string or number`);
  return new Map(Object.entries(values).map(([key, value]) => [key, String(value)]));
}

// What a function prints is what its author is looking for: on stderr, each line with the function's name before it.
function logLines(stream, name, redact) {
  let rest = ''; stream.setEncoding('utf8');
  let told = false;
  const hint = line => { if (!told && /Cannot find (?:module|package) '@(?:aws-sdk|smithy)\//.test(line)) { told = true; console.error(`${name}: AWS provides this package at run time; give a node_modules folder that has it as "sdk" in the --config file`); } };
  stream.on('data', text => { const lines = (rest + text).split('\n'); rest = lines.pop().slice(-65536); for (const line of lines) { console.error(`[${name}] ${redact(line)}`); hint(line); } });
  stream.on('end', () => { if (rest) console.error(`[${name}] ${redact(rest)}`); });
}

// API Gateway's order: the exact path, then {parameters}, then {proxy+}, then $default; a method before ANY.
export function findRoute(routes, method, pathname) {
  let best;
  const parts = pathname.split('/');
  for (const route of routes) {
    if (route.routeKey === '$default') { if (!best) best = { route, rank: -1 }; continue; }
    const [verb, pattern] = route.routeKey.split(' ');
    if (verb !== method && verb !== 'ANY') continue;
    const want = pattern.split('/'), greedy = /^\{[^}]+\+\}$/.test(want.at(-1)), params = {};
    if (greedy ? parts.length < want.length : parts.length !== want.length) continue;
    let rank = greedy ? 0 : 1000, ok = true;
    for (let i = 0; ok && i < want.length; i++) {
      const name = /^\{([^}]+?)(\+?)\}$/.exec(want[i]);
      if (!name) { ok = want[i] === parts[i]; rank += 10; continue; }
      const value = name[2] ? parts.slice(i).join('/') : parts[i];
      if (!value) { ok = false; break; }
      try { params[name[1]] = decodeURIComponent(value); } catch { ok = false; }
    }
    if (ok && verb !== 'ANY') rank += 1;
    if (ok && (!best || rank > best.rank)) best = { route, rank, ...(Object.keys(params).length ? { pathParameters: params } : {}) };
  }
  return best;
}
// The media types API Gateway hands over as text; everything else is base64.
const textual = type => /^(?:text\/|application\/(?:json|javascript|xml|x-www-form-urlencoded|[^;]*\+(?:json|xml)))/i.test(type ?? 'text/plain');

async function handleHttp(req, res, routes, invoke, cors, verifyJwt) {
  const preflight = req.method === 'OPTIONS' && !!req.headers.origin && !!req.headers['access-control-request-method'];
  const corsResult = corsHeaders(cors, req, preflight);
  if (cors) { for (const [key, value] of Object.entries(corsResult)) res.setHeader(key, value); }
  if (cors && preflight) { res.writeHead(204).end(); return; }
  try {
    const chunks = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > limit) { res.writeHead(413).end(); return; } chunks.push(chunk); }
    const raw = req.url.split('?'), pathname = raw[0], query = raw.slice(1).join('?');
    const found = findRoute(routes, req.method, pathname), route = found?.route;
    if (!route) { res.writeHead(404).end(); return; }
    let jwt;
    if (route.authorization) {
      if (route.authorization.type !== 'jwt') { res.writeHead(403).end(); return; }
      const result = await verifyJwt(route.authorization, req, query);
      if (result.status) {
        const refused = result.status === 401; // clients read both: the header says how to sign in, the body is what API Gateway sends
        res.writeHead(result.status, { 'content-type': 'application/json', ...(refused ? { 'www-authenticate': 'Bearer' } : {}) }).end(JSON.stringify({ message: refused ? 'Unauthorized' : 'Forbidden' })); return;
      }
      jwt = result.jwt;
    }
    if (!route.workload) { res.writeHead(403).end(); return; }
    const body = Buffer.concat(chunks), plain = textual(req.headers['content-type']), headers = { ...req.headers }, cookies = headers.cookie?.split(/;\s*/); delete headers.cookie;
    const queryStringParameters = {}; for (const [key, value] of new URLSearchParams(query)) queryStringParameters[key] = Object.hasOwn(queryStringParameters, key) ? `${queryStringParameters[key]},${value}` : value;
    const event = { version: '2.0', routeKey: route.routeKey, rawPath: pathname, rawQueryString: query, ...(query ? { queryStringParameters } : {}), headers, ...(cookies ? { cookies } : {}), ...(found.pathParameters ? { pathParameters: found.pathParameters } : {}), requestContext: { requestId: randomUUID(), ...(jwt ? { authorizer: { jwt } } : {}), http: { method: req.method, path: pathname, protocol: `HTTP/${req.httpVersion}`, sourceIp: req.socket.remoteAddress, userAgent: headers['user-agent'] ?? '' } }, ...(body.length ? { body: body.toString(plain ? 'utf8' : 'base64') } : {}), isBase64Encoded: body.length > 0 && !plain };
    const answer = await invoke(route.workload, event); const value = answer && typeof answer === 'object' && answer.statusCode !== undefined ? answer // without a statusCode the whole answer is the body, as JSON
      : { statusCode: 200, headers: { 'content-type': 'application/json' }, body: typeof answer === 'string' ? answer : JSON.stringify(answer ?? null) };
    const responseHeaders = { ...(value.headers ?? {}) }; if (cors) { for (const key of Object.keys(responseHeaders)) if (key.toLowerCase().startsWith('access-control-')) delete responseHeaders[key]; Object.assign(responseHeaders, corsResult); } if (value.cookies) responseHeaders['set-cookie'] = value.cookies;
    res.writeHead(value.statusCode ?? 200, responseHeaders); res.end(value.body == null ? '' : Buffer.from(String(value.body), value.isBase64Encoded ? 'base64' : 'utf8'));
  } catch (e) { if (!res.headersSent) res.writeHead(502); res.end('Function invocation failed'); console.error(e.message); }
}
