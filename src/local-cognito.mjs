// Cognito in a local run: passes every request on to the stand-in, and calls the pool's triggers around those that have them.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { signedRequest } from '../runtime/websocket-gateway.mjs';
import { localAws } from './local-aws.mjs';
import { changeTokens, claimsOf, originalToken, publicJwk } from './local-tokens.mjs';

export const calledTriggers = ['PreSignUp', 'PostConfirmation', 'PreAuthentication', 'PostAuthentication', 'PreTokenGeneration', 'UserMigration', 'CustomMessage'];
const maximum = 1024 * 1024, prefix = 'AWSCognitoIdentityProviderService.';
// Operations that a browser or phone calls itself: AWS takes these without a signature.
const open = new Set(`SignUp ConfirmSignUp ResendConfirmationCode InitiateAuth RespondToAuthChallenge ForgotPassword ConfirmForgotPassword GetUser DeleteUser
  UpdateUserAttributes DeleteUserAttributes GetUserAttributeVerificationCode VerifyUserAttribute ChangePassword GlobalSignOut RevokeToken GetTokensFromRefreshToken
  AssociateSoftwareToken VerifySoftwareToken SetUserMFAPreference SetUserSettings GetUserAuthFactors ConfirmDevice GetDevice ListDevices ForgetDevice UpdateDeviceStatus
  StartWebAuthnRegistration CompleteWebAuthnRegistration ListWebAuthnCredentials DeleteWebAuthnCredential`.split(/\s+/));
const object = list => Object.fromEntries((Array.isArray(list) ? list : []).map(x => [x.Name, x.Value]));
const refuse = (code, message) => { throw Object.assign(Error(message), { code, shown: true }); };

