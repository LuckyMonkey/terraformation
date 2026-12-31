import { createPublicKey, verify } from 'node:crypto';

// Discovery and keys are kept for two hours per issuer; an unknown key id gets one forced refresh.
export function jwtVerifier(issuers = {}) {
  const cache = new Map();
  async function keys(issuer, refresh = false) {
    const kept = cache.get(issuer); if (!refresh && kept && Date.now() - kept.at < 7200_000) return kept.keys;
    const base = issuers[issuer] ?? issuer;
    const discoveryUrl = new URL(`${String(base).replace(/\/$/, '')}/.well-known/openid-configuration`);
    const get = async url => { const response = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: 'error' }); if (!response.ok) throw Error('issuer unavailable'); return response.json(); };
    // Cognito keeps its keys at one known address below the issuer; stand-ins for it often serve only that.
    const cognito = issuers[issuer] && /^https:\/\/cognito-idp\.[a-z0-9-]+\.amazonaws\.com\/[^/]+$/.test(issuer);
    const discovery = await get(discoveryUrl).catch(error => { if (!cognito) throw error; return { issuer, jwks_uri: `${issuer}/.well-known/jwks.json` }; });
    if (discovery.issuer !== issuer || typeof discovery.jwks_uri !== 'string') throw Error('invalid discovery');
    let jwks = new URL(discovery.jwks_uri);
    if (issuers[issuer]) {
      const original = new URL(issuer);
      if (jwks.origin === original.origin && (jwks.pathname === original.pathname || jwks.pathname.startsWith(original.pathname.replace(/\/$/, '') + '/'))) {
        jwks = new URL(String(base).replace(/\/$/, '') + jwks.pathname.slice(original.pathname.replace(/\/$/, '').length) + jwks.search);
      }
    }
    const data = await get(jwks);
    if (!Array.isArray(data.keys)) throw Error('invalid keys');
    cache.set(issuer, { keys: data.keys, at: Date.now() }); return data.keys;
  }
  return async (auth, req, query) => {
    try {
      const source = auth.identitySource?.[0];
      const header = /^\$request\.header\.([\w-]+)$/i.exec(source ?? '');
      const param = /^\$request\.querystring\.([\w-]+)$/i.exec(source ?? '');
      let token = header ? req.headers[header[1].toLowerCase()] : param ? new URLSearchParams(query).get(param[1]) : null;
      if (typeof token !== 'string') return { status: 401 };
      token = token.replace(/^Bearer\s+/i, '');
      const parts = token.split('.'); if (parts.length !== 3 || parts.some(p => !/^[A-Za-z0-9_-]+$/.test(p))) return { status: 401 };
      const head = JSON.parse(Buffer.from(parts[0], 'base64url')), claims = JSON.parse(Buffer.from(parts[1], 'base64url'));
      if (!head || head.alg !== 'RS256' || typeof head.kid !== 'string' || !claims || typeof claims !== 'object' || Array.isArray(claims)) return { status: 401 };
      const select = list => list.find(k => k.kid === head.kid && k.kty === 'RSA' && (!k.alg || k.alg === 'RS256') && (!k.use || k.use === 'sig') && (!k.key_ops || k.key_ops.includes('verify')));
      let key = select(await keys(auth.issuer)); if (!key) key = select(await keys(auth.issuer, true));
      if (!key || !verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key, format: 'jwk' }), Buffer.from(parts[2], 'base64url'))) return { status: 401 };
      const now = Date.now() / 1000;
      if (claims.iss !== auth.issuer || typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || claims.exp <= now || ['nbf', 'iat'].some(k => claims[k] !== undefined && (typeof claims[k] !== 'number' || !Number.isFinite(claims[k]) || claims[k] > now))) return { status: 401 };
      const audience = claims.aud !== undefined ? (Array.isArray(claims.aud) ? claims.aud : [claims.aud]) : [claims.client_id];
      if (!auth.audience?.some(a => audience.includes(a))) return { status: 401 };
      const scope = claims.scope ?? claims.scp ?? '', scopes = Array.isArray(scope) ? scope.filter(x => typeof x === 'string') : typeof scope === 'string' ? scope.split(/\s+/).filter(Boolean) : [];
      if (auth.scopes?.length && !auth.scopes.some(s => scopes.includes(s))) return { status: 403 };
      return { jwt: { claims: Object.fromEntries(Object.entries(claims).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])), scopes } };
    } catch { return { status: 401 }; }
  };
}

export function corsHeaders(cors, req, preflight = false) {
  if (!cors || !req.headers.origin) return {};
  const origin = req.headers.origin, origins = cors.AllowOrigins ?? [];
  const allowed = origins.some(x => x === '*' || x === origin || (x === 'https://*' && origin.startsWith('https://')) || (x === 'http://*' && origin.startsWith('http://')));
  if (!allowed) return {};
  const headers = { 'access-control-allow-origin': origins.includes('*') && !cors.AllowCredentials ? '*' : origin, vary: 'Origin' };
  if (cors.AllowCredentials) headers['access-control-allow-credentials'] = 'true';
  if (preflight) {
    if (cors.AllowMethods?.length) headers['access-control-allow-methods'] = cors.AllowMethods.join(',');
    if (cors.AllowHeaders?.length) headers['access-control-allow-headers'] = cors.AllowHeaders.join(',');
    if (cors.MaxAge !== undefined) headers['access-control-max-age'] = String(cors.MaxAge);
  } else if (cors.ExposeHeaders?.length) headers['access-control-expose-headers'] = cors.ExposeHeaders.join(',');
  return headers;
}
