import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readAssembly } from '../src/assembly.mjs';
import { runLocal } from '../src/run.mjs';
import { localAws } from '../src/local-aws.mjs';
import { spawn } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';

import { standin } from './standin.mjs';

test('provisions resources, preserves returned references and checks existing shapes', async () => {
  const fake = await standin(), dir = await fs.mkdtemp(path.join(os.tmpdir(),'tfm-provision-')); let running;
  const oldHome = process.env.HOME, oldKey = process.env.AWS_ACCESS_KEY_ID, oldSecret = process.env.AWS_SECRET_ACCESS_KEY;
  await fs.mkdir(path.join(dir, '.aws')); await fs.writeFile(path.join(dir, '.aws', 'credentials'), '[default]\naws_access_key_id=file-decoy\naws_secret_access_key=file-secret\n');
  process.env.HOME = dir; process.env.AWS_ACCESS_KEY_ID = 'env-decoy'; process.env.AWS_SECRET_ACCESS_KEY = 'env-secret';
  try {
    await fs.cp('fixtures/local', dir, {recursive:true}); const file = path.join(dir,'stack.json'), stack = JSON.parse(await fs.readFile(file));
    stack.Resources.Table = {Type:'AWS::DynamoDB::Table',Properties:{TableName:'test-table',BillingMode:'PAY_PER_REQUEST',AttributeDefinitions:[{AttributeName:'id',AttributeType:'S'}],KeySchema:[{AttributeName:'id',KeyType:'HASH'}],StreamSpecification:{StreamViewType:'NEW_IMAGE'}}};
    stack.Resources.Queue = {Type:'AWS::SQS::Queue',Properties:{QueueName:'work.fifo',FifoQueue:true,RedrivePolicy:{deadLetterTargetArn:{'Fn::GetAtt':['Later','Arn']},maxReceiveCount:3}}};
    stack.Resources.Later = {Type:'AWS::SQS::Queue',Properties:{QueueName:'dead.fifo',FifoQueue:true}};
    stack.Resources.Everywhere = {Type:'AWS::DynamoDB::GlobalTable',Properties:{TableName:'global-table',AttributeDefinitions:[{AttributeName:'id',AttributeType:'S'}],KeySchema:[{AttributeName:'id',KeyType:'HASH'}],GlobalSecondaryIndexes:[{IndexName:'by',KeySchema:[{AttributeName:'id',KeyType:'HASH'}],Projection:{ProjectionType:'ALL'},WriteProvisionedThroughputSettings:{}}],WriteProvisionedThroughputSettings:{},Replicas:[{Region:'us-east-1'},{Region:'eu-west-2'}]}};
    stack.Resources.Bucket = {Type:'AWS::S3::Bucket',Properties:{BucketName:'test-bucket'}};
    Object.assign(stack.Resources.Function.Properties.Environment.Variables,{TABLE:{Ref:'Table'},STREAM:{'Fn::GetAtt':['Table','StreamArn']},QUEUE:{Ref:'Queue'},QUEUE_ARN:{'Fn::GetAtt':['Queue','Arn']},BUCKET:{Ref:'Bucket'}});
    await fs.writeFile(file,JSON.stringify(stack)); await fs.appendFile(path.join(dir,'asset.local/index.cjs'), "\nexports.handler = () => ({statusCode:200,body:JSON.stringify(['TABLE','STREAM','QUEUE','QUEUE_ARN','BUCKET'].map(k=>process.env[k]))});\n");
    const assembly = await readAssembly(dir), config = {provision:true,AWS_ENDPOINT_URL:fake.url};
    running = await runLocal(assembly,config); assert.equal(running.result.provision.created.length,5); assert.equal(running.result.unavailable.filter(x => x.resource.endsWith('/Everywhere')).length, 2);
    const response = await (await fetch(running.result.addresses.find(a=>a.resource === 'local-api').address+'/')).json();
    assert.deepEqual(response,['test-table','arn:local:stream',`${fake.url}/queue/work.fifo`,'arn:local:sqs:work.fifo','test-bucket']);
    assert.ok(fake.requests.lastIndexOf('CreateQueue') < fake.requests.indexOf('SetQueueAttributes'));
    await running.close(); running = await runLocal(assembly,config); assert.equal(running.result.provision.existing.length,5); await running.close(); running = null;
    assembly.stacks[0].template.Resources.Table.Properties.KeySchema[0].AttributeName = 'other'; await assert.rejects(runLocal(assembly,config), /Table: existing resource has different configuration/);
  } finally { for (const [key,value] of Object.entries({HOME:oldHome,AWS_ACCESS_KEY_ID:oldKey,AWS_SECRET_ACCESS_KEY:oldSecret})) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } await running?.close(); await new Promise(r=>fake.server.close(r)); await fs.rm(dir,{recursive:true,force:true}); }
});

