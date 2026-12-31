import test from 'node:test';
import assert from 'node:assert/strict';
import { standin } from './standin.mjs';
import { localAws } from '../src/local-aws.mjs';
import { startTriggers } from '../src/triggers.mjs';
import { runLocal } from '../src/run.mjs';
import { readAssembly } from '../src/assembly.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const pause = ms => new Promise(r=>setTimeout(r,ms));
async function until(fn, timeout=5000) { const end=Date.now()+timeout; while (!fn()) { if (Date.now()>end) throw Error('condition timed out'); await pause(25); } }
async function setup(name='work', attrs={}) { const fake=await standin(), config={AWS_ENDPOINT_URL:fake.url}, client=localAws(config); const {QueueUrl:url}=await client.call('sqs','CreateQueue',{QueueName:name,Attributes:attrs}); return {fake,config,client,url,arn:fake.queues.get(name).attrs.QueueArn}; }
async function finish(fake, stop) { await stop?.(); await new Promise(r=>fake.server.close(r)); }

test('SQS partial failures preserve FIFO group ordering and redrive', async () => {
  const {fake,config,client,url,arn}=await setup('work.fifo',{FifoQueue:'true',VisibilityTimeout:'1'}); let stop;
  try {
    const dead=(await client.call('sqs','CreateQueue',{QueueName:'dead.fifo',Attributes:{FifoQueue:'true'}})).QueueUrl;
    await client.call('sqs','SetQueueAttributes',{QueueUrl:url,Attributes:{RedrivePolicy:JSON.stringify({deadLetterTargetArn:fake.queues.get('dead.fifo').attrs.QueueArn,maxReceiveCount:1})}});
    for (const body of ['bad','later','other']) await client.call('sqs','SendMessage',{QueueUrl:url,MessageBody:body,MessageGroupId:body==='other'?'b':'a'});
    let seen; stop=startTriggers([{name:'test',kind:'sqs',url,arn,region:'us-east-1',batchSize:3,function:'f',partial:true}],config,async (_name,event)=>{ seen=event.Records; return {batchItemFailures:[{itemIdentifier:seen[0].messageId}]}; });
    await until(()=>fake.queues.get('dead.fifo').messages.length>=2);
    assert.deepEqual(seen.map(x=>x.body),['bad','later','other']); assert.equal(seen[0].eventSource,'aws:sqs'); assert.equal(fake.queues.get('dead.fifo').messages.length,2); assert.ok(dead);
  } finally { await finish(fake,stop); }
});

test('stream retries in order, drops at limit, discovers shards and recovers errors', async () => {
  const fake=await standin(), config={AWS_ENDPOINT_URL:fake.url}, arn='arn:aws:dynamodb:us-east-1:123:table/t/stream/x'; let stop;
  try {
    fake.streams.set(arn,[{id:'one',records:[{eventID:'1',dynamodb:{NewImage:{id:{S:'a'}}}},{eventID:'2'}],closed:true},{id:'two',parent:'one',records:[{eventID:'3'}]}]); fake.errors.set('DescribeStream',2);
    const calls=[]; stop=startTriggers([{name:'stream',kind:'stream',arn,start:'TRIM_HORIZON',batchSize:1,retries:1,function:'f'}],config,async (_name,e)=>{ calls.push(e.Records[0].eventID); if (e.Records[0].eventID==='1') throw Error('failure'); });
    await until(()=>calls.includes('3')); assert.deepEqual(calls,['1','1','2','3']);
  } finally { await finish(fake,stop); }
});

test('a failure list naming an unknown message keeps the whole batch', async () => {
  const {fake,config,client,url,arn}=await setup('odd',{VisibilityTimeout:'1'}); let stop;
  try {
    for (const body of ['a','b']) await client.call('sqs','SendMessage',{QueueUrl:url,MessageBody:body});
    const answers=[[{itemIdentifier:'nobody'}],[{itemIdentifier:''}],[{}],[]]; let calls=0; const left=[];
    stop=startTriggers([{name:'odd',kind:'sqs',url,arn,region:'us-east-1',batchSize:2,function:'f',partial:true}],config,async()=>{ left.push(fake.queues.get('odd').messages.length); return {batchItemFailures:answers[Math.min(calls++,3)]}; });
    await until(()=>fake.queues.get('odd').messages.length===0,9000); assert.deepEqual(left.slice(0,4),[2,2,2,2]);
  } finally { await finish(fake,stop); }
});

