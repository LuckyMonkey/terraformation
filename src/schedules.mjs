// EventBridge in a local run: rules and schedules that start by the clock, rules that match events, and the PutEvents endpoint.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { signedRequest } from '../runtime/websocket-gateway.mjs';
import { parseSchedule } from './schedule.mjs';
import { compilePattern } from './event-pattern.mjs';

const maximum = 256 * 1024, hour = 3600000;
const stamp = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const busName = value => String(value ?? 'default').split(':').pop().replace(/^event-bus\//, '');

// $.detail.items[0].id; null when the path is not one of these.
const steps = path => typeof path === 'string' && /^\$(?:\.[A-Za-z0-9_-]+|\[\d+\])*$/.test(path) ? [...path.matchAll(/\.([A-Za-z0-9_-]+)|\[(\d+)\]/g)].map(m => m[1] ?? Number(m[2])) : null;
const at = (path, event) => steps(path).reduce((v, k) => v !== null && typeof v === 'object' && Object.hasOwn(v, k) ? v[k] : undefined, event);

// In a string of the template a value goes in as text, elsewhere as JSON.
function transform({ InputPathsMap = {}, InputTemplate }, event, rule) {
  const own = { 'aws.events.rule-arn': rule.arn, 'aws.events.rule-name': rule.title, 'aws.events.event.ingestion-time': event.time, 'aws.events.event': event, 'aws.events.event.json': event };
  let quoted = false;
  const text = InputTemplate.replace(/\\.|"|<([A-Za-z0-9_.-]+)>/gs, (whole, name) => {
    if (whole === '"') quoted = !quoted;
    if (name === undefined || !(Object.hasOwn(InputPathsMap, name) || Object.hasOwn(own, name))) return whole;
    const value = Object.hasOwn(InputPathsMap, name) ? at(InputPathsMap[name], event) : own[name];
    if (!quoted) return JSON.stringify(value ?? null);
    return value === undefined ? '' : JSON.stringify(typeof value === 'string' ? value : JSON.stringify(value)).slice(1, -1);
  });
  return json(text);
}
const json = text => { try { return JSON.parse(text); } catch { return text; } };

// find(arn, parameters) answers { send(payload) } or null. Returns the rules that run here; refuse(reason) is told about the others.
export function readRule(p, { type, name, title, arn, find, refuse }) {
  if (p.State === 'DISABLED') return null;
  const scheduler = type === 'AWS::Scheduler::Schedule', rule = { name, title, arn, bus: busName(p.EventBusName), targets: [] };
  try {
    if (p.ScheduleExpression) {
      rule.expression = p.ScheduleExpression; rule.zone = scheduler ? p.ScheduleExpressionTimezone ?? 'UTC' : 'UTC';
      parseSchedule(rule.expression, rule.zone, { start: 0 });
      if (scheduler) for (const [key, from] of [['from', p.StartDate], ['to', p.EndDate]]) if (from) { rule[key] = Date.parse(from); if (Number.isNaN(rule[key])) throw Error('invalid start or end date'); }
    }
    if (p.EventPattern) rule.matches = compilePattern(typeof p.EventPattern === 'string' ? JSON.parse(p.EventPattern) : p.EventPattern);
  } catch (error) { refuse(error.message); return null; }
  for (const t of scheduler ? [p.Target ?? {}] : p.Targets ?? []) {
    const paths = [...(t.InputPath === undefined ? [] : [t.InputPath]), ...Object.values(t.InputTransformer?.InputPathsMap ?? {})];
    const to = find(t.Arn, t);
    if (!to) refuse('a target is not a function, state machine or provisioned queue of this app');
    else if (paths.some(x => !steps(x)) || (t.InputTransformer && typeof t.InputTransformer.InputTemplate !== 'string')) refuse('unsupported input path or transformer');
    else rule.targets.push({ ...to, payload: (event, due) => {
      if (scheduler) return json(String(t.Input ?? '{}').replaceAll('<aws.scheduler.schedule-arn>', arn).replaceAll('<aws.scheduler.scheduled-time>', stamp(due)).replaceAll('<aws.scheduler.execution-id>', event.id).replaceAll('<aws.scheduler.attempt-number>', '1'));
      return t.Input !== undefined ? json(t.Input) : t.InputTransformer ? transform(t.InputTransformer, event, rule) : t.InputPath !== undefined ? at(t.InputPath, event) ?? null : event;
    } });
  }
  return rule.targets.length ? rule : null;
}

const deliver = (rule, event, due) => { for (const t of rule.targets) Promise.resolve().then(() => t.send(t.payload(event, due))).catch(() => console.error(`${rule.name}: ${t.name} failed; it is not tried again`)); };

