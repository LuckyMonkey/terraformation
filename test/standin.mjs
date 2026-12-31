import http from 'node:http';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';

export async function standin() {
  const tables = new Map(), queues = new Map(), buckets = new Set(), requests = [], streams = new Map(), errors = new Map();
  let serial = 0;
  const server = http.createServer(async (req,res) => {
    const fail = (code, status = 400) => { res.writeHead(status, {'content-type':'application/x-amz-json-1.0'}); res.end(JSON.stringify({__type: code})); };
    try {
      assert.match(req.headers.authorization ?? '', /^AWS4-HMAC-SHA256 Credential=test-key\//); assert.ok(req.headers['x-amz-date']);
      const data = []; for await (const chunk of req) data.push(chunk); const body = Buffer.concat(data).toString();
      const sha = x => createHash('sha256').update(x).digest('hex'), hmac = (k,x) => createHmac('sha256',k).update(x).digest();
      const auth = /^AWS4-HMAC-SHA256 Credential=test-key\/(\d{8})\/us-east-1\/(dynamodb|sqs|s3)\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(req.headers.authorization); assert.ok(auth);
      const names = auth[3].split(';'), canonical = names.map(n => `${n}:${req.headers[n]}\n`).join('');
      const request = [req.method,req.url,'',canonical,auth[3],sha(body)].join('\n'), scope = `${auth[1]}/us-east-1/${auth[2]}/aws4_request`;
      const key = hmac(hmac(hmac(hmac('AWS4test-secret',auth[1]),'us-east-1'),auth[2]),'aws4_request');
      assert.equal(auth[4],hmac(key,`AWS4-HMAC-SHA256\n${req.headers['x-amz-date']}\n${scope}\n${sha(request)}`).toString('hex'));
      if (req.method === 'HEAD' || req.method === 'PUT') { const name = decodeURIComponent(req.url.slice(1)); assert.ok(name); if (req.method === 'HEAD' && !buckets.has(name)) { res.writeHead(404).end(); return; } if (req.method === 'PUT') buckets.add(name); res.end(); return; }
      assert.equal(req.method, 'POST'); assert.equal(req.headers['content-type'], 'application/x-amz-json-1.0');
      const target = req.headers['x-amz-target']; assert.match(target ?? '', /^(DynamoDB_20120810|DynamoDBStreams_20120810|AmazonSQS)\.[A-Za-z]+$/);
      const [service, op] = target.split('.'), p = JSON.parse(body); requests.push(op); let out;
      if ((errors.get(op) ?? 0) > 0) { errors.set(op, errors.get(op) - 1); return fail('TemporaryError', 500); }
      if (op === 'GetShardIterator' && p.ShardIteratorType === 'AFTER_SEQUENCE_NUMBER') return fail('TrimmedDataAccessException');
      if (op === 'GetRecords' && errors.has('expire') && JSON.parse(p.ShardIterator).index >= errors.get('expire')) { errors.delete('expire'); return fail('ExpiredIteratorException'); }
      if (service === 'DynamoDB_20120810') {
        assert.ok(p.TableName); 
        if (op === 'PutItem' || op === 'GetItem' || op === 'UpdateItem') { const table = tables.get(p.TableName); assert.ok(table); table.items ??= new Map(); const id = (p.Item ?? p.Key).id.S; if (op === 'PutItem') { table.items.set(id,p.Item); out = {}; } else if (op === 'GetItem') out = {Item:table.items.get(id)}; else { table.items.get(id).status = p.ExpressionAttributeValues[':done']; out = {}; } }
        else if (op === 'DescribeTable') { if (!tables.has(p.TableName)) return fail('ResourceNotFoundException'); out = {Table: tables.get(p.TableName)}; }
        else { assert.ok(Array.isArray(p.KeySchema) && Array.isArray(p.AttributeDefinitions)); if (p.StreamSpecification) assert.equal(p.StreamSpecification.StreamEnabled, true); const table = {...p, TableStatus:'ACTIVE', TableArn:`arn:local:table/${p.TableName}`, ...(p.StreamSpecification ? {LatestStreamArn:'arn:local:stream'} : {}), BillingModeSummary:{BillingMode:p.BillingMode ?? 'PROVISIONED'}}; tables.set(p.TableName,table); out = {TableDescription:table}; }
      } else if (service === 'DynamoDBStreams_20120810') {
        const stream = streams.get(p.StreamArn) ?? [];
        if (op === 'DescribeStream') out = {StreamDescription:{Shards:stream.map(x => ({ShardId:x.id,...(x.parent ? {ParentShardId:x.parent} : {})}))}};
        if (op === 'GetShardIterator') out = {ShardIterator:JSON.stringify({arn:p.StreamArn,id:p.ShardId,index:p.ShardIteratorType === 'LATEST' ? (stream.find(x=>x.id===p.ShardId)?.records.length ?? 0) : 0})};
        if (op === 'GetRecords') { const it=JSON.parse(p.ShardIterator), shard=streams.get(it.arn).find(x=>x.id===it.id), records=shard.records.slice(it.index,it.index+p.Limit); it.index += records.length; out={Records:records,NextShardIterator:shard.closed && it.index >= shard.records.length ? undefined : JSON.stringify(it)}; }
      } else {
        if (op === 'GetQueueUrl') { if (!queues.has(p.QueueName)) return fail('QueueDoesNotExist'); out = {QueueUrl: queues.get(p.QueueName).url}; }
        if (op === 'CreateQueue') { assert.ok(p.QueueName && p.Attributes); if (p.Attributes.FifoQueue === 'true') assert.ok(p.QueueName.endsWith('.fifo')); assert.equal(p.Attributes.RedrivePolicy, undefined); const url = `http://127.0.0.1:${server.address().port}/queue/${p.QueueName}`; queues.set(p.QueueName,{url,messages:[],attrs:{VisibilityTimeout:'30',MessageRetentionPeriod:'345600',DelaySeconds:'0',MaximumMessageSize:'1048576',ReceiveMessageWaitTimeSeconds:'0', ...p.Attributes,QueueArn:`arn:local:sqs:${p.QueueName}`}}); out = {QueueUrl:url}; }
        if (op === 'SendMessage') { const q=[...queues.values()].find(q=>q.url===p.QueueUrl); assert.ok(q); const id=String(++serial); q.messages.push({MessageId:id,Body:p.MessageBody,ReceiptHandle:id,MD5OfBody:createHash('md5').update(p.MessageBody).digest('hex'),Attributes:{...(p.MessageGroupId ? {MessageGroupId:p.MessageGroupId} : {}),ApproximateReceiveCount:'0'},visible:0}); out={MessageId:id}; }
        if (op === 'ReceiveMessage') { const q=[...queues.values()].find(q=>q.url===p.QueueUrl); assert.ok(q); assert.ok(p.WaitTimeSeconds >= 1 && p.WaitTimeSeconds <= 20 && p.MaxNumberOfMessages <= 10); const now=Date.now(), selected=[]; for (const msg of [...q.messages]) { if (msg.visible > now || selected.length >= p.MaxNumberOfMessages) continue; const policy=q.attrs.RedrivePolicy && JSON.parse(q.attrs.RedrivePolicy); if (policy && Number(msg.Attributes.ApproximateReceiveCount) >= Number(policy.maxReceiveCount)) { const dead=[...queues.values()].find(x=>x.attrs.QueueArn===policy.deadLetterTargetArn); q.messages.splice(q.messages.indexOf(msg),1); dead.messages.push(msg); continue; } msg.Attributes.ApproximateReceiveCount=String(Number(msg.Attributes.ApproximateReceiveCount)+1); msg.visible=now+Number(q.attrs.VisibilityTimeout)*1000; selected.push(msg); } out={Messages:selected}; }
        if (op === 'DeleteMessage') { const q=[...queues.values()].find(q=>q.url===p.QueueUrl); const i=q.messages.findIndex(x=>x.ReceiptHandle===p.ReceiptHandle); if (i>=0) q.messages.splice(i,1); out={}; }
        if (op === 'GetQueueAttributes' || op === 'SetQueueAttributes') { const queue = [...queues.values()].find(q => q.url === p.QueueUrl); assert.ok(queue); if (op === 'GetQueueAttributes') { assert.deepEqual(p.AttributeNames,['All']); out = {Attributes:queue.attrs}; } else { assert.ok(p.Attributes.RedrivePolicy); Object.assign(queue.attrs,p.Attributes); out = {}; } }
      }
      res.writeHead(200, {'content-type':'application/x-amz-json-1.0'}).end(JSON.stringify(out));
    } catch (e) { res.writeHead(400).end(JSON.stringify({__type:'InvalidRequest'})); }
  });
  await new Promise(r => server.listen(0,'127.0.0.1',r)); return {server, url:`http://127.0.0.1:${server.address().port}`, requests, tables, queues, streams, errors};
}

