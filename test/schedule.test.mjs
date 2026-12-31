import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { parseSchedule } from '../src/schedule.mjs';

const cases = [
  ['cron(0 12 L * ? 2024)','2024-01-01','2024-01-31T12:00:00Z'],
  ['cron(0 12 L * ? 2024)','2024-02-01','2024-02-29T12:00:00Z'],
  ['cron(0 12 L * ? 2024)','2024-03-01','2024-03-31T12:00:00Z'],
  ['cron(0 12 L * ? 2024)','2024-04-01','2024-04-30T12:00:00Z'],
  ['cron(0 12 L * ? 2024)','2024-05-01','2024-05-31T12:00:00Z'],
  ['cron(0 12 L * ? 2024)','2024-06-01','2024-06-30T12:00:00Z'],
  ['cron(0 12 L * ? 2024)','2024-07-01','2024-07-31T12:00:00Z'],
  ['cron(0 12 L * ? 2024)','2024-08-01','2024-08-31T12:00:00Z'],
  ['cron(0 12 L * ? 2024)','2024-09-01','2024-09-30T12:00:00Z'],
  ['cron(0 12 L * ? 2024)','2024-10-01','2024-10-31T12:00:00Z'],
  ['cron(0 12 L * ? 2024)','2024-11-01','2024-11-30T12:00:00Z'],
  ['cron(0 12 L * ? 2024)','2024-12-01','2024-12-31T12:00:00Z'],
  ['cron(30 8 1 * ? 2025)','2025-01-01','2025-01-01T08:30:00Z'],
  ['cron(30 8 1 * ? 2025)','2025-02-01','2025-02-01T08:30:00Z'],
  ['cron(30 8 1 * ? 2025)','2025-03-01','2025-03-01T08:30:00Z'],
  ['cron(30 8 1 * ? 2025)','2025-04-01','2025-04-01T08:30:00Z'],
  ['cron(30 8 1 * ? 2025)','2025-05-01','2025-05-01T08:30:00Z'],
  ['cron(30 8 1 * ? 2025)','2025-06-01','2025-06-01T08:30:00Z'],
  ['cron(30 8 1 * ? 2025)','2025-07-01','2025-07-01T08:30:00Z'],
  ['cron(30 8 1 * ? 2025)','2025-08-01','2025-08-01T08:30:00Z'],
  ['cron(30 8 1 * ? 2025)','2025-09-01','2025-09-01T08:30:00Z'],
  ['cron(30 8 1 * ? 2025)','2025-10-01','2025-10-01T08:30:00Z'],
  ['cron(30 8 1 * ? 2025)','2025-11-01','2025-11-01T08:30:00Z'],
  ['cron(30 8 1 * ? 2025)','2025-12-01','2025-12-01T08:30:00Z'],
  ['cron(0 0 15W * ? 2024)','2024-01-01','2024-01-15T00:00:00Z'],
  ['cron(0 0 15W * ? 2024)','2024-02-01','2024-02-15T00:00:00Z'],
  ['cron(0 0 15W * ? 2024)','2024-03-01','2024-03-15T00:00:00Z'],
  ['cron(0 0 15W * ? 2024)','2024-04-01','2024-04-15T00:00:00Z'],
  ['cron(0 0 15W * ? 2024)','2024-05-01','2024-05-15T00:00:00Z'],
  ['cron(0 0 15W * ? 2024)','2024-06-01','2024-06-14T00:00:00Z'],
  ['cron(0 0 15W * ? 2024)','2024-07-01','2024-07-15T00:00:00Z'],
  ['cron(0 0 15W * ? 2024)','2024-08-01','2024-08-15T00:00:00Z'],
  ['cron(0 0 15W * ? 2024)','2024-09-01','2024-09-16T00:00:00Z'],
  ['cron(0 0 15W * ? 2024)','2024-10-01','2024-10-15T00:00:00Z'],
  ['cron(0 0 15W * ? 2024)','2024-11-01','2024-11-15T00:00:00Z'],
  ['cron(0 0 15W * ? 2024)','2024-12-01','2024-12-16T00:00:00Z'],
  ['cron(0 9 ? * FRI#5 2024)','2024-01-01','2024-03-29T09:00:00Z'],
  ['cron(0 9 ? * FRI#5 2024)','2024-04-01','2024-05-31T09:00:00Z'],
  ['cron(0 9 ? * FRI#5 2024)','2024-06-01','2024-08-30T09:00:00Z'],
  ['cron(0 9 ? * FRI#5 2024)','2024-09-01','2024-11-29T09:00:00Z'],
  ['cron(0 0 29 FEB ? *)','2023-03-01','2024-02-29T00:00:00Z'],
  ['cron(0 0 29 FEB ? *)','2024-03-01','2028-02-29T00:00:00Z'],
  ['cron(0 0 1W JUN ? 2024)','2024-05-01','2024-06-03T00:00:00Z'],
  ['cron(0 0 1W SEP ? 2024)','2024-08-01','2024-09-02T00:00:00Z'],
  ['cron(0 0 ? FEB 2L 2024)','2024-02-01','2024-02-26T00:00:00Z'],
  ['cron(5,35 8-10 ? JAN MON-FRI 2024)','2024-01-01','2024-01-01T08:05:00Z'],
  ['cron(5/15 8 ? JAN MON 2024)','2024-01-01T08:05:00Z','2024-01-01T08:20:00Z'],
  ['cron(0 0 ? * 1 2024)','2024-01-01','2024-01-07T00:00:00Z'],
  ['cron(0 0 ? * 7 2024)','2024-01-01','2024-01-06T00:00:00Z'],
  ['cron(0 0 31 APR ? *)','2024-01-01',null],
  ['cron(0 0 1 JAN ? 1970)','1969-01-01','1970-01-01T00:00:00Z'],
  ['cron(0 0 1 JAN ? 2199)','2198-01-01','2199-01-01T00:00:00Z'],
  ['cron(0 0 1 JAN ? 2024)','2024-01-01T00:00:00Z',null],
  ['cron(0 0 1 JAN,MAR ? 2024)','2024-01-02','2024-03-01T00:00:00Z'],
  ['cron(0 0 1 JAN-MAR ? 2024)','2024-01-02','2024-02-01T00:00:00Z'],
  ['cron(0 0 1 */2 ? 2024)','2024-01-02','2024-03-01T00:00:00Z'],
  ['cron(30 2 10 MAR ? 2024)','2024-03-10','2024-03-10T07:00:00Z','America/New_York'],
  ['cron(30 1 3 NOV ? 2024)','2024-11-03','2024-11-03T05:30:00Z','America/New_York'],
  ['cron(30 1 3 NOV ? 2024)','2024-11-03T05:30:00Z',null,'America/New_York'],
  ['cron(30 2 31 MAR ? 2024)','2024-03-30','2024-03-31T01:00:00Z','Europe/Berlin'],
  ['cron(30 2 27 OCT ? 2024)','2024-10-26','2024-10-27T00:30:00Z','Europe/Berlin'],
  ['cron(0 12 1 JAN ? 2024)','2023-12-31','2024-01-01T06:30:00Z','Asia/Kolkata'],
];
for (const [expression, after, expected, zone] of cases) test(`${expression} after ${after} ${zone || 'UTC'}`, () => {
  assert.equal(parseSchedule(expression, zone).next(Date.parse(after)), expected === null ? null : Date.parse(expected));
});
test('rates, at, and invalid expressions', () => {
  assert.equal(parseSchedule('rate(5 minutes)', 'UTC', {start: 1000}).next(301000), 601000);
  assert.equal(parseSchedule('rate(1 day)', 'UTC', {start: 1000}).next(0), 1000);
  assert.equal(parseSchedule('at(2024-03-10T02:30:00)', 'America/New_York').next(0), Date.parse('2024-03-10T07:00:00Z'));
  for (const s of ['rate(0 minutes)','rate(1 minutes)','rate(2 hour)','rate(-1 day)','rate(1.5 hours)','cron(60 0 ? * MON *)','cron(0 0 * * * *)','at(2024-02-30T00:00:00)']) assert.throws(() => parseSchedule(s));
});
test('sparse cron is fast', () => {
  const s = parseSchedule('cron(0 12 L 2 ? *)');
  const start = performance.now();
  for (let i = 0; i < 10000; i++) assert.equal(s.next(Date.parse('2024-01-01') + i), Date.parse('2024-02-29T12:00:00Z'));
  assert.ok(performance.now() - start < 1000);
});
test('L alone as day of week is Saturday', () => assert.equal(parseSchedule('cron(0 0 ? * L 2024)').next(Date.parse('2024-01-01')), Date.parse('2024-01-06T00:00:00Z')));
test('every minute through a clock change: each minute once, quickly', () => {
  const s = parseSchedule('cron(* * * * ? *)', 'America/New_York'), started = performance.now(); let t = Date.parse('2024-11-03T04:58:00Z'); const seen = [];
  for (let i = 0; i < 100; i++) seen.push(t = s.next(t));
  assert.equal(seen[0], Date.parse('2024-11-03T04:59:00Z')); assert.equal(seen[60], Date.parse('2024-11-03T05:59:00Z')); assert.equal(seen[61], Date.parse('2024-11-03T07:00:00Z')); assert.ok(performance.now() - started < 3000);
});
test('answers do not depend on what was asked before', () => {
  const ask = ['2024-06-15T00:00:00Z', '2024-01-01T00:00:00Z', '2025-02-28T12:00:00Z', '2024-06-14T23:59:59Z', '2024-06-15T00:00:01Z'].map(x => Date.parse(x)), shared = parseSchedule('cron(0,30 9-17 ? * MON-FRI *)', 'Europe/Berlin');
  for (const t of ask) assert.equal(shared.next(t), parseSchedule('cron(0,30 9-17 ? * MON-FRI *)', 'Europe/Berlin').next(t));
});
