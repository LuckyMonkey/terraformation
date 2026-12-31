// Cognito's ID and access tokens, changed as a PreTokenGeneration trigger asks, and signed by a key of this process.
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';

let made;
const own = () => made ??= { kid: `terraformation-${randomUUID()}`, ...generateKeyPairSync('rsa', { modulusLength: 2048 }) };
export const publicJwk = () => ({ ...own().publicKey.export({ format: 'jwk' }), kid: own().kid, alg: 'RS256', use: 'sig' });
export const claimsOf = token => { try { const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url')); return claims && typeof claims === 'object' ? claims : null; } catch { return null; } };
// The stand-in knows only the access tokens that it made itself.
const originals = new Map();
export const originalToken = token => originals.get(token)?.token ?? token;

// What a trigger can never change, by AWS's table.
const fixed = new Set('sub acr amr at_hash auth_time azp exp iat iss jti nbf nonce origin_jti token_use sid identities client_id event_id device_key version username scope'.split(' '));
const list = value => Array.isArray(value) ? value.filter(x => typeof x === 'string') : [];
const signed = claims => {
  const body = [{ kid: own().kid, alg: 'RS256' }, claims].map(x => Buffer.from(JSON.stringify(x)).toString('base64url')).join('.');
  return `${body}.${sign('RSA-SHA256', Buffer.from(body), own().privateKey).toString('base64url')}`;
};
function change(claims, wanted, groups, { access, clientId }) {
  const out = { ...claims }, may = name => !fixed.has(name) && !name.startsWith('cognito:') && !name.startsWith('dev:') && (name !== 'aud' || access);
  for (const [name, value] of Object.entries(wanted?.claimsToAddOrOverride ?? {})) if (may(name) && (name !== 'aud' || value === clientId)) out[name] = value;
  if (groups !== undefined) {
    const set = (name, value) => { if (value?.length) out[name] = value; else delete out[name]; };
    set('cognito:groups', list(groups?.groupsToOverride));
    if (!access) { set('cognito:roles', list(groups?.iamRolesToOverride)); set('cognito:preferred_role', groups?.preferredRole); }
  }
  for (const name of list(wanted?.claimsToSuppress)) {
    if (name === 'cognito:groups') for (const x of ['cognito:groups', 'cognito:roles', 'cognito:preferred_role']) delete out[x];
    else if (may(name) || (name.startsWith('dev:') && !access)) delete out[name];
  }
  if (access && (wanted?.scopesToAdd || wanted?.scopesToSuppress)) {
    const drop = list(wanted.scopesToSuppress), scopes = new Set([...String(out.scope ?? '').split(' ').filter(Boolean), ...list(wanted.scopesToAdd).filter(x => x && !/\s/.test(x))]);
    out.scope = [...scopes].filter(x => !drop.includes(x)).join(' ');
  }
  return out;
}

// result: AuthenticationResult of the stand-in. A token that the trigger does not change stays as it is.
export function changeTokens(result, response, version, clientId) {
  const details = version === '1' ? response.claimsOverrideDetails : response.claimsAndScopeOverrideDetails; if (!details || typeof details !== 'object') return result;
  const groups = Object.hasOwn(details, 'groupOverrideDetails') ? details.groupOverrideDetails : undefined, out = { ...result };
  for (const [name, wanted, access] of [['IdToken', version === '1' ? details : details.idTokenGeneration, false], ['AccessToken', version === '1' ? null : details.accessTokenGeneration, true]]) {
    const claims = typeof result[name] === 'string' && claimsOf(result[name]); if (!claims) continue;
    const next = change(claims, wanted, groups, { access, clientId }); if (JSON.stringify(next) === JSON.stringify(claims)) continue;
    out[name] = signed(next);
    if (access) { const now = Date.now() / 1000; for (const [token, o] of originals) if (o.exp < now) originals.delete(token); originals.set(out[name], { token: result[name], exp: claims.exp ?? now + 86400 }); }
  }
  return out;
}
