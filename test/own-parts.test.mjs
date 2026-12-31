import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync, sign } from 'node:crypto';
import { readAssembly } from '../src/assembly.mjs';
import { runLocal } from '../src/run.mjs';

// An app whose function needs what the local runner does not make: a database, a sign-in service, a hook, the AWS SDK.
const issuer = 'https://cognito-idp.eu-west-1.amazonaws.com/pool-1';
const code = `exports.handler = async event => {
  if (event.rawPath === '/sdk') return require('@aws-sdk/client-fake').name;
  if (event.rawPath === '/keys') return (await (await fetch(process.env.ISSUER + '/.well-known/jwks.json')).json()).keys.length;
  const { DB, HOOKED, PLAIN, EXTRA, AWS_REGION, AWS_ACCESS_KEY_ID, TFM_ISSUERS } = process.env;
  return { DB, HOOKED, PLAIN, EXTRA, AWS_REGION, AWS_ACCESS_KEY_ID, TFM_ISSUERS };
};
exports.hook = async () => { throw Error('the hook must not run'); };`;
const lambda = (handler, variables) => ({ Type: 'AWS::Lambda::Function', Properties: { Runtime: 'nodejs24.x', Handler: `index.${handler}`, Code: { S3Bucket: 'a', S3Key: 'local.zip' }, Timeout: 5, Environment: { Variables: variables } } });
const at = (id, attr) => ({ 'Fn::GetAtt': [id, attr] }), ref = id => ({ Ref: id }), join = (...parts) => ({ 'Fn::Join': ['', parts] });
const route = (key, extra) => ({ Type: 'AWS::ApiGatewayV2::Route', Properties: { ApiId: ref('Api'), RouteKey: key, Target: join('integrations/', ref('Integration')), ...extra } });
const template = { Resources: {
  Database: { Type: 'AWS::RDS::DBInstance', Properties: { Engine: 'postgres', DBName: 'app' } },
  Pool: { Type: 'AWS::Cognito::UserPool', Properties: {} }, Client: { Type: 'AWS::Cognito::UserPoolClient', Properties: { UserPoolId: ref('Pool') } },
  HookHandler: lambda('hook', {}), HookProviderframework: lambda('hook', { USER_ON_EVENT_FUNCTION_ARN: at('HookHandler', 'Arn') }),
  Hook: { Type: 'Custom::Setup', Properties: { ServiceToken: at('HookProviderframework', 'Arn'), Host: at('Database', 'Endpoint.Address') } },
  Function: lambda('handler', { DB: join('postgresql://app@', at('Database', 'Endpoint.Address'), ':', at('Database', 'Endpoint.Port'), '/app'), HOOKED: at('Hook', 'Answer'), PLAIN: 'iam', ISSUER: join('https://cognito-idp.eu-west-1.amazonaws.com/', ref('Pool')) }),
  Api: { Type: 'AWS::ApiGatewayV2::Api', Properties: { Name: 'api', ProtocolType: 'HTTP' } }, Stage: { Type: 'AWS::ApiGatewayV2::Stage', Properties: { ApiId: ref('Api'), StageName: '$default', AccessLogSettings: { DestinationArn: at('Logs', 'Arn') } } }, Logs: { Type: 'AWS::Logs::LogGroup', Properties: {} },
  Integration: { Type: 'AWS::ApiGatewayV2::Integration', Properties: { ApiId: ref('Api'), IntegrationType: 'AWS_PROXY', IntegrationUri: at('Function', 'Arn') } },
  Authorizer: { Type: 'AWS::ApiGatewayV2::Authorizer', Properties: { ApiId: ref('Api'), AuthorizerType: 'JWT', Name: 'jwt', IdentitySource: ['$request.header.Authorization'], JwtConfiguration: { Audience: [ref('Client')], Issuer: join('https://cognito-idp.eu-west-1.amazonaws.com/', ref('Pool')) } } },
  Open: route('$default'), Closed: route('GET /closed', { AuthorizationType: 'JWT', AuthorizerId: ref('Authorizer') }),
} };
const values = { 'app/Database.Endpoint.Address': '127.0.0.1', 'app/Database.Endpoint.Port': 5432, 'app/Pool': 'pool-1', 'app/Client': 'client-1' };
const hooksDone = { 'app/Hook': { Answer: 'by hand' } };

