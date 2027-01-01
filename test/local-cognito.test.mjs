import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { readAssembly } from '../src/assembly.mjs';
import { runLocal } from '../src/run.mjs';
import { watchLocal } from '../src/watch.mjs';
import { localAws } from '../src/local-aws.mjs';
import { standin } from './standin.mjs';

const own = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-cognito-test-')); process.env.TMPDIR = own; test.after(() => fs.rm(own, { recursive: true, force: true }));
const all = ['PreSignUp', 'PostConfirmation', 'PreAuthentication', 'PostAuthentication'], secret = 'Long-Passw0rd-xyz';

// An app with a pool; `code` is the trigger function. What it was asked is in `got`.
async function app({ triggers = all, code = '', config = {}, lambdaConfig = {} } = {}) {
  const fake = await standin(), dir = await fs.mkdtemp(path.join(own, 'app-')), file = path.join(dir, 'stack.json'), got = []; await fs.cp('fixtures/local', dir, { recursive: true });
  const seen = http.createServer(async (q, r) => { let s = ''; for await (const c of q) s += c; got.push(JSON.parse(s)); r.end(); }); seen.listen(0, '127.0.0.1').unref(); await once(seen, 'listening');
  const template = JSON.parse(await fs.readFile(file, 'utf8')), r = template.Resources; for (const id of Object.keys(r)) if (!['Function', 'Api', 'Integration', 'Route', 'Stage'].includes(id)) delete r[id];
  r.Function.Properties.Timeout = 10; r.Function.Properties.Environment = { Variables: { SEEN: `http://127.0.0.1:${seen.address().port}/`, CLIENT: { Ref: 'Client' } } };
  r.Pool = { Type: 'AWS::Cognito::UserPool', Properties: { UserPoolName: 'p', LambdaConfig: Object.fromEntries(triggers.map(t => [t, { 'Fn::GetAtt': ['Trigger', 'Arn'] }])) } }; Object.assign(r.Pool.Properties.LambdaConfig, lambdaConfig); r.Client = { Type: 'AWS::Cognito::UserPoolClient', Properties: { UserPoolId: { Ref: 'Pool' }, ClientName: 'c' } };
  r.Trigger = structuredClone(r.Function); r.Trigger.Properties.Handler = 'index.cjs.trigger'; r.Trigger.Properties.Environment.Variables = { SEEN: r.Function.Properties.Environment.Variables.SEEN };
  await fs.writeFile(file, JSON.stringify(template));
  await fs.writeFile(path.join(dir, 'asset.local/index.cjs'), `exports.handler = async () => ({ statusCode: 200, body: process.env.AWS_ENDPOINT_URL_COGNITO_IDENTITY_PROVIDER ?? 'none' });\nexports.trigger = async e => { await fetch(process.env.SEEN, { method: 'POST', body: JSON.stringify(e) }); const name = e.triggerSource.split('_')[0]; ${code}\nreturn e; };`);
  const x = { fake, dir, got, template, file, config: { provision: true, AWS_ENDPOINT_URL: fake.url, ...config }, sources: () => got.map(e => e.triggerSource),
    async start(run = runLocal, more) { x.run = await run(await readAssembly(dir), x.config, more); x.url = x.run.result.addresses.find(a => a.resource === 'Cognito')?.address; return x.run; },
    ask: async (op, body, o = {}) => { const a = await fetch(x.url, { method: 'POST', headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': `AWSCognitoIdentityProviderService.${op}` }, body: typeof body === 'string' ? body : JSON.stringify(body), ...o }); const text = await a.text(); return { status: a.status, text, headers: a.headers, json: JSON.parse(text) }; },
    signUp: (Username, more = {}) => x.ask('SignUp', { ClientId: 'client1', Username, Password: secret, UserAttributes: [{ Name: 'email', Value: Username }], ...more }), user: name => fake.users.get(`us-east-1_pool1/${name}`),
    async close() { await x.run?.close(); fake.server.closeAllConnections(); fake.server.close(); seen.closeAllConnections(); seen.close(); await fs.rm(dir, { recursive: true, force: true }); } };
  return x;
}
const quietly = async f => { const lines = [], error = console.error; console.error = (...a) => lines.push(a.join(' ')); try { await f(); } finally { console.error = error; } return lines.join('\n'); };

test('sign up, confirm and sign in: the triggers in order, with the events of AWS and without the password', async () => {
  const x = await app();
  try {
    await x.start(); assert.equal(await (await fetch(x.run.result.addresses[0].address)).text(), (x.url)); assert.deepEqual(x.run.result.unavailable.filter(u => u.resource === 'Local/Pool'), []);
    const made = await x.signUp('a@x.test', { ValidationData: [{ Name: 'from', Value: 'web' }], ClientMetadata: { m: '1' } });
    assert.equal(made.text, '{"UserConfirmed":false,"UserSub":"sub-1","CodeDeliveryDetails":{"Destination":"t***"}}'); assert.equal(made.headers.get('x-stand-in'), 'yes');
    assert.equal((await x.ask('ConfirmSignUp', { ClientId: 'client1', Username: 'a@x.test', ConfirmationCode: '000000' })).json.__type, 'CodeMismatchException'); assert.deepEqual(x.sources(), ['PreSignUp_SignUp']);
    assert.equal((await x.ask('ConfirmSignUp', { ClientId: 'client1', Username: 'a@x.test', ConfirmationCode: '123456' })).status, 200);
    const auth = Password => x.ask('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', ClientId: 'client1', AuthParameters: { USERNAME: 'a@x.test', PASSWORD: Password }, ClientMetadata: { k: 'v' } });
    assert.equal((await auth('wrong')).json.__type, 'NotAuthorizedException'); const signedIn = await auth(secret); assert.ok(signedIn.json.AuthenticationResult.IdToken);
    assert.deepEqual(x.sources(), ['PreSignUp_SignUp', 'PostConfirmation_ConfirmSignUp', 'PreAuthentication_Authentication', 'PreAuthentication_Authentication', 'PostAuthentication_Authentication']);
    assert.deepEqual(x.got[0], { version: '1', region: 'us-east-1', userPoolId: 'us-east-1_pool1', userName: 'a@x.test', callerContext: { awsSdkVersion: 'aws-sdk-unknown-unknown', clientId: 'client1' }, triggerSource: 'PreSignUp_SignUp', request: { userAttributes: { email: 'a@x.test' }, validationData: { from: 'web' }, clientMetadata: { m: '1' } }, response: {} });
    assert.deepEqual(x.got[1].request.userAttributes, { sub: 'sub-1', email: 'a@x.test', 'cognito:user_status': 'CONFIRMED' }); assert.deepEqual(x.got[2].request.validationData, { k: 'v' }); assert.equal(x.got[4].request.newDeviceUsed, false);
    assert.ok(!JSON.stringify(x.got).includes(secret)); assert.ok(!JSON.stringify(x.got).includes(signedIn.json.AuthenticationResult.IdToken));
  } finally { await x.close(); }
});

test('autoConfirmUser confirms at once and goes on to PostConfirmation; two sign-ups at once stay apart', async () => {
  const x = await app({ code: "if (name === 'PreSignUp') { if (e.userName.startsWith('slow')) await new Promise(r => setTimeout(r, 150)); e.response = { autoConfirmUser: true, autoVerifyEmail: e.userName.startsWith('slow') }; }" });
  try {
    await x.start(); const [a, b] = await Promise.all([x.signUp('slow@x.test'), x.signUp('fast@x.test')]); for (const y of [a, b]) assert.deepEqual(y.json, { UserConfirmed: true, UserSub: 'sub-1' });
    assert.equal(x.user('slow@x.test').status, 'CONFIRMED'); assert.ok(x.user('slow@x.test').UserAttributes.some(v => v.Name === 'email_verified')); assert.ok(!x.user('fast@x.test').UserAttributes.some(v => v.Name === 'email_verified'));
    for (const who of ['slow@x.test', 'fast@x.test']) assert.deepEqual(x.got.filter(e => e.userName === who).map(e => e.triggerSource), ['PreSignUp_SignUp', 'PostConfirmation_ConfirmSignUp']);
  } finally { await x.close(); }
});

test('a trigger that refuses, crashes or does not answer stops the call, and nothing is passed on', async () => {
  const x = await app({ code: "if (e.userName.startsWith('no') && name === 'PreSignUp') throw Error('not from here'); if (e.userName.startsWith('exit')) process.exit(3); if (e.userName.startsWith('late')) await new Promise(r => setTimeout(r, 60000)); if (e.userName.startsWith('odd')) return 7; if (e.userName === 'in@x.test' && name === 'PreAuthentication') throw Error('closed today');" });
  try {
    await x.start(); const log = await quietly(async () => {
      const no = await x.signUp('no@x.test'); assert.equal(no.status, 400); assert.deepEqual(no.json, { __type: 'UserLambdaValidationException', message: 'PreSignUp failed with error not from here.' });
      assert.equal((await x.signUp('exit@x.test')).json.__type, 'UnexpectedLambdaException'); assert.equal((await x.signUp('odd@x.test')).json.__type, 'InvalidLambdaResponseException');
      const from = Date.now(); assert.equal((await x.signUp('late@x.test')).json.__type, 'UnexpectedLambdaException'); assert.ok(Date.now() - from < 9000);
      assert.equal(x.fake.users.size, 0); assert.ok(!x.fake.requests.includes('SignUp'));
      await x.signUp('in@x.test'); const n = x.fake.requests.length; assert.match((await x.ask('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', ClientId: 'client1', AuthParameters: { USERNAME: 'in@x.test', PASSWORD: secret } })).json.message, /closed today/); assert.ok(!x.fake.requests.slice(n).includes('InitiateAuth'));
    }); assert.ok(!log.includes(secret));
  } finally { await x.close(); }
});

test('what has no trigger is passed on unchanged; signatures and sizes are checked', async () => {
  const x = await app({ triggers: ['PreSignUp', 'DefineAuthChallenge'] });
  try {
    await x.start(); assert.ok(x.run.result.unavailable.some(u => u.resource === 'Local/Pool' && u.reason === 'Cognito triggers not called locally: DefineAuthChallenge'));
    const same = await x.ask('ForgotPassword', { ClientId: 'client1', Username: 'a' }); assert.equal(same.text, '{ "Unknown" : 1 }'); assert.equal(same.status, 200); assert.equal((await x.signUp('b@x.test', { ClientId: 'elsewhere' })).status, 200); assert.deepEqual(x.got, []);
    assert.ok((await (await fetch(`${x.url}/us-east-1_pool1/.well-known/jwks.json`)).json()).keys.length); assert.equal((await fetch(`${x.url}/other`)).status, 400);
    assert.equal((await x.ask('AdminGetUser', { UserPoolId: 'us-east-1_pool1', Username: 'a' })).json.__type, 'MissingAuthenticationTokenException');
    assert.equal((await x.ask('AdminGetUser', {}, { headers: { 'x-amz-target': 'AWSCognitoIdentityProviderService.AdminGetUser', authorization: 'AWS4-HMAC-SHA256 Credential=test-key/20260101/us-east-1/cognito-idp/aws4_request, SignedHeaders=host, Signature=' + '0'.repeat(64) } })).status, 403);
    const signed = localAws({ AWS_ENDPOINT_URL: x.url }); await signed.call('cognito-idp', 'AdminCreateUser', { UserPoolId: 'us-east-1_pool1', Username: 'admin@x.test', MessageAction: 'SUPPRESS' }); assert.deepEqual(x.sources(), ['PreSignUp_AdminCreateUser']); assert.equal(x.got[0].callerContext.clientId, 'CLIENT_ID_NOT_APPLICABLE');
    assert.equal((await signed.call('cognito-idp', 'AdminGetUser', { UserPoolId: 'us-east-1_pool1', Username: 'admin@x.test' })).Username, 'admin@x.test'); assert.equal((await x.ask('SignUp', 'x'.repeat(1024 * 1024 + 1))).status, 413);
  } finally { await x.close(); }
});

test('users of the config count as signed up, once; a refusal stops the start and is tried again', async () => {
  const users = { 'Local/Pool': [{ email: 'seed@x.test', password: secret, attributes: { name: 'Seed' } }] }, x = await app({ config: { users } });
  try {
    const file = path.join(x.dir, 'asset.local/index.cjs'), code = await fs.readFile(file, 'utf8');
    for (const [name, left] of [['PreSignUp', 0], ['PostConfirmation', 0]]) { await fs.writeFile(file, code.replace("const name = e.triggerSource.split('_')[0];", `$& if (name === '${name}') throw Error('no room');`)); const log = await quietly(() => assert.rejects(x.start(), error => error.message === `Local/Pool: ${name} failed with error no room.` && !error.message.includes(secret))); assert.equal(x.fake.users.size, left); assert.ok(!log.includes(secret)); }
    x.got.length = 0; await fs.writeFile(file, code); await x.start(); assert.deepEqual(x.sources(), ['PreSignUp_SignUp', 'PostConfirmation_ConfirmSignUp']); assert.deepEqual(x.got[1].request.userAttributes, { sub: 'sub-1', name: 'Seed', email: 'seed@x.test', email_verified: 'true', 'cognito:user_status': 'CONFIRMED' });
    await x.run.close(); await x.start(); assert.equal(x.got.length, 2); assert.ok(!JSON.stringify(x.run.result).includes(secret));
  } finally { await x.close(); }
});

test('without triggers there is no endpoint; --watch keeps its address and does not sign users up again', async () => {
  const plain = await app({ triggers: [], config: { users: { 'Local/Pool': [{ email: 'p@x.test', password: secret }] } } }); try { await plain.start(); assert.equal(plain.url, undefined); assert.equal(await (await fetch(plain.run.result.addresses[0].address)).text(), 'none'); assert.equal(plain.fake.users.size, 1); } finally { await plain.close(); }
  const x = await app({ config: { users: { 'Local/Pool': [{ email: 's@x.test', password: secret }] } } }), lines = [];
  try {
    await x.start(watchLocal, { quiet: 60, say: l => lines.push(l) }); const url = x.url; assert.equal(x.got.length, 2); const file = path.join(x.dir, 'asset.local/index.cjs');
    await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replace("const name = e.triggerSource.split('_')[0];", "$& throw Error('second version');")); for (let i = 0; i < 200 && !lines.some(l => l.includes('Local/Trigger: new code')); i++) await new Promise(r => setTimeout(r, 25));
    assert.equal(x.run.result.addresses.find(a => a.resource === 'Cognito').address, url); assert.equal(x.got.length, 2); await quietly(async () => assert.match((await x.signUp('n@x.test')).json.message, /second version/));
  } finally { await x.close(); }
});

