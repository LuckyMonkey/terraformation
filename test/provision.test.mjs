import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readAssembly } from '../src/assembly.mjs';
import { runLocal } from '../src/run.mjs';
import { localAws } from '../src/local-aws.mjs';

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
