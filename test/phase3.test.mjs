import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { readAssembly } from '../src/assembly.mjs';
import { deploymentRecord } from '../src/record.mjs';
import { Resolver } from '../src/resolve.mjs';
import { analyzeMachine } from '../src/targets/phase3.mjs';
import { runMachine, httpInvoke } from '../runtime/state-machine-runner.mjs';
import { runHook, runHooks } from '../runtime/hook-runner.mjs';

const cli = (...args) => execFileSync(process.execPath, ['src/cli.mjs', ...args], { encoding: 'utf8' });
async function snapshot(root, dir = root) {
  const result = {};
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) Object.assign(result, await snapshot(root, p)); else result[path.relative(root, p)] = await fs.readFile(p, 'utf8');
  }
  return result;
}
async function planned(fixture) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-phase3-'));
  try {
    for (const name of ['first', 'second']) cli('plan', fixture, '--out', temp, '--deployment', name);
    const first = await snapshot(path.join(temp, 'first'));
    assert.deepEqual(first, await snapshot(path.join(temp, 'second')), 'two runs differ');
    return first;
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
}
const totals = reportText => Object.fromEntries([...reportText.split('## Totals by outcome')[1].split('## Totals by type')[0].matchAll(/\| ([a-z-]+) \| (\d+) \|/g)].map(m => [m[1], Number(m[2])]));
const rows = reportText => reportText.split('\n').filter(l => l.startsWith('| ') && l.split('|').length === 7).map(l => l.split('|').map(c => c.trim())).map(([, stack, logicalId, type, outcome, detail]) => ({ stack, logicalId, type, outcome, detail }));

test('corner shop: the plan matches its golden and two runs are byte-identical', async () => {
  const first = await planned('fixtures/corner-shop');
  assert.deepEqual(first, await snapshot('golden-phase3/corner-shop'));
  for (const [file, content] of Object.entries(first)) assert.doesNotMatch(content, /Fn::|\$\{tfm:|\[object Object\]|undefined/, file);
  assert.deepEqual(totals(first['REPORT.md']), { folded: 23, mapped: 22, 'not-mapped': 4 });
});

test('corner shop: DynamoDB tables carry keys, indexes, TTL, stream and billing mode', async () => {
  const { tables } = JSON.parse((await planned('fixtures/corner-shop'))['adapters.json']);
  const orders = tables.find(t => t.logicalId === 'OrdersTable'), connections = tables.find(t => t.logicalId === 'ConnectionsTable'), stock = tables.find(t => t.logicalId === 'StockTable');
  assert.match(orders.name, /^corner-shop-DataStack-OrdersTable-[0-9a-f]{12}$/);
  assert.deepEqual(orders.keySchema, [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }]);
  assert.equal(orders.attributeDefinitions.length, 4);
  assert.deepEqual(orders.globalSecondaryIndexes.map(i => [i.IndexName, i.Projection.ProjectionType]), [['byCustomer', 'INCLUDE']]);
  assert.deepEqual(orders.localSecondaryIndexes.map(i => i.IndexName), ['byPlacedAt']);
  assert.deepEqual([orders.billingMode, orders.ttlAttribute, orders.stream], ['PAY_PER_REQUEST', 'expiresAt', 'NEW_AND_OLD_IMAGES']);
  assert.deepEqual([connections.name, connections.ttlAttribute, connections.stream], ['corner-shop-connections', 'ttl', null]);   // a GlobalTable with a given name
  assert.deepEqual([stock.billingMode, stock.ttlAttribute], ['PROVISIONED', null]);                                               // TTL present but switched off
});