const claims = token => JSON.parse(Buffer.from(token.split('.')[1], 'base64url')), seeded = { users: { 'Local/Pool': [{ email: 't@x.test', password: secret }] } };
// Puts a JWT authorizer before the route, and signs in.
async function guarded(o) {
  const x = await app({ ...o, config: seeded }), r = x.template.Resources;
  r.Guard = { Type: 'AWS::ApiGatewayV2::Authorizer', Properties: { ApiId: { Ref: 'Api' }, AuthorizerType: 'JWT', Name: 'g', IdentitySource: ['$request.header.Authorization'], JwtConfiguration: { Audience: [{ Ref: 'Client' }], Issuer: { 'Fn::GetAtt': ['Pool', 'ProviderURL'] } } } };
  Object.assign(r.Route.Properties, { AuthorizationType: 'JWT', AuthorizerId: { Ref: 'Guard' } }); await fs.writeFile(x.file, JSON.stringify(x.template));
  const auth = async (AuthFlow, AuthParameters) => (await x.ask('InitiateAuth', { AuthFlow, ClientId: 'client1', AuthParameters, ClientMetadata: { k: 'v' } })).json;
  x.signIn = () => auth('USER_PASSWORD_AUTH', { USERNAME: 't@x.test', PASSWORD: secret }); x.refresh = () => auth('REFRESH_TOKEN_AUTH', { REFRESH_TOKEN: 'refresh-t@x.test' });
  x.open = async token => (await fetch(x.run.result.addresses.find(a => a.resource === 'local-api').address, { headers: { authorization: token } })).status;
  return x;
}

