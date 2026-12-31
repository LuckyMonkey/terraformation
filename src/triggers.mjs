import { localAws } from './local-aws.mjs';

// Each mapping owns a single serial loop. Stop wakes idle waits but lets an invocation finish.
// `places` and the answer of the stop function say how far each stream was read, for a run that takes over from another.
export function startTriggers(mappings, config, invoke, places = new Map()) {
  const client = localAws(config), workers = [], reached = new Map();
  let stopped = false;
  const polling = new AbortController();
  const waiters = new Set();
  const wait = ms => new Promise(resolve => {
    const timer = setTimeout(done, ms);
    function done() { clearTimeout(timer); waiters.delete(done); resolve(); }
    waiters.add(done);
  });
  // The stream no longer holds the place we had: go on from the oldest record it has.
  const trimmed = (shard, error) => { if (error.code === 'TrimmedDataAccessException') { shard.iterator = shard.sequence = undefined; shard.start = 'TRIM_HORIZON'; } };
  for (const m of mappings) {
    const run = async () => {
      let delay = 250, shards = places.get(`${m.name} ${m.arn}`) ?? new Map(), discovered = shards.size > 0;
      if (m.kind === 'stream') reached.set(`${m.name} ${m.arn}`, shards);
      while (!stopped) {
        try {
          if (m.kind === 'sqs') {
            const messages = [];
            while (!stopped && messages.length < m.batchSize) {
              const result = await client.call('sqs', 'ReceiveMessage', { QueueUrl: m.url, MaxNumberOfMessages: Math.min(10, m.batchSize - messages.length), WaitTimeSeconds: 1, AttributeNames: ['All'], MessageAttributeNames: ['All'] }); // not cut off by a stop: the queue would hand a message to nobody and hide it
              messages.push(...(result.Messages ?? []));
              if (!(result.Messages?.length) || messages.length >= m.batchSize) break;
            }
            if (stopped) { // received while stopping: back to the queue at once, for whoever asks next
              for (const msg of messages) await client.call('sqs', 'ChangeMessageVisibility', { QueueUrl: m.url, ReceiptHandle: msg.ReceiptHandle, VisibilityTimeout: 0 });
              break;
            }
            if (!messages.length) { delay = 250; await wait(250); continue; }
            const records = messages.map(x => ({ messageId: x.MessageId, receiptHandle: x.ReceiptHandle, body: x.Body, attributes: x.Attributes ?? {}, messageAttributes: Object.fromEntries(Object.entries(x.MessageAttributes ?? {}).map(([k,v]) => [k, { stringValue: v.StringValue, binaryValue: v.BinaryValue, stringListValues: v.StringListValues ?? [], binaryListValues: v.BinaryListValues ?? [], dataType: v.DataType }])), md5OfBody: x.MD5OfBody, eventSource: 'aws:sqs', eventSourceARN: m.arn, awsRegion: m.region }));
            const selected = records.filter(record => !m.filters || m.filters.some(({ matches, bodyObject }) => { let body = record.body; if (bodyObject) try { body = JSON.parse(body); } catch { return false; } return matches({ ...record, body }); })); // the others are deleted below, as on AWS
            let failed = new Set();
            try {
              const response = selected.length ? await invoke(m.function, { Records: selected }) : undefined;
              if (m.partial) {
                const reported = (response?.batchItemFailures ?? []).map(x => x.itemIdentifier);
                // As on AWS: an answer naming no message of this batch cannot be trusted, so the whole batch stays.
                const ids = new Set(selected.map(x => x.messageId));
                if (reported.some(id => !ids.has(id))) throw Error('unknown itemIdentifier');
                failed = new Set(reported);
              }
            } catch { failed = new Set(selected.map(x => x.messageId)); }
            const blocked = new Set(), selectedIds = new Set(selected.map(x => x.messageId));
            for (const msg of messages) {
              const group = msg.Attributes?.MessageGroupId;
              if (failed.has(msg.MessageId)) { if (group) blocked.add(group); continue; }
              if (group && blocked.has(group) && selectedIds.has(msg.MessageId)) continue;
              await client.call('sqs', 'DeleteMessage', { QueueUrl: m.url, ReceiptHandle: msg.ReceiptHandle });
            }
          } else {
            let last;
            do {
              const page = await client.call('streams.dynamodb', 'DescribeStream', { StreamArn: m.arn, ...(last ? { ExclusiveStartShardId: last } : {}) }, { signal: polling.signal });
              for (const shard of page.StreamDescription?.Shards ?? []) if (!shards.has(shard.ShardId)) shards.set(shard.ShardId, { parent: shard.ParentShardId, start: discovered ? 'TRIM_HORIZON' : m.start });
              last = page.StreamDescription?.LastEvaluatedShardId;
            } while (last && !stopped);
            discovered = true;
            for (const [id, shard] of shards) {
              if (stopped) break;
              if (shard.done || (shard.parent && shards.has(shard.parent) && !shards.get(shard.parent).done)) continue;
              if (!shard.iterator) shard.iterator = (await client.call('streams.dynamodb', 'GetShardIterator', { StreamArn: m.arn, ShardId: id, ShardIteratorType: shard.sequence ? 'AFTER_SEQUENCE_NUMBER' : shard.start, ...(shard.sequence ? { SequenceNumber: shard.sequence } : {}) }, { signal: polling.signal }).catch(error => { trimmed(shard, error); throw error; })).ShardIterator;
              let data, left = false;
              try { data = await client.call('streams.dynamodb', 'GetRecords', { ShardIterator: shard.iterator, Limit: m.batchSize }, { signal: polling.signal }); }
              catch (error) { trimmed(shard, error); if (error.code === 'ExpiredIteratorException') shard.iterator = undefined; throw error; }
              const selected = m.filters ? (data.Records ?? []).filter(record => m.filters.some(f => f.matches(record))) : data.Records;
              if (selected?.length) {
                let failures = 0;
                while (true) {
                  try { await invoke(m.function, { Records: selected }); break; }
                  catch { if (stopped) { left = true; break; } if (failures++ >= m.retries) { console.error(`${m.name}: stream batch dropped after retry limit`); break; } await wait(Math.min(1000, 100 * 2 ** Math.min(failures, 4))); }
                }
              }
              if (left) break; // stopped while it failed: the place stays, and the next run gets the batch again
              if (data.Records?.length) shard.sequence = data.Records.at(-1).dynamodb?.SequenceNumber ?? shard.sequence;
              shard.iterator = data.NextShardIterator; if (!shard.iterator) shard.done = true;
            }
            if (!stopped) await wait(500);
          }
          delay = 250;
        } catch (error) { if (!stopped) { console.error(`${m.name}: stand-in request failed; retrying`); await wait(delay); delay = Math.min(10000, delay * 2); } }
      }
    };
    workers.push(run());
  }
  return async () => { stopped = true; polling.abort(); for (const wake of [...waiters]) wake(); await Promise.allSettled(workers); return reached; };
}