test('corner shop: outputs and functions see the tables by the names the adapter creates', async () => {
  const first = await planned('fixtures/corner-shop'), record = JSON.parse(first['stacks.json']), { tables } = JSON.parse(first['adapters.json']);
  const output = key => record.stacks.flatMap(s => s.Outputs).find(o => o.OutputKey === key).OutputValue;
  const orders = tables.find(t => t.logicalId === 'OrdersTable');
  assert.equal(output('OrdersTableName'), orders.name);
  assert.equal(output('OrdersTableStreamArn'), `arn:aws:dynamodb:eu-west-2:222222222222:table/${orders.name}/stream/2026-01-01T00:00:00.000`);
  const env = name => Object.fromEntries(JSON.parse(first[`workloads/${name}.deploy.json`]).spec.template.spec.containers[0].env.map(e => [e.name, e.value]));
  assert.equal(env('connect-fn').CONNECTIONS_TABLE, 'corner-shop-connections');          // across stacks, through an export
  assert.equal(env('receipt-indexer').ORDERS_TABLE, orders.name);
  assert.deepEqual(record.provision.tables, tables);
});

test('corner shop: FIFO queues and a notification that calls a function', async () => {
  const { queues, notifications } = JSON.parse((await planned('fixtures/corner-shop'))['adapters.json']);
  assert.ok(queues.every(q => q.fifo && q.name.endsWith('.fifo') && q.name.length <= 80));
  const orders = queues.find(q => q.logicalId === 'OrdersQueue');
  assert.deepEqual([orders.visibilityTimeout, orders.redrive.maxReceiveCount], [45, 3]);
  assert.equal(orders.redrive.deadLetterTargetArn, queues.find(q => q.logicalId === 'OrdersDeadLetters').arn);
  assert.deepEqual(notifications.map(n => [n.target, n.workload, n.events, n.filter.Key.FilterRules[0].Value]), [['lambda', 'receipt-indexer', ['s3:ObjectCreated:Put'], '.pdf']]);
});

test('corner shop: the WebSocket API is described with its routes, authorizer, stage and callback URL', async () => {
  const first = await planned('fixtures/corner-shop'), { apis } = JSON.parse(first['router.json']);
  assert.equal(apis.length, 1);
  const [api] = apis;
  assert.deepEqual([api.protocol, api.name, api.routeSelectionExpression, api.stages], ['WEBSOCKET', 'corner-shop-till', '$request.body.action', ['live']]);
  assert.deepEqual(Object.fromEntries(api.routes.map(r => [r.routeKey, r.workload])), { $connect: 'connect-fn', $disconnect: 'disconnect-fn', $default: 'default-fn', notify: 'notify-fn' });
  assert.deepEqual(api.routes.find(r => r.routeKey === '$connect').authorization, { type: 'request', workload: 'socket-auth-fn', identitySource: ['route.request.querystring.token'] });
  assert.ok(api.routes.filter(r => r.routeKey !== '$connect').every(r => r.authorization === null));
  assert.match(api.endpoint, /^wss:\/\/[0-9a-f]{10}\.execute-api\.eu-west-2\.amazonaws\.com$/);
  assert.equal(api.callbackUrl, `http://${api.gateway}:8081/@connections`);
  assert.equal(api.routes.find(r => r.routeKey === 'notify').routeResponse, true);
  assert.equal(api.routes.find(r => r.routeKey === '$default').routeResponse, false);
  const gateway = JSON.parse(first[`workloads/${api.gateway}.deploy.json`]).spec.template.spec.containers[0];
  assert.deepEqual(gateway.command, ['node', '/tfm/websocket-gateway.mjs']);
  assert.deepEqual(gateway.env.find(e => e.name === 'TFM_WEBSOCKET_SECRET').valueFrom.secretKeyRef, { name: `${api.gateway}-auth`, key: 'secret' });
  const record = JSON.parse(first['stacks.json']);
  assert.equal(record.stacks.flatMap(s => s.Outputs).find(o => o.OutputKey === 'SocketUrl').OutputValue, `${api.endpoint}/live`);
  const notify = JSON.parse(first['workloads/notify-fn.deploy.json']).spec.template.spec.containers[0].env.find(e => e.name === 'CALLBACK_URL').value;
  assert.equal(`${notify}/@connections`, api.callbackUrl);       // the function posts back where the gateway listens
  const folded = rows(first['REPORT.md']).filter(r => r.type.startsWith('AWS::ApiGatewayV2::') && r.type !== 'AWS::ApiGatewayV2::Api');
  assert.equal(folded.length, 11); assert.ok(folded.every(r => r.outcome === 'folded'));
});