test('PreTokenGeneration version 1 changes the ID token, and only the groups of the access token; both are accepted', async () => {
  const x = await guarded({ triggers: ['PreTokenGeneration'], code: "e.response = { claimsOverrideDetails: { claimsToAddOrOverride: { team: 'blue', sub: 'other', aud: 'x', 'cognito:username': 'other' }, claimsToSuppress: ['iss', 'gone'], groupOverrideDetails: { groupsToOverride: ['staff'], iamRolesToOverride: [], preferredRole: null } } };" });
  try {
    x.fake.discovery = true; await x.start(); x.user('t@x.test').groups = ['old']; const { AuthenticationResult: a } = await x.signIn(), id = claims(a.IdToken), access = claims(a.AccessToken);
    assert.equal(id.team, 'blue'); assert.equal(id.sub, 't@x.test'); assert.equal(id.aud, 'client1'); assert.ok(id.iss); assert.equal(id['cognito:username'], undefined); assert.deepEqual(id['cognito:groups'], ['staff']); assert.deepEqual(access['cognito:groups'], ['staff']); assert.equal(access.team, undefined); assert.equal(a.RefreshToken, 'refresh-t@x.test');
    const event = x.got[0]; assert.equal(event.version, '1'); assert.equal(event.triggerSource, 'TokenGeneration_Authentication'); assert.deepEqual(event.request.groupConfiguration, { groupsToOverride: ['old'], iamRolesToOverride: [], preferredRole: null }); assert.equal(event.request.clientMetadata, undefined); assert.equal(event.request.scopes, undefined); assert.equal(event.request.userAttributes.email, 't@x.test');
    assert.equal(await x.open(a.IdToken), 200); assert.equal(await x.open(a.AccessToken), 200); const parts = a.IdToken.split('.'); parts[1] = Buffer.from(JSON.stringify({ ...id, team: 'red' })).toString('base64url'); assert.equal(await x.open(parts.join('.')), 401);
    assert.equal((await x.ask('GetUser', { AccessToken: a.AccessToken })).json.Username, 't@x.test'); assert.equal((await x.ask('GetUser', { AccessToken: 'made up' })).json.__type, 'NotAuthorizedException');
    assert.equal(claims((await x.refresh()).AuthenticationResult.IdToken).team, 'blue'); assert.equal(x.got.at(-1).triggerSource, 'TokenGeneration_RefreshTokens');
  } finally { await x.close(); }
});

