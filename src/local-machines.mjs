import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { signedRequest } from '../runtime/websocket-gateway.mjs';

const maximum = 256 * 1024;
const fail = (code, message = code) => { throw Object.assign(Error(message), { code }); };

// Executions live only for this run. The runner records state names, not AWS's complete event stream.
export async function startMachines(machines, invoke, dynamodb, sqs, sns, options = {}) {
  const runMachine = options.runMachine ?? (await import('../runtime/state-machine-runner.mjs')).runMachine;
  const executions = new Map(), waits = new Set(), credentials = options.credentials ?? [{ accessKeyId: 'test-key', secretAccessKey: 'test-secret' }]; let stopped = false;
  const maxExecutions = options.maxExecutions ?? 1000;
  const sleep = (ms, e) => new Promise((resolve, reject) => {
    if (stopped || e.status !== 'RUNNING') return reject(Error('stopped'));
    const done = () => { clearTimeout(timer); waits.delete(done); e.wake = null; reject(Error('stopped')); };
    const timer = setTimeout(() => { waits.delete(done); e.wake = null; resolve(); }, Math.max(0, ms)); waits.add(done); e.wake = done;
  });
  const stop = () => { stopped = true; for (const wake of [...waits]) wake(); for (const e of executions.values()) if (e.status === 'RUNNING') { e.status = 'ABORTED'; e.controller.abort(); e.stopDate = Date.now() / 1000; } };
  const machine = arn => machines.find(m => m.arn === arn) ?? fail('StateMachineDoesNotExist');
  // As on AWS: an express execution can be started, but not described, stopped or listed afterwards.
  const standard = m => { if (m.type === 'EXPRESS') fail('StateMachineTypeNotSupported', 'This operation is not supported by this type of state machine'); };
  const execution = arn => { const e = executions.get(arn) ?? fail('ExecutionDoesNotExist'); standard(machine(e.stateMachineArn)); return e; };
  const run = async (op, p) => {
    if (op === 'StartExecution' || op === 'StartSyncExecution') {
      const m = machine(p.stateMachineArn);
      if (op === 'StartSyncExecution' && m.type !== 'EXPRESS') fail('StateMachineTypeNotSupported');
      const input = p.input ?? '{}';
      if (typeof input !== 'string' || Buffer.byteLength(input) > maximum) fail('InvalidExecutionInput');
      let data; try { data = JSON.parse(input); } catch { fail('InvalidExecutionInput'); }
      const name = p.name ?? randomUUID();
      if (typeof name !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(name)) fail('InvalidName');
      // Express names may repeat: every start is a new execution, with an address of its own.
      const arn = m.type === 'EXPRESS' ? `${m.arn.replace(':stateMachine:', ':express:')}:${name}:${randomUUID()}` : `${m.arn.replace(':stateMachine:', ':execution:')}:${name}`;
      const previous = executions.get(arn);
      if (previous) {
        if (previous.input === input && op === 'StartExecution') return { executionArn: arn, startDate: previous.startDate };
        fail('ExecutionAlreadyExists');
      }
      while (executions.size >= maxExecutions) {
        const finished = [...executions].find(([, value]) => value.status !== 'RUNNING');
        if (!finished) fail('ExecutionLimitExceeded', 'Execution capacity reached');
        executions.delete(finished[0]);
      }
      const e = { executionArn: arn, stateMachineArn: m.arn, name, input, status: 'RUNNING', startDate: Date.now() / 1000, history: [], controller: new AbortController() }; executions.set(arn, e);
      e.promise = (async () => {
        try {
          const answer = await runMachine(m, data, { signal: e.controller.signal, dynamodb: (target, input, options) => dynamodb(target, input, options, m), sqs: (target, input, options) => sqs(target, input, options, m), sns: (target, input, options) => sns(target, input, options, m), invoke: (...args) => { if (e.status !== 'RUNNING') throw Error('stopped'); return invoke(...args); }, sleep: ms => sleep(ms, e), execution: { id: e.executionArn, name: e.name, startTime: new Date(e.startDate * 1000).toISOString() }, onState: name => e.history.push(name) });
          if (e.status !== 'RUNNING') return;
          e.history = answer.history; e.status = answer.status;
          if (answer.status === 'SUCCEEDED') {
            const output = JSON.stringify(answer.output ?? null);
            if (Buffer.byteLength(output) > maximum) { e.status = 'FAILED'; e.error = 'States.DataLimitExceeded'; e.cause = 'Output exceeds 256 KB'; }
            else e.output = output;
          } else { e.error = answer.error; e.cause = answer.cause; }
        } catch (error) { if (e.status === 'RUNNING') { e.status = 'FAILED'; e.error = error.name; e.cause = error.message; } }
        finally { if (e.status !== 'RUNNING') e.stopDate ??= Date.now() / 1000; }
      })();
      if (op === 'StartSyncExecution') { await e.promise; const { promise, history, wake, controller, ...result } = e; return result; }
      return { executionArn: arn, startDate: e.startDate };
    }
    if (op === 'DescribeExecution') { const { promise, history, wake, controller, ...e } = execution(p.executionArn); return e; }
    if (op === 'StopExecution') { const e = execution(p.executionArn); if (e.status === 'RUNNING') { e.status = 'ABORTED'; e.controller.abort(); e.wake?.(); e.stopDate = Date.now() / 1000; e.error = p.error; e.cause = p.cause; } return { stopDate: e.stopDate }; }
    if (op === 'GetExecutionHistory') { const e = execution(p.executionArn); const history = p.reverseOrder ? [...e.history].reverse() : e.history; return { events: history.map((name, i) => ({ id: i + 1, timestamp: e.startDate, type: 'StateEntered', stateEnteredEventDetails: { name } })) }; }
    if (op === 'ListExecutions') { standard(machine(p.stateMachineArn)); return { executions: [...executions.values()].filter(e => e.stateMachineArn === p.stateMachineArn && (!p.statusFilter || e.status === p.statusFilter)).map(({executionArn,stateMachineArn,name,status,startDate,stopDate}) => ({executionArn,stateMachineArn,name,status,startDate,...(stopDate ? {stopDate} : {})})) }; }
    fail('UnknownOperationException');
  };
  const server = http.createServer(async (req, res) => {
    const send = (status, value) => res.writeHead(status, { 'content-type': 'application/x-amz-json-1.0' }).end(JSON.stringify(value));
    try {
      if (req.method === 'GET' && req.url === '/healthz') return res.writeHead(200).end('ok');
      if (options.legacy && req.method === 'POST' && req.url === '/executions') return options.legacy(req, res);
      const chunks = []; let size = 0; for await (const chunk of req) { size += chunk.length; if (size > maximum * 2) return send(413, { __type: 'InvalidExecutionInput' }); chunks.push(chunk); }
      const body = Buffer.concat(chunks), region = /Credential=[^/]+\/\d{8}\/([^/]+)\/states\//.exec(req.headers.authorization ?? '')?.[1];
      if (!credentials.some(c => signedRequest(req, body, { ...c, region: c.region ?? region }, 'states'))) return send(403, { __type: 'UnrecognizedClientException' });
      if (req.method !== 'POST' || req.url !== '/' || !/^application\/x-amz-json-1\.0(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) return send(400, { __type: 'InvalidRequest' });
      const op = /^AWSStepFunctions\.([A-Za-z]+)$/.exec(req.headers['x-amz-target'] ?? '')?.[1];
      let input; try { input = JSON.parse(body); } catch { fail('SerializationException'); }
      send(200, await run(op, input));
    } catch (error) { send(400, { __type: error.code ?? 'InternalFailure', message: error.message }); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(options.port ?? 0, options.host ?? '127.0.0.1', resolve); });
  return { server, credentials, url: `http://127.0.0.1:${server.address().port}`, stop, drain: async ms => { const pending = [...executions.values()].filter(e => e.status === 'RUNNING').map(e => e.promise); let timer; await Promise.race([Promise.allSettled(pending), new Promise(resolve => { timer = setTimeout(resolve, ms); })]); clearTimeout(timer); stop(); }, start: (arn, input) => run('StartExecution', { stateMachineArn: arn, input }), running: () => [...executions.values()].some(e => e.status === 'RUNNING') };
}