test('corner shop: hooks are mapped only when a mapped function does the work', async () => {
  const first = await planned('fixtures/corner-shop'), { hooks } = JSON.parse(first['hooks.json']), report = rows(first['REPORT.md']);
  assert.deepEqual(hooks.map(h => [h.name, h.protocol, h.onEvent, h.isComplete]), [['seed-catalog', 'provider-framework', 'seed-catalog-handler', 'seed-catalog-check'], ['warm-cache', 'response-url', 'warm-cache-fn', null]]);
  assert.deepEqual(hooks[0].properties, { Shelves: ['bread', 'milk', 'tea'], TableName: JSON.parse(first['adapters.json']).tables.find(t => t.logicalId === 'StockTable').name, Version: 3 });
  assert.deepEqual(hooks[1].dependsOn, ['SeedCatalog']);
  assert.deepEqual(hooks[1].placeholders, ['corner-shop-WorkflowStack/SeedCatalog.CatalogVersion']);   // an earlier hook's answer: known only once it has run
  const reason = id => { const r = report.find(r => r.logicalId === id); return [r.outcome, r.detail]; };
  assert.deepEqual(reason('LegacyProvisioning'), ['not-mapped', 'deploy-time hook: its ServiceToken is not a function in this assembly']);
  assert.deepEqual(reason('AssistantRegistration'), ['not-mapped', 'deploy-time hook: every input comes from a resource with no stand-in (AWS::BedrockAgentCore::Runtime)']);
  assert.deepEqual(reason('AssistantRuntime'), ['not-mapped', 'no platform stand-in: AWS-only service']);
  for (const id of ['SeedProviderframeworkonEvent', 'SeedProviderframeworkisComplete', 'SeedProviderframeworkonTimeout']) assert.equal(reason(id)[0], 'folded');
  assert.deepEqual(reason('SeedProviderwaiterstatemachine'), ['folded', 'provider-framework waiter; into corner-shop-WorkflowStack/SeedCatalog']);
});

test('corner shop: a state machine is mapped when the runner has every state it uses, and named plainly when not', async () => {
  const first = await planned('fixtures/corner-shop'), { machines } = JSON.parse(first['machines.json']), report = rows(first['REPORT.md']);
  assert.equal(machines.length, 1);
  assert.deepEqual([machines[0].name, machines[0].arn, machines[0].machineName], ['order-flow', 'arn:aws:states:eu-west-2:222222222222:stateMachine:corner-shop-order-flow', 'corner-shop-order-flow']);
  assert.deepEqual(machines[0].tasks, { Reserve: 'reserve-stock', Charge: 'charge-card', Tell: 'notify-fn' });
  assert.deepEqual(analyzeMachine(machines[0].definition).problems, []);
  assert.equal(JSON.parse(first['stacks.json']).stacks.flatMap(s => s.Outputs).find(o => o.OutputKey === 'OrderFlowArn').OutputValue, machines[0].arn);
  assert.equal(report.find(r => r.logicalId === 'NightlyReport').detail, 'state machine: the runner cannot run it: Map state (EachShelf); intrinsic function in Store; service integration arn:aws:states:::dynamodb:putItem (Store)');
});

