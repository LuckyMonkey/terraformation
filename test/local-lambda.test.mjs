import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, createHmac } from 'node:crypto';
import { startLambda } from '../src/local-lambda.mjs';
import { readAssembly } from '../src/assembly.mjs';
import { runLocal } from '../src/run.mjs';

const own = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-lambda-test-')); process.env.TMPDIR = own; test.after(() => fs.rm(own, { recursive: true, force: true }));
const signer = `const {createHash,createHmac}=require('node:crypto');
async function call(base, name, body='{}', type='RequestResponse', query='', secret='test-secret', access='test-key', operation='invocations') {
 const url=base+'/2015-03-31/functions/'+encodeURIComponent(name)+'/'+operation+query, u=new URL(url), stamp=new Date().toISOString().replace(/[:-]|\\.\\d{3}/g,''), day=stamp.slice(0,8), hash=x=>createHash('sha256').update(x).digest('hex'), mac=(k,x)=>createHmac('sha256',k).update(x).digest();
 const h={host:u.host,'x-amz-date':stamp,'x-amz-invocation-type':type}, names=Object.keys(h).sort(), scope=day+'/us-east-1/lambda/aws4_request', enc=x=>encodeURIComponent(x).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
 const q=[...u.searchParams].map(([k,v])=>[enc(k),enc(v)]).sort().map(x=>x.join('=')).join('&');
 const canonical=['POST',u.pathname.split('/').map(enc).join('/'),q,names.map(k=>k+':'+h[k]+'\\n').join(''),names.join(';'),hash(body)].join('\\n'), key=mac(mac(mac(mac('AWS4'+secret,day),'us-east-1'),'lambda'),'aws4_request');
 h.authorization='AWS4-HMAC-SHA256 Credential='+access+'/'+scope+', SignedHeaders='+names.join(';')+', Signature='+mac(key,['AWS4-HMAC-SHA256',stamp,scope,hash(canonical)].join('\\n')).toString('hex');
 const r=await fetch(url,{method:'POST',headers:h,body}); return {status:r.status,error:r.headers.get('x-amz-function-error'),body:await r.text()};
}`;
const call = new Function('require', `${signer}; return call`)(() => ({ createHash, createHmac }));

test('signed Invoke supports names, qualifiers, modes, errors and limits', async () => {
 let count=0; const lambda=await startLambda(n => ['hello','function:hello','arn:aws:lambda:us-east-1:123:function:hello','123:function:hello'].includes(n) ? n : null, async (_n,e) => { count++; if(e.empty) return undefined; if(e.late) throw Object.assign(Error('f: timed out'),{name:'States.Timeout'}); if(e.fail) throw Object.assign(Error('bad'),{name:'TypeError'}); return e; });
 try {
  for (const n of ['hello','hello:$LATEST','function:hello','123:function:hello','arn:aws:lambda:us-east-1:123:function:hello:$LATEST']) assert.equal((await call(lambda.url,n,'{"ok":1}')).status,200);
  assert.equal((await call(lambda.url,'hello','{}','RequestResponse','?Qualifier=%24LATEST')).status,200);
  for (const n of ['missing','hello:other']) assert.equal((await call(lambda.url,n)).status,404);
  assert.equal((await call(lambda.url,'hello','{}','RequestResponse','?Qualifier=other')).status,404);
  assert.equal((await call(lambda.url,'hello','{')).status,400);
  assert.equal((await call(lambda.url,'hello','{}','Invalid')).status,400);
  assert.equal((await call(lambda.url,'hello','{}','DryRun')).status,204);
  assert.equal((await call(lambda.url,'hello','{"empty":1}')).body,'null'); assert.equal(JSON.parse((await call(lambda.url,'hello','{"late":1}')).body).errorType,'Sandbox.Timedout');
  const err=await call(lambda.url,'hello','{"fail":true}'); assert.equal(err.error,'Unhandled'); assert.deepEqual(JSON.parse(err.body),{errorType:'TypeError',errorMessage:'bad'});
  assert.equal((await call(lambda.url,'hello','"'+ 'x'.repeat(256*1024)+'"','Event')).status,413);
  assert.equal((await call(lambda.url,'hello','"'+ 'x'.repeat(6*1024*1024)+'"')).status,413);
  assert.equal((await call(lambda.url,'hello','{}','RequestResponse','','wrong')).status,403);
  assert.equal((await fetch(lambda.url)).status,403);
  assert.equal((await call(lambda.url,'hello','{}','RequestResponse','','test-secret','test-key','configuration')).status,400);
  lambda.credentials.push({accessKeyId:'ws-key',secretAccessKey:'ws-secret',region:'us-east-1'});
  assert.equal((await call(lambda.url,'hello','{}','RequestResponse','','ws-secret','ws-key')).status,200);
  const before=count; assert.equal((await call(lambda.url,'hello','{}','Event')).status,202); await new Promise(r=>setTimeout(r,30)); assert.equal(count,before+1);
 } finally { await new Promise(r=>lambda.server.close(r)); }
});

