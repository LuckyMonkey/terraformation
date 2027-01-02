// Messages use SNS field names; MessageAttributes use {Type, Value}.
// parsePublish returns {Action, TopicArn, entries}; errors carry an SNS code.
// queueBody returns {body, messageAttributes} for an SQS send.
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const scalar = x => x === null || typeof x === 'string' || typeof x === 'boolean' || typeof x === 'number' && Number.isFinite(x);
const operators = new Set(['=', '>', '>=', '<', '<=']);

export function checkFilter(policy) {
  const reasons = [];
  if (!object(policy)) return ['filter policy must be an object'];
  const keys = Object.keys(policy);
  if (keys.length > 5) reasons.push('filter policy exceeds five keys');
  if (Buffer.byteLength(JSON.stringify(policy)) > 262144) reasons.push('filter policy exceeds 256 KiB');
  let combinations = 1;
  for (const [key, list] of Object.entries(policy)) {
    if (!Array.isArray(list) || !list.length) { reasons.push(`${key}: expected a nonempty array`); continue; }
    combinations *= list.length;
    for (const spec of list) {
      if (scalar(spec)) continue;
      if (!object(spec) || Object.keys(spec).length !== 1) { reasons.push(`${key}: expected one filter operator`); continue; }
      const [op, arg] = Object.entries(spec)[0];
      if (op === 'prefix' || op === 'suffix') {
        if (typeof arg !== 'string') reasons.push(`${key}: ${op} requires a string`);
      } else if (op === 'exists') {
        if (typeof arg !== 'boolean') reasons.push(`${key}: exists requires a boolean`);
      } else if (op === 'numeric') {
        if (!Array.isArray(arg) || ![2, 4].includes(arg.length) || arg.some((v, i) => i % 2 === 0 ? !operators.has(v) : typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1e9 || Math.abs(v * 1e5 - Math.round(v * 1e5)) > 1e-6)) reasons.push(`${key}: invalid numeric comparison`);
      } else if (op === 'anything-but') {
        const values = Array.isArray(arg) ? arg : [arg];
        if (!(values.length && values.every(scalar)) && !(object(arg) && Object.keys(arg).length === 1 && typeof arg.prefix === 'string')) reasons.push(`${key}: invalid anything-but`);
      } else reasons.push(`${key}: unsupported operator ${op}`);
    }
  }
  if (combinations > 150) reasons.push('filter policy exceeds 150 combinations');
  return reasons;
}
// Reads a FilterPolicy as a template gives it (data or JSON text): { filter } or { reason }.
export function readFilter(given) {
  let filter = given ?? null;
  if (typeof filter === 'string') { try { filter = JSON.parse(filter); } catch { return { reason: 'the SNS filter policy is not valid JSON' }; } }
  const reasons = filter === null ? [] : checkFilter(filter);
  return reasons.length ? { reason: `SNS filter policy not supported (${reasons.join(', ')})` } : { filter };
}
function attributeValues(attribute) {
  if (!object(attribute)) return null;
  const type = attribute.Type ?? attribute.DataType;
  const value = attribute.Value ?? attribute.StringValue;
  if (typeof type !== 'string') return null;
  if (type === 'String.Array') {
    try { const a = typeof value === 'string' ? JSON.parse(value) : value; return Array.isArray(a) && a.every(scalar) ? a : null; } catch { return null; }
  }
  if (type === 'String' || type.startsWith('String.')) return typeof value === 'string' ? [value] : null;
  if (type === 'Number' || type.startsWith('Number.')) {
    if ((typeof value !== 'string' && typeof value !== 'number') || String(value).trim() === '') return null;
    const n = Number(value); return Number.isFinite(n) ? [n] : null;
  }
  return null;
}
function matchValue(spec, values, present) {
  if (object(spec) && Object.hasOwn(spec, 'exists')) return present === spec.exists;
  if (!present) return false;
  if (object(spec) && Object.hasOwn(spec, 'anything-but')) {
    const arg = spec['anything-but'];
    const excluded = object(arg) ? v => typeof v === 'string' && v.startsWith(arg.prefix) : v => (Array.isArray(arg) ? arg : [arg]).includes(v);
    return values.length > 0 && values.every(v => !excluded(v));
  }
  return values.some(v => {
    if (scalar(spec)) return v === spec;
    if (Object.hasOwn(spec, 'prefix')) return typeof v === 'string' && v.startsWith(spec.prefix);
    if (Object.hasOwn(spec, 'suffix')) return typeof v === 'string' && v.endsWith(spec.suffix);
    if (typeof v !== 'number') return false;
    const comparisons = spec.numeric;
    const compare = (op, n) => op === '=' ? v === n : op === '>' ? v > n : op === '>=' ? v >= n : op === '<' ? v < n : v <= n;
    return compare(comparisons[0], comparisons[1]) && (comparisons.length === 2 || compare(comparisons[2], comparisons[3]));
  });
}
export function matchesFilter(policy, attributes = {}) {
  const reasons = checkFilter(policy);
  if (reasons.length) throw new Error(`Invalid filter policy: ${reasons.join('; ')}`);
  return Object.entries(policy).every(([key, list]) => {
    const values = Object.hasOwn(attributes, key) ? attributeValues(attributes[key]) : null;
    return list.some(spec => matchValue(spec, values ?? [], values !== null));
  });
}
function deliveryAttributes(attributes = {}, lambda = false) {
  return Object.fromEntries(Object.entries(attributes).map(([key, attr]) => [key, { Type: lambda && attr.Type === 'String.Array' ? 'String' : attr.Type, Value: attr.Value }]));
}
function envelope(message) {
  const result = { Type: 'Notification', MessageId: message.MessageId, TopicArn: message.TopicArn };
  if (message.Subject !== undefined && message.Subject !== null) result.Subject = message.Subject;
  Object.assign(result, { Message: message.Message, Timestamp: message.Timestamp, SignatureVersion: message.SignatureVersion ?? '1' });
  for (const key of ['Signature', 'SigningCertURL', 'UnsubscribeURL']) if (message[key] !== undefined) result[key] = message[key];
  result.MessageAttributes = deliveryAttributes(message.MessageAttributes);
  return result;
}
export function queueBody(message, { raw = false } = {}) {
  const attributes = deliveryAttributes(message.MessageAttributes);
  if (raw) {
    if (Object.keys(attributes).length > 10) throw Object.assign(new Error('Raw SQS delivery supports at most 10 message attributes'), { code: 'InvalidParameter' });
    return { body: message.Message, messageAttributes: Object.fromEntries(Object.entries(attributes).map(([k, v]) => [k, { DataType: v.Type, [v.Type.startsWith('Binary') ? 'BinaryValue' : 'StringValue']: v.Value }])) };
  }
  return { body: JSON.stringify(envelope(message)), messageAttributes: {} };
}
export function functionEvent(message, subscriptionArn) {
  const sns = envelope(message);
  sns.Subject = message.Subject ?? null;
  sns.MessageAttributes = deliveryAttributes(message.MessageAttributes, true);
  if (Object.hasOwn(sns, 'UnsubscribeURL')) { sns.UnsubscribeUrl = sns.UnsubscribeURL; delete sns.UnsubscribeURL; }
  return { Records: [{ EventSource: 'aws:sns', EventVersion: '1.0', EventSubscriptionArn: subscriptionArn, Sns: sns }] };
}
const limit = 262144;
function error(code, message) { throw Object.assign(new Error(message), { code }); }
function parseAttributes(form, prefix) {
  const indexes = new Set();
  for (const key of form.keys()) {
    const match = new RegExp(`^${prefix.replaceAll('.', '\\.')}\\.entry\\.(\\d+)\\.`).exec(key);
    if (match) indexes.add(Number(match[1]));
  }
  const result = {};
  for (const i of [...indexes].sort((a,b) => a-b)) {
    const base = `${prefix}.entry.${i}`;
    const name = form.get(`${base}.Name`), type = form.get(`${base}.Value.DataType`);
    const value = form.get(`${base}.Value.${type?.startsWith('Binary') ? 'BinaryValue' : 'StringValue'}`);
    if (!name || !type || value === null || Object.hasOwn(result, name)) error('InvalidParameter', 'Invalid message attribute');
    Object.defineProperty(result, name, { value: { Type: type, Value: value }, enumerable: true, configurable: true });
  }
  return result;
}
function messageSize(entry) {
  let size = Buffer.byteLength(entry.Message);
  for (const [name, attr] of Object.entries(entry.MessageAttributes)) size += Buffer.byteLength(name) + Buffer.byteLength(attr.Type) + (attr.Type.startsWith('Binary') ? Buffer.from(attr.Value, 'base64').length : Buffer.byteLength(attr.Value));
  return size;
}
export function parsePublish(input) {
  const form = input instanceof URLSearchParams ? input : new URLSearchParams(input);
  const action = form.get('Action');
  if (!['Publish', 'PublishBatch'].includes(action)) error('InvalidParameter', 'Expected Publish or PublishBatch');
  const topic = form.get('TopicArn');
  const read = prefix => {
    const get = name => form.get(prefix + name);
    const message = get('Message');
    if (message === null || message === '') error('InvalidParameter', 'Message is required');
    const entry = { Message: message, MessageAttributes: parseAttributes(form, prefix + 'MessageAttributes') };
    for (const name of ['Id', 'Subject', 'MessageStructure', 'MessageGroupId', 'MessageDeduplicationId', 'TargetArn', 'PhoneNumber']) { const v = get(name); if (v !== null) entry[name] = v; }
    return entry;
  };
  let entries;
  if (action === 'Publish') entries = [read('')];
  else {
    const indexes = new Set();
    for (const key of form.keys()) { const match = /^PublishBatchRequestEntries\.member\.(\d+)\./.exec(key); if (match) indexes.add(Number(match[1])); }
    if (!indexes.size) error('EmptyBatchRequest', 'Batch has no entries');
    if (indexes.size > 10) error('TooManyEntriesInBatchRequest', 'Batch exceeds 10 entries');
    entries = [...indexes].sort((a,b) => a-b).map(i => read(`PublishBatchRequestEntries.member.${i}.`));
    const ids = new Set();
    for (const entry of entries) {
      if (!entry.Id || !/^[A-Za-z0-9_-]{1,80}$/.test(entry.Id)) error('InvalidBatchEntryId', 'Invalid batch entry Id');
      if (ids.has(entry.Id)) error('BatchEntryIdsNotDistinct', 'Batch entry Ids must be distinct');
      ids.add(entry.Id);
    }
  }
  const sizes = entries.map(messageSize);
  if (action === 'PublishBatch' && sizes.reduce((a,b) => a+b, 0) > limit) error('BatchRequestTooLong', 'Batch exceeds 256 KiB');
  if (sizes.some(n => n > limit)) error('InvalidParameter', 'Message exceeds 256 KiB');
  return { Action: action, TopicArn: topic, entries };
}
