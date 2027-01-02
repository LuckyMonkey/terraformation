import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, createHmac } from 'node:crypto';
import http from 'node:http';
import { signedRequest } from '../runtime/websocket-gateway.mjs';
import { readAssembly } from '../src/assembly.mjs';
import { runLocal } from '../src/run.mjs';

async function call(url, op, input) {
  const body = JSON.stringify(input), stamp = new Date().toISOString().replace(/[:-]|\.\d{3}/g, ''), day = stamp.slice(0,8), host = new URL(url).host;
  const hash = x => createHash('sha256').update(x).digest('hex'), mac = (k,x) => createHmac('sha256',k).update(x).digest();
  const headers = { host, 'content-type':'application/x-amz-json-1.0', 'x-amz-date':stamp, 'x-amz-target':`AWSStepFunctions.${op}` }, names = Object.keys(headers).sort();
  const request = ['POST','/','',names.map(k=>`${k}:${headers[k]}\n`).join(''),names.join(';'),hash(body)].join('\n'), scope = `${day}/us-east-1/states/aws4_request`;
  const key = mac(mac(mac(mac('AWS4test-secret',day),'us-east-1'),'states'),'aws4_request');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=test-key/${scope}, SignedHeaders=${names.join(';')}, Signature=${mac(key,`AWS4-HMAC-SHA256\n${stamp}\n${scope}\n${hash(request)}`).toString('hex')}`;
  const response = await fetch(url,{method:'POST',headers,body}); return { status: response.status, body: await response.json() };
}

test('local machines invoke functions, isolate executions, and stop', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'tfm-machines-')); let running;
  try {
    await fs.cp('fixtures/local',dir,{recursive:true});
    const file=path.join(dir,'stack.json'), stack=JSON.parse(await fs.readFile(file));
    const task = {'Fn::GetAtt':['Function','Arn']};
    stack.Resources.Machine={Type:'AWS::StepFunctions::StateMachine',Properties:{StateMachineName:'example',Definition:{StartAt:'Choose',States:{Choose:{Type:'Choice',Choices:[{Variable:'$.wait',BooleanEquals:true,Next:'Wait'}],Default:'Task'},Wait:{Type:'Wait',Seconds:30,Next:'Task'},Task:{Type:'Task',Resource:task,Retry:[{ErrorEquals:['Transient'],IntervalSeconds:0,MaxAttempts:1}],Catch:[{ErrorEquals:['Error'],Next:'Caught'}],End:true},Caught:{Type:'Pass',Result:{caught:true},End:true}}}}};
    stack.Resources.Other={Type:'AWS::StepFunctions::StateMachine',Properties:{StateMachineName:'other',StateMachineType:'EXPRESS',Definition:{StartAt:'Done',States:{Done:{Type:'Pass',Result:{other:true},End:true}}}}};
    stack.Resources.Bad={Type:'AWS::StepFunctions::StateMachine',Properties:{Definition:{StartAt:'Map',States:{Map:{Type:'Map',End:true}}}}};
    Object.assign(stack.Resources.Function.Properties.Environment.Variables,{MACHINE:{Ref:'Machine'},NAME:{'Fn::GetAtt':['Machine','Name']},ARN:{'Fn::GetAtt':['Machine','Arn']}});
    await fs.writeFile(file,JSON.stringify(stack));
    await fs.appendFile(path.join(dir,'asset.local/index.cjs'),`\nlet attempts=0; exports.handler = async e => { if (e.rawPath) return {statusCode:200,body:JSON.stringify([process.env.MACHINE,process.env.ARN,process.env.NAME,process.env.AWS_ENDPOINT_URL_SFN])}; if (e.fail) throw Error('failed'); if (e.retry && attempts++ === 0) { const x=Error('again'); x.name='Transient'; throw x; } return e; };\n`);
    await fs.appendFile(path.join(dir,'asset.local/index.cjs'), `\nconst { createHash, createHmac } = require('node:crypto');\n${call.toString()}\nconst oldHandler = exports.handler; exports.handler = async e => { if (e.rawPath === '/start') { const r = await call(process.env.AWS_ENDPOINT_URL_SFN, 'StartSyncExecution', {stateMachineArn: process.env.MACHINE.replace(':example', ':other'), input: '{}'}); return {statusCode:200, body:JSON.stringify(r.body)}; } return oldHandler(e); };\n`);
    running=await runLocal(await readAssembly(dir));
    const values=await (await fetch(running.result.addresses.find(x=>x.resource==='local-api').address)).json();
    const fromFunction=await (await fetch(running.result.addresses.find(x=>x.resource==='local-api').address+'/start')).json(); assert.equal(fromFunction.output,'{\"other\":true}');
    assert.equal(values[0],values[1]); assert.equal(values[2],'example'); const url=values[3], arn=values[0];
    assert.ok(running.result.unavailable.some(x=>x.resource==='Local/Bad' && x.reason.includes('missing ItemProcessor or Iterator')));
    const start=async (name,input)=> (await call(url,'StartExecution',{stateMachineArn:arn,name,input:JSON.stringify(input)})).body;
    const a=await start('a',{wait:true}); assert.equal((await start('a',{wait:true})).executionArn,a.executionArn);
    assert.equal((await call(url,'StartExecution',{stateMachineArn:arn,name:'a',input:'{}'})).body.__type,'ExecutionAlreadyExists');
    const b=await start('b',{retry:true});
    const other=arn.replace(':example',':other'); const c=await call(url,'StartSyncExecution',{stateMachineArn:other,input:'{}'}); assert.equal(c.body.output,'{"other":true}');
    // Express executions, as on AWS: a name may be used again, and nothing can be asked about them afterwards.
    const twice=[]; for (let i=0;i<2;i++) twice.push((await call(url,'StartExecution',{stateMachineArn:other,name:'same',input:'{}'})).body.executionArn); assert.ok(twice[0].includes(':express:')); assert.notEqual(twice[0],twice[1]);
    for (const op of ['DescribeExecution','StopExecution','GetExecutionHistory']) assert.equal((await call(url,op,{executionArn:twice[0]})).body.__type,'StateMachineTypeNotSupported');
    assert.equal((await call(url,'ListExecutions',{stateMachineArn:other})).body.__type,'StateMachineTypeNotSupported');
    let result; for (let i=0;i<100;i++) { result=(await call(url,'DescribeExecution',{executionArn:b.executionArn})).body; if(result.status!=='RUNNING') break; await new Promise(r=>setTimeout(r,10)); }
    assert.equal(result.status,'SUCCEEDED'); assert.deepEqual(JSON.parse(result.output),{retry:true});
    const d=await start('d',{fail:true}); for (let i=0;i<100;i++) { result=(await call(url,'DescribeExecution',{executionArn:d.executionArn})).body; if(result.status!=='RUNNING') break; await new Promise(r=>setTimeout(r,10)); }
    assert.deepEqual(JSON.parse(result.output),{caught:true});
    assert.equal((await call(url,'StopExecution',{executionArn:a.executionArn})).status,200); assert.equal((await call(url,'DescribeExecution',{executionArn:a.executionArn})).body.status,'ABORTED');
    assert.equal((await call(url,'DescribeExecution',{executionArn:'missing'})).body.__type,'ExecutionDoesNotExist');
    assert.equal((await call(url,'StartExecution',{stateMachineArn:'missing'})).body.__type,'StateMachineDoesNotExist');
    assert.equal((await call(url,'ListExecutions',{stateMachineArn:arn})).body.executions.length,3);
    assert.ok((await call(url,'GetExecutionHistory',{executionArn:b.executionArn})).body.events.length);
  } finally { await running?.close(); await fs.rm(dir,{recursive:true,force:true}); }
});


test('corner shop shelf summary runs Map and Parallel with selectors and intrinsics', async () => {
  let running;
  try {
    running = await runLocal(await readAssembly('fixtures/corner-shop'), { values: {
      'corner-shop-DataStack/OrdersTable': 'orders',
      'corner-shop-DataStack/ConnectionsTable': 'connections',
      'corner-shop-DataStack/StockTable': 'stock'
    }, hooksDone: {
      'corner-shop-WorkflowStack/SeedCatalog': { CatalogVersion: '3' },
      'corner-shop-WorkflowStack/WarmCache': {}
    } });
    const url = running.result.addresses.find(x => x.resource === 'StepFunctions').address;
    const arn = 'arn:aws:states:eu-west-2:222222222222:stateMachine:corner-shop-shelf-summary';
    for (const [shelves, expected] of [
      [['bread', 'milk', 'tea'], [{ label: '0: bread', position: 1 }, { label: '1: milk', position: 2 }, { label: '2: tea', position: 3 }]],
      [[], []]
    ]) {
      const result = await call(url, 'StartSyncExecution', { stateMachineArn: arn, input: JSON.stringify({ shelves }) });
      assert.equal(result.status, 200);
      assert.equal(result.body.status, 'SUCCEEDED');
      assert.deepEqual(JSON.parse(result.body.output), { shelves: expected });
    }
  } finally { await running?.close(); }
});


test('DynamoDB tasks use the configured signed endpoint and Retry and Catch service errors', async () => {
  const requests = []; let failCount = 0, running;
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    assert.ok(signedRequest(req, body, { accessKeyId: 'test-key', secretAccessKey: 'test-secret', region: 'us-east-1' }, 'dynamodb'));
    const operation = req.headers['x-amz-target'].split('.')[1], input = JSON.parse(body);
    requests.push({ operation, input });
    res.setHeader('content-type', 'application/x-amz-json-1.0');
    if (operation === 'UpdateItem' && failCount++ < 1) { res.statusCode = 400; return res.end(JSON.stringify({ __type: 'com.amazonaws.dynamodb.v20120810#ConditionalCheckFailedException' })); }
    if (operation === 'DeleteItem') { res.statusCode = 400; return res.end(JSON.stringify({ __type: 'ResourceNotFoundException' })); }
    res.end(JSON.stringify(operation === 'GetItem' ? { Item: { pk: { S: 'x' } } } : {}));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-ddb-machine-'));
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    stack.Resources.Table = { Type: 'AWS::DynamoDB::Table', Properties: { TableName: 'local-table', AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }], KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }], BillingMode: 'PAY_PER_REQUEST' } };
    const task = (op, next) => ({ Type: 'Task', Resource: `arn:aws:states:::dynamodb:${op}`, Parameters: { TableName: { Ref: 'Table' }, Key: { pk: { S: 'x' } } }, ResultPath: null, Next: next });
    const states = { Put: task('putItem', 'Get'), Get: task('getItem', 'Update'), Update: task('updateItem', 'Delete'), Delete: task('deleteItem', 'Done'), Done: { Type: 'Succeed' }, Caught: { Type: 'Pass', End: true } };
    states.Put.Parameters = { TableName: { Ref: 'Table' }, Item: { pk: { S: 'x' } } };
    states.Update.Retry = [{ ErrorEquals: ['DynamoDB.ConditionalCheckFailedException'], IntervalSeconds: 0, MaxAttempts: 1 }];
    states.Delete.Catch = [{ ErrorEquals: ['DynamoDB.ResourceNotFoundException'], Next: 'Caught' }];
    stack.Resources.Machine = { Type: 'AWS::StepFunctions::StateMachine', Properties: { StateMachineName: 'ddb', StateMachineType: 'EXPRESS', Definition: { StartAt: 'Put', States: states } } };
    stack.Resources.BadTable = { Type: 'AWS::StepFunctions::StateMachine', Properties: { Definition: { StartAt: 'A', States: { A: { ...task('getItem', 'Done'), Parameters: { 'TableName.$': '$.table' } }, Done: { Type: 'Succeed' } } } } };
    await fs.writeFile(file, JSON.stringify(stack));
    running = await runLocal(await readAssembly(dir), { AWS_ENDPOINT_URL: `http://127.0.0.1:${server.address().port}`, values: { 'Local/Table': 'actual-table' } });
    assert.ok(running.result.unavailable.some(x => x.resource === 'Local/BadTable' && x.reason.includes('does not name a mapped table')));
    const url = running.result.addresses.find(x => x.resource === 'StepFunctions').address;
    const result = await call(url, 'StartSyncExecution', { stateMachineArn: 'arn:aws:states:us-east-1:111111111111:stateMachine:ddb', input: '{}' });
    assert.equal(result.body.status, 'SUCCEEDED');
    assert.equal(JSON.parse(result.body.output).Error, 'DynamoDB.ResourceNotFoundException');
    assert.deepEqual(requests.map(x => x.operation), ['PutItem', 'GetItem', 'UpdateItem', 'UpdateItem', 'DeleteItem']);
    assert.ok(requests.every(x => x.input.TableName === 'actual-table'));
    await running.close();
    running = await runLocal(await readAssembly('fixtures/corner-shop'), { AWS_ENDPOINT_URL: `http://127.0.0.1:${server.address().port}`, values: {
      'corner-shop-DataStack/OrdersTable': 'orders', 'corner-shop-DataStack/ConnectionsTable': 'connections', 'corner-shop-DataStack/StockTable': 'stock'
    }, hooksDone: { 'corner-shop-WorkflowStack/SeedCatalog': { CatalogVersion: '3' }, 'corner-shop-WorkflowStack/WarmCache': {} } });
    const cornerUrl = running.result.addresses.find(x => x.resource === 'StepFunctions').address;
    const start = await call(cornerUrl, 'StartExecution', { stateMachineArn: 'arn:aws:states:eu-west-2:222222222222:stateMachine:corner-shop-WorkflowStack-NightlyReport-7186caa9d13d', input: JSON.stringify({ shelves: [], night: 'monday' }) });
    let execution;
    for (let i = 0; i < 100; i++) { execution = (await call(cornerUrl, 'DescribeExecution', { executionArn: start.body.executionArn })).body; if (execution.status !== 'RUNNING') break; await new Promise(r => setTimeout(r, 10)); }
    assert.equal(execution.status, 'SUCCEEDED', JSON.stringify(execution));
    assert.deepEqual(requests.at(-1), { operation: 'PutItem', input: { TableName: 'orders', Item: { pk: { S: 'report' }, sk: { S: 'night-monday' } } } });
  } finally { await running?.close(); await new Promise(resolve => server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

test('SQS tasks use mapped queue URLs, preserve responses and handle service errors', async () => {
  const requests = []; let running, failures = 0;
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    assert.ok(signedRequest(req, body, { accessKeyId: 'test-key', secretAccessKey: 'test-secret', region: 'us-east-1' }, 'sqs'));
    assert.equal(req.headers['x-amz-target'], 'AmazonSQS.SendMessage');
    const input = JSON.parse(body); requests.push(input);
    res.setHeader('content-type', 'application/x-amz-json-1.0');
    if (input.MessageBody === 'retry' && failures++ === 0) { res.statusCode = 400; return res.end(JSON.stringify({ __type: 'ThrottlingException' })); }
    if (input.MessageBody === 'fail') { res.statusCode = 400; return res.end(JSON.stringify({ __type: 'QueueDoesNotExist' })); }
    res.end(JSON.stringify({ MessageId: 'message-id', MD5OfMessageBody: 'digest' }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-sqs-machine-'));
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    stack.Resources.Queue = { Type: 'AWS::SQS::Queue', Properties: { QueueName: 'work' } };
    const send = { Type: 'Task', Resource: 'arn:aws:states:::sqs:sendMessage', Parameters: { QueueUrl: { Ref: 'Queue' }, 'MessageBody.$': '$.body', MessageGroupId: 'group', MessageAttributes: { kind: { DataType: 'String', StringValue: 'order' } } }, Retry: [{ ErrorEquals: ['SQS.ThrottlingException'], IntervalSeconds: 0, MaxAttempts: 1 }], Catch: [{ ErrorEquals: ['SQS.QueueDoesNotExist'], Next: 'Caught' }], ResultSelector: { 'id.$': '$.MessageId', 'digest.$': '$.MD5OfMessageBody' }, ResultPath: '$.sent', End: true };
    stack.Resources.Machine = { Type: 'AWS::StepFunctions::StateMachine', Properties: { StateMachineName: 'sqs', StateMachineType: 'EXPRESS', Definition: { StartAt: 'Send', States: { Send: send, Caught: { Type: 'Pass', End: true } } } } };
    stack.Resources.Dynamic = { Type: 'AWS::StepFunctions::StateMachine', Properties: { Definition: { StartAt: 'Send', States: { Send: { ...send, Parameters: { 'QueueUrl.$': '$.url', MessageBody: 'x' }, Catch: undefined } } } } };
    stack.Resources.Unknown = { Type: 'AWS::StepFunctions::StateMachine', Properties: { Definition: { StartAt: 'Send', States: { Send: { ...send, Parameters: { QueueUrl: 'https://example.invalid/unknown', MessageBody: 'x' }, Catch: undefined } } } } };
    stack.Resources.Topic = { Type: 'AWS::StepFunctions::StateMachine', Properties: { Definition: { StartAt: 'Publish', States: { Publish: { Type: 'Task', Resource: 'arn:aws:states:::sns:publish', End: true } } } } };
    await fs.writeFile(file, JSON.stringify(stack));
    running = await runLocal(await readAssembly(dir), { AWS_ENDPOINT_URL: `http://127.0.0.1:${server.address().port}`, values: { 'Local/Queue': 'http://localhost/actual-queue' } });
    for (const id of ['Dynamic', 'Unknown']) assert.ok(running.result.unavailable.some(x => x.resource === `Local/${id}` && x.reason.includes('does not name a mapped queue')));
    assert.ok(running.result.unavailable.some(x => x.resource === 'Local/Topic' && x.reason.includes('does not name a known static topic')));
    const url = running.result.addresses.find(x => x.resource === 'StepFunctions').address;
    const execute = async body => (await call(url, 'StartSyncExecution', { stateMachineArn: 'arn:aws:states:us-east-1:111111111111:stateMachine:sqs', input: JSON.stringify({ body }) })).body;
    const result = await execute('retry');
    assert.equal(result.status, 'SUCCEEDED');
    assert.deepEqual(JSON.parse(result.output), { body: 'retry', sent: { id: 'message-id', digest: 'digest' } });
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[0], { QueueUrl: 'http://localhost/actual-queue', MessageBody: 'retry', MessageGroupId: 'group', MessageAttributes: { kind: { DataType: 'String', StringValue: 'order' } } });
    const caught = await execute('fail');
    assert.equal(JSON.parse(caught.output).Error, 'SQS.QueueDoesNotExist');
    assert.equal((await execute({ order: 7 })).status, 'SUCCEEDED');
    assert.equal(requests.at(-1).MessageBody, '{"order":7}');
  } finally { await running?.close(); await new Promise(resolve => server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

test('SQS task sends to the URL returned by local queue provisioning', async () => {
  const { standin } = await import('./standin.mjs');
  const fake = await standin(), dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-sqs-provision-')); let running;
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    stack.Resources.Queue = { Type: 'AWS::SQS::Queue', Properties: { QueueName: 'machine-work' } };
    stack.Resources.Machine = { Type: 'AWS::StepFunctions::StateMachine', Properties: { StateMachineName: 'provisioned-sqs', StateMachineType: 'EXPRESS', Definition: { StartAt: 'Send', States: { Send: { Type: 'Task', Resource: 'arn:aws:states:::sqs:sendMessage', Parameters: { QueueUrl: { Ref: 'Queue' }, MessageBody: 'hello' }, End: true } } } } };
    await fs.writeFile(file, JSON.stringify(stack));
    running = await runLocal(await readAssembly(dir), { provision: true, AWS_ENDPOINT_URL: fake.url });
    const url = running.result.addresses.find(x => x.resource === 'StepFunctions').address;
    const result = await call(url, 'StartSyncExecution', { stateMachineArn: 'arn:aws:states:us-east-1:111111111111:stateMachine:provisioned-sqs', input: '{}' });
    assert.equal(result.body.status, 'SUCCEEDED');
    assert.equal(JSON.parse(result.body.output).MessageId, '1');
    assert.equal(fake.queues.get('machine-work').messages[0].Body, 'hello');
  } finally { await running?.close(); await new Promise(resolve => fake.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

test('SNS publish uses known topics, sends JSON message data, and handles service responses and errors', async () => {
  const requests = []; let failures = 0, running;
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    assert.ok(signedRequest(req, body, { accessKeyId: 'test-key', secretAccessKey: 'test-secret', region: 'us-east-1' }, 'sns'));
    const input = Object.fromEntries(new URLSearchParams(body.toString())); requests.push(input);
    if (input.Message === 'retry' && failures++ === 0) { res.statusCode = 400; return res.end('<ErrorResponse><Error><Code>Throttled</Code></Error></ErrorResponse>'); }
    if (input.Message === 'fail') { res.statusCode = 400; return res.end('<ErrorResponse><Error><Code>NotFound</Code></Error></ErrorResponse>'); }
    res.end('<PublishResponse><PublishResult><MessageId>id&amp;1</MessageId><SequenceNumber>42</SequenceNumber></PublishResult></PublishResponse>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-sns-machine-'));
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    stack.Resources.Topic = { Type: 'AWS::SNS::Topic', Properties: { TopicName: 'events' } };
    const publish = { Type: 'Task', Resource: 'arn:aws:states:::sns:publish', Parameters: { TopicArn: { Ref: 'Topic' }, 'Message.$': '$.message', Subject: 'orders', MessageAttributes: { kind: { DataType: 'String', StringValue: 'order' } } }, Retry: [{ ErrorEquals: ['SNS.Throttled'], IntervalSeconds: 0, MaxAttempts: 1 }], Catch: [{ ErrorEquals: ['SNS.NotFound'], Next: 'Caught' }], ResultSelector: { 'id.$': '$.MessageId', 'sequence.$': '$.SequenceNumber' }, ResultPath: '$.published', End: true };
    const machine = state => ({ Type: 'AWS::StepFunctions::StateMachine', Properties: { StateMachineName: 'sns', StateMachineType: 'EXPRESS', Definition: { StartAt: 'Publish', States: { Publish: state, Caught: { Type: 'Pass', End: true } } } } });
    stack.Resources.Machine = machine(publish);
    stack.Resources.Dynamic = machine({ ...publish, Parameters: { 'TopicArn.$': '$.topic', Message: 'x' } });
    stack.Resources.Unknown = machine({ ...publish, Parameters: { TopicArn: 'arn:aws:sns:us-east-1:111111111111:unknown', Message: 'x' } });
    await fs.writeFile(file, JSON.stringify(stack));
    running = await runLocal(await readAssembly(dir), { AWS_ENDPOINT_URL: `http://127.0.0.1:${server.address().port}`, values: { 'Local/Topic': 'arn:aws:sns:us-east-1:000000000000:actual' } });
    for (const id of ['Dynamic', 'Unknown']) assert.ok(running.result.unavailable.some(x => x.resource === `Local/${id}` && x.reason.includes('does not name a known static topic')));
    const url = running.result.addresses.find(x => x.resource === 'StepFunctions').address;
    const execute = async message => (await call(url, 'StartSyncExecution', { stateMachineArn: 'arn:aws:states:us-east-1:111111111111:stateMachine:sns', input: JSON.stringify({ message }) })).body;
    const result = await execute('retry');
    assert.equal(result.status, 'SUCCEEDED');
    assert.deepEqual(JSON.parse(result.output), { message: 'retry', published: { id: 'id&1', sequence: '42' } });
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[0], { Action: 'Publish', Version: '2010-03-31', TopicArn: 'arn:aws:sns:us-east-1:000000000000:actual', Message: 'retry', Subject: 'orders', 'MessageAttributes.entry.1.Name': 'kind', 'MessageAttributes.entry.1.Value.DataType': 'String', 'MessageAttributes.entry.1.Value.StringValue': 'order' });
    assert.equal(JSON.parse((await execute('fail')).output).Error, 'SNS.NotFound');
    assert.equal((await execute({ order: 7 })).status, 'SUCCEEDED');
    assert.equal(requests.at(-1).Message, '{"order":7}');
  } finally { await running?.close(); await new Promise(resolve => server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

test('SNS task publishes to the ARN returned by local topic provisioning', async () => {
  const { standin } = await import('./standin.mjs');
  const fake = await standin(), dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-sns-provision-')); let running;
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    stack.Resources.Topic = { Type: 'AWS::SNS::Topic', Properties: { TopicName: 'machine-events' } };
    stack.Resources.Queue = { Type: 'AWS::SQS::Queue', Properties: { QueueName: 'machine-subscriber' } };
    stack.Resources.Sub = { Type: 'AWS::SNS::Subscription', Properties: { TopicArn: { Ref: 'Topic' }, Protocol: 'sqs', Endpoint: { 'Fn::GetAtt': ['Queue', 'Arn'] }, RawMessageDelivery: true } };
    stack.Resources.Machine = { Type: 'AWS::StepFunctions::StateMachine', Properties: { StateMachineName: 'provisioned-sns', StateMachineType: 'EXPRESS', Definition: { StartAt: 'Publish', States: { Publish: { Type: 'Task', Resource: 'arn:aws:states:::sns:publish', Parameters: { TopicArn: { Ref: 'Topic' }, Message: { hello: 'world' } }, End: true } } } } };
    await fs.writeFile(file, JSON.stringify(stack));
    running = await runLocal(await readAssembly(dir), { provision: true, AWS_ENDPOINT_URL: fake.url });
    const url = running.result.addresses.find(x => x.resource === 'StepFunctions').address;
    const result = await call(url, 'StartSyncExecution', { stateMachineArn: 'arn:aws:states:us-east-1:111111111111:stateMachine:provisioned-sns', input: '{}' });
    assert.equal(result.body.status, 'SUCCEEDED');
    assert.equal(JSON.parse(result.body.output).MessageId, 'published');
    assert.equal(fake.queues.get('machine-subscriber').messages[0].Body, '{"hello":"world"}');
  } finally { await running?.close(); await new Promise(resolve => fake.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});