test('a function can invoke itself through the endpoint', async () => {
 const dir=await fs.mkdtemp(path.join(own,'app-')); await fs.cp('fixtures/local',dir,{recursive:true});
 const file=path.join(dir,'stack.json'), template=JSON.parse(await fs.readFile(file,'utf8')); for (const id of Object.keys(template.Resources)) if (!['Function','Api','Integration','Route','Stage'].includes(id)) delete template.Resources[id]; template.Resources.Function.Properties.Environment={Variables:{CALL:'lambda:invoke'}}; template.Resources.Function.Properties.Timeout=10; await fs.writeFile(file,JSON.stringify(template));
 await fs.writeFile(path.join(dir,'asset.local/index.cjs'),`${signer}\nexports.handler=async e=>{ if(e.n>0) { const r=await call(process.env.AWS_ENDPOINT_URL_LAMBDA,process.env.AWS_LAMBDA_FUNCTION_NAME,JSON.stringify({n:e.n-1})); return JSON.parse(r.body)+1; } return 0; };`);
 let run; try { run=await runLocal(await readAssembly(dir)); const url=run.result.addresses.find(x=>x.resource==='Lambda').address, name=run.result.functions[0].name; assert.equal(run.result.services.some(x=>x.services.includes('lambda')),false); assert.equal(JSON.parse((await call(url,name,'{"n":3}')).body),3); } finally { await run?.close(); await fs.rm(dir,{recursive:true,force:true}); }
});

test('watch retains the Lambda address across a reload', async () => {
 const {watchLocal}=await import('../src/watch.mjs'); const dir=await fs.mkdtemp(path.join(own,'watch-')); await fs.cp('fixtures/local',dir,{recursive:true});
 const file=path.join(dir,'stack.json'), template=JSON.parse(await fs.readFile(file,'utf8')); for (const id of Object.keys(template.Resources)) if (!['Function','Api','Integration','Route','Stage'].includes(id)) delete template.Resources[id]; template.Resources.Function.Properties.Environment={Variables:{CALL:'lambda:invoke'}}; await fs.writeFile(file,JSON.stringify(template));
 const code=path.join(dir,'asset.local/index.cjs'); await fs.writeFile(code,"exports.handler=async()=>1;"); let run; const lines=[];
 try { run=await watchLocal(await readAssembly(dir),{}, {say:l=>lines.push(l),quiet:60}); const url=run.result.addresses.find(x=>x.resource==='Lambda').address, name=run.result.functions[0].name; assert.equal(JSON.parse((await call(url,name)).body),1);
 await fs.writeFile(code,"exports.handler=async()=>2;"); for(let i=0;i<200;i++){if(JSON.parse((await call(url,name)).body)===2) break; await new Promise(r=>setTimeout(r,25));} assert.equal(JSON.parse((await call(url,name)).body),2); assert.equal(run.result.addresses.find(x=>x.resource==='Lambda').address,url);
 } finally { await run?.close(); await fs.rm(dir,{recursive:true,force:true}); }
});

test('Lambda starts only for policy, environment or bundled SDK signals', async () => {
 const dir=await fs.mkdtemp(path.join(own,'signals-')); await fs.cp('fixtures/local',dir,{recursive:true}); const file=path.join(dir,'stack.json'), code=path.join(dir,'asset.local/index.cjs'); const template=JSON.parse(await fs.readFile(file,'utf8'));
 for(const id of Object.keys(template.Resources)) if(!['Function','Api','Integration','Route','Stage'].includes(id)) delete template.Resources[id];
 const f=template.Resources.Function.Properties; f.Environment={Variables:{}}; f.Role={'Fn::GetAtt':['Role','Arn']}; template.Resources.Role={Type:'AWS::IAM::Role',Properties:{AssumeRolePolicyDocument:{Statement:[]},Policies:[]}};
 try { for(const signal of ['none','environment','policy','bundle']) { f.Environment.Variables=signal==='environment'?{CALL:'lambda:InvokeFunction'}:{}; template.Resources.Role.Properties.Policies=signal==='policy'?[{PolicyName:'invoke',PolicyDocument:{Statement:[{Effect:'Allow',Action:'lambda:InvokeFunction',Resource:'*'}]}}]:[]; await fs.writeFile(file,JSON.stringify(template)); await fs.writeFile(code,`exports.handler=async()=>null; ${signal==='bundle' ? "// @aws-sdk/client-lambda" : ''}`); const run=await runLocal(await readAssembly(dir)); try { assert.equal(run.result.addresses.some(x=>x.resource==='Lambda'),signal!=='none',signal); assert.equal(run.result.services.some(x=>x.services.includes('lambda')),false); } finally { await run.close(); } } } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('Event returns before completion and reports one failure without retry', async () => {
 let release, entered=0; const gate=new Promise(r=>release=r), lines=[], original=console.error; console.error=(...args)=>lines.push(args.join(' '));
 const lambda=await startLambda(n=>n==='f'?n:null,async()=>{entered++; await gate; throw Error('failure');});
 try { const response=await call(lambda.url,'f','{}','Event'); assert.equal(response.status,202); assert.equal(entered,1); assert.equal(lines.length,0); release(); for(let i=0;i<100 && !lines.length;i++) await new Promise(r=>setTimeout(r,10)); assert.equal(lines.length,1); assert.match(lines[0],/failed/); assert.equal(entered,1); } finally { release(); console.error=original; await new Promise(r=>lambda.server.close(r)); }
});