async function app(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'own-parts-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'asset.local')); await fs.writeFile(path.join(dir, 'asset.local/index.js'), code);
  await fs.writeFile(path.join(dir, 'app.json'), JSON.stringify(template));
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ version: '36.0.0', artifacts: { app: { type: 'aws:cloudformation:stack', environment: 'aws://111111111111/eu-west-1', properties: { templateFile: 'app.json' } } } }));
  return { dir, assembly: await readAssembly(dir) };
}
async function running(t, assembly, config) { const run = await runLocal(assembly, config); t.after(() => run.close()); return run.result.addresses.find(a => a.resource === 'api').address; }

test('everything the app needs from outside is listed in one error', async t => {
  const { assembly } = await app(t);
  await assert.rejects(runLocal(assembly), error => ['and 2 more', '"values"', 'app/Database.Endpoint.Address', 'app/Database.Endpoint.Port', 'app/Pool', 'asked for by app/'].every(x => error.message.includes(x)));
  await assert.rejects(runLocal(assembly, { values: { ...values, 'app/Pool': undefined }, hooksDone }), /config values: app\/Pool must/);
  await assert.rejects(runLocal(assembly, { values: { Database: 'x' } }), /must name Stack\/LogicalId/);
});

test('given values, a hook done by hand and a changed environment reach the function', async t => {
  const { assembly } = await app(t);
  const base = await running(t, assembly, { values, hooksDone, environment: { '*': { PLAIN: null, EXTRA: 'all' }, 'app/Function': { EXTRA: 'one' } } });
  assert.deepEqual(await (await fetch(`${base}/`)).json(), { DB: 'postgresql://app@127.0.0.1:5432/app', HOOKED: 'by hand', EXTRA: 'one', AWS_REGION: 'eu-west-1' });
});

test('placeholder keys are given only with an endpoint, and wrong names are refused', async t => {
  const { assembly } = await app(t);
  const base = await running(t, assembly, { values, hooksDone, AWS_ENDPOINT_URL: 'http://127.0.0.1:9' });
  assert.equal((await (await fetch(`${base}/`)).json()).AWS_ACCESS_KEY_ID, 'test-key');
  await assert.rejects(runLocal(assembly, { values, hooksDone: { 'app/Nope': {} } }), /app\/Nope is not a hook/);
  await assert.rejects(runLocal(assembly, { values, hooksDone, environment: { 'app/Nope': {} } }), /app\/Nope is not a function/);
});

test('functions find the AWS SDK the caller points at', async t => {
  const { dir, assembly } = await app(t), sdk = path.join(dir, 'sdk/node_modules');
  await fs.mkdir(path.join(sdk, '@aws-sdk/client-fake'), { recursive: true }); await fs.writeFile(path.join(sdk, '@aws-sdk/client-fake/index.js'), "exports.name = 'from the sdk';");
  const base = await running(t, assembly, { values, hooksDone, sdk });
  assert.equal(await (await fetch(`${base}/sdk`)).text(), 'from the sdk');
  await assert.rejects(runLocal(assembly, { values, hooksDone, sdk: path.join(dir, 'missing') }), /no such folder/);
  await assert.rejects(runLocal(assembly, { values, hooksDone, sdk: path.dirname(sdk) }), /named node_modules/);
});

test('a local issuer serves both the route check and a function that checks for itself', async t => {
  const { assembly } = await app(t), { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  // Like many Cognito stand-ins: the keys at Cognito's address, and no discovery document.
  const idp = http.createServer((req, res) => { if (req.url === '/pool-1/.well-known/jwks.json') res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k', alg: 'RS256', use: 'sig' }] })); else res.writeHead(404).end(); });
  await new Promise(r => idp.listen(0, '127.0.0.1', r)); t.after(() => { idp.close(); idp.closeAllConnections(); });
  const base = await running(t, assembly, { values, hooksDone, issuers: { [issuer]: `http://127.0.0.1:${idp.address().port}/pool-1` } });
  const token = claims => { const body = [{ alg: 'RS256', kid: 'k' }, { iss: issuer, aud: 'client-1', exp: Date.now() / 1000 + 60, ...claims }].map(x => Buffer.from(JSON.stringify(x)).toString('base64url')).join('.'); return `${body}.${sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url')}`; };
  const ask = async jwt => (await fetch(`${base}/closed`, { headers: jwt ? { authorization: `Bearer ${jwt}` } : {} })).status;
  assert.equal(await ask(token()), 200); assert.equal(await ask(), 401); assert.equal(await ask(token({ aud: 'other' })), 401); assert.equal(await ask(token({ iss: `${issuer}x` })), 401);
  assert.equal(await (await fetch(`${base}/keys`)).json(), 1);
  assert.equal((await (await fetch(`${base}/`)).json()).TFM_ISSUERS, undefined);
});