test('GetTokensFromRefreshToken works on a stand-in that does not have it, with a refresh token when the client rotates them', async () => {
  const x = await guarded({ triggers: ['PreTokenGeneration'], code: "e.response = { claimsOverrideDetails: { claimsToAddOrOverride: { team: 'blue' } } };" }), ask = (more = {}) => x.ask('GetTokensFromRefreshToken', { ClientId: 'client1', RefreshToken: 'refresh-t@x.test', ...more });
  try {
    x.template.Resources.Client.Properties.RefreshTokenRotation = { Feature: 'ENABLED', RetryGracePeriodSeconds: 10 }; await fs.writeFile(x.file, JSON.stringify(x.template)); await x.start();
    const { status, json: { AuthenticationResult: a } } = await ask(); assert.equal(status, 200); assert.equal(a.RefreshToken, 'refresh-t@x.test'); assert.equal(claims(a.IdToken).team, 'blue'); assert.equal(x.got.at(-1).triggerSource, 'TokenGeneration_RefreshTokens'); assert.equal(await x.open(a.IdToken), 200);
    assert.equal((await ask({ RefreshToken: 'refresh-nobody' })).json.__type, 'NotAuthorizedException');
    x.fake.refreshes = true; const refused = await ask(); assert.equal(refused.status, 400); assert.equal(refused.json.__type, 'RefreshTokenReuseException'); x.fake.refreshes = false; // what the stand-in itself refuses stays refused
    await x.run.close(); x.run = null; delete x.template.Resources.Client.Properties.RefreshTokenRotation; await fs.writeFile(x.file, JSON.stringify(x.template)); await x.start();
    assert.equal((await ask()).json.AuthenticationResult.RefreshToken, undefined);
  } finally { await x.close(); }
});

