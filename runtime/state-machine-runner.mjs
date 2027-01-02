// A small state-machine runner for the machines Terraformation maps (machines.json), including Parallel and inline Map.
// Data paths support reference paths, with Retry and Catch on Task, Parallel and Map.
// A Task calls a Lambda workload, a mapped DynamoDB table or a mapped SQS queue or known SNS topic. Terraformation maps a machine only when it stays inside
// this list, so nothing here guesses.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { intrinsic, parsePath, pathValue } from './intrinsics.mjs';
import { randomUUID } from 'node:crypto';

const LAMBDA_INVOKE = 'arn:aws:states:::lambda:invoke';
const get = (data, path, context = {}) => {
  const parsed = parsePath(path);
  if (!parsed) throw failure('States.Runtime', `invalid path ${path}`);
  return pathValue(parsed.context ? context : data, parsed.keys);
};
function set(data, path, value) {
  const parsed = parsePath(path);
  if (!parsed || parsed.context) throw failure('States.Runtime', `invalid ResultPath ${path}`);
  const keys = parsed.keys;
  if (!keys.length) return value;
  const out = structuredClone(data); let node = out;
  for (const k of keys.slice(0, -1)) {
    if (node === null || typeof node !== 'object') throw failure('States.ReferencePathConflict', `cannot apply ${path}`);
    if (!Object.hasOwn(node, k)) Object.defineProperty(node, k, { value: {}, writable: true, enumerable: true, configurable: true });
    node = node[k];
  }
  const key = keys.at(-1);
  if (node === null || typeof node !== 'object') throw failure('States.ReferencePathConflict', `cannot apply ${path}`);
  Object.defineProperty(node, key, { value, writable: true, enumerable: true, configurable: true }); return out;
}
function parameters(template, input, context = {}) {
  if (Array.isArray(template)) return template.map(v => parameters(v, input, context));
  if (!template || typeof template !== 'object') return template;
  return Object.fromEntries(Object.entries(template).map(([k, v]) => k.endsWith('.$') ? [k.slice(0, -2), v.startsWith('States.') ? intrinsic(v, input, context) : get(input, v, context)] : [k, parameters(v, input, context)]));
}
function holds(rule, input, context) {
  if (rule.And) return rule.And.every(r => holds(r, input, context));
  if (rule.Or) return rule.Or.some(r => holds(r, input, context));
  if (rule.Not) return !holds(rule.Not, input, context);
  const v = get(input, rule.Variable, context);
  if ('IsPresent' in rule) return (v !== undefined) === rule.IsPresent;
  if ('IsNull' in rule) return (v === null) === rule.IsNull;
  if ('StringEquals' in rule) return typeof v === 'string' && v === rule.StringEquals;
  if ('BooleanEquals' in rule) return typeof v === 'boolean' && v === rule.BooleanEquals;
  if (typeof v !== 'number') return false;
  if ('NumericEquals' in rule) return v === rule.NumericEquals;
  if ('NumericGreaterThan' in rule) return v > rule.NumericGreaterThan;
  if ('NumericGreaterThanEquals' in rule) return v >= rule.NumericGreaterThanEquals;
  if ('NumericLessThan' in rule) return v < rule.NumericLessThan;
  if ('NumericLessThanEquals' in rule) return v <= rule.NumericLessThanEquals;
  throw failure('States.Runtime', 'a Choice rule uses a comparison this runner does not have');
}
// Step Functions sends a message given as data as its JSON text.
const messageText = (input, field) => (input?.[field] === undefined || typeof input[field] === 'string' ? input : { ...input, [field]: JSON.stringify(input[field]) });
const failure = (name, message) => Object.assign(new Error(message), { name });
const matches = (list, error) => (list ?? []).some(e => e === error.name || (e === 'States.ALL' && !['States.Runtime', 'States.DataLimitExceeded'].includes(error.name)) || (e === 'States.TaskFailed' && !['States.Timeout', 'States.Runtime', 'States.DataLimitExceeded'].includes(error.name)));
const MAX_DATA = 256 * 1024, MAX_DEPTH = 32, MAX_HISTORY = 25000;
function checkSize(value) {
  const json = JSON.stringify(value);
  if (json !== undefined && Buffer.byteLength(json) > MAX_DATA) throw failure('States.DataLimitExceeded', 'data exceeds 256 KiB');
  return value;
}