// pools: id -> { resource, region, triggers: { PreSignUp: workload, … }, tokenVersion }; clients: client id -> pool id; rotating: the clients that ask for refresh token rotation.
export async function startCognito({ pools, clients, rotating = new Set(), config, invoke }) {
  const aws = localAws(config), credentials = [{ accessKeyId: 'test-key', secretAccessKey: 'test-secret' }];
  const call = async (UserPoolId, trigger, source, userName, clientId, request, version = '1') => {
    const { region, triggers } = pools.get(UserPoolId); if (!triggers[trigger]) return {};
    const event = { version, region, userPoolId: UserPoolId, userName, callerContext: { awsSdkVersion: 'aws-sdk-unknown-unknown', clientId: clientId ?? 'CLIENT_ID_NOT_APPLICABLE' }, triggerSource: `${trigger === 'PreTokenGeneration' ? 'TokenGeneration' : trigger}_${source}`, request, response: {} };
    let answer;
    try { answer = await invoke(triggers[trigger], event, { timeoutSeconds: 5 }); } // Cognito waits no longer
    catch (error) {
      if (error.functionMessage === undefined) refuse('UnexpectedLambdaException', `${trigger} did not answer.`);
      refuse('UserLambdaValidationException', `${trigger} failed with error ${error.functionMessage}.`);
    }
    if (answer === null || typeof answer !== 'object') refuse('InvalidLambdaResponseException', 'Unrecognizable lambda output');
    return answer.response ?? {};
  };
  const find = async (UserPoolId, Username) => { const u = await aws.call('cognito-idp', 'AdminGetUser', { UserPoolId, Username }); return { name: u.Username, attributes: { ...object(u.UserAttributes), 'cognito:user_status': u.UserStatus } }; };
  const confirmed = async (pool, p, source) => {
    if (!pools.get(pool).triggers.PostConfirmation) return;
    const user = await find(pool, p.Username);
    await call(pool, 'PostConfirmation', source, user.name, p.ClientId, { userAttributes: user.attributes, ...(p.ClientMetadata ? { clientMetadata: p.ClientMetadata } : {}) });
  };
  const signUp = (pool, p, source, attributes = p.UserAttributes) => call(pool, 'PreSignUp', source, p.Username, p.ClientId, { userAttributes: object(attributes), validationData: p.ValidationData ? object(p.ValidationData) : null, ...(p.ClientMetadata ? { clientMetadata: p.ClientMetadata } : {}) });
  const verify = async (pool, Username, response) => {
    const UserAttributes = [['autoVerifyEmail', 'email_verified'], ['autoVerifyPhone', 'phone_number_verified']].filter(([k]) => response[k] === true).map(([, Name]) => ({ Name, Value: 'true' }));
    if (UserAttributes.length) await aws.call('cognito-idp', 'AdminUpdateUserAttributes', { UserPoolId: pool, Username, UserAttributes });
  };
  // Nothing is sent in a local run. The terminal shows what the function wrote, with the placeholder instead of the code.
  const message = async (pool, p, source, metadata) => {
    if (!pools.get(pool).triggers.CustomMessage) return;
    const user = await find(pool, p.Username), code = '{####}', named = source === 'AdminCreateUser' ? { usernameParameter: '{username}' } : {};
    const answer = await call(pool, 'CustomMessage', source, user.name, p.ClientId, { userAttributes: user.attributes, codeParameter: code, linkParameter: '{##Click Here##}', ...named, ...(metadata ? { clientMetadata: metadata } : {}) });
    const say = line => console.error(`[${pools.get(pool).resource}] ${line}`);
    for (const [key, most] of [['emailMessage', 20000], ['smsMessage', 140]]) {
      const text = answer[key]; if (typeof text !== 'string' || !text) continue;
      say(`CustomMessage_${source} ${key}${key === 'emailMessage' && typeof answer.emailSubject === 'string' ? `, subject "${answer.emailSubject}"` : ''}:\n${text}`);
      const missing = [code, ...Object.values(named)].filter(x => !text.includes(x) && !(x === code && key === 'emailMessage' && /\{##.*?##\}/.test(text)));
      if (missing.length) say(`${key} has no ${missing.join(' and no ')}: AWS needs it there`);
      if ([...text].length > most) say(`${key} is longer than the ${most} characters that AWS allows`);
    }
  };
  // Makes a user that only the function knows. Two requests for the same user at once ask the function once.
  const moving = new Map();
  const migrate = (pool, p, Username, source, request) => {
    const key = JSON.stringify([pool, Username]); if (moving.has(key)) return moving.get(key);
    const work = (async () => {
      const answer = await call(pool, 'UserMigration', source, Username, p.ClientId, request);
      if (!answer.userAttributes || typeof answer.userAttributes !== 'object') return; // the function does not know this user either
      const user = { UserPoolId: pool, Username: answer.username ?? Username }, stays = answer.finalUserStatus === 'CONFIRMED' && request.password !== undefined; let made = false;
      try {
        await aws.call('cognito-idp', 'AdminCreateUser', { ...user, MessageAction: 'SUPPRESS', UserAttributes: Object.entries(answer.userAttributes).map(([Name, Value]) => ({ Name, Value: String(Value) })) }); made = true;
        await aws.call('cognito-idp', 'AdminSetUserPassword', { ...user, Password: stays ? request.password : `Aa1!${randomBytes(16).toString('hex')}`, Permanent: true });
        if (!stays) await aws.call('cognito-idp', 'AdminResetUserPassword', user);
      } catch (error) {
        if (made) await aws.call('cognito-idp', 'AdminDeleteUser', user).catch(() => {});
        console.error(`[${pools.get(pool).resource}] UserMigration: the stand-in did not take the user (${error.message}). ${stays ? "Does the password follow the pool's policy?" : 'A user who must set a new password needs a verified email or phone number.'}`);
        refuse('UserNotFoundException', `Exception migrating user in app client ${p.ClientId}`);
      }
    })().finally(() => moving.delete(key));
    moving.set(key, work); return work;
  };
  const ask = (pool, Username) => find(pool, Username).catch(error => { if (error.code === 'UserNotFoundException') return null; throw error; });
  const mustReset = user => user?.attributes['cognito:user_status'] === 'RESET_REQUIRED';
  // Every answer that holds tokens goes through here.
  const tokens = async (pool, p, done, source, metadata) => {
    const result = done.ok && pools.get(pool).triggers.PreTokenGeneration && done.json().AuthenticationResult; if (!result) return done.reply;
    const id = claimsOf(result.IdToken ?? ''), access = claimsOf(result.AccessToken ?? ''), version = pools.get(pool).tokenVersion ?? '1', clientId = p.ClientId ?? access?.client_id ?? id?.aud;
    const user = await find(pool, access?.username ?? id?.['cognito:username'] ?? id?.sub);
    const groupConfiguration = { groupsToOverride: id?.['cognito:groups'] ?? [], iamRolesToOverride: id?.['cognito:roles'] ?? [], preferredRole: id?.['cognito:preferred_role'] ?? null };
    const response = await call(pool, 'PreTokenGeneration', source, user.name, clientId, { userAttributes: user.attributes, groupConfiguration, ...(version === '1' ? {} : { scopes: String(access?.scope ?? '').split(' ').filter(Boolean) }), ...(metadata ? { clientMetadata: metadata } : {}) }, version);
    return { ...done.reply, body: JSON.stringify({ ...done.json(), AuthenticationResult: changeTokens(result, response, version, clientId) }) };
  };
  // pass() sends the request on and answers { ok, json(), reply }. Returns the reply for the caller.
  const around = {
    async SignUp(pool, p, pass) {
      const response = await signUp(pool, p, 'SignUp'), done = await pass(); if (!done.ok) return done.reply;
      await verify(pool, p.Username, response);
      if (response.autoConfirmUser !== true) { if (done.json().CodeDeliveryDetails) await message(pool, p, 'SignUp', p.ClientMetadata); return done.reply; }
      await aws.call('cognito-idp', 'AdminConfirmSignUp', { UserPoolId: pool, Username: p.Username });
      await confirmed(pool, p, 'ConfirmSignUp');
      const { CodeDeliveryDetails, ...rest } = done.json(); return { ...done.reply, body: JSON.stringify({ ...rest, UserConfirmed: true }) };
    },
    async AdminCreateUser(pool, p, pass) { if (p.MessageAction !== 'RESEND') await signUp(pool, p, 'AdminCreateUser'); const done = await pass(); if (done.ok && p.MessageAction !== 'SUPPRESS') await message(pool, p, 'AdminCreateUser'); return done.reply; },
    async ConfirmSignUp(pool, p, pass) { const done = await pass(); if (done.ok) await confirmed(pool, p, 'ConfirmSignUp'); return done.reply; },
    async ForgotPassword(pool, p, pass) {
      const { triggers } = pools.get(pool); let user = (triggers.UserMigration || triggers.CustomMessage) && await ask(pool, p.Username);
      if (!user && triggers.UserMigration) { await migrate(pool, p, p.Username, 'ForgotPassword', p.ClientMetadata ? { clientMetadata: p.ClientMetadata } : {}); user = await ask(pool, p.Username); }
      const done = await pass(); if (done.ok && user) await message(pool, p, 'ForgotPassword', p.ClientMetadata); return done.reply;
    },
    async ConfirmForgotPassword(pool, p, pass) {
      const done = await pass(); if (!done.ok) return done.reply;
      // The stand-in leaves a user that had to set a new password in that state.
      if (pools.get(pool).triggers.UserMigration && mustReset(await ask(pool, p.Username))) await aws.call('cognito-idp', 'AdminSetUserPassword', { UserPoolId: pool, Username: p.Username, Password: p.Password, Permanent: true });
      await confirmed(pool, p, 'ConfirmForgotPassword'); return done.reply;
    },
    async InitiateAuth(pool, p, pass) {
      const { triggers } = pools.get(pool), Username = p.AuthParameters?.USERNAME;
      if (['REFRESH_TOKEN_AUTH', 'REFRESH_TOKEN'].includes(p.AuthFlow)) return tokens(pool, p, await pass(), 'RefreshTokens');
      if (!['USER_PASSWORD_AUTH', 'ADMIN_USER_PASSWORD_AUTH', 'ADMIN_NO_SRP_AUTH'].includes(p.AuthFlow) || !Username) return tokens(pool, p, await pass(), 'Authentication');
      const before = (triggers.PreAuthentication || triggers.UserMigration) && await ask(pool, Username);
      if (before && triggers.PreAuthentication) await call(pool, 'PreAuthentication', 'Authentication', before.name, p.ClientId, { userAttributes: before.attributes, validationData: p.ClientMetadata ?? null });
      if (triggers.UserMigration) {
        if (!before) await migrate(pool, p, Username, 'Authentication', { password: p.AuthParameters.PASSWORD, validationData: p.ClientMetadata ?? null });
        if (mustReset(before || await ask(pool, Username))) refuse('PasswordResetRequiredException', 'Password reset required for the user');
      }
      const done = await pass(), after = done.ok && done.json().AuthenticationResult && triggers.PostAuthentication && await ask(pool, Username);
      if (after) await call(pool, 'PostAuthentication', 'Authentication', after.name, p.ClientId, { userAttributes: after.attributes, newDeviceUsed: false, ...(p.ClientMetadata ? { clientMetadata: p.ClientMetadata } : {}) });
      return tokens(pool, p, done, 'Authentication');
    },
    RespondToAuthChallenge: async (pool, p, pass) => tokens(pool, p, await pass(), p.ChallengeName === 'NEW_PASSWORD_REQUIRED' ? 'NewPasswordChallenge' : 'Authentication', p.ClientMetadata),
    async GetTokensFromRefreshToken(pool, p, pass) {
      let done = await pass();
      // A stand-in may not know this newer operation: then it says so without a Cognito error. The older refresh gives the same tokens.
      if (!done.ok && !done.error() && typeof p.RefreshToken === 'string' && p.ClientSecret === undefined) {
        done = await pass('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', ClientId: p.ClientId, AuthParameters: { REFRESH_TOKEN: p.RefreshToken } });
        // With rotation the answer must hold a refresh token. The stand-in cannot replace it, so the same one stays valid.
        if (done.ok && rotating.has(p.ClientId)) { const answer = done.json(); answer.AuthenticationResult.RefreshToken ??= p.RefreshToken; const body = JSON.stringify(answer); done = { ...done, json: () => JSON.parse(body), reply: { ...done.reply, body } }; }
      }
      return tokens(pool, p, done, 'RefreshTokens', p.ClientMetadata);
    },
  };
  // These name their user in the tokens or the session, not in a field of the request.
  const unnamed = new Set(['InitiateAuth', 'AdminInitiateAuth', 'RespondToAuthChallenge', 'AdminRespondToAuthChallenge', 'GetTokensFromRefreshToken']);
  around.AdminRespondToAuthChallenge = around.RespondToAuthChallenge;
  around.AdminConfirmSignUp = around.ConfirmSignUp; around.AdminInitiateAuth = around.InitiateAuth;

  const passed = async response => { const body = Buffer.from(await response.arrayBuffer()), headers = Object.fromEntries([...response.headers].filter(([k]) => !['content-length', 'content-encoding', 'transfer-encoding', 'connection', 'keep-alive', 'date', 'server'].includes(k)));
    return { ok: response.ok, json: () => JSON.parse(body), error: () => { try { return JSON.parse(body).__type; } catch { return undefined; } }, reply: { status: response.status, headers, body } }; };
  const server = http.createServer(async (req, res) => {
    const send = ({ status, headers = { 'content-type': 'application/x-amz-json-1.1' }, body }) => res.writeHead(status, headers).end(body);
    const fail = (code, message, status = 400) => send({ status, body: JSON.stringify({ __type: code, message }) });
    try {
      if (req.method === 'GET' && /^\/[A-Za-z0-9_-]+\/\.well-known\/(?:jwks\.json|openid-configuration)$/.test(req.url)) {
        const done = await passed(await aws.pass(req.url)); if (!done.ok) return send(done.reply);
        // moto names its own address for the keys
        if (!req.url.endsWith('jwks.json')) return send({ ...done.reply, body: JSON.stringify({ ...done.json(), jwks_uri: `http://${req.headers.host}/${req.url.split('/')[1]}/.well-known/jwks.json` }) });
        const keys = done.json(); return send({ ...done.reply, body: JSON.stringify({ ...keys, keys: [...(keys.keys ?? []), publicJwk()] }) });
      }
      const chunks = []; let size = 0; for await (const chunk of req) { size += chunk.length; if (size > maximum) return fail('RequestEntityTooLargeException', 'At most 1 MB', 413); chunks.push(chunk); }
      const body = Buffer.concat(chunks), target = req.headers['x-amz-target'] ?? '', operation = target.startsWith(prefix) ? target.slice(prefix.length) : '';
      if (req.method !== 'POST' || req.url !== '/' || !/^[A-Za-z]+$/.test(operation)) return fail('UnknownOperationException', 'Not a Cognito user pools request');
      const signed = req.headers.authorization !== undefined;
      const region = /Credential=[^/]+\/\d{8}\/([^/]+)\/cognito-idp\//.exec(req.headers.authorization ?? '')?.[1];
      if (signed ? !credentials.some(c => signedRequest(req, body, { ...c, region }, 'cognito-idp')) : !open.has(operation)) return fail(signed ? 'UnrecognizedClientException' : 'MissingAuthenticationTokenException', 'The request is not signed with the keys of this run', 403);
      let p, sent = body; try { p = JSON.parse(body); } catch { /* the stand-in says what is wrong with it */ }
      if (typeof p?.AccessToken === 'string' && originalToken(p.AccessToken) !== p.AccessToken) sent = Buffer.from(JSON.stringify({ ...p, AccessToken: originalToken(p.AccessToken) }));
      const pass = async (other, input) => passed(await aws.pass('/', other ? { operation: other, body: Buffer.from(JSON.stringify(input)), signed } : { operation, body: sent, signed }));
      const pool = p && typeof p === 'object' ? p.UserPoolId ?? clients.get(p.ClientId) : undefined;
      send(Object.hasOwn(around, operation) && pools.has(pool) && (unnamed.has(operation) || typeof p.Username === 'string') ? await around[operation](pool, p, pass) : (await pass()).reply);
    } catch (error) { if (!res.headersSent) fail(/Exception$/.test(error.code ?? '') ? error.code : 'InternalErrorException', error.shown ? error.message : 'The request to the stand-in failed', /Exception$/.test(error.code ?? '') ? 400 : 500); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  // For users that the config seeds: they count as signed up.
  const seeding = { before: (pool, user, attributes) => pools.has(pool) ? signUp(pool, { Username: user }, 'SignUp', attributes) : {}, after: (pool, user) => pools.has(pool) ? confirmed(pool, { Username: user }, 'ConfirmSignUp') : undefined };
  return { server, credentials, seeding, url: `http://127.0.0.1:${server.address().port}` };
}