test('version 2 also changes claims and scopes of the access token; an answer without changes keeps the tokens', async () => {
  const x = await guarded({ triggers: [], lambdaConfig: { PreTokenGenerationConfig: { LambdaVersion: 'V2_0', LambdaArn: { 'Fn::GetAtt': ['Trigger', 'Arn'] } } }, code: "if (e.triggerSource.endsWith('Authentication')) e.response = { claimsAndScopeOverrideDetails: { idTokenGeneration: { claimsToAddOrOverride: { n: [1, true] } }, accessTokenGeneration: { claimsToAddOrOverride: { plan: { a: 1 }, aud: 'client1', username: 'other', both: 1 }, claimsToSuppress: ['both'], scopesToAdd: ['tasks/read', 'not ok'], scopesToSuppress: ['aws.cognito.signin.user.admin'] }, groupOverrideDetails: null } };" });
  try {
    await x.start(); assert.deepEqual(x.run.result.unavailable.filter(u => u.resource === 'Local/Pool'), []); x.user('t@x.test').groups = ['old'];
    const { AuthenticationResult: a } = await x.signIn(), id = claims(a.IdToken), access = claims(a.AccessToken); assert.equal(x.got[0].version, '2'); assert.deepEqual(x.got[0].request.scopes, ['aws.cognito.signin.user.admin']);
    assert.deepEqual(id.n, [1, true]); assert.equal(id['cognito:groups'], undefined); assert.deepEqual(access.plan, { a: 1 }); assert.equal(access.aud, 'client1'); assert.equal(access.username, 't@x.test'); assert.equal(access.both, undefined); assert.equal(access.scope, 'tasks/read'); assert.equal(await x.open(a.AccessToken), 200);
    const same = (await x.refresh()).AuthenticationResult; assert.equal(JSON.parse(Buffer.from(same.IdToken.split('.')[0], 'base64url')).kid, 'test'); assert.deepEqual(claims(same.IdToken)['cognito:groups'], ['old']); assert.equal(await x.open(same.IdToken), 200);
  } finally { await x.close(); }
});