test('a message received while stopping goes back to the queue at once', async () => {
  const {fake,config,client,url,arn}=await setup(); let stop, release, calls=0;
  try {
    fake.errors.set('hold',new Promise(r=>release=r));
    stop=startTriggers([{name:'late',kind:'sqs',url,arn,region:'us-east-1',batchSize:1,function:'f'}],config,async()=>{ calls++; });
    await until(()=>fake.requests.includes('ReceiveMessage')); const closing=stop(); await client.call('sqs','SendMessage',{QueueUrl:url,MessageBody:'late'}); release(); await closing; stop=null;
    const [msg]=fake.queues.get('work').messages; assert.equal(calls,0); assert.equal(msg.Attributes.ApproximateReceiveCount,'1'); assert.ok(msg.visible<=Date.now());
  } finally { release?.(); await finish(fake,stop); }
});

test('a stream goes on from its oldest record when its place was trimmed', async () => {
  const fake=await standin(), config={AWS_ENDPOINT_URL:fake.url}, arn='arn:aws:dynamodb:us-east-1:123:table/t/stream/y'; let stop;
  try {
    fake.streams.set(arn,[{id:'one',records:[1,2].map(n=>({eventID:String(n),dynamodb:{SequenceNumber:String(n)}}))}]); fake.errors.set('expire',2);
    const calls=[]; stop=startTriggers([{name:'trim',kind:'stream',arn,start:'TRIM_HORIZON',batchSize:10,retries:0,function:'f'}],config,async(_n,e)=>{ calls.push(...e.Records.map(r=>r.eventID)); });
    await until(()=>fake.requests.filter(x=>x==='GetShardIterator').length>=3); await until(()=>calls.length>=4); assert.deepEqual(calls.slice(0,4),['1','2','1','2']);
  } finally { await finish(fake,stop); }
});

test('stop waits for an active batch and takes no new batch', async () => {
  const {fake,config,client,url,arn}=await setup(); let stop;
  try { await client.call('sqs','SendMessage',{QueueUrl:url,MessageBody:'one'}); let release, entered=false; const gate=new Promise(r=>release=r);
    stop=startTriggers([{name:'test',kind:'sqs',url,arn,region:'us-east-1',batchSize:1,function:'f'}],config,async()=>{ entered=true; await gate; }); await until(()=>entered);
    let done=false; const closing=stop().then(()=>{done=true;}); await pause(50); assert.equal(done,false); release(); await closing; stop=null; assert.equal(fake.queues.get('work').messages.length,0);
  } finally { await finish(fake,stop); }
});

test('orders example runs through API and queue; invalid filters do not start', async () => {
  const fake=await standin(); let running;
  try { const assembly=await readAssembly('examples/orders'); assembly.stacks[0].template.Resources.Filtered=structuredClone(assembly.stacks[0].template.Resources.Mapping); assembly.stacks[0].template.Resources.Filtered.Properties.FilterCriteria={Filters:[{Pattern:'{}'}]};
    running=await runLocal(assembly,{provision:true,AWS_ENDPOINT_URL:fake.url}); assert.ok(running.result.unavailable.some(x=>x.resource.endsWith('/Filtered') && /invalid filter/.test(x.reason)));
    const api=running.result.addresses[0].address; const created=await fetch(api+'/orders',{method:'POST',headers:{'content-type':'application/json'},body:'{"item":"book"}'}); assert.equal(created.status,201); const {id}=await created.json(); let order;
    // Fetch asynchronously while the worker processes the queue.
    for (let i=0;i<100;i++) { order=await (await fetch(`${api}/orders/${id}`)).json(); if (order.status==='done') break; await pause(50); }
    assert.equal(order.status,'done'); assert.equal(order.order.item,'book');
  } finally { await running?.close(); await new Promise(r=>fake.server.close(r)); }
});


test('SIGTERM drains a running function before exiting', async () => {
  const fake=await standin(), dir=await fs.mkdtemp(path.join(os.tmpdir(),'orders-signal-')); let child;
  try {
    await fs.cp('examples/orders',dir,{recursive:true});
    const file=path.join(dir,'asset.orders/index.cjs'); let code=await fs.readFile(file,'utf8');
    code=code.replace('exports.process = async event => {', "exports.process = async event => { console.log('processing'); await new Promise(r=>setTimeout(r,500));"); await fs.writeFile(file,code);
    const config=path.join(dir,'config.json'); await fs.writeFile(config,JSON.stringify({provision:true,AWS_ENDPOINT_URL:fake.url}));
    child=spawn(process.execPath,['src/cli.mjs','run',dir,'--config',config,'--json'],{stdio:['ignore','pipe','pipe']}); let stdout='', stderr=''; child.stdout.on('data',d=>stdout+=d); child.stderr.on('data',d=>stderr+=d);
    const exit=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));
    await until(()=>stdout.includes('\n')); const result=JSON.parse(stdout.trim().split('\n')[0]);
    const response=await fetch(result.addresses[0].address+'/orders',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}); const {id}=await response.json();
    await until(()=>stderr.includes('processing')); child.kill('SIGTERM'); const ended=await exit; assert.equal(ended.code,0); child=null;
    assert.equal(fake.tables.get('orders').items.get(id).status.S,'done'); assert.equal(fake.queues.get('orders').messages.length,0);
  } finally { child?.kill('SIGKILL'); await new Promise(r=>fake.server.close(r)); await fs.rm(dir,{recursive:true,force:true}); }
});

