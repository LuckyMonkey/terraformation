import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { signedRequest } from './websocket-gateway.mjs';
import { parsePublish, matchesFilter, queueBody, functionEvent } from '../src/topics.mjs';

const xml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
const tag = (name, value) => `<${name}>${xml(value)}</${name}>`;

export async function startTopics(topics, invoke, sendQueue, report = console.error, { credentials = [{ accessKeyId: 'test-key', secretAccessKey: 'test-secret' }], host = '127.0.0.1', port = 0, maxPending = 1000, retryMs = 0 } = {}) {
  if (!Number.isInteger(maxPending) || maxPending < 1 || !Number.isFinite(retryMs) || retryMs < 0) throw new Error('invalid delivery limits');
  let stopped = false, draining = false; const controller = new AbortController();
  const pending = new Set();
  const subscribers = (topic, entry) => topic.subscriptions.filter(sub => !sub.filter || matchesFilter(sub.filter, entry.MessageAttributes));
  const deliver = (topic, entry) => {
    const message = { ...entry, TopicArn: topic.arn, MessageId: randomUUID(), Timestamp: new Date().toISOString() };
    for (const sub of subscribers(topic, entry)) {
      const task = (async () => {
        for (let attempt = 0; attempt < 4 && !stopped; attempt++) {
          try {
            if (sub.protocol === 'lambda') await invoke(sub.target, functionEvent(message, sub.arn), { quiet: true, signal: controller.signal });
            else { const body = queueBody(message, { raw: sub.raw }); await sendQueue(sub.target, body, { signal: controller.signal }); }
            return;
          } catch { if (attempt === 3 && !stopped) report(`${topic.name}: subscription ${sub.name} delivery failed after 4 attempts`); else if (!stopped && retryMs) await new Promise(resolve => { const timer = setTimeout(done, retryMs * 2 ** attempt); function done() { clearTimeout(timer); controller.signal.removeEventListener('abort', done); resolve(); } controller.signal.addEventListener('abort', done, { once: true }); }); }
        }
      })();
      pending.add(task); task.finally(() => pending.delete(task));
    }
    return message.MessageId;
  };
  const server = http.createServer(async (req, res) => {
    const send = (status, body) => res.writeHead(status, { 'content-type': 'text/xml' }).end(body);
    const fail = (code, message) => send(400, `<ErrorResponse><Error>${tag('Code', code)}${tag('Message', message)}</Error>${tag('RequestId', randomUUID())}</ErrorResponse>`);
    if (req.method === 'GET' && req.url === '/healthz') { res.writeHead(stopped || draining ? 503 : 200).end(); return; }
    if (stopped || draining) return fail('ServiceUnavailable', 'Service is stopping');
    try {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 2 * 1024 * 1024) return fail('InvalidParameter', 'Request too large'); chunks.push(chunk); }
      if (stopped || draining) return fail('ServiceUnavailable', 'Service is stopping');
      const body = Buffer.concat(chunks), region = /Credential=[^/]+\/\d{8}\/([^/]+)\/sns\//.exec(req.headers.authorization ?? '')?.[1];
      if (req.method !== 'POST' || !credentials.some(c => signedRequest(req, body, { ...c, region: c.region ?? region }, 'sns'))) return fail('AuthorizationError', 'Invalid credentials');
      const form = new URLSearchParams(body.toString()), action = form.get('Action'), topic = topics.get(form.get('TopicArn'));
      if (!topic) return fail('NotFound', 'Topic does not exist');
      let result;
      if (action === 'GetTopicAttributes') result = `<Attributes><entry>${tag('key', 'TopicArn')}${tag('value', topic.arn)}</entry></Attributes>`;
      else if (action === 'ListSubscriptionsByTopic') result = `<Subscriptions>${topic.subscriptions.map(s => `<member>${tag('SubscriptionArn', s.arn)}${tag('Protocol', s.protocol)}${tag('Endpoint', s.endpoint)}${tag('TopicArn', topic.arn)}</member>`).join('')}</Subscriptions>`;
      else if (action === 'Publish') { const parsed = parsePublish(form); if (pending.size + subscribers(topic, parsed.entries[0]).length > maxPending) return fail('Throttled', 'Delivery capacity exceeded'); result = tag('MessageId', deliver(topic, parsed.entries[0])); }
      else if (action === 'PublishBatch') {
        const indexes = [...new Set([...form.keys()].map(k => /^PublishBatchRequestEntries\.member\.(\d+)\./.exec(k)?.[1]).filter(Boolean))].sort((a, b) => a - b);
        if (!indexes.length) return fail('EmptyBatchRequest', 'Batch has no entries');
        if (indexes.length > 10) return fail('TooManyEntriesInBatchRequest', 'Batch exceeds 10 entries');
        const ids = indexes.map(i => form.get(`PublishBatchRequestEntries.member.${i}.Id`));
        if (ids.some(id => !id || !/^[A-Za-z0-9_-]{1,80}$/.test(id))) return fail('InvalidBatchEntryId', 'Invalid batch entry Id');
        if (new Set(ids).size !== ids.length) return fail('BatchEntryIdsNotDistinct', 'Batch entry Ids must be distinct');
        const entries = indexes.map((i, n) => {
          const single = new URLSearchParams({ Action: 'Publish', TopicArn: topic.arn });
          const prefix = `PublishBatchRequestEntries.member.${i}.`;
          for (const [key, value] of form) if (key.startsWith(prefix)) single.append(key.slice(prefix.length), value);
          try { return { id: ids[n], entry: parsePublish(single).entries[0] }; } catch (error) { return { id: ids[n], error: error.code ?? 'InvalidParameter' }; }
        });
        if (entries.every(x => !x.error)) parsePublish(form);
        if (pending.size + entries.filter(x => !x.error).reduce((n, x) => n + subscribers(topic, x.entry).length, 0) > maxPending) return fail('Throttled', 'Delivery capacity exceeded');
        result = `<Successful>${entries.filter(x => !x.error).map(x => `<member>${tag('Id', x.id)}${tag('MessageId', deliver(topic, x.entry))}</member>`).join('')}</Successful><Failed>${entries.filter(x => x.error).map(x => `<member>${tag('Id', x.id)}${tag('Code', x.error)}${tag('Message', 'Invalid entry')}${tag('SenderFault', 'true')}</member>`).join('')}</Failed>`;
      } else return fail('InvalidAction', 'Unknown action');
      send(200, `<${action}Response xmlns="http://sns.amazonaws.com/doc/2010-03-31/"><${action}Result>${result}</${action}Result><ResponseMetadata>${tag('RequestId', randomUUID())}</ResponseMetadata></${action}Response>`);
    } catch (error) { fail(error.code ?? 'InvalidParameter', 'Invalid request'); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
  return { server, credentials, url: `http://${host}:${server.address().port}`, stop: () => { stopped = true; controller.abort(); }, running: () => pending.size, drain: async (limitMs = 30000) => { draining = true; let timer; await Promise.race([Promise.allSettled([...pending]), new Promise(resolve => { timer = setTimeout(resolve, limitMs); })]); clearTimeout(timer); stopped = true; controller.abort(); } };
}