test('a token trigger that throws refuses the sign-in; after a reload with --watch older tokens still work', async () => {
  const x = await guarded({ triggers: ['PreTokenGeneration'], code: "e.response = { claimsOverrideDetails: { claimsToAddOrOverride: { v: 'one' } } };" }), lines = [];
  try {
    await x.start(watchLocal, { quiet: 60, say: l => lines.push(l) }); const first = (await x.signIn()).AuthenticationResult; assert.equal(await x.open(first.IdToken), 200); const file = path.join(x.dir, 'asset.local/index.cjs');
    await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replace("v: 'one' } } };", "v: 'two' } } }; if (e.request.userAttributes.stop) throw Error('no tokens');")); for (let i = 0; i < 200 && !lines.some(l => l.includes('Local/Trigger: new code')); i++) await new Promise(r => setTimeout(r, 25));
    const second = (await x.signIn()).AuthenticationResult; assert.equal(claims(second.IdToken).v, 'two'); for (const y of [first, second]) assert.equal(await x.open(y.IdToken), 200);
    x.user('t@x.test').UserAttributes.push({ Name: 'stop', Value: '1' }); await quietly(async () => { const no = await x.signIn(); assert.equal(no.message, 'PreTokenGeneration failed with error no tokens.'); assert.equal(no.AuthenticationResult, undefined); });
  } finally { await x.close(); }
});

