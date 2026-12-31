// Runs the deploy-time hooks Terraformation maps (hooks.json), once each, in plan order: what CloudFormation does
// with a custom resource on stack creation, without CloudFormation.
//   provider-framework: the workload is the handler behind CDK's provider framework. It is sent the event and
//     answers { PhysicalResourceId, Data }; with an isComplete workload it is then polled until IsComplete.
//   response-url: the workload is a plain custom-resource function. It is sent the event and reports by HTTP PUT to
//     the event's ResponseURL, which this runner serves for that one request.
import http from 'node:http';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

function responseUrl(host, timeoutMs) {
  let settle; const answer = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  const server = http.createServer((request, response) => {
    let text = ''; request.setEncoding('utf8'); request.on('data', c => { text += c; });
    request.on('end', () => { response.writeHead(200); response.end(); try { settle.resolve(JSON.parse(text)); } catch (error) { settle.reject(error); } });
  });
  const timer = setTimeout(() => settle.reject(new Error('the hook did not report to its ResponseURL in time')), timeoutMs);
  const close = () => { clearTimeout(timer); server.close(); };
  return new Promise(resolve => server.listen(0, host === '127.0.0.1' ? host : '0.0.0.0', () => resolve({ url: `http://${host}:${server.address().port}/${randomUUID()}`, answer, close })));
}

// invoke(workload, event) resolves with the function's answer. Returns { PhysicalResourceId, Data }.
export async function runHook(hook, { invoke, requestType = 'Create', sleep = ms => new Promise(r => setTimeout(r, ms)), host = '127.0.0.1', pollSeconds = 5, maxPolls = 60, timeoutMs = 60000, safeMessages = false } = {}) {
  const event = { RequestType: requestType, RequestId: randomUUID(), ResponseURL: '', ResourceType: hook.type, LogicalResourceId: hook.logicalId,
    StackId: hook.stackId ?? hook.stack, ResourceProperties: { ...hook.properties }, ...(requestType === 'Create' ? {} : { PhysicalResourceId: hook.physicalResourceId }) };
  if (hook.protocol === 'response-url') {
    const waiting = await responseUrl(host, timeoutMs);
    try {
      await invoke(hook.onEvent, { ...event, ResponseURL: waiting.url });
      const reported = await waiting.answer;
      if (reported.Status !== 'SUCCESS') throw new Error(`${hook.name}: ${safeMessages ? 'the hook reported FAILED' : reported.Reason ?? 'the hook reported FAILED'}`);
      return { PhysicalResourceId: reported.PhysicalResourceId ?? hook.physicalResourceId, Data: reported.Data ?? {} };
    } finally { waiting.close(); }
  }
  const first = await invoke(hook.onEvent, event) ?? {};
  const result = { PhysicalResourceId: first.PhysicalResourceId ?? hook.physicalResourceId, Data: first.Data ?? {} };
  if (!hook.isComplete) return result;
  for (let poll = 0; poll < maxPolls; poll++) {
    const state = await invoke(hook.isComplete, { ...event, ...first, PhysicalResourceId: result.PhysicalResourceId }) ?? {};
    if (state.IsComplete) return { ...result, Data: { ...result.Data, ...state.Data } };
    await sleep(pollSeconds * 1000);
  }
  throw new Error(`${hook.name}: not complete after ${maxPolls} checks`);
}

export async function runHooks(hooks, options) {
  const results = [], done = new Map(), visiting = new Set();
  const byKey = new Map(hooks.map(h => [`${h.stack}/${h.logicalId}`, h]));
  const token = /__TFM_HOOK_([0-9a-f]+)__/g;
  const decode = hex => Buffer.from(hex, 'hex').toString();
  const visit = async hook => {
    const key = `${hook.stack}/${hook.logicalId}`;
    if (done.has(key)) return;
    if (visiting.has(key)) throw new Error(`hook dependency cycle at ${key}`);
    visiting.add(key);
    const refs = [...JSON.stringify(hook.properties).matchAll(token)].map(m => decode(m[1]));
    const dependencies = [...refs.map(ref => ref.slice(0, ref.indexOf('.', ref.lastIndexOf('/')))), ...(hook.dependsOn ?? []).map(id => `${hook.stack}/${id}`)];
    for (const dep of dependencies) {
      const target = byKey.get(dep);
      if (!target) throw new Error(`${key}: missing hook dependency ${dep}`);
      await visit(target);
    }
    const resolve = value => {
      if (typeof value === 'string') return value.replace(token, (_, hex) => {
        const ref = decode(hex);
        const dot = ref.indexOf('.', ref.lastIndexOf('/')), dep = ref.slice(0, dot), attr = ref.slice(dot + 1);
        const data = done.get(dep)?.Data;
        if (!data || !Object.hasOwn(data, attr)) throw new Error(`${key}: missing attribute ${ref}`);
        return String(data[attr]);
      });
      if (Array.isArray(value)) return value.map(resolve);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolve(v)]));
      return value;
    };
    const result = { name: hook.name, logicalId: hook.logicalId, ...await runHook({ ...hook, properties: resolve(hook.properties) }, options) };
    visiting.delete(key); done.set(key, result); results.push(result); options?.onResult?.(hook, result);
  };
  for (const hook of hooks) await visit(hook);
  return results;
}

// node hook-runner.mjs <hooks.json>: TFM_WORKLOAD_URL says where workloads listen, TFM_HOOK_HOST how they reach back.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { hooks } = JSON.parse(fs.readFileSync(process.argv[2] ?? '/tfm/hooks.json', 'utf8'));
  const template = process.env.TFM_WORKLOAD_URL ?? 'http://{workload}:8080/invoke';
  const invoke = async (workload, event) => {
    const response = await fetch(template.replace('{workload}', workload), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event) });
    const answer = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`${workload}: ${answer?.error ?? `HTTP ${response.status}`}`);
    return answer;
  };
  try { console.log(JSON.stringify(await runHooks(hooks, { invoke, host: process.env.TFM_HOOK_HOST ?? '127.0.0.1' }), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
