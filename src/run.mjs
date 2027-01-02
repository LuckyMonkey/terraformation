import { siteFunctionStores } from './site-functions.mjs';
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
import { provision, provisionable } from './provision.mjs';
import { startTriggers } from './triggers.mjs';
import { startMachines } from './local-machines.mjs';
import { startTopics } from './local-topics.mjs';
import { readFilter } from './topics.mjs';
import { readRule, startBus, startClocks } from './schedules.mjs';
import { localAws } from './local-aws.mjs';
import { startLambda } from './local-lambda.mjs';
import { startCognito } from './local-cognito.mjs';
import { compilePattern } from './event-pattern.mjs';
import { siteFiles, siteHandler, siteUnavailable } from './local-site.mjs';

const worker = fileURLToPath(new URL('../runtime/local-function.mjs', import.meta.url));
const limit = 6 * 1024 * 1024;
const listen = (server, port = 0) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
const close = server => new Promise(resolve => { server.close(resolve); server.closeAllConnections?.(); });
const address = server => `http://127.0.0.1:${server.address().port}`;

export function setLocalSnsEndpoint(env, config, topics) {
  if (!Object.hasOwn(env, 'AWS_ENDPOINT_URL_SNS') && (config.AWS_ENDPOINT_URL_SNS || topics)) env.AWS_ENDPOINT_URL_SNS = String(config.AWS_ENDPOINT_URL_SNS ?? topics.url);
}

