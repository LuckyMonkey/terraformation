import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFilter, matchesFilter, queueBody, functionEvent, parsePublish } from '../src/topics.mjs';

const attr = (Type, Value) => ({ Type, Value });
const match = (rule, value, type = 'String') => matchesFilter({ k: [rule] }, { k: attr(type, value) });

test('filter keys, alternatives, exact values and String.Array', () => {
  assert.equal(matchesFilter({}, {}), true);
  assert.equal(matchesFilter({ a: ['x', 'y'], b: [3] }, { a: attr('String', 'y'), b: attr('Number', '3'), extra: attr('String', 'z') }), true);
  assert.equal(matchesFilter({ a: ['x'], b: [3] }, { a: attr('String', 'y'), b: attr('Number', '3') }), false);
  for (const v of [true, false, null, 3, 'x']) assert.equal(match(v, JSON.stringify([v]), 'String.Array'), true);
  assert.equal(match('x', '["x","y"]', 'String.Array'), true);
  assert.equal(match('x', 'bad', 'String.Array'), false);
  assert.equal(match('x', '[{}]', 'String.Array'), false);
  assert.equal(match('x', 'x', 'Binary'), false);
  assert.equal(match(3, '3', 'String'), false);
  assert.equal(match(3, '', 'Number'), false);
  assert.equal(match(3, 'not-number', 'Number'), false);
});

test('filter operators handle presence, strings, exclusions and numeric comparisons', () => {
  assert.equal(matchesFilter({ k: [{ exists: false }] }, {}), true);
  assert.equal(matchesFilter({ k: [{ exists: true }] }, {}), false);
  assert.equal(match({ exists: true }, 'x'), true);
  assert.equal(match({ exists: false }, 'x'), false);
  assert.equal(match({ prefix: 'ab' }, 'abc'), true);
  assert.equal(match({ suffix: 'bc' }, 'abc'), true);
  assert.equal(match({ suffix: 'x' }, 'abc'), false);
  assert.equal(match({ prefix: 'a' }, '3', 'Number'), false);
  assert.equal(match({ 'anything-but': 'x' }, 'y'), true);
  assert.equal(match({ 'anything-but': ['x', 'y'] }, '["z","x"]', 'String.Array'), false);
  assert.equal(match({ 'anything-but': { prefix: 'bad' } }, '["ok","badly"]', 'String.Array'), false);
  assert.equal(match({ 'anything-but': { prefix: 'bad' } }, 'fine'), true);
  for (const [op, n, expected] of [['=', 3, true], ['>', 2, true], ['>=', 3, true], ['<', 4, true], ['<=', 3, true], ['>', 3, false]]) assert.equal(match({ numeric: [op, n] }, '3', 'Number'), expected);
  assert.equal(match({ numeric: ['>', 1, '<', 4] }, '3', 'Number'), true);
  assert.equal(match({ numeric: ['>', 1, '<', 3] }, '3', 'Number'), false);
  assert.equal(match({ numeric: ['=', 3] }, '3'), false);
});

test('filter validation rejects unsupported and malformed policies', () => {
  assert.deepEqual(checkFilter({ a: ['ok', { numeric: ['>=', 1, '<', 2] }] }), []);
  for (const policy of [null, { a: {} }, { a: [] }, { a: [[]] }, { a: [{ prefix: 1 }] }, { a: [{ suffix: null }] }, { a: [{ exists: 'true' }] }, { a: [{ numeric: ['!=', 1] }] }, { a: [{ numeric: ['=', 1e10] }] }, { a: [{ numeric: ['=', 0.000001] }] }, { a: [{ 'anything-but': [] }] }, { a: [{ 'anything-but': { suffix: 'x' } }] }, { a: [{ wildcard: '*' }] }, { a: [{ prefix: 'x', suffix: 'y' }] }, { a: Array(151).fill('x') }, Object.fromEntries(Array.from({ length: 6 }, (_, i) => [i, [1]])), { a: ['x'.repeat(262144)] }]) {
    assert.ok(checkFilter(policy).length, JSON.stringify(policy).slice(0, 100));
    assert.throws(() => matchesFilter(policy, {}), /Invalid filter policy/);
  }
});