const signIn = (x, USERNAME, PASSWORD, more = {}) => x.ask('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', ClientId: 'client1', AuthParameters: { USERNAME, PASSWORD }, ...more });
const moves = `if (name === 'UserMigration') { if (e.userName.startsWith('nobody')) return e; if (e.request.password && e.request.password !== '${secret}' && e.request.password !== 'short') throw Error('Bad password');
  await new Promise(r => setTimeout(r, 100)); e.response = { userAttributes: { email: e.userName, ...(e.userName.startsWith('unverified') ? {} : { email_verified: 'true' }) }, ...(e.userName.startsWith('old') || e.userName.startsWith('unverified') ? {} : { finalUserStatus: 'CONFIRMED' }) }; }`;

test('UserMigration makes a user at the first sign-in, asks once, and leaves unknown users unknown', async () => {
  const x = await app({ triggers: [...all, 'UserMigration'], code: moves });
  try {
    await x.start(); assert.deepEqual(x.run.result.unavailable.filter(u => u.resource === 'Local/Pool'), []);
    const both = await Promise.all([signIn(x, 'new@x.test', secret, { ClientMetadata: { k: 'v' } }), signIn(x, 'new@x.test', secret)]); for (const a of both) assert.ok(a.json.AuthenticationResult.IdToken);
    const asked = x.got.filter(e => e.triggerSource === 'UserMigration_Authentication'); assert.equal(asked.length, 1); assert.equal(asked[0].userName, 'new@x.test'); assert.equal(asked[0].request.password, secret); assert.ok('validationData' in asked[0].request);
    assert.deepEqual([...new Set(x.sources())], ['UserMigration_Authentication', 'PostAuthentication_Authentication']); assert.equal(x.user('new@x.test').status, 'CONFIRMED');
    x.got.length = 0; assert.ok((await signIn(x, 'new@x.test', secret)).json.AuthenticationResult); assert.equal((await signIn(x, 'new@x.test', 'wrong')).json.__type, 'NotAuthorizedException'); assert.ok(!x.sources().includes('UserMigration_Authentication'));
    const log = await quietly(async () => {
      assert.deepEqual((await signIn(x, 'bad@x.test', 'wrong')).json, { __type: 'UserLambdaValidationException', message: 'UserMigration failed with error Bad password.' });
      const n = x.fake.users.size; assert.equal((await signIn(x, 'nobody@x.test', secret)).status, 400); assert.equal(x.fake.users.size, n);
      assert.deepEqual((await signIn(x, 'weak@x.test', 'short')).json, { __type: 'UserNotFoundException', message: 'Exception migrating user in app client client1' }); assert.equal(x.user('weak@x.test'), undefined);
    }); assert.match(log, /policy/); assert.ok(!log.includes(secret));
  } finally { await x.close(); }
});