// Fires by the clock. A time that passed while the computer slept or a reload was made is done once, late. The stop function
// answers where each clock was, for a run that takes over (`places`).
export function startClocks(rules, { account, region }, places = new Map(), now = Date.now) {
  const timers = new Map(), reached = new Map();
  for (const rule of rules.filter(r => r.expression)) {
    const key = `${rule.name} ${rule.expression} ${rule.zone}`, place = { start: now(), last: now(), ...places.get(key) }; reached.set(key, place);
    const clock = parseSchedule(rule.expression, rule.zone, { start: place.start });
    const arm = () => {
      const due = clock.next(Math.max(place.last, (rule.from ?? 0) - 1));
      if (due === null || due > (rule.to ?? Infinity)) { timers.delete(key); return; }
      timers.set(key, setTimeout(() => {
        if (now() >= due) {
          place.last = now();
          deliver(rule, { version: '0', id: randomUUID(), 'detail-type': 'Scheduled Event', source: 'aws.events', account, time: stamp(due), region, resources: [rule.arn], detail: {} }, due);
        }
        arm();
      }, Math.min(hour, Math.max(0, due - now()))));
    };
    arm();
  }
  return () => { for (const timer of timers.values()) clearTimeout(timer); return reached; };
}

// The event bus. Events that arrive before open(rules), from deploy-time hooks, wait for it.
export async function startBus({ account, region }) {
  const credentials = [{ accessKeyId: 'test-key', secretAccessKey: 'test-secret' }]; let rules, waiting = [];
  const publish = ({ bus, event }) => { for (const rule of rules) if (rule.matches && rule.bus === bus && rule.matches(event)) deliver(rule, event); };
  const put = e => {
    if (typeof e?.Source !== 'string' || !e.Source || typeof e.DetailType !== 'string' || !e.DetailType) return { ErrorCode: 'InvalidArgument', ErrorMessage: 'Source and DetailType are required' };
    if (e.Source.startsWith('aws.')) return { ErrorCode: 'NotAuthorizedForSourceException', ErrorMessage: 'Not authorized for the source.' };
    let detail; try { detail = JSON.parse(e.Detail); } catch { /* below */ }
    if (detail === null || typeof detail !== 'object' || Array.isArray(detail)) return { ErrorCode: 'MalformedDetail', ErrorMessage: 'Detail is malformed.' };
    const time = typeof e.Time === 'number' ? e.Time * 1000 : e.Time ? Date.parse(e.Time) : Date.now();
    if (!Number.isFinite(time) || Math.abs(time) > 8.64e15) return { ErrorCode: 'InvalidArgument', ErrorMessage: 'Time is not valid' };
    const event = { version: '0', id: randomUUID(), 'detail-type': e.DetailType, source: e.Source, account, time: stamp(time), region, resources: e.Resources ?? [], detail }, entry = { bus: busName(e.EventBusName), event };
    if (rules) publish(entry); else waiting.push(entry);
    return { EventId: event.id };
  };
  const server = http.createServer(async (req, res) => {
    const send = (status, value) => res.writeHead(status, { 'content-type': 'application/x-amz-json-1.1' }).end(JSON.stringify(value));
    try {
      const chunks = []; let size = 0; for await (const chunk of req) { size += chunk.length; if (size > maximum * 2) return send(413, { __type: 'ValidationException' }); chunks.push(chunk); }
      const body = Buffer.concat(chunks), signed = /Credential=[^/]+\/\d{8}\/([^/]+)\/events\//.exec(req.headers.authorization ?? '')?.[1];
      if (!credentials.some(c => signedRequest(req, body, { ...c, region: signed }, 'events'))) return send(403, { __type: 'UnrecognizedClientException' });
      if (req.method !== 'POST' || req.headers['x-amz-target'] !== 'AWSEvents.PutEvents') return send(400, { __type: 'UnknownOperationException' });
      const entries = JSON.parse(body)?.Entries;
      if (!Array.isArray(entries) || !entries.length || entries.length > 10 || body.length > maximum) return send(400, { __type: 'ValidationException', message: '1 to 10 entries, together at most 256 KB' });
      const Entries = entries.map(put); send(200, { FailedEntryCount: Entries.filter(x => x.ErrorCode).length, Entries });
    } catch { send(400, { __type: 'SerializationException' }); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { server, credentials, url: `http://127.0.0.1:${server.address().port}`, open: list => { rules = list; for (const entry of waiting.splice(0)) publish(entry); } };
}
