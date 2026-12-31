import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHash, createHmac } from 'node:crypto';
import { once } from 'node:events';
import { readAssembly } from '../src/assembly.mjs';
import { runLocal } from '../src/run.mjs';
import { watchLocal } from '../src/watch.mjs';
import { readRule, startClocks } from '../src/schedules.mjs';
import { standin } from './standin.mjs';

const own = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-rules-test-')); process.env.TMPDIR = own; test.after(() => fs.rm(own, { recursive: true, force: true }));
const until = async (check, what) => { for (let i = 0; i < 300; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 25)); } assert.fail(`never: ${what}`); };
const pause = ms => new Promise(r => setTimeout(r, ms)), att = (id, a = 'Arn') => ({ 'Fn::GetAtt': [id, a] });
const rule = (p, targets = [{ Id: 'f', Arn: att('Function') }]) => ({ Type: 'AWS::Events::Rule', Properties: { Targets: targets, ...p } });

// Signed as an SDK does it, by hand: the functions here have no SDK.
const signer = `const { createHash, createHmac } = require('node:crypto');
const putEvents = async (url, Entries, secret = 'test-secret', op = 'PutEvents') => {
  const body = JSON.stringify({ Entries }), stamp = new Date().toISOString().replace(/[:-]|\\.\\d{3}/g, ''), day = stamp.slice(0, 8), hash = x => createHash('sha256').update(x).digest('hex'), mac = (k, x) => createHmac('sha256', k).update(x).digest();
  const headers = { host: new URL(url).host, 'content-type': 'application/x-amz-json-1.1', 'x-amz-date': stamp, 'x-amz-target': 'AWSEvents.' + op }, names = Object.keys(headers).sort(), scope = day + '/us-east-1/events/aws4_request';
  const request = ['POST', '/', '', names.map(k => k + ':' + headers[k] + '\\n').join(''), names.join(';'), hash(body)].join('\\n');
  const key = mac(mac(mac(mac('AWS4' + secret, day), 'us-east-1'), 'events'), 'aws4_request');
  headers.authorization = 'AWS4-HMAC-SHA256 Credential=test-key/' + scope + ', SignedHeaders=' + names.join(';') + ', Signature=' + mac(key, ['AWS4-HMAC-SHA256', stamp, scope, hash(request)].join('\\n')).toString('hex');
  const r = await fetch(url, { method: 'POST', headers, body }); return { status: r.status, body: await r.json() };
};`;
const putEvents = new Function('require', `${signer}; return putEvents;`)(() => ({ createHash, createHmac }));

async function app(change, { config = {}, extra = '' } = {}) {
  const dir = await fs.mkdtemp(path.join(own, 'app-')), file = path.join(dir, 'stack.json'); await fs.cp('fixtures/local', dir, { recursive: true });
  const got = [], server = http.createServer(async (q, r) => { let s = ''; for await (const c of q) s += c; got.push(JSON.parse(s)); r.end(); }); server.listen(0, '127.0.0.1').unref(); await once(server, 'listening');
  const template = JSON.parse(await fs.readFile(file, 'utf8')), r = template.Resources;
  for (const id of Object.keys(r)) if (!['Function', 'Api', 'Integration', 'Route', 'Stage'].includes(id)) delete r[id];
  r.Function.Properties.Environment = { Variables: { SEEN: `http://127.0.0.1:${server.address().port}/` } }; r.Function.Properties.Timeout = 5; change(r);
  const save = () => fs.writeFile(file, JSON.stringify(template)); await save();
  await fs.writeFile(path.join(dir, 'asset.local/index.cjs'), `${signer}\nexports.handler = async e => { if (e.requestContext) return { statusCode: 200, body: JSON.stringify(await putEvents(process.env.AWS_ENDPOINT_URL_EVENTBRIDGE, JSON.parse(e.body))) };\n if (e?.fail) throw Error('no'); await fetch(process.env.SEEN, { method: 'POST', body: JSON.stringify(e) }); };\n${extra}`);
  return { dir, r, got, save, config, read: () => readAssembly(dir), async close(run) { await run?.close(); server.closeAllConnections(); server.close(); await fs.rm(dir, { recursive: true, force: true }); } };
}
const find = (run, name) => run.result.addresses.find(a => a.resource === name)?.address;
const entry = (DetailType, detail, more = {}) => ({ Source: 'shop', DetailType, Detail: JSON.stringify(detail), ...more });