test('filters select queue records, discard the others, also those that are not JSON', async () => {
  const {fake,config,client,url,arn}=await setup('filtered',{VisibilityTimeout:'30'}); let stop;
  try {
    for (const body of ['{"kind":"a"}','{"kind":"b"}','{"kind":"no"}','broken']) await client.call('sqs','SendMessage',{QueueUrl:url,MessageBody:body});
    const {compilePattern}=await import('../src/event-pattern.mjs'); const filters=['a','b'].map(x=>({bodyObject:true,matches:compilePattern({body:{kind:[x]}})})); let seen=[];
    stop=startTriggers([{name:'filter',kind:'sqs',url,arn,region:'us-east-1',batchSize:4,function:'f',filters}],config,async(_n,e)=>{seen.push(...e.Records.map(r=>r.body));});
    await until(()=>fake.queues.get('filtered').messages.length===0); assert.deepEqual(seen,['{"kind":"a"}','{"kind":"b"}']);
  } finally { await finish(fake,stop); }
});

test('stream filters skip records and advance without empty invocations', async () => {
 const fake=await standin(), config={AWS_ENDPOINT_URL:fake.url}, arn='arn:aws:dynamodb:us-east-1:123:table/t/stream/filter'; let stop;
 try { fake.streams.set(arn,[{id:'one',records:[1,2,3].map(n=>({eventID:String(n),dynamodb:{SequenceNumber:String(n)}}))}]); const {compilePattern}=await import('../src/event-pattern.mjs'); const calls=[];
 stop=startTriggers([{name:'filter',kind:'stream',arn,start:'TRIM_HORIZON',batchSize:1,retries:0,function:'f',filters:[{matches:compilePattern({eventID:['2']})}]}],config,async(_n,e)=>calls.push(e.Records.map(r=>r.eventID)));
 await until(()=>fake.requests.filter(x=>x==='GetRecords').length>=4); const places=await stop(); stop=null; assert.deepEqual(calls,[['2']]); assert.equal(places.get(`filter ${arn}`).get('one').sequence,'3');
 } finally { await finish(fake,stop); }
});

test('valid FilterCriteria is compiled and starts the provisioned mapping', async () => {
 const fake=await standin(); let run;
 try { const assembly=await readAssembly('examples/orders'); assembly.stacks[0].template.Resources.Mapping.Properties.FilterCriteria={Filters:[{Pattern:JSON.stringify({body:['never']})},{Pattern:JSON.stringify({body:['also never']})}]};
 run=await runLocal(assembly,{provision:true,AWS_ENDPOINT_URL:fake.url}); assert.equal(run.result.unavailable.some(x=>x.resource.endsWith('/Mapping')),false);
 const client=localAws({AWS_ENDPOINT_URL:fake.url}), url=[...fake.queues.values()][0].url; await client.call('sqs','SendMessage',{QueueUrl:url,MessageBody:'discard'}); await until(()=>fake.requests.includes('DeleteMessage')); assert.equal(fake.queues.get('orders').messages.length,0);
 } finally { await run?.close(); await new Promise(r=>fake.server.close(r)); }
});

test('a filtered-out queue message is deleted even when a matching invocation fails', async () => {
 const {fake,config,client,url,arn}=await setup('failure-filter',{VisibilityTimeout:'30'}); let stop;
 try { for(const body of ['keep','discard']) await client.call('sqs','SendMessage',{QueueUrl:url,MessageBody:body}); const {compilePattern}=await import('../src/event-pattern.mjs');
 stop=startTriggers([{name:'filter',kind:'sqs',url,arn,region:'us-east-1',batchSize:2,function:'f',filters:[{matches:compilePattern({body:['keep']})}]}],config,async()=>{throw Error('fail');});
 await until(()=>fake.queues.get('failure-filter').messages.length===1); assert.equal(fake.queues.get('failure-filter').messages[0].Body,'keep');
 } finally { await finish(fake,stop); }
});