test('analyzeMachine names what the runner does not have', () => {
  const problems = states => analyzeMachine({ StartAt: Object.keys(states)[0], States: states }).problems;
  assert.deepEqual(problems({ A: { Type: 'Parallel', Branches: [], End: true } }), ['Parallel state (A)']);
  assert.deepEqual(problems({ A: { Type: 'Task', Resource: 'arn:aws:lambda:eu-west-2:222222222222:function:f', ResultSelector: {}, HeartbeatSeconds: 3, End: true } }), ['ResultSelector on A', 'HeartbeatSeconds on A']);
  assert.deepEqual(problems({ A: { Type: 'Choice', Choices: [{ Variable: '$.a', StringMatches: 'x*', Next: 'A' }] } }), ['comparison StringMatches in A']);
  assert.deepEqual(problems({ A: { Type: 'Pass', InputPath: '$$.Execution.Id', ResultPath: '$.list[0]', End: true } }), ['path $$.Execution.Id in A', 'path $.list[0] in A']);
  assert.deepEqual(problems({ A: { Type: 'Wait', Timestamp: '2027-01-01T00:00:00Z', End: true } }), ['Timestamp on A']);
  assert.deepEqual(analyzeMachine({ QueryLanguage: 'JSONata', StartAt: 'B', States: { A: { Type: 'Succeed' } } }).problems, ['JSONata query language', 'StartAt names no state']);
  assert.deepEqual(problems({ A: { Type: 'Task', Resource: 'arn:aws:states:::lambda:invoke.waitForTaskToken', End: true } }), ['service integration arn:aws:states:::lambda:invoke.waitForTaskToken (A)']);
});

test('task board prod: 44 mapped, 230 folded, 5 not mapped, each with a reason that names no later phase', async () => {
  const first = await planned('fixtures/task-board/prod'), report = rows(first['REPORT.md']);
  assert.deepEqual(totals(first['REPORT.md']), { folded: 230, mapped: 44, 'not-mapped': 5 });
  const unmapped = report.filter(r => r.outcome === 'not-mapped');
  assert.deepEqual(unmapped.map(r => r.type).sort(), ['AWS::BedrockAgentCore::Gateway', 'AWS::BedrockAgentCore::GatewayTarget', 'AWS::BedrockAgentCore::GatewayTarget', 'AWS::BedrockAgentCore::Runtime', 'AWS::CloudFormation::CustomResource']);
  for (const r of report) assert.doesNotMatch(r.detail, /phase \d/, `${r.logicalId}: ${r.detail}`);
  const { hooks } = JSON.parse(first['hooks.json']);
  assert.deepEqual(hooks.map(h => [h.type, h.onEvent, h.unbacked.length]), [['Custom::DatabaseLogin', 'framework-database-login-handler', 0], ['Custom::FrontendRouting', 'frontend-routing-handler', 1]]);
  assert.deepEqual(JSON.parse(first['machines.json']).machines, []);
  assert.equal(report.find(r => r.type === 'Custom::VpcRestrictDefaultSG').outcome, 'folded');
  assert.match(report.find(r => r.type === 'AWS::StepFunctions::StateMachine').detail, /^provider-framework waiter; into /);
});