test('a function publishes, matching rules start functions and state machines, each with its own input', async () => {
  const x = await app(r => {
    r.Paid = rule({ EventPattern: { source: ['shop'], 'detail-type': ['paid'], detail: { sum: [{ numeric: ['>', 10] }] } } });
    r.Text = rule({ EventPattern: { 'detail-type': ['text'] } }, [
      { Id: 'a', Arn: att('Function'), Input: '{"fixed":1}' }, { Id: 'b', Arn: att('Function'), InputPath: '$.detail' },
      { Id: 'c', Arn: att('Function'), InputTransformer: { InputPathsMap: { who: '$.detail.who', list: '$.detail.list', none: '$.detail.none' }, InputTemplate: '{"say":"Hi <who>, <list>","list":<list>,"none":<none>,"rule":"<aws.events.rule-name>"}' } }]);
    r.Machine = { Type: 'AWS::StepFunctions::StateMachine', Properties: { StateMachineName: 'm', Definition: { StartAt: 'T', States: { T: { Type: 'Task', Resource: att('Function'), Parameters: { 'machine.$': '$.detail.n' }, End: true } } } } };
    r.Start = rule({ EventPattern: { 'detail-type': ['machine'] } }, [{ Id: 'm', Arn: { Ref: 'Machine' } }]);
    r.Off = rule({ EventPattern: { source: ['shop'] }, State: 'DISABLED' }); r.Bus = { Type: 'AWS::Events::EventBus', Properties: { Name: 'other' } }; r.Other = rule({ EventBusName: { Ref: 'Bus' }, EventPattern: { source: ['shop'] } }, [{ Id: 'o', Arn: att('Function'), Input: '"other bus"' }]);
  });
  let run;
  try {
    run = await runLocal(await x.read()); assert.deepEqual(run.result.unavailable.filter(u => /Paid|Text|Start|Off|Bus|Other/.test(u.resource)), []);
    assert.deepEqual(run.result.addresses.map(x => x.resource), ['local-api', 'StepFunctions', 'EventBridge']); // the app's own first
    assert.deepEqual(run.result.services, []); // the bus is ours: no warning that calls reach AWS
    const base = find(run, 'local-api'), answer = await (await fetch(base, { method: 'POST', body: JSON.stringify([entry('paid', { sum: 11 }), entry('paid', { sum: 9 }), { Source: 'shop', DetailType: 'paid', Detail: 'no json' }]) })).json();
    assert.equal(answer.status, 200); assert.equal(answer.body.FailedEntryCount, 1); assert.equal(answer.body.Entries[2].ErrorCode, 'MalformedDetail');
    await until(() => x.got.length >= 1, 'the paid event'); await pause(100); assert.equal(x.got.length, 1); const [event] = x.got; assert.deepEqual([event.source, event['detail-type'], event.detail, event.id, event.region], ['shop', 'paid', { sum: 11 }, answer.body.Entries[0].EventId, 'us-east-1']);
    x.got.length = 0; const url = find(run, 'EventBridge'); await putEvents(url, [entry('text', { who: 'A "B"', list: [1, 'x'] })]); await until(() => x.got.length >= 3, 'three targets');
    assert.deepEqual(x.got.toSorted((a, b) => Object.keys(a)[0].localeCompare(Object.keys(b)[0])), [{ fixed: 1 }, { say: 'Hi A "B", [1,"x"]', list: [1, 'x'], none: null, rule: x.got.find(g => g.rule).rule }, { who: 'A "B"', list: [1, 'x'] }]);
    x.got.length = 0; await putEvents(url, [entry('machine', { n: 7 })]); await until(() => x.got.length, 'the state machine'); assert.deepEqual(x.got, [{ machine: 7 }]);
    x.got.length = 0; await putEvents(url, [entry('paid', { sum: 11 }, { EventBusName: 'other' })]); await until(() => x.got.length, 'the other bus'); await pause(80); assert.deepEqual(x.got, ['other bus']);
    assert.equal((await putEvents(url, [entry('paid', { sum: 50 })], 'wrong')).status, 403); assert.equal((await putEvents(url, [], 'test-secret', 'PutRule')).status, 400); assert.equal((await putEvents(url, [])).status, 400);
  } finally { await x.close(run); }
});