// machine: an entry of machines.json ({ definition, tasks: { <state>: <workload> } }).
// invoke(workload, payload, { timeoutSeconds, signal }) resolves with the function's answer or rejects with an Error whose
// name is the error type. Returns { status, output | error + cause, history }.
// A limit of 40 matches the maximum concurrency of an inline Map.
const MAX_CONCURRENCY = 40;
export async function runMachine(machine, input = {}, { invoke, dynamodb, sqs, sns, sleep = (ms, signal) => new Promise(resolve => { let timer; const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); }; const next = () => { if (signal?.aborted || ms <= 0) return done(); const delay = Math.min(ms, 2147483647); ms -= delay; timer = setTimeout(next, delay); }; signal?.addEventListener('abort', done, { once: true }); next(); }), maxTransitions = 1000, maxHistory = MAX_HISTORY, onState = () => {}, execution = {}, signal = new AbortController().signal } = {}) {
  const history = []; let transitions = 0;
  const id = execution.id ?? randomUUID(), startTime = execution.startTime ?? new Date().toISOString();
  const baseContext = { Execution: { Id: id, Input: structuredClone(input), StartTime: startTime, Name: execution.name ?? id }, StateMachine: { Id: machine.arn ?? machine.name ?? 'local', Name: machine.machineName ?? machine.name ?? 'local' } };
  const cancelled = () => failure('States.Cancelled', 'branch stopped');
  const wait = (promise, signal) => {
    if (signal.aborted) return Promise.reject(cancelled());
    return new Promise((resolve, reject) => {
      const finish = (fn, value) => { signal.removeEventListener('abort', abort); fn(value); };
      const abort = () => finish(reject, cancelled());
      signal.addEventListener('abort', abort, { once: true });
      Promise.resolve(promise).then(value => finish(resolve, value), error => finish(reject, error));
    });
  };
  async function deadline(seconds, parent, run) {
    if (seconds === undefined) return run(parent);
    const work = new AbortController(), timer = new AbortController();
    const abort = () => work.abort();
    parent.addEventListener('abort', abort, { once: true });
    if (parent.aborted) work.abort();
    try {
      const timeout = Promise.resolve(sleep(seconds * 1000, timer.signal)).then(() => {
        if (timer.signal.aborted) return new Promise(() => {});
        throw failure('States.Timeout', `timed out after ${seconds} seconds`);
      });
      return await Promise.race([wait(run(work.signal), work.signal), timeout]);
    } finally {
      timer.abort(); work.abort(); parent.removeEventListener('abort', abort);
    }
  }
  async function graph(definition, input, prefix, signal, depth = 0) {
    if (depth > MAX_DEPTH) throw failure('States.Runtime', `nesting exceeds ${MAX_DEPTH}`);
    checkSize(input);
    let name = definition.StartAt, data = structuredClone(input);
    for (;;) {
      if (signal.aborted) throw cancelled();
      if (transitions++ >= maxTransitions) throw failure('States.Runtime', `more than ${maxTransitions} transitions`);
      const state = definition.States[name];
      if (!state) throw failure('States.Runtime', `no state named ${name}`);
      if (history.length >= Math.min(maxHistory, MAX_HISTORY)) throw failure('States.Runtime', 'history limit exceeded');
      history.push(name); onState(name);
      const context = { ...baseContext, State: { Name: name, EnteredTime: new Date().toISOString(), RetryCount: 0 } };
      let effective = state.InputPath === null ? {} : get(data, state.InputPath ?? '$', context);
      if (state.Parameters && state.Type !== 'Map') effective = parameters(state.Parameters, effective, context);
      checkSize(effective);
      const leave = value => checkSize(state.OutputPath === null ? {} : get(value, state.OutputPath ?? '$', context));
      if (state.Type === 'Succeed') return leave(effective);
      if (state.Type === 'Fail') throw failure(state.Error ?? 'States.TaskFailed', state.Cause ?? '');
      if (state.Type === 'Choice') {
        const next = state.Choices.find(rule => holds(rule, effective, context))?.Next ?? state.Default;
        if (!next) throw failure('States.NoChoiceMatched', name);
        data = leave(effective); name = next; continue;
      }
      let result = effective, caught = false;
      const perform = async () => {
        if (state.Type === 'Wait') { await wait(sleep(1000 * Number(state.Seconds ?? get(effective, state.SecondsPath, context)), signal), signal); return effective; }
        if (state.Type === 'Pass') return state.Result ?? effective;
        if (state.Type === 'Task') {
          const wrapped = state.Resource === LAMBDA_INVOKE;
          const target = machine.tasks[prefix + name];
          const answer = await deadline(state.TimeoutSeconds, signal, taskSignal => wait(typeof target === 'object' ? (target.service === 'sqs' ? sqs(target, messageText(effective, 'MessageBody'), { signal: taskSignal }) : target.service === 'sns' ? sns(target, messageText(effective, 'Message'), { signal: taskSignal }) : dynamodb(target, effective, { signal: taskSignal })) : invoke(target, wrapped ? effective.Payload ?? {} : effective, { timeoutSeconds: state.TimeoutSeconds, signal: taskSignal }), taskSignal));
          return wrapped ? { StatusCode: 200, Payload: answer } : answer;
        }
        if (state.Type === 'Parallel' || state.Type === 'Map') {
          const items = state.Type === 'Parallel' ? state.Branches : get(effective, state.ItemsPath ?? '$', context);
          if (!Array.isArray(items)) throw failure('States.Runtime', 'Map ItemsPath does not select an array');
          const controller = new AbortController(), abort = () => controller.abort();
          signal.addEventListener('abort', abort, { once: true });
          const output = new Array(items.length); let index = 0, outputBytes = 2;
          const limit = state.Type === 'Map' ? Math.min(state.MaxConcurrency || MAX_CONCURRENCY, MAX_CONCURRENCY) : items.length;
          const worker = async () => {
            while (index < items.length && !controller.signal.aborted) {
              const i = index++;
              try {
                const map = state.Type === 'Map', selector = state.ItemSelector ?? state.Parameters;
                const selected = map ? (selector ? parameters(selector, effective, { ...context, Map: { Item: { Index: i, Value: items[i] } } }) : items[i]) : effective;
                output[i] = await graph(map ? state.ItemProcessor ?? state.Iterator : items[i], selected,
                  `${prefix}${name}/${map ? 'ItemProcessor' : `Branches/${i}`}/`, controller.signal, depth + 1);
                outputBytes += Buffer.byteLength(JSON.stringify(output[i]) ?? 'null') + (i ? 1 : 0);
                if (outputBytes > MAX_DATA) throw failure('States.DataLimitExceeded', 'data exceeds 256 KiB');
              } catch (error) { controller.abort(); throw error; }
            }
          };
          try { await Promise.all(Array.from({ length: limit }, worker)); return output; }
          finally { signal.removeEventListener('abort', abort); controller.abort(); }
        }
        throw failure('States.Runtime', `${state.Type} states are not run here`);
      };
      const attempts = new Map();
      for (;;) {
        try { result = checkSize(await perform()); break; }
        catch (error) {
          if (signal.aborted) throw cancelled();
          const retrier = (state.Retry ?? []).find(r => matches(r.ErrorEquals, error)), tried = attempts.get(retrier) ?? 0;
          if (retrier && tried < (retrier.MaxAttempts ?? 3)) { attempts.set(retrier, tried + 1); context.State.RetryCount++; await wait(sleep(1000 * (retrier.IntervalSeconds ?? 1) * (retrier.BackoffRate ?? 2) ** tried, signal), signal); continue; }
          const catcher = (state.Catch ?? []).find(c => matches(c.ErrorEquals, error));
          if (!catcher) throw error;
          data = catcher.ResultPath === null ? data : set(data, catcher.ResultPath ?? '$', { Error: error.name, Cause: error.message });
          name = catcher.Next; caught = true; break;
        }
      }
      if (caught) continue;
      if (state.ResultSelector && ['Task', 'Parallel', 'Map'].includes(state.Type)) result = checkSize(parameters(state.ResultSelector, result, context));
      const combined = checkSize(state.Type === 'Wait' || state.ResultPath === null ? data : set(data, state.ResultPath ?? '$', result));
      data = leave(combined);
      if (state.End) return data;
      name = state.Next;
    }
  }
  try { checkSize(input); return { status: 'SUCCEEDED', output: await deadline(machine.definition.TimeoutSeconds, signal, signal => graph(machine.definition, input, '', signal)), history }; }
  catch (error) { return { status: 'FAILED', error: error.name, cause: error.message, history }; }
}