test('task board prod: the database is reached at its workload, not at a placeholder', async () => {
  const first = await planned('fixtures/task-board/prod'), record = JSON.parse(first['stacks.json']);
  const login = JSON.parse(first['hooks.json']).hooks.find(h => h.type === 'Custom::DatabaseLogin');
  assert.deepEqual([login.properties.Host, login.properties.Port], ['postgres-database', '5432']);
  assert.ok(first['workloads/postgres-database.svc.json']);
  assert.ok(!record.synthetic.some(t => t.includes('.Endpoint')));
  for (const [file, content] of Object.entries(first)) assert.doesNotMatch(content, /endpoint(address|port)?-[0-9a-f]{17}/, file);
  assert.match(first['workloads/graph-ql-api.deploy.json'], /@postgres-database:5432\//);
});

test('attribute names with dots resolve whole (GetAtt as text, Sub, and the record)', () => {
  const assembly = { stacks: [{ name: 'S', environment: 'aws://123456789012/eu-west-1', properties: {}, template: { Resources: { Db: { Type: 'AWS::RDS::DBInstance' } },
    Outputs: { A: { Value: { 'Fn::GetAtt': 'Db.Endpoint.Address' } }, B: { Value: { 'Fn::Sub': '${Db.Endpoint.Address}:${Db.Endpoint.Port}' } }, C: { Value: { 'Fn::GetAtt': ['Db', 'DbiResourceId'] } } } } }] };
  const resolver = new Resolver(assembly);
  assert.equal(resolver.resolve({ 'Fn::GetAtt': 'Db.Endpoint.Address' }, resolver.ctx(assembly.stacks[0], 'x')), '${tfm:S/Db.Endpoint.Address}');
  const record = deploymentRecord(assembly, { attributes: { 'S/Db': { 'Endpoint.Address': 'db', 'Endpoint.Port': '5432' } } });
  assert.deepEqual(record.stacks[0].Outputs.map(o => o.OutputValue).slice(0, 2), ['db', 'db:5432']);
  assert.deepEqual(record.synthetic, ['S/Db.DbiResourceId']);
  const bare = deploymentRecord(assembly);
  assert.deepEqual(bare.synthetic, ['S/Db.DbiResourceId', 'S/Db.Endpoint.Address', 'S/Db.Endpoint.Port']);
  assert.notEqual(bare.stacks[0].Outputs[0].OutputValue, bare.stacks[0].Outputs[1].OutputValue.split(':')[0] + 'x');
});

for (const fixture of ['fixtures/corner-shop', 'fixtures/task-board/dev', 'fixtures/task-board/prod']) test(`apply --dry-run ${fixture}: every mapped resource has a stand-in configuration, and nothing is written`, async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-apply-'));
  try {
    const run = () => execFileSync(process.execPath, [path.resolve('src/cli.mjs'), 'apply', path.resolve(fixture), '--dry-run'], { encoding: 'utf8', cwd: temp });
    const text = run(), out = JSON.parse(text);
    assert.equal(text, run());                                         // byte-identical
    assert.deepEqual(await fs.readdir(temp), []);                      // no file appears
    assert.deepEqual([out.dryRun, out.changed], [true, []]);
    assert.doesNotMatch(text, /Fn::|\$\{tfm:|\[object Object\]/);
    const plan = await planned(fixture), report = rows(plan['REPORT.md']);
    assert.deepEqual(out.totals, totals(plan['REPORT.md']));
    assert.deepEqual(out.resources.map(r => `${r.stack}/${r.logicalId}`), report.filter(r => r.outcome === 'mapped').map(r => `${r.stack}/${r.logicalId}`));
    assert.deepEqual(out.notMapped.map(r => r.reason), report.filter(r => r.outcome === 'not-mapped').map(r => r.detail));
    for (const r of out.resources) {
      assert.ok(r.standIn && r.files.length, r.logicalId);
      assert.ok(Array.isArray(r.config) ? r.config.length : Object.keys(r.config).length, `${r.logicalId} has an empty configuration`);
      for (const file of r.files) assert.ok(file in plan, `${r.logicalId}: ${file} is not a plan file`);
    }
    // The configuration is the plan's own: a workload's Deployment is the file the plan writes, byte for byte.
    for (const r of out.resources.filter(r => / workload$/.test(r.standIn))) for (const w of r.config) assert.deepEqual(w.deployment, JSON.parse(plan[`workloads/${w.module}.deploy.json`]));
    for (const r of out.resources.filter(r => r.standIn === 'DynamoDB adapter')) assert.deepEqual(r.config, JSON.parse(plan['adapters.json']).tables.find(t => t.logicalId === r.logicalId));
    for (const r of out.resources.filter(r => r.standIn === 'WebSocket gateway')) assert.deepEqual(r.config, JSON.parse(plan['router.json']).apis.find(a => a.name === r.config.name));
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});

test('apply without --dry-run refuses and says why', () => {
  const run = spawnSync(process.execPath, ['src/cli.mjs', 'apply', 'fixtures/corner-shop'], { encoding: 'utf8' });
  assert.equal(run.status, 2); assert.equal(run.stdout, ''); assert.match(run.stderr, /only apply --dry-run exists/);
});

// ---- the runners ----------------------------------------------------------------------------------------------
const orderFlow = async () => JSON.parse(await fs.readFile('golden-phase3/corner-shop/machines.json', 'utf8')).machines[0];
function shop(log = []) {
  let far = 0;
  return { log, sleeps: [], async invoke(workload, payload) {
    log.push([workload, payload]);
    if (workload === 'reserve-stock') {
      if (payload.shelf === 'far' && ++far <= 2) throw Object.assign(new Error('out of reach'), { name: 'OutOfReach' });
      if (payload.shelf === 'gone') throw Object.assign(new Error('nothing on the shelf'), { name: 'ShelfEmpty' });
      return { reserved: payload.quantity <= 5 };
    }
    if (workload === 'charge-card') return { paid: payload.amount, currency: payload.currency, order: payload.order };
    return { told: true };
  } };
}

test('state-machine runner: the planned order flow runs to Succeed, passing data as the definition says', async () => {
  const machine = await orderFlow(), s = shop();
  const result = await runMachine(machine, { orderId: 'o-1', shelf: 'tea', quantity: 2, total: 7.5 }, { invoke: s.invoke, sleep: async ms => { s.sleeps.push(ms); } });
  assert.equal(result.status, 'SUCCEEDED');
  assert.deepEqual(result.history, ['Reserve', 'InStock', 'Settle', 'Charge', 'Tell', 'Done']);
  assert.deepEqual(s.sleeps, [1000]);                                                              // the Wait state
  assert.deepEqual(s.log[1], ['charge-card', { order: 'o-1', amount: 7.5, currency: 'GBP' }]);     // Parameters.Payload, with paths filled
  assert.deepEqual(s.log[2], ['notify-fn', { paid: 7.5, currency: 'GBP', order: 'o-1' }]);         // InputPath $.charge.Payload
  assert.deepEqual(result.output, { orderId: 'o-1', shelf: 'tea', quantity: 2, total: 7.5, reservation: { reserved: true }, charge: { StatusCode: 200, Payload: { paid: 7.5, currency: 'GBP', order: 'o-1' } } });
});

test('state-machine runner: Retry backs off and then succeeds; Choice falls to its default; Catch leads to Fail', async () => {
  const machine = await orderFlow();
  let s = shop();
  let result = await runMachine(machine, { orderId: 'o-2', shelf: 'far', quantity: 1, total: 1 }, { invoke: s.invoke, sleep: async ms => { s.sleeps.push(ms); } });
  assert.equal(result.status, 'SUCCEEDED'); assert.deepEqual(s.sleeps, [2000, 4000, 1000]);      // IntervalSeconds 2, BackoffRate 2, then the Wait
  s = shop();
  result = await runMachine(machine, { orderId: 'o-3', shelf: 'tea', quantity: 9, total: 1 }, { invoke: s.invoke, sleep: async () => {} });
  assert.deepEqual([result.status, result.error, result.cause, result.history], ['FAILED', 'OrderRejected', 'stock or payment', ['Reserve', 'InStock', 'Rejected']]);
  s = shop();
  result = await runMachine(machine, { orderId: 'o-4', shelf: 'gone', quantity: 1, total: 1 }, { invoke: s.invoke, sleep: async () => {} });
  assert.deepEqual([result.status, result.error, result.history], ['FAILED', 'OrderRejected', ['Reserve', 'Rejected']]); assert.equal(s.log.length, 1);   // ShelfEmpty is not retried
});

test('state-machine runner: an error nothing catches fails the run with its name; Pass, ResultPath null and OutputPath behave', async () => {
  const fail = await runMachine({ definition: { StartAt: 'A', States: { A: { Type: 'Task', Resource: 'arn:aws:lambda:x', Retry: [{ ErrorEquals: ['States.TaskFailed'], MaxAttempts: 1, IntervalSeconds: 3 }], End: true } } }, tasks: { A: 'w' } }, {},
    { invoke: async () => { throw Object.assign(new Error('boom'), { name: 'Boom' }); }, sleep: async () => {} });
  assert.deepEqual(fail, { status: 'FAILED', error: 'Boom', cause: 'boom', history: ['A'] });
  const pass = await runMachine({ definition: { StartAt: 'A', States: {
    A: { Type: 'Pass', Result: { n: 2 }, ResultPath: '$.made.here', Next: 'B' }, B: { Type: 'Pass', Parameters: { 'twice.$': '$.made.here.n', fixed: [1, { 'k.$': '$.keep' }] }, ResultPath: '$.b', Next: 'C' },
    C: { Type: 'Choice', Choices: [{ Not: { Variable: '$.missing', IsPresent: true }, Next: 'D' }], Default: 'E' }, D: { Type: 'Pass', ResultPath: null, OutputPath: '$.b', End: true }, E: { Type: 'Fail' } } }, tasks: {} }, { keep: 'k' }, {});
  assert.deepEqual(pass, { status: 'SUCCEEDED', output: { twice: 2, fixed: [1, { k: 'k' }] }, history: ['A', 'B', 'C', 'D'] });
});

async function lambdaRunner(port, handler) {
  const child = spawn(process.execPath, ['runtime/lambda-runner.mjs'], { env: { ...process.env, PORT: String(port), TFM_TASK_ROOT: path.resolve('fixtures/runtime'), TFM_HANDLER: handler }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`${handler} did not start`)), 5000); child.stdout.on('data', c => { if (String(c).includes('listening')) { clearTimeout(timer); resolve(); } }); child.on('error', reject); });
  return child;
}