test('what cannot run is listed with a reason, and config schedules: false turns all of it off', async () => {
  const change = r => { r.Bad = rule({ ScheduleExpression: 'cron(61 0 * * ? *)' }); r.Zone = { Type: 'AWS::Scheduler::Schedule', Properties: { ScheduleExpression: 'rate(1 hour)', ScheduleExpressionTimezone: 'Mars/Base', FlexibleTimeWindow: { Mode: 'OFF' }, Target: { Arn: att('Function'), RoleArn: 'x' } } };
    r.Far = rule({ ScheduleExpression: 'rate(1 hour)' }, [{ Id: 'x', Arn: 'arn:aws:logs:us-east-1:1:log-group:x' }]); r.Pattern = rule({ EventPattern: { source: [{ near: 'x' }] } }); r.Good = rule({ ScheduleExpression: 'rate(1 hour)' }); };
  const x = await app(change); let run, off;
  try {
    run = await runLocal(await x.read()); const why = id => run.result.unavailable.filter(u => u.resource === `Local/${id}`).map(u => u.reason).join();
    assert.match(why('Bad'), /minutes field/); assert.match(why('Zone'), /timezone/); assert.match(why('Far'), /a target is not/); assert.match(why('Pattern'), /unknown operator near/); assert.equal(why('Good'), '');
    off = await runLocal(await x.read(), { schedules: false }); assert.equal(off.result.unavailable.filter(u => /turned off/.test(u.reason)).length, 5); assert.equal(find(off, 'EventBridge'), undefined);
  } finally { await off?.close(); await x.close(run); }
});

test('a one-time schedule starts its function once, with the values of its context', async () => {
  const when = new Date(Math.ceil(Date.now() / 1000) * 1000 + 2000).toISOString().slice(0, 19);
  const x = await app(r => { r.Once = { Type: 'AWS::Scheduler::Schedule', Properties: { Name: 'once', ScheduleExpression: `at(${when})`, FlexibleTimeWindow: { Mode: 'OFF' }, Target: { Arn: att('Function'), RoleArn: 'x', Input: '{"at":"<aws.scheduler.scheduled-time>","arn":"<aws.scheduler.schedule-arn>"}' } } }; }); let run;
  try { run = await runLocal(await x.read()); assert.equal(x.got.length, 0); await until(() => x.got.length, 'the schedule'); assert.ok(Date.now() >= Date.parse(`${when}Z`)); assert.equal(x.got[0].at, `${when}Z`); assert.match(x.got[0].arn, /:schedule\/default\/once$/); await pause(150); assert.equal(x.got.length, 1); }
  finally { await x.close(run); }
});