// Calls a workload's Lambda runner. The URL template names where workloads listen ({workload} is replaced).
export function httpInvoke(template = 'http://{workload}:8080/invoke') {
  return async (workload, payload, { signal } = {}) => {
    let response;
    try { response = await fetch(template.replace('{workload}', workload), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload ?? {}), signal }); }
    catch (error) { throw failure(error.name === 'TimeoutError' ? 'States.Timeout' : 'States.TaskFailed', `${workload}: ${error.message}`); }
    const answer = await response.json().catch(() => null);
    if (!response.ok) throw failure(answer?.errorType ?? 'States.TaskFailed', answer?.error ?? `${workload} answered HTTP ${response.status}`);
    return answer;
  };
}

export function snsEndpoint(env) { return env.AWS_ENDPOINT_URL_SNS ?? env.AWS_ENDPOINT_URL; }

// As a workload: POST /executions { "input": ... } runs the machine to its end and answers with the result.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const machines = JSON.parse(process.env.TFM_MACHINES_JSON ?? fs.readFileSync(process.env.TFM_MACHINES ?? '/tfm/machines.json', 'utf8')).machines;
  const machine = machines.find(m => process.env.TFM_MACHINE_ARN ? m.arn === process.env.TFM_MACHINE_ARN : m.name === process.env.TFM_MACHINE) ?? (!process.env.TFM_MACHINE_ARN && !process.env.TFM_MACHINE ? machines[0] : null);
  if (!machine) throw new Error(`machine ${process.env.TFM_MACHINE ?? '(TFM_MACHINE not set)'} is not in the plan`);
  const invoke = httpInvoke(process.env.TFM_WORKLOAD_URL);
  const { localAws } = await import('../src/local-aws.mjs');
  const client = (service, machine) => {
    const endpoint = machine?.environment?.[`AWS_ENDPOINT_URL_${service.toUpperCase()}`] ?? process.env[`AWS_ENDPOINT_URL_${service.toUpperCase()}`] ?? process.env.AWS_ENDPOINT_URL;
    const host = endpoint && new URL(endpoint).hostname;
    return localAws({ AWS_ENDPOINT_URL: endpoint, allowedEndpoints: host ? [host] : [], region: process.env.AWS_REGION, credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY } });
  };
  const dynamodb = async (target, input, options, machine) => {
    try { return await client('dynamodb', machine).call('dynamodb', target.operation[0].toUpperCase() + target.operation.slice(1), input, options); }
    catch (error) { throw failure(`DynamoDB.${error.code ?? 'RequestFailed'}`, error.message); }
  };
  const sqs = async (target, input, options, machine) => {
    try { return await client('sqs', machine).call('sqs', 'SendMessage', input, options); }
    catch (error) { throw failure(`SQS.${error.code ?? 'RequestFailed'}`, error.message); }
  };
  const sns = async (target, input, options, machine) => {
    try { return await client('sns', machine).call('sns', 'Publish', input, options); }
    catch (error) { throw failure(`SNS.${error.code ?? 'RequestFailed'}`, error.message); }
  };
  const { startMachines } = await import('../src/local-machines.mjs');
  const credentials = process.env.TFM_MACHINE_CREDENTIALS_FILE ? JSON.parse(fs.readFileSync(process.env.TFM_MACHINE_CREDENTIALS_FILE, 'utf8')) : { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY, region: process.env.AWS_REGION };
  if (!credentials.accessKeyId || !credentials.secretAccessKey || !credentials.region) throw Error('machine credentials and region are required');
  const service = await startMachines(machines, invoke, dynamodb, sqs, sns, { runMachine, credentials: [credentials], host: '0.0.0.0', port: Number(process.env.PORT ?? 8080), legacy: (request, response) => {
    let text = ''; request.setEncoding('utf8'); request.on('data', c => { text += c; });
    request.on('end', async () => {
      try { const result = await runMachine(machine, text ? JSON.parse(text).input ?? {} : {}, { invoke, dynamodb, sqs, sns }); response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(result)); }
      catch (error) { response.writeHead(500, { 'content-type': 'application/json' }); response.end(JSON.stringify({ error: error.message })); }
    });
  } });
  console.log(`state-machine runner for ${machine.name} listening on ${service.server.address().port}`);
  process.once('SIGTERM', async () => {
    service.server.close(); service.server.closeIdleConnections();
    await service.drain(Number(process.env.TFM_MACHINE_SHUTDOWN_MS ?? 30000));
    service.server.closeAllConnections();
    process.exit(0);
  });
}