test('state-machine runner over HTTP: tasks call real Lambda runners, and an error type crosses the wire', async () => {
  const ports = { 'reserve-stock': 18993, 'charge-card': 18994, 'notify-fn': 18994 };
  const children = [await lambdaRunner(18993, 'reserve.handler'), await lambdaRunner(18994, 'charge.handler')];
  try {
    const http = httpInvoke('http://127.0.0.1:{workload}/invoke'), invoke = (workload, payload, options) => http(String(ports[workload]), payload, options);
    const sleeps = [], machine = await orderFlow();
    const result = await runMachine(machine, { orderId: 'o-5', shelf: 'far', quantity: 1, total: 3 }, { invoke, sleep: async ms => { sleeps.push(ms); } });
    assert.equal(result.status, 'SUCCEEDED', JSON.stringify(result)); assert.deepEqual(sleeps, [2000, 4000, 1000]);   // OutOfReach came back by name, twice
    assert.deepEqual(result.output.charge.Payload, { paid: 3, currency: 'GBP', order: 'o-5' });
    const rejected = await runMachine(machine, { orderId: 'o-6', shelf: 'gone', quantity: 1, total: 3 }, { invoke, sleep: async () => {} });
    assert.equal(rejected.error, 'OrderRejected');
    await assert.rejects(httpInvoke('http://127.0.0.1:1/invoke')('x', {}), { name: 'States.TaskFailed' });
  } finally { for (const c of children) c.kill('SIGTERM'); }
});