const message = { MessageId: 'id', TopicArn: 'topic', Message: 'hello', Timestamp: '2024-01-01T00:00:00.000Z', SignatureVersion: '2', Signature: 'sig', SigningCertURL: 'cert', UnsubscribeURL: 'unsubscribe', MessageAttributes: { k: attr('String.Array', '["a"]'), bin: attr('Binary', 'YWJj') } };
test('SQS envelope and raw delivery', () => {
  const wrapped = queueBody({ ...message, Subject: 'subject' });
  assert.deepEqual(wrapped.messageAttributes, {});
  assert.deepEqual(JSON.parse(wrapped.body), { Type: 'Notification', MessageId: 'id', TopicArn: 'topic', Subject: 'subject', Message: 'hello', Timestamp: message.Timestamp, SignatureVersion: '2', Signature: 'sig', SigningCertURL: 'cert', UnsubscribeURL: 'unsubscribe', MessageAttributes: message.MessageAttributes });
  assert.equal(Object.hasOwn(JSON.parse(queueBody(message).body), 'Subject'), false);
  assert.deepEqual(queueBody(message, { raw: true }), { body: 'hello', messageAttributes: { k: { DataType: 'String.Array', StringValue: '["a"]' }, bin: { DataType: 'Binary', BinaryValue: 'YWJj' } } });
  assert.throws(() => queueBody({ ...message, MessageAttributes: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [i, attr('String', 'v')])) }, { raw: true }), { code: 'InvalidParameter' });
});
test('Lambda event uses documented field names and converts String.Array', () => {
  const event = functionEvent(message, 'subscription');
  assert.equal(event.Records[0].EventSource, 'aws:sns');
  assert.equal(event.Records[0].EventVersion, '1.0');
  assert.equal(event.Records[0].EventSubscriptionArn, 'subscription');
  assert.deepEqual(event.Records[0].Sns, { Type: 'Notification', MessageId: 'id', TopicArn: 'topic', Message: 'hello', Timestamp: message.Timestamp, SignatureVersion: '2', Signature: 'sig', SigningCertURL: 'cert', UnsubscribeUrl: 'unsubscribe', Subject: null, MessageAttributes: { k: attr('String', '["a"]'), bin: attr('Binary', 'YWJj') } });
  assert.equal(functionEvent({ ...message, Subject: 's' }, 's').Records[0].Sns.Subject, 's');
  assert.equal(JSON.parse(queueBody({ Message: 'x' }).body).SignatureVersion, '1');
});

const form = o => new URLSearchParams(o);
test('parse SDK Publish form with attributes and optional fields', () => {
  const input = form({ Action: 'Publish', TopicArn: 'topic', Message: 'a + b', Subject: 'hi', MessageGroupId: 'group', 'MessageAttributes.entry.1.Name': 'kind', 'MessageAttributes.entry.1.Value.DataType': 'String', 'MessageAttributes.entry.1.Value.StringValue': 'news', 'MessageAttributes.entry.2.Name': 'bytes', 'MessageAttributes.entry.2.Value.DataType': 'Binary', 'MessageAttributes.entry.2.Value.BinaryValue': 'YQ==' });
  assert.deepEqual(parsePublish(input.toString()), { Action: 'Publish', TopicArn: 'topic', entries: [{ Message: 'a + b', Subject: 'hi', MessageGroupId: 'group', MessageAttributes: { kind: attr('String', 'news'), bytes: attr('Binary', 'YQ==') } }] });
});
test('parse batch entries and enforce documented request errors', () => {
  const batch = n => { const f = form({ Action: 'PublishBatch', TopicArn: 'topic' }); for (let i = 1; i <= n; i++) { f.set(`PublishBatchRequestEntries.member.${i}.Id`, `id${i}`); f.set(`PublishBatchRequestEntries.member.${i}.Message`, 'x'); } return f; };
  assert.equal(parsePublish(batch(10)).entries.length, 10);
  const b = batch(2); b.set('PublishBatchRequestEntries.member.2.MessageAttributes.entry.1.Name', 'key'); b.set('PublishBatchRequestEntries.member.2.MessageAttributes.entry.1.Value.DataType', 'Number'); b.set('PublishBatchRequestEntries.member.2.MessageAttributes.entry.1.Value.StringValue', '4');
  assert.deepEqual(parsePublish(b).entries[1].MessageAttributes, { key: attr('Number', '4') });
  assert.throws(() => parsePublish(batch(0)), { code: 'EmptyBatchRequest' });
  assert.throws(() => parsePublish(batch(11)), { code: 'TooManyEntriesInBatchRequest' });
  b.set('PublishBatchRequestEntries.member.2.Id', 'id1'); assert.throws(() => parsePublish(b), { code: 'BatchEntryIdsNotDistinct' });
  b.set('PublishBatchRequestEntries.member.2.Id', 'bad id'); assert.throws(() => parsePublish(b), { code: 'InvalidBatchEntryId' });
  assert.throws(() => parsePublish(form({ Action: 'Publish' })), { code: 'InvalidParameter' });
  assert.throws(() => parsePublish(form({ Action: 'Publish', Message: '' })), { code: 'InvalidParameter' });
  assert.throws(() => parsePublish(form({ Action: 'Unknown' })), { code: 'InvalidParameter' });
  assert.throws(() => parsePublish(form({ Action: 'Publish', Message: 'x', 'MessageAttributes.entry.1.Name': 'a' })), { code: 'InvalidParameter' });
  assert.equal(parsePublish(form({ Action: 'Publish', Message: 'é'.repeat(131072) })).entries.length, 1);
  assert.throws(() => parsePublish(form({ Action: 'Publish', Message: 'é'.repeat(131073) })), { code: 'InvalidParameter' });
  const large = batch(2); large.set('PublishBatchRequestEntries.member.1.Message', 'x'.repeat(262144)); assert.throws(() => parsePublish(large), { code: 'BatchRequestTooLong' });
});