// `seat` is only for --watch (src/watch.mjs): it owns the addresses, so that one run can take them over from another.
export async function runLocal(assembly, config = {}, { signal, seat } = {}) {
  if (config.provision === true) validateLocalEndpoint(config);
  const plan = mapFridge(assembly), record = deploymentRecord(assembly);
  phase2(plan, record); phase3(plan, record, { deploy: false });
  const siteDeployments = !plan.sites.length ? [] : assembly.stacks.flatMap(stack => Object.entries(stack.template.Resources ?? {}).filter(([, r]) => r.Type === 'Custom::CDKBucketDeployment').map(([id, r]) => ({ stack, id, properties: plan.resolver.resolve(r.Properties ?? {}, plan.resolver.ctx(stack, id)) })));
  if (plan.sites.length) plan.hooks = plan.hooks.filter(h => h.type !== 'Custom::CDKBucketDeployment');
  const given = givenValues(config.values);
  const children = new Map(), starts = new Map(), servers = [], gateways = [], answers = new Map(), unavailable = [];
  const tempRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-run-'))); // not beside the caller's package.json: it would decide how the copies load
  let sdk, stopping = false, shutdownPromise, stopTriggers, stopClocks, machines, bus, lambda, cognito, topics, seedUsers, serial = 0, active = 0;
  const resources = new Map(assembly.stacks.flatMap(s => Object.entries(s.template.Resources ?? {}).map(([id, r]) => [`${s.name}/${id}`, r])));
  const workloads = new Map(plan.workloads.filter(w => w.kind === 'lambda').map(w => [w.name, w]));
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
  const stopChild = child => { if (!child || child.exitCode !== null || child.signalCode !== null) return; for (const [name, active] of children) if (active === child) children.delete(name); try { process.kill(-child.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; } };
  const shutdown = async () => {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
    stopping = true;
    machines?.stop(); topics?.stop(); stopClocks?.();
    if (stopTriggers) await stopTriggers();
    const running = [...children.values()]; for (const child of running) stopChild(child);
    await Promise.allSettled([...gateways.map(g => g.close()), ...servers.map(close), ...running.map(c => new Promise(r => { if (c.exitCode !== null || c.signalCode !== null) r(); else c.once('exit', r); }))]);
    await fs.rm(tempRoot, { recursive: true, force: true });
    signal?.removeEventListener('abort', shutdown);
    })();
    return shutdownPromise;
  };
  signal?.addEventListener('abort', shutdown, { once: true });
  const invoke = async (name, event, options = {}) => { active++; try { return await invokeNow(name, event, options); } finally { active--; } };
  // Serves one address: with a server of this run, or on the one that --watch keeps.
  const serve = async (name, port, handler) => {
    if (seat) return seat.http(name, port, handler);
    const server = http.createServer(handler);
    if (handler.upgrade) server.on('upgrade', handler.upgrade);
    await listen(server, port); servers.push(server);
    return address(server);
  };
  const through = (name, part) => seat ? seat.http(name, 0, (req, res) => part.server.emit('request', req, res)) : part.url;
  const invokeNow = async (name, event, options) => {
    if (stopping) throw Error('run is stopping');
    const w = workloads.get(name); if (!w || !w.localAsset) throw Error(`${name}: function unavailable`);
    let child = children.get(name);
    if (starts.has(name)) { await starts.get(name); child = children.get(name); }
    if (!child || !child.connected) {
      // As on AWS, a function always has a region and credentials. The keys are placeholders, for a local stand-in only.
      const region = plan.resolver.pseudo('AWS::Region', { stack: w.stack });
      const env = { AWS_REGION: region, AWS_DEFAULT_REGION: region, ...((config.AWS_ENDPOINT_URL || config.AWS_ENDPOINT_URL_SNS || machines || bus || lambda || topics) ? { AWS_ACCESS_KEY_ID: 'test-key', AWS_SECRET_ACCESS_KEY: 'test-secret' } : {}), ...Object.fromEntries(Object.entries(fill(w.environment)).map(([k,v]) => [k, String(v)])) };
      Object.assign(env, w.localSecrets ?? {}, { TFM_TASK_ROOT: w.localAsset, TFM_HANDLER: w.handler, ...(Object.keys(config.issuers).length ? { TFM_ISSUERS: JSON.stringify(config.issuers) } : {}), AWS_LAMBDA_FUNCTION_NAME: w.functionName });
      if (config.AWS_ENDPOINT_URL) env.AWS_ENDPOINT_URL = String(config.AWS_ENDPOINT_URL);
      if (machines) env.AWS_ENDPOINT_URL_SFN = machines.url;
      setLocalSnsEndpoint(env, config, topics);
      if (bus) env.AWS_ENDPOINT_URL_EVENTBRIDGE = bus.url;
      if (lambda) env.AWS_ENDPOINT_URL_LAMBDA = lambda.url;
      if (cognito) env.AWS_ENDPOINT_URL_COGNITO_IDENTITY_PROVIDER = cognito.url;
      child = fork(w.localWorker, [], { cwd: w.localAsset, env, execArgv: process.allowedNodeEnvironmentFlags.has('--permission') ? ['--permission', `--allow-fs-read=${w.localAsset}`, ...(sdk ? [`--allow-fs-read=${sdk}`, `--allow-fs-read=${path.join(tempRoot, 'node_modules')}`] : []), ...(process.allowedNodeEnvironmentFlags.has('--allow-net') ? ['--allow-net'] : [])] : [], detached: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] }); children.set(name, child); child.setMaxListeners(0); // one listener per request in flight
      for (const stream of [child.stdout, child.stderr]) logLines(stream, name, redact);
      child.once('exit', (code, signal) => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} if (children.get(name) === child) children.delete(name); if (!stopping) console.error(`${name}: function process exited (${signal ?? code}); it will restart on the next call`); });
      const ready = new Promise((resolve, reject) => { const timer = setTimeout(() => { cleanup(); stopChild(child); reject(Error(`${name}: startup timed out`)); }, w.timeout * 1000); const onMessage = m => { if (m.ready) { cleanup(); resolve(); } }; const onExit = () => { cleanup(); reject(Error(`${name}: function failed to start`)); }; const onError = error => { cleanup(); reject(error); }; const cleanup = () => { clearTimeout(timer); child.off('message', onMessage); child.off('exit', onExit); child.off('error', onError); }; child.on('message', onMessage); child.once('exit', onExit); child.once('error', onError); });
      starts.set(name, ready); try { await ready; } finally { starts.delete(name); }
    }
    const id = ++serial, timeout = Math.min(w.timeout, options.timeoutSeconds ?? Infinity) * 1000;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); stopChild(child); reject(Object.assign(Error(`${name}: timed out`), { name: 'States.Timeout' })); }, timeout);
      const cleanup = () => { clearTimeout(timer); child.off('message', message); child.off('exit', exited); };
      const message = m => { if (m.id !== id) return; cleanup(); if (Object.hasOwn(m, 'error')) { if (!options.quiet) console.error(`[${name}] ${redact(m.error)}`); reject(Object.assign(Error(`${name}: function returned an error`), { name: m.errorType ?? 'Error', functionMessage: redact(m.error) })); } else resolve(m.result); };
      const exited = () => { cleanup(); reject(Error(`${name}: function crashed`)); };
      child.on('message', message); child.once('exit', exited); child.send({ id, event, timeout }, e => { if (e) { cleanup(); reject(e); } });
    });
  };
  try {
    const root = await fs.realpath(assembly.directory);
    // AWS's Node runtimes come with the AWS SDK, so CDK leaves it out of the bundles. Here the caller says where one is: every copy sits below this folder and finds it.
    if (config.sdk !== undefined) {
      sdk = await fs.realpath(path.resolve(String(config.sdk))).catch(() => { throw Error('config sdk: no such folder'); });
      if (path.basename(sdk) !== 'node_modules' || !(await fs.stat(path.join(sdk, '@aws-sdk')).catch(() => null))?.isDirectory()) throw Error('config sdk must be a folder named node_modules that holds @aws-sdk');
      await fs.symlink(sdk, path.join(tempRoot, 'node_modules'));
    }
    for (const w of workloads.values()) {
      const raw = resources.get(`${w.stack}/${w.logicalId}`), p = plan.resolver.resolve(raw.Properties ?? {}, plan.resolver.ctx(w.stack, w.logicalId));
      w.timeout = Number(p.Timeout ?? 3); w.functionName = record.stacks.find(s => s.StackName === (assembly.stacks.find(st => st.name === w.stack).properties.stackName ?? w.stack)).Resources.find(r => r.LogicalResourceId === w.logicalId).PhysicalResourceId;
      if (!/^nodejs\d+\.x$/.test(w.runtime ?? '')) { unavailable.push({ resource: `${w.stack}/${w.logicalId}`, reason: `unsupported runtime ${w.runtime}` }); continue; }
      try {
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
        const copy = path.join(tempRoot, String(workloads.size) + '-' + w.name);
        await fs.cp(asset, copy, { recursive: true, dereference: true });
        w.localWorker = path.join(copy, '.tfm-worker.mjs');
        await fs.copyFile(worker, w.localWorker);
        w.localAsset = copy;
      } catch (e) { unavailable.push({ resource: `${w.stack}/${w.logicalId}`, reason: `asset unavailable: ${e.message}` }); }
    }
    const rows = plan.rows.filter(r => r.outcome === 'not-mapped').map(r => ({ resource: `${r.stack}/${r.logicalId}`, reason: r.detail }));
    unavailable.push(...rows.filter(r => resources.get(r.resource)?.Type !== 'AWS::Lambda::Url'));
    const supported = new Set(['AWS::Lambda::Function', 'AWS::ApiGatewayV2::Api', 'AWS::StepFunctions::StateMachine', 'AWS::CloudFront::Distribution', 'AWS::CloudFront::Function', ...(config.provision === true ? Object.keys(provisionable) : [])]);
    for (const r of plan.rows.filter(r => r.outcome === 'mapped' && !supported.has(r.type) && !plan.hooks.some(h => h.stack === r.stack && h.logicalId === r.logicalId))) unavailable.push({ resource: `${r.stack}/${r.logicalId}`, reason: `${r.type} is not implemented by the local runner` });
    for (const w of plan.workloads.filter(w => !['lambda','websocket'].includes(w.kind))) unavailable.push({ resource: `${w.stack}/${w.logicalId}`, reason: `${w.kind} is not run locally` });
    const result = { addresses: [], functions: [...workloads.values()].map(w => ({ name: w.functionName, workload: w.name, available: !!w.localAsset })), hooks: [], unavailable, services: [] };
    // Collect independent signals without printing environment values or policy contents.
    const ruled = config.schedules === false ? undefined : assembly.stacks.find(s => Object.values(s.template.Resources ?? {}).some(r => r.Type === 'AWS::Events::Rule' && r.Properties?.EventPattern));
    const localTopics = !config.AWS_ENDPOINT_URL && !config.AWS_ENDPOINT_URL_SNS && assembly.stacks.some(s => Object.values(s.template.Resources ?? {}).some(r => r.Type === 'AWS::SNS::Topic'));
    const here = new Set([...(localTopics ? ['sns'] : []), ...(plan.machines.length ? ['states', 'sfn'] : []), ...(ruled ? ['events', 'eventbridge'] : [])]); // served by this run itself
    let callsLambda = false;
    for (const w of workloads.values()) {
      const signals = new Map();
      const add = (service, source) => { if (!service || here.has(service) || ['logs', 'execute-api'].includes(service)) return; const sources = signals.get(service) ?? new Set(); sources.add(source); signals.set(service, sources); };
      const env = JSON.stringify(w.environment ?? {});
      for (const match of env.matchAll(/(?:arn:aws(?:-[a-z]+)?:|\b)(dynamodb|s3|sqs|sns|secretsmanager|ssm|bedrock|lambda|kinesis)(?::|[_.-])/gi)) add(match[1].toLowerCase(), 'environment');
      const stack = assembly.stacks.find(st => st.name === w.stack), raw = resources.get(`${w.stack}/${w.logicalId}`);
      const role = raw.Properties?.Role, roleId = role?.['Fn::GetAtt']?.[0] ?? role?.Ref;
      const attached = Object.values(stack.template.Resources ?? {}).filter(r => ['AWS::IAM::Policy', 'AWS::IAM::ManagedPolicy'].includes(r.Type) && JSON.stringify(r.Properties?.Roles ?? []).includes(`"${roleId}"`));
      const policies = JSON.stringify([stack.template.Resources?.[roleId]?.Properties?.Policies ?? [], ...attached.map(r => r.Properties?.PolicyDocument)]);
      for (const m of policies.matchAll(/\b([a-z0-9-]+):(?:\*|[A-Za-z][A-Za-z0-9*]*)/gi)) add(m[1].toLowerCase(), 'policy');
      const scan = async dir => { for (const e of await fs.readdir(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) await scan(p); else if (/\.(?:js|cjs|mjs|json)$/.test(e.name)) { const data = await fs.readFile(p, 'utf8'); for (const m of data.matchAll(/@aws-sdk\/client-([a-z0-9-]+)/gi)) add(m[1].toLowerCase(), 'bundle'); } } };
      if (w.localAsset) await scan(w.localAsset);
      if (signals.has('lambda')) { callsLambda = true; signals.delete('lambda'); }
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
        const valid = hookByKey.has(key) ? !!attr : localTopics && type === 'AWS::SNS::Topic' ? !attr || attr === 'TopicName' : type === 'AWS::StepFunctions::StateMachine' ? !attr || ['Arn', 'Name'].includes(attr) : type === 'AWS::Lambda::Function' ? !attr || attr === 'Arn' : type === 'AWS::Lambda::Url' ? attr === 'FunctionUrl' : type === 'AWS::ApiGatewayV2::Api' ? !attr || attr === 'ApiEndpoint' : config.provision === true && Object.hasOwn(provisionable, type) ? !attr || provisionable[type].includes(attr) : gatewayResource ? !attr || Object.hasOwn(entry?.Attributes ?? {}, attr) : false;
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
      // Pools with triggers get an endpoint that calls them; their users are made once the functions can run.
      const pools = new Map();
      for (const [id, pool] of provisionResult.pools) {
        const triggers = {};
        for (const [name, arn] of Object.entries(pool.triggers)) {
          const w = [...workloads.values()].find(w => w.localAsset && typeof arn === 'string' && arn.endsWith(`:function:${w.functionName}`));
          if (w) triggers[name] = w.name; else provisionResult.unavailable.push({ resource: pool.resource, reason: `Cognito trigger ${name}: its function is not available` });
        }
        if (Object.keys(triggers).length) pools.set(id, { ...pool, triggers });
      }
      if (pools.size) { cognito = await startCognito({ pools, clients: provisionResult.clients, rotating: provisionResult.rotating, config, invoke }); servers.push(cognito.server); result.addresses.push({ resource: 'Cognito', address: await through('Cognito', cognito) });
        // Tokens that a trigger changes are signed here, so the keys are read here too.
        for (const [id, pool] of pools) if (pool.triggers.PreTokenGeneration && config.issuers[pool.issuer] === provisionResult.issuers[pool.issuer]) config.issuers[pool.issuer] = `${result.addresses.at(-1).address}/${id}`;
        seedUsers = () => provisionResult.seed(cognito.seeding); }
      else await provisionResult.seed();
      result.provision = { created: provisionResult.created, existing: provisionResult.existing, unavailable, retainedOnExit: true };
      unavailable.push(...provisionResult.unavailable);
    }
    if (localTopics) {
      const items = assembly.stacks.flatMap(stack => Object.entries(stack.template.Resources ?? {}).filter(([, resource]) => !resource.Condition || plan.resolver.condition(resource.Condition, plan.resolver.ctx(stack, 'condition'))).map(([id, resource]) => ({ stack, id, resource, name: `${stack.name}/${id}` })));
      const props = item => fill(plan.resolver.resolve(item.resource.Properties ?? {}, plan.resolver.ctx(item.stack, item.id)));
      const topicMap = new Map();
      const clear = name => { for (let i = unavailable.length - 1; i >= 0; i--) if (unavailable[i].resource === name) unavailable.splice(i, 1); };
      for (const item of items.filter(x => x.resource.Type === 'AWS::SNS::Topic')) {
        clear(item.name); const p = props(item), arn = fill(`\${tfm:${item.name}}`);
        if (p.FifoTopic === true || arn.endsWith('.fifo')) { unavailable.push({ resource: item.name, reason: 'FIFO topics are not supported locally' }); continue; }
        topicMap.set(arn, { name: item.name, arn, subscriptions: [] });
      }
      const subs = items.filter(x => x.resource.Type === 'AWS::SNS::Subscription').map(item => ({ item, p: props(item) }));
      for (const item of items.filter(x => x.resource.Type === 'AWS::SNS::Topic')) for (const p of props(item).Subscription ?? []) subs.push({ item, p: { ...p, TopicArn: fill(`\${tfm:${item.name}}`) } });
      for (const { item, p } of subs) {
        if (item.resource.Type === 'AWS::SNS::Subscription') clear(item.name);
        const topic = topicMap.get(p.TopicArn), refuse = reason => unavailable.push({ resource: item.name, reason });
        if (!topic) { refuse('subscription topic is unavailable'); continue; }
        if (!['sqs', 'lambda'].includes(p.Protocol)) { refuse(`SNS ${p.Protocol ?? 'unknown'} subscription protocol is not supported locally`); continue; }
        if (p.FilterPolicyScope && p.FilterPolicyScope !== 'MessageAttributes') { refuse('SNS filters on the message body are not supported locally'); continue; }
        const { filter, reason } = readFilter(p.FilterPolicy);
        if (reason) { refuse(reason); continue; }
        const fn = [...workloads.values()].find(w => w.localAsset && (p.Endpoint === w.functionName || p.Endpoint === w.name || p.Endpoint?.endsWith(`:function:${w.functionName}`)));
        const queueItem = items.find(x => x.resource.Type === 'AWS::SQS::Queue' && (fill(`\${tfm:${x.name}.Arn}`) === p.Endpoint));
        const queue = queueItem && (provisioned.get(queueItem.name)?.QueueUrl ?? given.get(queueItem.name));
        const target = p.Protocol === 'lambda' ? fn?.name : queue;
        if (!target) { refuse(`SNS ${p.Protocol} subscription target is unavailable`); continue; }
        topic.subscriptions.push({ name: item.name, arn: `arn:aws:sns:${topic.arn.split(':')[3]}:${topic.arn.split(':')[4]}:${topic.arn.split(':').at(-1)}:${randomUUID()}`, protocol: p.Protocol, endpoint: p.Endpoint, target, filter, raw: p.RawMessageDelivery === true || p.RawMessageDelivery === 'true' });
      }
      topics = await startTopics(topicMap, invoke, (url, body, options) => localAws(config.AWS_ENDPOINT_URL ? config : { ...config, AWS_ENDPOINT_URL: new URL(url).origin }).call('sqs', 'SendMessage', { QueueUrl: url, MessageBody: body.body, MessageAttributes: body.messageAttributes }, options));
      servers.push(topics.server); result.addresses.push({ resource: 'SNS', address: await through('SNS', topics) });
    }
    if (plan.machines.length) { machines = await startMachines(plan.machines, invoke, async (target, input, options) => {
      try {
        const table = given.get(`${target.stack}/${target.logicalId}`) ?? provisioned.get(`${target.stack}/${target.logicalId}`)?.Ref ?? target.table;
        return await localAws(config).call('dynamodb', target.operation[0].toUpperCase() + target.operation.slice(1), { ...input, TableName: table }, options);
      } catch (error) { throw Object.assign(Error(error.message), { name: `DynamoDB.${error.code ?? 'RequestFailed'}` }); }
    }, async (target, input, options) => {
      try {
        const queue = given.get(`${target.stack}/${target.logicalId}`) ?? provisioned.get(`${target.stack}/${target.logicalId}`)?.QueueUrl ?? target.queue;
        return await localAws(config).call('sqs', 'SendMessage', { ...input, QueueUrl: queue }, options);
      } catch (error) { throw Object.assign(Error(error.message), { name: `SQS.${error.code ?? 'RequestFailed'}` }); }
    }, async (target, input, options) => {
      try {
        const topic = given.get(`${target.stack}/${target.logicalId}`) ?? provisioned.get(`${target.stack}/${target.logicalId}`)?.Ref ?? target.topic;
        return await localAws(topics ? { ...config, AWS_ENDPOINT_URL: topics.url } : config.AWS_ENDPOINT_URL_SNS ? { ...config, AWS_ENDPOINT_URL: config.AWS_ENDPOINT_URL_SNS } : config).call('sns', 'Publish', { ...input, TopicArn: topic }, options);
      } catch (error) { throw Object.assign(Error(error.message), { name: `SNS.${error.code ?? 'RequestFailed'}` }); }
    }); servers.push(machines.server); result.addresses.push({ resource: 'StepFunctions', address: await through('StepFunctions', machines) }); }
    const place = stack => ({ account: plan.resolver.pseudo('AWS::AccountId', { stack }), region: plan.resolver.pseudo('AWS::Region', { stack }) });
    if (ruled) { bus = await startBus(place(ruled.name)); servers.push(bus.server); result.addresses.push({ resource: 'EventBridge', address: await through('EventBridge', bus) }); }
    if (callsLambda) { lambda = await startLambda(name => [...workloads.values()].find(w => w.localAsset && (name === w.functionName || name === `function:${w.functionName}` || name.endsWith(`:function:${w.functionName}`)))?.name, invoke); servers.push(lambda.server); result.addresses.push({ resource: 'Lambda', address: await through('Lambda', lambda) }); }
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
      machines?.credentials.push(credentials); bus?.credentials.push(credentials); lambda?.credentials.push(credentials); cognito?.credentials.push(credentials); topics?.credentials.push(credentials);
      const gateway = await startGateway(api, { credentials, invoke, host: '127.0.0.1', port: seat ? 0 : config.ports?.[api.name] ?? 0, managementPort: 0 }); gateways.push(gateway);
      const front = await seat?.tcp(api.name, config.ports?.[api.name] ?? 0, address(gateway.server)) ?? address(gateway.server);
      const callback = plan.websocketCallbacks.find(c => c.secret === `${api.gateway}-auth`), management = address(gateway.management);
      transforms.set(callback.from, management); transforms.set(api.endpoint, front.replace('http:', 'ws:'));
      for (const w of workloads.values()) if (Object.values(record.fill(w.environment)).some(v => typeof v === 'string' && v.startsWith(callback.from))) {
        if (w.localSecrets || ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'].some(k => Object.hasOwn(w.environment, k))) { w.localAsset = null; unavailable.push({ resource: `${w.stack}/${w.logicalId}`, reason: 'conflicting WebSocket management credentials' }); const entry = result.functions.find(f => f.workload === w.name); entry.available = false; continue; }
        w.localSecrets = { AWS_ACCESS_KEY_ID: credentials.accessKeyId, AWS_SECRET_ACCESS_KEY: credentials.secretAccessKey, ...(!Object.hasOwn(w.environment, 'AWS_REGION') ? { AWS_REGION: credentials.region } : {}) };
      }
      result.addresses.push({ resource: api.name, address: front.replace('http:', 'ws:') + '/' + (api.stages?.[0] === '$default' ? '' : api.stages?.[0] ?? '') });
    }
    // Recover original route authorization properties without changing the plan output.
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
      const at = await serve(api.name, config.ports?.[api.name] ?? 0, (req, res) => void handleHttp(req, res, api.routes, invoke, api.cors, verifyJwt));
      transforms.set(api.endpoint, at); result.addresses.push({ resource: api.name, address: at });
    }
    for (const stack of assembly.stacks) for (const [id, resource] of Object.entries(stack.template.Resources ?? {})) if (resource.Type === 'AWS::Lambda::Url') {
      const p = record.fill(plan.resolver.resolve(resource.Properties ?? {}, plan.resolver.ctx(stack, id))); const target = [...workloads.values()].find(w => p.TargetFunctionArn?.includes(w.functionName));
      if (!target || p.AuthType !== 'NONE') { unavailable.push({ resource: `${stack.name}/${id}`, reason: 'function URL target or authorization is unsupported' }); continue; }
      const at = await serve(`${stack.name}/${id}`, config.ports?.[id] ?? 0, (req, res) => void handleHttp(req, res, [{ routeKey: '$default', workload: target.name }], invoke)); transforms.set(record.fill(`\${tfm:${stack.name}/${id}.FunctionUrl}`), at); result.addresses.push({ resource: `${stack.name}/${id}`, address: at });
    }
    if (stopping) throw Error('run stopped');
    // A hook that an earlier run did is not done again, as on AWS while its properties stay the same.
    const doneBefore = h => seat?.hooks.get(`${h.stack}/${h.logicalId}`);
    for (const h of orderedHooks) { const before = doneBefore(h); if (before) { answers.set(`${h.stack}/${h.logicalId}`, before.answer); result.hooks.push({ name: h.name, logicalId: h.logicalId }); } }
    const known = value => typeof value === 'string' ? value.replace(/__TFM_HOOK_([0-9a-f]+)__/g, (whole, hex) => { const ref = Buffer.from(hex, 'hex').toString(), dot = ref.indexOf('.', ref.lastIndexOf('/')), data = seat?.hooks.get(ref.slice(0, dot))?.answer.Data; return data && Object.hasOwn(data, ref.slice(dot + 1)) ? String(data[ref.slice(dot + 1)]) : whole; })
      : Array.isArray(value) ? value.map(known) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, known(v)])) : value;
    const hookResults = await runHooks(orderedHooks.filter(h => !doneBefore(h)).map(h => ({ ...h, properties: fill(known(h.properties)), dependsOn: (h.dependsOn ?? []).filter(id => !seat?.hooks.has(`${h.stack}/${id}`)) })), { invoke, safeMessages: true, onResult: (hook, answer) => answers.set(`${hook.stack}/${hook.logicalId}`, answer) });
    for (const hook of hookResults) { const h = plan.hooks.find(x => x.name === hook.name && x.logicalId === hook.logicalId); answers.set(`${h.stack}/${h.logicalId}`, hook); result.hooks.push({ name: hook.name, logicalId: hook.logicalId }); }
    if (stopping || shutdownPromise) throw Error('run stopped');
    const siteFill = value => {
      if (typeof value === 'string') {
        return value.replace(/\$\{tfm:([^}]+)\}|__TFM_HOOK_([0-9a-f]+)__/g, (whole, token, hex) => {
          const ref = token ?? Buffer.from(hex, 'hex').toString();
          if (given.has(ref)) return given.get(ref);
          const dot = ref.indexOf('.', ref.lastIndexOf('/'));
          const key = dot < 0 ? ref : ref.slice(0, dot);
          const attr = dot < 0 ? 'Ref' : ref.slice(dot + 1);
          const answer = answers.get(key)?.Data?.[attr];
          if (answer !== undefined) return String(answer);
          if (hex || hookByKey.has(key)) return whole;
          const stack = assembly.stacks.find(item => key.startsWith(`${item.name}/`));
          const entry = stack && record.stacks.find(item => item.StackName === (stack.properties.stackName ?? stack.name)).Resources.find(item => item.LogicalResourceId === key.slice(stack.name.length + 1));
          const type = resources.get(key)?.Type;
          const knownType = ['AWS::S3::Bucket', 'AWS::ApiGatewayV2::Api', 'AWS::Lambda::Function', 'AWS::Lambda::Url', 'AWS::StepFunctions::StateMachine'].includes(type);
          if (provisioned.get(key)?.[attr] === undefined && (!knownType || !entry || (attr !== 'Ref' && !Object.hasOwn(entry.Attributes ?? {}, attr)))) return whole;
          if (provisioned.get(key)?.[attr] !== undefined) return String(provisioned.get(key)[attr]);
          return record.fill(`\${tfm:${ref}}`);
        });
      }
      if (Array.isArray(value)) return value.map(siteFill);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, siteFill(item)]));
      return value;
    };
    const openValues = new Map();
    const deployed = await siteFiles(assembly, siteDeployments, siteFill, unavailable, transforms, openValues);
    const siteBuckets = new Map();
    for (const storage of plan.storage) {
      const bucket = fill(storage.bucket);
      if (deployed.get(bucket)?.size) siteBuckets.set(storage.name, deployed.get(bucket));
      else if (config.provision === true && [...provisioned.values()].some(value => value.Ref === bucket) && /^\$\{tfm:[^}]+\}$/.test(storage.bucket)) {
        siteBuckets.set(storage.name, key => localAws(config).call('s3', 'GetObject', { Bucket: bucket, Key: key }));
      } else if (deployed.has(bucket)) {
        siteBuckets.set(storage.name, deployed.get(bucket));
      }
    }
    const siteOrigins = new Map();
    for (const api of plan.apis) { const local = result.addresses.find(a => a.resource === api.name)?.address; if (local && api.endpoint) { try { siteOrigins.set(new URL(api.endpoint).hostname, local.replace(/^ws:/, 'http:')); } catch {} } }
    const functionStores = await siteFunctionStores(assembly, plan.keyValueStores);
    for (const [name, site] of plan.sources) if (plan.sites.includes(site)) {
      for (const origin of site.origins) {
        const storage = plan.storage.find(item => item.name === origin.storage);
        const bucket = storage && fill(storage.bucket);
        for (const ref of openValues.get(bucket) ?? []) unavailable.push({ resource: name, reason: `site value ${ref} is unresolved` });
      }
      unavailable.push(...siteUnavailable(name, site, siteBuckets, siteOrigins, plan.sitePolicies, plan.functions, functionStores));
      const at = await serve(name, config.ports?.[name] ?? config.ports?.[name.split('/').at(-1)] ?? 0, siteHandler(site, siteBuckets, siteOrigins, plan.sitePolicies, plan.functions, functionStores));
      result.addresses.push({ resource: name, address: at });
    }
    await seedUsers?.();
    const clear = name => { for (let i = unavailable.length - 1; i >= 0; i--) if (unavailable[i].resource === name) unavailable.splice(i, 1); };
    const rules = [];
    for (const item of all.filter(x => ['AWS::Events::Rule', 'AWS::Scheduler::Schedule', 'AWS::Events::EventBus', 'AWS::Scheduler::ScheduleGroup'].includes(x.resource.Type))) {
      const { stack, id, resource } = item, name = `${stack.name}/${id}`; clear(name);
      if (resource.Condition && !plan.resolver.condition(resource.Condition, plan.resolver.ctx(stack, id))) continue;
      const refuse = reason => unavailable.push({ resource: name, reason });
      if (/EventBus|Group/.test(resource.Type)) { if (config.schedules === false) refuse('turned off by config schedules'); continue; }
      if (config.schedules === false) { refuse('turned off by config schedules'); continue; }
      const p = properties(stack, id, resource), { account, region } = place(stack.name), title = p.Name ?? id, scheduler = resource.Type === 'AWS::Scheduler::Schedule', group = scheduler ? p.GroupName ?? 'default' : String(p.EventBusName ?? 'default').split(/[:/]/).pop();
      const find = (arn, target) => {
        const w = [...workloads.values()].find(w => w.localAsset && typeof arn === 'string' && arn.endsWith(`:function:${w.functionName}`)); if (w) return { name: w.name, send: event => invoke(w.name, event) };
        const m = plan.machines.find(m => m.arn === arn); if (m) return { name: m.name, send: event => machines.start(arn, JSON.stringify(event)) };
        const q = [...provisioned.values()].find(v => v.QueueUrl && v.Arn === arn); if (q) return { name: 'queue', send: event => localAws(config).call('sqs', 'SendMessage', { QueueUrl: q.QueueUrl, MessageBody: typeof event === 'string' ? event : JSON.stringify(event), ...(target.SqsParameters?.MessageGroupId ? { MessageGroupId: target.SqsParameters.MessageGroupId } : {}) }) };
        return null;
      };
      const rule = readRule(p, { type: resource.Type, name, title, arn: scheduler ? `arn:aws:scheduler:${region}:${account}:schedule/${group}/${title}` : `arn:aws:events:${region}:${account}:rule/${group === 'default' ? '' : `${group}/`}${title}`, find, refuse });
      if (rule) rules.push({ ...rule, place: { account, region } });
    }
    const beginRules = places => {
      const stops = rules.map(rule => startClocks([rule], rule.place, places)); stopClocks = () => new Map(stops.flatMap(stop => [...stop()]));
      bus?.open(rules);
    };
    let begin = beginRules;
    if (config.provision === true) {
      const mappings = [];
      for (const { stack, id, resource } of all.filter(x => x.resource.Type === 'AWS::Lambda::EventSourceMapping')) {
        if (resource.Condition && !plan.resolver.condition(resource.Condition, plan.resolver.ctx(stack, id))) continue;
        const name = `${stack.name}/${id}`;
        const remove = () => { for (let i = unavailable.length - 1; i >= 0; i--) if (unavailable[i].resource === name) unavailable.splice(i, 1); };
        remove();
        const p = fill(plan.resolver.resolve(resource.Properties ?? {}, plan.resolver.ctx(stack, id)));
        const unsupported = Object.keys(p).filter(k => !['FunctionName','EventSourceArn','Enabled','BatchSize','StartingPosition','MaximumRetryAttempts','FunctionResponseTypes','FilterCriteria'].includes(k));
        if (unsupported.length) unavailable.push({ resource: name, reason: `unsupported mapping settings: ${unsupported.join(', ')}` });
        if (p.Enabled === false) continue;
        let filters;
        try { if (p.FilterCriteria !== undefined) { if (!Array.isArray(p.FilterCriteria?.Filters) || !p.FilterCriteria.Filters.length) throw Error('expected filters'); filters = p.FilterCriteria.Filters.map(f => { const pattern = JSON.parse(f.Pattern); const matches = compilePattern(pattern); return { matches, bodyObject: pattern.body !== null && typeof pattern.body === 'object' && !Array.isArray(pattern.body) }; }); } }
        catch (error) { unavailable.push({ resource: name, reason: `invalid filter: ${error.message}` }); continue; }
        const target = [...workloads.values()].find(w => w.functionName === p.FunctionName || p.FunctionName?.endsWith(`:function:${w.functionName}`) || w.name === p.FunctionName);
        const source = [...provisioned.values()].find(v => v.Arn === p.EventSourceArn || v.StreamArn === p.EventSourceArn);
        const kind = source?.QueueUrl ? 'sqs' : source?.StreamArn === p.EventSourceArn ? 'stream' : null;
        if (!kind || !target?.localAsset || (kind === 'stream' && !['LATEST','TRIM_HORIZON'].includes(p.StartingPosition))) { unavailable.push({ resource: name, reason: 'unsupported source, function, or starting position' }); continue; }
        if ((p.FunctionResponseTypes ?? []).some(x => x !== 'ReportBatchItemFailures') || (kind === 'stream' && p.FunctionResponseTypes?.length)) { unavailable.push({ resource: name, reason: 'unsupported function response type' }); continue; }
        const batchSize = Number(p.BatchSize ?? (kind === 'sqs' ? 10 : 100));
        if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > (kind === 'sqs' ? 10000 : 1000)) { unavailable.push({ resource: name, reason: 'invalid batch size' }); continue; }
        const retries = p.MaximumRetryAttempts === undefined || Number(p.MaximumRetryAttempts) < 0 ? 5 : Number(p.MaximumRetryAttempts);
        if (kind === 'stream' && (p.MaximumRetryAttempts === undefined || Number(p.MaximumRetryAttempts) < 0)) unavailable.push({ resource: name, reason: 'stream retries limited to 5 when MaximumRetryAttempts is unset or unlimited' });
        mappings.push({ filters, name, kind, function: target.name, arn: p.EventSourceArn, url: source.QueueUrl, region: p.EventSourceArn.split(':')[3], batchSize, start: p.StartingPosition, retries, partial: p.FunctionResponseTypes?.includes('ReportBatchItemFailures') });
      }
      begin = places => { stopTriggers = startTriggers(mappings, config, invoke, places); beginRules(places); };
    }
    // The app's own addresses first, then those of the services this run stands in for.
    const inner = x => ['StepFunctions', 'EventBridge', 'Lambda', 'Cognito', 'SNS'].includes(x.resource); result.addresses.sort((x, y) => inner(x) - inner(y));
    if (!seat) begin();
    if (!seat) return { result, close: shutdown };
    return { result, close: shutdown, begin, hooks: new Map(plan.hooks.map(h => { const key = `${h.stack}/${h.logicalId}`; return [key, { asked: JSON.stringify(h.properties ?? {}), answer: answers.get(key) }]; })),
      // Takes no more events; resolves with how far each stream was read, once the batches in hand are done.
      pause: async () => { const stop = stopTriggers, clocks = stopClocks?.() ?? []; stopTriggers = undefined; return new Map([...clocks, ...await stop?.() ?? []]); },
      // Closes when the last call and the last state machine execution have ended. close() does not wait for them.
      retire: async () => { while (!stopping && (active || machines?.running() || topics?.running())) await new Promise(r => setTimeout(r, 25)); await shutdown(); } };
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