test('hook runner: the planned hooks run in order; the polled one waits for IsComplete', async () => {
  const { hooks } = JSON.parse(await fs.readFile('golden-phase3/corner-shop/hooks.json', 'utf8')), calls = []; let checks = 0;
  const invoke = async (workload, event) => {
    calls.push([workload, event.RequestType, event.LogicalResourceId]);
    if (workload === 'seed-catalog-handler') return { PhysicalResourceId: 'catalog-3', Data: { CatalogVersion: String(event.ResourceProperties.Version) } };
    if (workload === 'seed-catalog-check') return ++checks < 3 ? { IsComplete: false } : { IsComplete: true, Data: { Shelves: event.ResourceProperties.Shelves.length } };
    assert.equal(event.ResourceProperties.SeededBy, '3');
    await fetch(event.ResponseURL, { method: 'PUT', body: JSON.stringify({ Status: 'SUCCESS', PhysicalResourceId: 'warm-1', Data: { Warmed: event.ResourceProperties.TableName } }) });
  };
  const sleeps = [], results = await runHooks(hooks, { invoke, sleep: async ms => { sleeps.push(ms); } });
  assert.deepEqual(results, [{ name: 'seed-catalog', logicalId: 'SeedCatalog', PhysicalResourceId: 'catalog-3', Data: { CatalogVersion: '3', Shelves: 3 } },
    { name: 'warm-cache', logicalId: 'WarmCache', PhysicalResourceId: 'warm-1', Data: { Warmed: hooks[1].properties.TableName } }]);
  assert.deepEqual(calls.map(c => c[0]), ['seed-catalog-handler', 'seed-catalog-check', 'seed-catalog-check', 'seed-catalog-check', 'warm-cache-fn']);
  assert.ok(calls.every(c => c[1] === 'Create')); assert.deepEqual(sleeps, [5000, 5000]);
});

