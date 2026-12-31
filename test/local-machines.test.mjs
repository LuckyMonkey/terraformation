import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, createHmac } from 'node:crypto';
import { readAssembly } from '../src/assembly.mjs';
import { runLocal } from '../src/run.mjs';
import { startMachines } from '../src/local-machines.mjs';

async function call(url, op, input) {
  const body = JSON.stringify(input), stamp = new Date().toISOString().replace(/[:-]|\.\d{3}/g, ''), day = stamp.slice(0,8), host = new URL(url).host;
  const hash = x => createHash('sha256').update(x).digest('hex'), mac = (k,x) => createHmac('sha256',k).update(x).digest();
  const headers = { host, 'content-type':'application/x-amz-json-1.0', 'x-amz-date':stamp, 'x-amz-target':`AWSStepFunctions.${op}` }, names = Object.keys(headers).sort();
  const request = ['POST','/','',names.map(k=>`${k}:${headers[k]}\n`).join(''),names.join(';'),hash(body)].join('\n'), scope = `${day}/us-east-1/states/aws4_request`;
  const key = mac(mac(mac(mac('AWS4test-secret',day),'us-east-1'),'states'),'aws4_request');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=test-key/${scope}, SignedHeaders=${names.join(';')}, Signature=${mac(key,`AWS4-HMAC-SHA256\n${stamp}\n${scope}\n${hash(request)}`).toString('hex')}`;
  const response = await fetch(url,{method:'POST',headers,body}); return { status: response.status, body: await response.json() };
}

test('machine lookup uses the current definition while an execution retains its own', async () => {
  const arn = 'arn:aws:states:us-east-1:123456789012:stateMachine:lookup';
  const definition = value => ({ arn, type: 'STANDARD', tasks: { Task: value }, definition: { StartAt: 'Task', States: { Task: { Type: 'Task', Resource: value, End: true } } } });
  let current = [definition('old')], release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  const runner = await startMachines(() => current, async name => { if (name === 'old') { entered(); await blocked; } return name; });
  try {
    const first = (await call(runner.url, 'StartExecution', { stateMachineArn: arn, name: 'first' })).body;
    await started;
    current = [definition('new')];
    const second = (await call(runner.url, 'StartExecution', { stateMachineArn: arn, name: 'second' })).body;
    release();
    const result = async executionArn => {
      for (let i = 0; i < 100; i++) {
        const value = (await call(runner.url, 'DescribeExecution', { executionArn })).body;
        if (value.status !== 'RUNNING') return value;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw Error('execution did not finish');
    };
    assert.equal(JSON.parse((await result(first.executionArn)).output), 'old');
    assert.equal(JSON.parse((await result(second.executionArn)).output), 'new');
    current = [];
    assert.equal((await call(runner.url, 'DescribeExecution', { executionArn: first.executionArn })).body.status, 'SUCCEEDED');
  } finally {
    release(); runner.stop(); await new Promise(resolve => runner.server.close(resolve));
  }
});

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
    assert.ok(running.result.unavailable.some(x=>x.resource==='Local/Bad' && x.reason.includes('Map state')));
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
