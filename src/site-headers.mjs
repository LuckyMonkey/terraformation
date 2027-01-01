const methods = ['DELETE', 'GET', 'HEAD', 'OPTIONS', 'PATCH', 'POST', 'PUT'];
const security = {
  ReferrerPolicy: { ReferrerPolicy: 'strict-origin-when-cross-origin', Override: false },
  StrictTransportSecurity: { AccessControlMaxAgeSec: 31536000, Override: false },
  ContentTypeOptions: { Override: true },
  FrameOptions: { FrameOption: 'SAMEORIGIN', Override: false },
  XSSProtection: { Protection: true, ModeBlock: true, Override: false },
};
const simple = { AccessControlAllowOrigins: { Items: ['*'] }, OriginOverride: false };
const preflight = { ...simple, AccessControlAllowMethods: { Items: ['ALL'] }, AccessControlExposeHeaders: { Items: ['*'] } };
const managed = new Map([
  ['60669652-455b-4ae9-85a4-c4c02393f86c', { CorsConfig: simple }],
  ['5cc3b908-e619-4b99-88e5-2cf7f45965bd', { CorsConfig: preflight }],
  ['67f7725c-6f97-4210-82d7-5512b31e9d03', { SecurityHeadersConfig: security }],
  ['e61eb60c-9c35-4d20-a928-2b84e02af89c', { CorsConfig: simple, SecurityHeadersConfig: security }],
  ['eaab4381-ed33-4a86-88ca-d9558dc6cd63', { CorsConfig: preflight, SecurityHeadersConfig: security }],
]);

export function responsePolicy(id, policies) {
  if (!id) return {};
  return managed.get(id) ?? policies.find(p => p.id === id && p.kind === 'ResponseHeadersPolicy')?.configuration?.ResponseHeadersPolicyConfig ?? null;
}

function set(headers, name, value, override) {
  if (value !== undefined && (override || !Object.hasOwn(headers, name))) headers[name] = String(value);
}

function originMatches(rule, origin) {
  if (rule === '*') return true;
  const withScheme = rule.includes('://') ? rule : `*://${rule}`;
  const expression = withScheme.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*');
  return new RegExp(`^${expression}$`, 'i').test(origin);
}

function corsHeaders(headers, req, cors) {
  if (!cors || !req.headers.origin) return;
  if (!cors.OriginOverride && Object.keys(headers).some(name => name.startsWith('access-control-'))) return;
  const origin = req.headers.origin;
  const origins = cors.AccessControlAllowOrigins?.Items ?? [];
  const match = origins.find(rule => originMatches(rule, origin));
  if (!match) return;
  const override = cors.OriginOverride;
  set(headers, 'access-control-allow-origin', match === '*' ? '*' : origin, override);
  if (cors.AccessControlAllowCredentials) set(headers, 'access-control-allow-credentials', 'true', override);
  const exposed = cors.AccessControlExposeHeaders?.Items;
  if (exposed?.length) set(headers, 'access-control-expose-headers', exposed.join(', '), override);
  if (req.method !== 'OPTIONS' || !req.headers['access-control-request-method']) return;
  const allowed = cors.AccessControlAllowMethods?.Items ?? [];
  if (allowed.length) set(headers, 'access-control-allow-methods', (allowed.includes('ALL') ? methods : allowed).join(', '), override);
  const allowedHeaders = cors.AccessControlAllowHeaders?.Items;
  if (allowedHeaders?.length) set(headers, 'access-control-allow-headers', allowedHeaders.join(', '), override);
  set(headers, 'access-control-max-age', cors.AccessControlMaxAgeSec, override);
}

function securityHeaders(headers, config = {}) {
  const csp = config.ContentSecurityPolicy;
  if (csp) set(headers, 'content-security-policy', csp.ContentSecurityPolicy, csp.Override);
  const referrer = config.ReferrerPolicy;
  if (referrer) set(headers, 'referrer-policy', referrer.ReferrerPolicy, referrer.Override);
  const frame = config.FrameOptions;
  if (frame) set(headers, 'x-frame-options', frame.FrameOption, frame.Override);
  const content = config.ContentTypeOptions;
  if (content) set(headers, 'x-content-type-options', 'nosniff', content.Override);
  const hsts = config.StrictTransportSecurity;
  if (hsts) {
    const parts = [`max-age=${hsts.AccessControlMaxAgeSec}`];
    if (hsts.IncludeSubdomains) parts.push('includeSubDomains');
    if (hsts.Preload) parts.push('preload');
    set(headers, 'strict-transport-security', parts.join('; '), hsts.Override);
  }
  const xss = config.XSSProtection;
  if (xss) {
    const parts = [xss.Protection ? '1' : '0'];
    if (xss.ModeBlock) parts.push('mode=block');
    if (xss.ReportUri) parts.push(`report=${xss.ReportUri}`);
    set(headers, 'x-xss-protection', parts.join('; '), xss.Override);
  }
}

export function applyResponsePolicy(req, source, policy) {
  const headers = Object.fromEntries(Object.entries(source).map(([name, value]) => [name.toLowerCase(), value]));
  corsHeaders(headers, req, policy.CorsConfig);
  securityHeaders(headers, policy.SecurityHeadersConfig);
  for (const item of policy.CustomHeadersConfig?.Items ?? []) set(headers, item.Header.toLowerCase(), item.Value ?? '', item.Override);
  return headers;
}