test('hook runner: a FAILED report, a hook that never completes and one that never reports all stop the run', async () => {
  const hook = { name: 'h', logicalId: 'H', type: 'Custom::H', protocol: 'response-url', onEvent: 'w', isComplete: null, physicalResourceId: 'H-1', properties: {} };
  await assert.rejects(runHook(hook, { invoke: async (w, e) => { await fetch(e.ResponseURL, { method: 'PUT', body: JSON.stringify({ Status: 'FAILED', Reason: 'no stock' }) }); } }), /h: no stock/);
  await assert.rejects(runHook(hook, { invoke: async () => {}, timeoutMs: 50 }), /did not report/);
  await assert.rejects(runHook({ ...hook, protocol: 'provider-framework', isComplete: 'c' }, { invoke: async () => ({ IsComplete: false }), sleep: async () => {}, maxPolls: 4 }), /not complete after 4 checks/);
  await assert.rejects(runHook({ ...hook, protocol: 'provider-framework' }, { invoke: async () => { throw new Error('handler fell over'); } }), /handler fell over/);
});

test('hook runner over HTTP: a plain custom-resource function reports to the ResponseURL the runner serves', async () => {
  const child = await lambdaRunner(18995, 'report.handler');
  try {
    const invoke = async (workload, event) => { const r = await fetch('http://127.0.0.1:18995/invoke', { method: 'POST', body: JSON.stringify(event) }); assert.equal(r.status, 200); return r.json(); };
    const hook = { name: 'warm-cache', stack: 'S', logicalId: 'WarmCache', type: 'Custom::WarmCache', protocol: 'response-url', onEvent: 'warm-cache-fn', isComplete: null, physicalResourceId: 'WarmCache-1', properties: { TableName: 'stock' } };
    assert.deepEqual(await runHook(hook, { invoke }), { PhysicalResourceId: 'warm-1', Data: { Warmed: 'stock' } });
    await assert.rejects(runHook({ ...hook, properties: { Fail: true } }, { invoke }), /warm-cache: fixture/);
  } finally { child.kill('SIGTERM'); }
});


test('hook runner orders references and reports cycles and missing attributes', async () => {
  const marker = ref => `__TFM_HOOK_${Buffer.from(ref).toString('hex')}__`;
  const base = { stack: 'S', type: 'Custom::X', protocol: 'provider-framework', onEvent: 'w', properties: {} };
  const a = { ...base, name: 'a', logicalId: 'A' };
  const b = { ...base, name: 'b', logicalId: 'B', properties: { value: marker('S/A.Answer') } };
  const seen = [];
  await runHooks([b, a], { invoke: async (_, event) => { seen.push(event); return { Data: { Answer: 'ready' } }; } });
  assert.deepEqual(seen.map(e => e.LogicalResourceId), ['A', 'B']);
  assert.equal(seen[1].ResourceProperties.value, 'ready');
  await assert.rejects(runHooks([a, b], { invoke: async () => ({ Data: {} }) }), /missing attribute S\/A.Answer/);
  await assert.rejects(runHooks([{ ...a, properties: { value: marker('S/B.Answer') } }, b], { invoke: async () => ({}) }), /dependency cycle/);
});