test('client refuses redirects and AWS hosts, and signs with fixed credentials', async () => {
  const server = http.createServer((req,res) => { assert.match(req.headers.authorization,/Credential=test-key\//); res.writeHead(302,{location:'http://127.0.0.1:1/'}).end(); }); await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const previous = process.env.AWS_ACCESS_KEY_ID; process.env.AWS_ACCESS_KEY_ID = 'decoy-secret';
  try { const client = localAws({AWS_ENDPOINT_URL:`http://127.0.0.1:${server.address().port}`}); await assert.rejects(client.call('sqs','GetQueueUrl',{QueueName:'private-input'}), e=>/sqs GetQueueUrl: RequestFailed/.test(e.message) && !e.message.includes('private-input')); assert.throws(()=>localAws({AWS_ENDPOINT_URL:'https://sqs.amazonaws.com',allowedEndpoints:['sqs.amazonaws.com']}), /forbidden/); }
  finally { if (previous === undefined) delete process.env.AWS_ACCESS_KEY_ID; else process.env.AWS_ACCESS_KEY_ID = previous; await new Promise(r=>server.close(r)); }
});

test('topics, subscriptions, secrets and parameters are provisioned once', async () => {
  const fake = await standin(), dir = await fs.mkdtemp(path.join(os.tmpdir(),'tfm-extra-')); let running;
  try {
    await fs.cp('fixtures/local',dir,{recursive:true}); const file=path.join(dir,'stack.json'), stack=JSON.parse(await fs.readFile(file));
    Object.assign(stack.Resources, {
      Queue:{Type:'AWS::SQS::Queue',Properties:{QueueName:'work'}},
      Topic:{Type:'AWS::SNS::Topic',Properties:{TopicName:'events'}},
      Sub:{Type:'AWS::SNS::Subscription',Properties:{TopicArn:{Ref:'Topic'},Protocol:'sqs',Endpoint:{'Fn::GetAtt':['Queue','Arn']},RawMessageDelivery:true,FilterPolicy:{kind:['order']}}},
      Secret:{Type:'AWS::SecretsManager::Secret',Properties:{Name:'example-secret',GenerateSecretString:{PasswordLength:30,ExcludePunctuation:true,SecretStringTemplate:'{"user":"test"}',GenerateStringKey:'password'}}},
      Parameter:{Type:'AWS::SSM::Parameter',Properties:{Name:'/example',Type:'StringList',Value:'one,two'}}
    });
    Object.assign(stack.Resources.Function.Properties.Environment.Variables,{TOPIC:{Ref:'Topic'},TOPIC_NAME:{'Fn::GetAtt':['Topic','TopicName']},SECRET:{Ref:'Secret'},PARAM:{Ref:'Parameter'},PARAM_VALUE:{'Fn::GetAtt':['Parameter','Value']},PARAM_TYPE:{'Fn::GetAtt':['Parameter','Type']}});
    await fs.writeFile(file,JSON.stringify(stack)); await fs.appendFile(path.join(dir,'asset.local/index.cjs'),"\nexports.handler = () => ({statusCode:200,body:JSON.stringify(['TOPIC','TOPIC_NAME','SECRET','PARAM','PARAM_VALUE','PARAM_TYPE'].map(k=>process.env[k]))});\n");
    const assembly=await readAssembly(dir), config={provision:true,AWS_ENDPOINT_URL:fake.url};
    running=await runLocal(assembly,config); const output=JSON.stringify(running.result); const secret=JSON.parse(fake.secrets.get('example-secret').SecretString); assert.equal(secret.password.length,30); assert.match(secret.password,/[a-z]/); assert.match(secret.password,/[A-Z]/); assert.match(secret.password,/[0-9]/); assert.ok(!output.includes(secret.password));
    const response=await (await fetch(running.result.addresses.find(a=>a.resource==='local-api').address+'/')).json(); assert.equal(response[0],fake.topics.get('events')); assert.deepEqual(response.slice(1),['events',fake.secrets.get('example-secret').ARN,'/example','one,two','StringList']); assert.equal(fake.subscriptions[0]['Attributes.entry.1.value'],'true'); assert.deepEqual(JSON.parse(fake.subscriptions[0]['Attributes.entry.2.value']),{kind:['order']});
    await running.close(); running=await runLocal(assembly,config); assert.equal(fake.subscriptions.length,1); assert.equal(fake.requests.filter(x=>x==='GetSecretValue').length,0); await running.close(); running=null;
    assembly.stacks[0].template.Resources.Parameter.Properties.Value='different'; await assert.rejects(runLocal(assembly,config),/Parameter: existing resource has different configuration/);
  } finally { await running?.close(); await new Promise(r=>fake.server.close(r)); await fs.rm(dir,{recursive:true,force:true}); }
});

test('generated secrets obey exclusions and request failures do not disclose values', async () => {
  const fake=await standin(), dir=await fs.mkdtemp(path.join(os.tmpdir(),'tfm-secret-')); let running;
  try {
    await fs.cp('fixtures/local',dir,{recursive:true}); const file=path.join(dir,'stack.json'), stack=JSON.parse(await fs.readFile(file));
    for (let i=0;i<30;i++) stack.Resources[`Secret${i}`]={Type:'AWS::SecretsManager::Secret',Properties:{Name:`generated-${i}`,GenerateSecretString:{PasswordLength:24,ExcludeCharacters:'aA0!',ExcludePunctuation:true}}};
    stack.Resources.Literal={Type:'AWS::SecretsManager::Secret',Properties:{Name:'literal',SecretString:'not-for-output-729491'}};
    await fs.writeFile(file,JSON.stringify(stack)); const assembly=await readAssembly(dir), config={provision:true,AWS_ENDPOINT_URL:fake.url};
    running=await runLocal(assembly,config); for (let i=0;i<30;i++) { const value=fake.secrets.get(`generated-${i}`).SecretString; assert.equal(value.length,24); assert.match(value,/[b-z]/); assert.match(value,/[B-Z]/); assert.match(value,/[1-9]/); assert.doesNotMatch(value,/[aA0!]/); assert.ok(!JSON.stringify(running.result).includes(value)); }
    assert.ok(!JSON.stringify(running.result).includes('not-for-output-729491')); await running.close(); running=null;
    fake.errors.set('CreateSecret',1); assembly.stacks[0].template.Resources.Literal.Properties.Name='new-literal'; await assert.rejects(runLocal(assembly,config),e=>!e.message.includes('not-for-output-729491') && /Literal/.test(e.message));
  } finally { await running?.close(); await new Promise(r=>fake.server.close(r)); await fs.rm(dir,{recursive:true,force:true}); }
});

test('dynamic secrets are resolved for the secrets of the app, also on a later run', async () => {
  const fake=await standin(), dir=await fs.mkdtemp(path.join(os.tmpdir(),'tfm-dynamic-')); let running;
  try {
    await fs.cp('fixtures/local',dir,{recursive:true}); const file=path.join(dir,'stack.json'), stack=JSON.parse(await fs.readFile(file));
    stack.Resources.Secret={Type:'AWS::SecretsManager::Secret',Properties:{Name:'dynamic',SecretString:'{"password":"dynamic-private-483"}'}};
    stack.Resources.Function.Properties.Environment.Variables.PASSWORD='{{resolve:secretsmanager:dynamic:SecretString:password}}';
    await fs.writeFile(file,JSON.stringify(stack)); await fs.appendFile(path.join(dir,'asset.local/index.cjs'),"\nexports.handler = () => ({statusCode:200,body:String(process.env.PASSWORD === 'dynamic-private-483')});\n");
    const assembly=await readAssembly(dir), config={provision:true,AWS_ENDPOINT_URL:fake.url}; running=await runLocal(assembly,config);
    assert.equal(await (await fetch(running.result.addresses.find(a=>a.resource==='local-api').address+'/')).text(),'true'); assert.ok(!JSON.stringify(running.result).includes('dynamic-private-483')); await running.close(); running=null;
    running=await runLocal(assembly,config); assert.equal(await (await fetch(running.result.addresses.find(a=>a.resource==='local-api').address+'/')).text(),'true'); await running.close(); running=null;
    assembly.stacks[0].template.Resources.Function.Properties.Environment.Variables.PASSWORD='{{resolve:secretsmanager:missing:SecretString}}'; await assert.rejects(runLocal(assembly,config),/Function: Environment.Variables.PASSWORD: secret unavailable/);
  } finally { await running?.close(); await new Promise(r=>fake.server.close(r)); await fs.rm(dir,{recursive:true,force:true}); }
});

test('SNS delivers through SQS to a function', async () => {
  const fake=await standin(), dir=await fs.mkdtemp(path.join(os.tmpdir(),'tfm-sns-flow-')); let running;
  try {
    await fs.cp('fixtures/local',dir,{recursive:true}); const file=path.join(dir,'stack.json'), stack=JSON.parse(await fs.readFile(file));
    stack.Resources.Queue={Type:'AWS::SQS::Queue',Properties:{QueueName:'sns-work'}};
    stack.Resources.Topic={Type:'AWS::SNS::Topic',Properties:{TopicName:'sns-flow'}};
    stack.Resources.Sub={Type:'AWS::SNS::Subscription',Properties:{TopicArn:{Ref:'Topic'},Protocol:'sqs',Endpoint:{'Fn::GetAtt':['Queue','Arn']},RawMessageDelivery:true}};
    stack.Resources.Mapping={Type:'AWS::Lambda::EventSourceMapping',Properties:{EventSourceArn:{'Fn::GetAtt':['Queue','Arn']},FunctionName:{Ref:'Function'},BatchSize:1}};
    await fs.writeFile(file,JSON.stringify(stack)); await fs.appendFile(path.join(dir,'asset.local/index.cjs'),"\nexports.handler = e => { if (e.Records?.[0]?.body !== 'expected-message') throw Error('bad message'); return {}; };\n");
    const config={provision:true,AWS_ENDPOINT_URL:fake.url}; running=await runLocal(await readAssembly(dir),config); await localAws(config).call('sns','Publish',{TopicArn:fake.topics.get('sns-flow'),Message:'expected-message'});
    const end=Date.now()+5000; while (!fake.requests.includes('DeleteMessage') && Date.now()<end) await new Promise(r=>setTimeout(r,25)); assert.ok(fake.requests.includes('DeleteMessage')); assert.equal(fake.queues.get('sns-work').messages.length,0);
  } finally { await running?.close(); await new Promise(r=>fake.server.close(r)); await fs.rm(dir,{recursive:true,force:true}); }
});

test('CLI output and failed requests do not disclose secret values', async () => {
  const fake=await standin(), dir=await fs.mkdtemp(path.join(os.tmpdir(),'tfm-secret-output-')); let child;
  const secret='private-output-8316742';
  try {
    await fs.cp('fixtures/local',dir,{recursive:true}); const file=path.join(dir,'stack.json'), stack=JSON.parse(await fs.readFile(file));
    stack.Resources.Secret={Type:'AWS::SecretsManager::Secret',Properties:{Name:'output-secret',SecretString:secret}};
    stack.Resources.Function.Properties.Environment.Variables.PASSWORD='{{resolve:secretsmanager:output-secret:SecretString}}';
    await fs.writeFile(file,JSON.stringify(stack)); await fs.appendFile(path.join(dir,'asset.local/index.cjs'),"\nexports.handler = () => { console.log(process.env.PASSWORD); console.error(JSON.stringify({p:process.env.PASSWORD}),'seen'); return {statusCode:200,body:'ok'}; };\n");
    const config=path.join(dir,'config.json'); await fs.writeFile(config,JSON.stringify({provision:true,AWS_ENDPOINT_URL:fake.url}));
    const start=()=>{ const processChild=spawn(process.execPath,['src/cli.mjs','run',dir,'--config',config,'--json'],{stdio:['ignore','pipe','pipe']}); let stdout='',stderr=''; processChild.stdout.on('data',x=>stdout+=x); processChild.stderr.on('data',x=>stderr+=x); return {processChild, output:()=>stdout+stderr, stdout:()=>stdout, exit:new Promise(r=>processChild.once('exit',r))}; };
    let run=start(); child=run.processChild; const deadline=Date.now()+10000; while (!run.stdout().includes('\n') && Date.now()<deadline) await new Promise(r=>setTimeout(r,25));
    const result=JSON.parse(run.stdout().trim().split('\n')[0]); assert.equal(await (await fetch(result.addresses.find(a=>a.resource==='local-api').address+'/')).text(),'ok'); await new Promise(r=>setTimeout(r,100)); child.kill('SIGTERM'); await run.exit; child=null; assert.ok(!run.output().includes(secret)); assert.match(run.output(),/\{"p":"\[REDACTED\]"\} seen/);
    fake.secrets.clear(); fake.errors.set('CreateSecret',1); run=start(); child=run.processChild; await run.exit; child=null; assert.ok(!run.output().includes(secret)); assert.match(run.output(),/Secret/);
  } finally { child?.kill('SIGKILL'); await new Promise(r=>fake.server.close(r)); await fs.rm(dir,{recursive:true,force:true}); }
});

test('stand-in rejects invalid service protocol, target, version and signature', async () => {
  const fake=await standin();
  try {
    const send=async ({service='sns', body='Action=ListTopics&Version=2010-03-31', type='application/x-www-form-urlencoded; charset=utf-8', target, badSignature=false}={})=>{
      const url=new URL(fake.url), stamp=new Date().toISOString().replace(/[:-]|\.\d{3}/g,''), day=stamp.slice(0,8), hash=x=>createHash('sha256').update(x).digest('hex'), mac=(k,x)=>createHmac('sha256',k).update(x).digest();
      const headers={host:url.host,'x-amz-date':stamp,'content-type':type,...(target ? {'x-amz-target':target} : {})}; const names=Object.keys(headers).sort(), canonical=names.map(k=>`${k}:${headers[k]}\n`).join(''), request=['POST','/','',canonical,names.join(';'),hash(body)].join('\n'), scope=`${day}/us-east-1/${service}/aws4_request`, key=mac(mac(mac(mac('AWS4test-secret',day),'us-east-1'),service),'aws4_request');
      const signature=mac(key,`AWS4-HMAC-SHA256\n${stamp}\n${scope}\n${hash(request)}`).toString('hex'); headers.authorization=`AWS4-HMAC-SHA256 Credential=test-key/${scope}, SignedHeaders=${names.join(';')}, Signature=${badSignature ? '0'.repeat(64) : signature}`;
      return (await fetch(fake.url,{method:'POST',headers,body})).status;
    };
    assert.equal(await send(),200);
    assert.equal(await send({type:'application/x-amz-json-1.1'}),400);
    assert.equal(await send({target:'AmazonSSM.GetParameter'}),400);
    assert.equal(await send({body:'Action=ListTopics&Version=2012-01-01'}),400);
    assert.equal(await send({badSignature:true}),400);
    assert.equal(await send({service:'ssm',type:'application/x-amz-json-1.1',target:'secretsmanager.DescribeSecret',body:'{}'}),400);
  } finally { await new Promise(r=>fake.server.close(r)); }
});
