// A small state-machine runner for the machines Terraformation maps (machines.json): Pass, Task, Choice, Wait,
// Succeed and Fail, with InputPath / Parameters / ResultPath / OutputPath on plain $.a.b paths, Retry and Catch.
// A Task calls its workload (a Lambda runner) over HTTP. Terraformation maps a machine only when it stays inside
// this list, so nothing here guesses.
import http from 'node:http';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const LAMBDA_INVOKE = 'arn:aws:states:::lambda:invoke';
const get = (data, path) => path === '$' ? data : path.slice(2).split('.').reduce((o, k) => o?.[k], data);
function set(data, path, value) {
  if (path === '$') return value;
  const out = data && typeof data === 'object' ? structuredClone(data) : {}, keys = path.slice(2).split('.'); let node = out;
  for (const k of keys.slice(0, -1)) node = node[k] = node[k] && typeof node[k] === 'object' ? node[k] : {};
  node[keys.at(-1)] = value; return out;
}
function parameters(template, input) {
  if (Array.isArray(template)) return template.map(v => parameters(v, input));
  if (!template || typeof template !== 'object') return template;
  return Object.fromEntries(Object.entries(template).map(([k, v]) => k.endsWith('.$') ? [k.slice(0, -2), get(input, v)] : [k, parameters(v, input)]));
}
function holds(rule, input) {
  if (rule.And) return rule.And.every(r => holds(r, input));
  if (rule.Or) return rule.Or.some(r => holds(r, input));
  if (rule.Not) return !holds(rule.Not, input);
  const v = get(input, rule.Variable);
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
const failure = (name, message) => Object.assign(new Error(message), { name });
const matches = (list, error) => (list ?? []).some(e => e === 'States.ALL' || e === error.name || (e === 'States.TaskFailed' && error.name !== 'States.Timeout'));

// machine: an entry of machines.json ({ definition, tasks: { <state>: <workload> } }).
// invoke(workload, payload, { timeoutSeconds }) resolves with the function's answer or rejects with an Error whose
// name is the error type. Returns { status, output | error + cause, history }.
export async function runMachine(machine, input = {}, { invoke, sleep = ms => new Promise(r => setTimeout(r, ms)), maxTransitions = 1000, onState = () => {} } = {}) {
  const { definition } = machine, history = [];
  let name = definition.StartAt, data = input;
  for (let n = 0; n < maxTransitions; n++) {
    const state = definition.States[name];
    if (!state) return { status: 'FAILED', error: 'States.Runtime', cause: `no state named ${name}`, history };
    history.push(name); onState(name);
    let effective = state.InputPath === null ? {} : get(data, state.InputPath ?? '$');
    if (state.Parameters) effective = parameters(state.Parameters, effective);
    const leave = value => state.OutputPath === null ? {} : get(value, state.OutputPath ?? '$');
    if (state.Type === 'Succeed') return { status: 'SUCCEEDED', output: leave(effective), history };
    if (state.Type === 'Fail') return { status: 'FAILED', error: state.Error ?? null, cause: state.Cause ?? null, history };
    if (state.Type === 'Choice') {
      const next = state.Choices.find(rule => holds(rule, effective))?.Next ?? state.Default;
      if (!next) return { status: 'FAILED', error: 'States.NoChoiceMatched', cause: name, history };
      data = leave(effective); name = next; continue;
    }
    let result = effective;
    if (state.Type === 'Wait') await sleep(1000 * Number(state.Seconds ?? get(effective, state.SecondsPath)));
    else if (state.Type === 'Pass') result = state.Result ?? effective;
    else if (state.Type === 'Task') {
      const wrapped = state.Resource === LAMBDA_INVOKE, attempts = new Map();
      for (;;) {
        try { const answer = await invoke(machine.tasks[name], wrapped ? effective.Payload ?? {} : effective, { timeoutSeconds: state.TimeoutSeconds });
          result = wrapped ? { StatusCode: 200, Payload: answer } : answer; break; }
        catch (error) {
          const retrier = (state.Retry ?? []).find(r => matches(r.ErrorEquals, error)), tried = attempts.get(retrier) ?? 0;
          if (retrier && tried < (retrier.MaxAttempts ?? 3)) { attempts.set(retrier, tried + 1); await sleep(1000 * (retrier.IntervalSeconds ?? 1) * (retrier.BackoffRate ?? 2) ** tried); continue; }
          const catcher = (state.Catch ?? []).find(c => matches(c.ErrorEquals, error));
          if (!catcher) return { status: 'FAILED', error: error.name, cause: error.message, history };
          data = catcher.ResultPath === null ? data : set(data, catcher.ResultPath ?? '$', { Error: error.name, Cause: error.message });
          result = undefined; name = catcher.Next; break;
        }
      }
      if (result === undefined) continue;
    } else return { status: 'FAILED', error: 'States.Runtime', cause: `${state.Type} states are not run here`, history };
    const combined = state.Type === 'Wait' || state.ResultPath === null ? data : set(data, state.ResultPath ?? '$', result);
    data = leave(combined);
    if (state.End) return { status: 'SUCCEEDED', output: data, history };
    name = state.Next;
  }
  return { status: 'FAILED', error: 'States.Runtime', cause: `more than ${maxTransitions} transitions`, history };
}

// Calls a workload's Lambda runner. The URL template names where workloads listen ({workload} is replaced).
export function httpInvoke(template = 'http://{workload}:8080/invoke') {
  return async (workload, payload, { timeoutSeconds } = {}) => {
    let response;
    try { response = await fetch(template.replace('{workload}', workload), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload ?? {}), signal: timeoutSeconds ? AbortSignal.timeout(timeoutSeconds * 1000) : undefined }); }
    catch (error) { throw failure(error.name === 'TimeoutError' ? 'States.Timeout' : 'States.TaskFailed', `${workload}: ${error.message}`); }
    const answer = await response.json().catch(() => null);
    if (!response.ok) throw failure(answer?.errorType ?? 'States.TaskFailed', answer?.error ?? `${workload} answered HTTP ${response.status}`);
    return answer;
  };
}

// As a workload: POST /executions { "input": ... } runs the machine to its end and answers with the result.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const machines = JSON.parse(fs.readFileSync(process.env.TFM_MACHINES ?? '/tfm/machines.json', 'utf8')).machines;
  const machine = machines.find(m => m.name === process.env.TFM_MACHINE) ?? (machines.length === 1 ? machines[0] : null);
  if (!machine) throw new Error(`machine ${process.env.TFM_MACHINE ?? '(TFM_MACHINE not set)'} is not in the plan`);
  const invoke = httpInvoke(process.env.TFM_WORKLOAD_URL);
  http.createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== '/executions') { response.writeHead(404); response.end(); return; }
    let text = ''; request.setEncoding('utf8'); request.on('data', c => { text += c; });
    request.on('end', async () => {
      try { const result = await runMachine(machine, text ? JSON.parse(text).input ?? {} : {}, { invoke }); response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(result)); }
      catch (error) { response.writeHead(500, { 'content-type': 'application/json' }); response.end(JSON.stringify({ error: error.message })); }
    });
  }).listen(Number(process.env.PORT ?? 8080), '0.0.0.0', () => console.log(`state-machine runner for ${machine.name} listening`));
}