test('clocks: due times, start and end dates, sleep, and taking over from another run', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-01-01T00:00:00Z') }); const seen = [], flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  const make = p => readRule({ Targets: [{ Arn: 'f' }], ...p }, { type: 'AWS::Events::Rule', name: 'S/R', title: 'R', arn: 'arn:r', find: () => ({ name: 'f', send: e => seen.push(e.time) }), refuse: assert.fail }), place = { account: '1', region: 'r' };
  const go = async ms => { t.mock.timers.tick(ms); await flush(); }, five = make({ ScheduleExpression: 'rate(5 minutes)' });
  let stop = startClocks([five], place); await go(299999); assert.deepEqual(seen, []); await go(1); await go(300000); assert.deepEqual(seen.splice(0), ['2026-01-01T00:05:00Z', '2026-01-01T00:10:00Z']);
  await go(120000); let places = stop(); await go(60000); stop = startClocks([five], place, places); await go(119999); assert.deepEqual(seen, []); await go(1); assert.deepEqual(seen.splice(0), ['2026-01-01T00:15:00Z']); // not counted anew
  places = stop(); await go(330000); stop = startClocks([five], place, places); await go(0); assert.deepEqual(seen.splice(0), ['2026-01-01T00:20:00Z']); stop(); // due during the change: late, once
  stop = startClocks([make({ ScheduleExpression: 'cron(0 3 * * ? *)' })], place); for (let i = 0; i < 49; i++) await go(3600000); stop(); assert.deepEqual(seen.splice(0), ['2026-01-01T03:00:00Z', '2026-01-02T03:00:00Z']); await go(86400000 * 2); assert.deepEqual(seen, []);
  const s = readRule({ ScheduleExpression: 'cron(0 0 * * ? *)', StartDate: '2026-01-10T00:00:00Z', EndDate: '2026-01-11T12:00:00Z', Target: { Arn: 'f' } }, { type: 'AWS::Scheduler::Schedule', name: 'S/T', title: 'T', arn: 'arn:t', find: () => ({ name: 'f', send: () => seen.push(new Date().toISOString().slice(0, 10)) }), refuse: assert.fail });
  stop = startClocks([s], place); for (let i = 0; i < 24 * 9; i++) await go(3600000); stop(); assert.deepEqual(seen, ['2026-01-10', '2026-01-11']);
});

test('a queue target gets the event; a failing function is reported and not tried again', async () => {
  const fake = await standin(), x = await app(r => { r.Queue = { Type: 'AWS::SQS::Queue', Properties: { QueueName: 'events' } }; r.ToQueue = rule({ EventPattern: { 'detail-type': ['q'] } }, [{ Id: 'q', Arn: att('Queue') }]); r.Fails = rule({ EventPattern: { 'detail-type': ['f'] } }, [{ Id: 'f', Arn: att('Function'), Input: '{"fail":true}' }]); }); let run; const lines = [], error = console.error;
  try {
    run = await runLocal(await x.read(), { provision: true, AWS_ENDPOINT_URL: fake.url }); console.error = (...a) => lines.push(a.join(' ')); await putEvents(find(run, 'EventBridge'), [entry('q', { a: 1 }), entry('f', {})]);
    await until(() => fake.queues.get('events').messages.length, 'the message'); assert.match(JSON.stringify(fake.queues.get('events').messages), /shop/); await until(() => lines.some(l => /Local\/Fails: .* not tried again/.test(l)), 'the report');
  } finally { console.error = error; await x.close(run); await new Promise(r => fake.server.close(r)); }
});

test('--watch: the bus keeps its address, the new rules count, and a new schedule starts', async () => {
  const x = await app(r => { r.R = rule({ EventPattern: { 'detail-type': ['a'] } }, [{ Id: 'a', Arn: att('Function'), Input: '"old"' }]); }), lines = []; let run;
  try {
    run = await watchLocal(await x.read(), {}, { quiet: 60, say: l => lines.push(l) }); const url = find(run, 'EventBridge'); await putEvents(url, [entry('a', {})]); await until(() => x.got.length, 'old'); assert.deepEqual(x.got.splice(0), ['old']);
    const when = new Date(Math.ceil(Date.now() / 1000) * 1000 + 3000).toISOString().slice(0, 19);
    x.r.R.Properties.Targets[0].Input = '"new"'; x.r.Once = rule({ ScheduleExpression: 'x' }); x.r.Once = { Type: 'AWS::Scheduler::Schedule', Properties: { ScheduleExpression: `at(${when})`, FlexibleTimeWindow: { Mode: 'OFF' }, Target: { Arn: att('Function'), RoleArn: 'x', Input: '"clock"' } } }; await x.save(); await until(() => lines.some(l => l.includes('Local/Once: added')), 'the reload');
    await putEvents(url, [entry('a', {})]); await until(() => x.got.length >= 2, 'new and clock'); await pause(100); assert.deepEqual(x.got.toSorted(), ['clock', 'new']);
  } finally { await x.close(run); }
});