test('without finalUserStatus a migrated user sets a new password first; ForgotPassword migrates too, without a password', async () => {
  const x = await app({ triggers: ['UserMigration', 'PostConfirmation'], code: moves }), next = 'Another-Passw0rd-1';
  try {
    await x.start(); for (let i = 0; i < 2; i++) assert.equal((await signIn(x, 'old@x.test', secret)).json.__type, 'PasswordResetRequiredException'); assert.deepEqual(x.sources(), ['UserMigration_Authentication']);
    const set = Username => x.ask('ConfirmForgotPassword', { ClientId: 'client1', Username, ConfirmationCode: '123456', Password: next });
    assert.ok((await x.ask('ForgotPassword', { ClientId: 'client1', Username: 'old@x.test' })).json.CodeDeliveryDetails); assert.equal((await set('old@x.test')).status, 200); assert.ok((await signIn(x, 'old@x.test', next)).json.AuthenticationResult);
    x.got.length = 0; assert.ok((await x.ask('ForgotPassword', { ClientId: 'client1', Username: 'lost@x.test', ClientMetadata: { m: '1' } })).json.CodeDeliveryDetails); assert.deepEqual(x.sources(), ['UserMigration_ForgotPassword']); assert.deepEqual(x.got[0].request, { clientMetadata: { m: '1' } });
    await set('lost@x.test'); assert.ok((await signIn(x, 'lost@x.test', next)).json.AuthenticationResult); assert.equal(x.sources().at(-1), 'PostConfirmation_ConfirmForgotPassword');
    assert.equal((await x.ask('ForgotPassword', { ClientId: 'client1', Username: 'nobody@x.test' })).text, '{ "Unknown" : 1 }');
    const log = await quietly(async () => assert.equal((await signIn(x, 'unverified@x.test', secret)).json.__type, 'UserNotFoundException')); assert.match(log, /verified email/); assert.equal(x.user('unverified@x.test'), undefined);
  } finally { await x.close(); }
});

test('CustomMessage is asked when a message would go out; the terminal shows it without the code', async () => {
  const code = `if (name === 'CustomMessage') { if (e.userName.startsWith('no')) throw Error('no words'); e.response = e.userName.startsWith('long') ? { smsMessage: 'x'.repeat(141) } : e.userName.startsWith('link') ? { emailMessage: 'Go {##here##}' } : { emailSubject: 'Hello', emailMessage: 'Your code is ' + e.request.codeParameter }; } if (name === 'PreSignUp' && e.userName.startsWith('auto')) e.response = { autoConfirmUser: true };`;
  const x = await app({ triggers: ['PreSignUp', 'CustomMessage'], code });
  try {
    await x.start(); const signed = localAws({ AWS_ENDPOINT_URL: x.url }), say = async f => (await quietly(f)).split('\n').filter(l => !l.startsWith('[trigger]')).join('\n');
    assert.match(await say(() => x.signUp('a@x.test', { ClientMetadata: { m: '1' } })), /^\[Local\/Pool\] CustomMessage_SignUp emailMessage, subject "Hello":\nYour code is \{####\}$/);
    assert.deepEqual(x.got.at(-1).request, { userAttributes: { sub: 'sub-1', email: 'a@x.test', 'cognito:user_status': 'UNCONFIRMED' }, codeParameter: '{####}', linkParameter: '{##Click Here##}', clientMetadata: { m: '1' } });
    assert.match(await say(() => x.ask('ForgotPassword', { ClientId: 'client1', Username: 'a@x.test' })), /CustomMessage_ForgotPassword/); x.got.length = 0;
    assert.equal(await say(() => x.signUp('auto@x.test')), ''); await signed.call('cognito-idp', 'AdminCreateUser', { UserPoolId: 'us-east-1_pool1', Username: 'quiet@x.test', MessageAction: 'SUPPRESS' }); await x.ask('ForgotPassword', { ClientId: 'client1', Username: 'stranger@x.test' }); assert.ok(!x.sources().some(s => s.startsWith('CustomMessage')));
    assert.match(await say(() => signed.call('cognito-idp', 'AdminCreateUser', { UserPoolId: 'us-east-1_pool1', Username: 'made@x.test' })), /has no \{username\}: AWS needs it/); assert.equal(x.got.at(-1).request.usernameParameter, '{username}');
    const long = await say(() => x.signUp('long@x.test')); assert.match(long, /has no \{####\}/); assert.match(long, /longer than the 140/); assert.doesNotMatch(await say(() => x.signUp('link@x.test')), /AWS needs/);
    await say(async () => assert.deepEqual((await x.signUp('no@x.test')).json, { __type: 'UserLambdaValidationException', message: 'CustomMessage failed with error no words.' })); assert.ok(x.user('no@x.test'));
  } finally { await x.close(); }
});
