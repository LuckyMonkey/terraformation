import { changeHead, fieldPairs, fields, invokeSiteFunction, pair } from './site-functions.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { readSiteAsset, safeSitePath } from './site-assets.mjs';
import { applyResponsePolicy, responsePolicy } from './site-headers.mjs';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};
const pattern = p => new RegExp('^' + String(p).replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.') + '$');


const replaceBytes = (data, from, to) => {
  if (!from || !data.includes(Buffer.from(from))) return data;
  const parts = [];
  let start = 0;
  let at;
  while ((at = data.indexOf(from, start)) !== -1) {
    parts.push(data.subarray(start, at), Buffer.from(to));
    start = at + Buffer.byteLength(from);
  }
  parts.push(data.subarray(start));
  return Buffer.concat(parts);
};

// Snapshot files at startup, so a watch reload cannot alter the running site's contents.
export async function siteFiles(assembly, deployments, fill, unavailable, transforms = new Map(), openValues = new Map()) {
  const buckets = new Map();
  for (const d of deployments) {
    const name = `${d.stack.name}/${d.id}`;
    const p = fill(d.properties);
    const bucket = p.DestinationBucketName;
    if (typeof bucket !== 'string') {
      unavailable.push({ resource: name, reason: 'site deployment destination is unresolved' });
      continue;
    }
    const files = buckets.get(bucket) ?? new Map();
    buckets.set(bucket, files);
    const budget = { count: 0, bytes: 0 };
    for (const key of p.SourceObjectKeys ?? []) {
      const base = String(key).replace(/\.zip$/, '').split(':').pop();
      if (!base || /[/\\]/.test(base) || base === '.' || base === '..') throw Error(`${name}: site asset name is invalid`);
      const root = path.join(assembly.directory, base.startsWith('asset.') ? base : `asset.${base}`);
      try {
        let asset = root;
        try {
          await fs.lstat(asset);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          asset += '.zip';
        }
        const prefix = p.DestinationBucketKeyPrefix ? safeSitePath(String(p.DestinationBucketKeyPrefix).replace(/\/$/, '')) + '/' : '';
        for (const [rel, original] of await readSiteAsset(asset, budget)) {
          let data = original;
          for (const marker of p.SourceMarkers ?? []) {
            if (typeof marker.Marker !== 'string' || !data.includes(Buffer.from(marker.Marker))) continue;
            if (typeof marker.Value === 'string') data = replaceBytes(data, marker.Marker, marker.Value);
          }
          for (const [from, to] of transforms) data = replaceBytes(data, from, to);
          files.set(prefix + rel, data);
        }
      } catch {
        throw Error(`${name}: site asset ${base} is unavailable or unsafe`);
      }
    }
  }
  for (const [bucket, files] of buckets) {
    for (const data of files.values()) {
      for (const match of data.toString('utf8').matchAll(/\$\{tfm:([^}]+)\}|__TFM_HOOK_([0-9a-f]+)__/g)) {
        const ref = match[1] ?? Buffer.from(match[2], 'hex').toString();
        if (!openValues.has(bucket)) openValues.set(bucket, new Set());
        openValues.get(bucket).add(ref);
      }
    }
  }
  return buckets;
}

const managedPolicies = new Map([
  ['216adef6-5c7f-47e4-b989-5492eafa07d3', { headers: 'all', cookies: 'all', query: 'all' }],
  ['b689b0a8-53d0-40ab-baf2-68738e2966ac', { headers: 'exceptHost', cookies: 'all', query: 'all' }],
  ['59781a5b-3903-41f3-afcb-af62929ccde1', { headers: ['origin'] }],
  ['88a5eaf4-2fd4-4709-b370-b4c650ea3fcf', { headers: ['origin', 'access-control-request-headers', 'access-control-request-method'] }],
  ['acba4595-bd28-49b8-b9fe-13317c0390fa', { headers: ['user-agent', 'referer'] }],
]);

function selection(config, kind) {
  const behavior = config?.[`${kind}Behavior`] ?? 'none';
  const names = config?.[`${kind}s`]?.map(String) ?? [];
  return { behavior, names };
}

export function originPolicy(id, policies) {
  if (!id) return { headers: [], cookies: 'none', query: 'none' };
  if (managedPolicies.has(id)) return managedPolicies.get(id);
  const policy = policies.find(p => p.id === id && p.kind === 'OriginRequestPolicy');
  const config = policy?.configuration?.OriginRequestPolicyConfig;
  if (!config) return null;
  return {
    headers: selection(config.HeadersConfig, 'Header'),
    cookies: selection(config.CookiesConfig, 'Cookie'),
    query: selection(config.QueryStringsConfig, 'QueryString'),
  };
}

const emptyPolicy = { headers: [], cookies: 'none', query: 'none' };
const controlHeaders = ['host', 'origin', 'x-http-method-override', 'x-http-method', 'x-method-override'];
const compressed = { gzip: true, br: true };
const managedCachePolicies = new Map([
  ['658327ea-f89d-4fab-a63d-7e88639e58f6', { ...emptyPolicy, encoding: compressed }],
  ['b2884449-e4de-46a7-ac36-70bc7f1ddd6d', emptyPolicy],
  ['4135ea2d-6df8-44a3-9df3-4b5a84be39ad', emptyPolicy],
  ['83da9c7e-98b4-4e11-a168-04f0df8e2c65', { headers: controlHeaders, cookies: 'all', query: 'none', encoding: compressed }],
  ['4cc15a8a-d715-48a4-82b8-cc0b614638fe', { headers: controlHeaders, cookies: 'all', query: 'all', encoding: compressed }],
  ['2e54312d-136d-493c-8eb9-b001f22f67d2', {
    headers: ['authorization', 'cloudfront-viewer-country', 'host'],
    cookies: 'all', query: 'all', encoding: compressed,
  }],
  ['08627262-05a9-4f76-9ded-b50ca2e3a84f', {
    headers: ['origin'], cookies: 'none',
    query: ['aws.manifestfilter', 'start', 'end', 'm'], encoding: { gzip: true },
  }],
]);

function legacyPolicy(values) {
  if (!values) return emptyPolicy;
  const headers = values.Headers ?? [];
  const cookies = values.Cookies ?? {};
  const keys = values.QueryStringCacheKeys ?? [];
  return {
    headers: headers.includes('*') ? 'all' : headers.map(name => String(name).toLowerCase()),
    cookies: cookies.Forward === 'whitelist' ? (cookies.WhitelistedNames ?? []) : cookies.Forward,
    query: values.QueryString ? (keys.length ? keys : 'all') : 'none',
  };
}

export function cachePolicy(id, policies, forwardedValues) {
  if (!id) return legacyPolicy(forwardedValues);
  if (managedCachePolicies.has(id)) return managedCachePolicies.get(id);
  const policy = policies.find(p => p.id === id && p.kind === 'CachePolicy');
  const config = policy?.configuration?.CachePolicyConfig?.ParametersInCacheKeyAndForwardedToOrigin;
  if (!config) return null;
  return {
    headers: selection(config.HeadersConfig, 'Header'),
    cookies: selection(config.CookiesConfig, 'Cookie'),
    query: selection(config.QueryStringsConfig, 'QueryString'),
    encoding: { gzip: config.EnableAcceptEncodingGzip, br: config.EnableAcceptEncodingBrotli },
  };
}

function requestPolicies(behavior, policies) {
  const origin = originPolicy(behavior.OriginRequestPolicyId, policies);
  const cache = cachePolicy(behavior.CachePolicyId, policies, behavior.ForwardedValues);
  if (!origin || !cache) return null;
  return { origin, cache };
}

function normalizedEncoding(value, encoding) {
  const values = value.toLowerCase().split(',').map(item => item.trim().split(';')[0]);
  const supported = ['br', 'gzip'].filter(name => encoding[name] && values.includes(name));
  return supported.join(',') || 'identity';
}

function selected(name, rule, insensitive = false) {
  if (rule === 'all' || rule === 'exceptHost') return rule !== 'exceptHost' || name !== 'host';
  if (!rule || rule === 'none') return false;
  if (Array.isArray(rule)) return rule.some(item => insensitive ? item.toLowerCase() === name.toLowerCase() : item === name);
  const names = insensitive ? rule.names.map(n => n.toLowerCase()) : rule.names;
  const has = names.includes(insensitive ? name.toLowerCase() : name);
  if (rule.behavior === 'all' || rule.behavior === 'allViewer' || rule.behavior === 'allViewerAndWhitelistCloudFront') return true;
  if (rule.behavior === 'whitelist') return has;
  if (rule.behavior === 'allExcept') return !has;
  return false;
}

function originRequest(req, origin, upstream, policy, upgrade = false) {
  const target = new URL(upstream);
  const headers = {};
  const includes = (name, kind, insensitive = false) => selected(name, policy.cache[kind], insensitive) || selected(name, policy.origin[kind], insensitive);
  for (const [name, value] of Object.entries(req.headers)) {
    if (name !== 'cookie' && includes(name, 'headers', true)) headers[name] = value;
  }
  const cookies = (req.headers.cookie ?? '').split(/;\s*/).filter(c => c && includes(c.split('=')[0], 'cookies'));
  if (cookies.length) headers.cookie = cookies.join('; ');
  if (policy.cache.encoding?.gzip || policy.cache.encoding?.br) {
    if (req.headers['accept-encoding'] !== undefined) headers['accept-encoding'] = normalizedEncoding(req.headers['accept-encoding'], policy.cache.encoding);
    else delete headers['accept-encoding'];
  }
  headers.host ??= origin.domainName;
  headers['user-agent'] ??= 'Amazon CloudFront';
  for (const name of ['content-length', 'transfer-encoding', 'content-type']) {
    if (req.headers[name] !== undefined) headers[name] = req.headers[name];
  }
  if (upgrade) {
    for (const name of ['connection', 'upgrade', 'sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol', 'sec-websocket-extensions']) {
      if (req.headers[name] !== undefined) headers[name] = req.headers[name];
    }
  } else {
    delete headers.connection;
    delete headers.upgrade;
  }
  const [pathname, ...rest] = (req.url ?? '/').split('?');
  const query = rest.join('?').split('&').filter(part => {
    if (!part) return false;
    let name;
    try {
      name = decodeURIComponent(part.split('=')[0].replaceAll('+', ' '));
    } catch {
      name = part.split('=')[0];
    }
    return includes(name, 'query');
  }).join('&');
  return { hostname: '127.0.0.1', port: target.port, method: req.method, path: (origin.originPath || '') + pathname + (query ? `?${query}` : ''), headers };
}

function proxyUpgrade(req, socket, head, options) {
  const out = http.request(options);
  socket.on('error', () => out.destroy());
  out.on('upgrade', (response, upstream, pending) => {
    socket.write(`HTTP/${response.httpVersion} ${response.statusCode} ${response.statusMessage}\r\n`);
    for (let i = 0; i < response.rawHeaders.length; i += 2) {
      socket.write(`${response.rawHeaders[i]}: ${response.rawHeaders[i + 1]}\r\n`);
    }
    socket.write('\r\n');
    if (pending.length) socket.write(pending);
    if (head.length) upstream.write(head);
    upstream.on('error', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
    upstream.on('close', () => socket.destroy());
    socket.pipe(upstream).pipe(socket);
  });
  out.on('response', response => {
    socket.write(`HTTP/1.1 ${response.statusCode} ${response.statusMessage}\r\nConnection: close\r\n\r\n`);
    response.pipe(socket);
  });
  out.on('error', () => socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n'));
  out.end();
}

export function siteUnavailable(name, site, buckets, origins, policies, functions = [], stores = new Map()) {
  const rows = [];
  for (const origin of site.origins) {
    if (!buckets.has(origin.storage) && !origins.has(origin.domainName)) rows.push({ resource: name, reason: `origin ${origin.id} is unavailable` });
  }
  for (const behavior of [site.defaultBehavior, ...site.behaviors].filter(Boolean)) {
    if (behavior.ViewerProtocolPolicy && behavior.ViewerProtocolPolicy !== 'allow-all') {
      rows.push({ resource: name, reason: 'ViewerProtocolPolicy is not enforced locally' });
    }
    for (const association of behavior.FunctionAssociations ?? []) {
      const fn = functions.find(item => item.arn === association.FunctionARN);
      const missingStore = (fn?.keyValueStores ?? []).some(item => !stores.get(item.KeyValueStoreARN));
      if (!fn || fn.runtime !== 'cloudfront-js-2.0' || typeof fn.code !== 'string' || missingStore) {
        rows.push({ resource: name, reason: `CloudFront Function ${association.FunctionARN} is unavailable` });
      }
    }
    if (behavior.LambdaFunctionAssociations?.length) {
      rows.push({ resource: name, reason: 'Lambda@Edge is unavailable locally' });
    }
    if (behavior.ResponseHeadersPolicyId && !responsePolicy(behavior.ResponseHeadersPolicyId, policies)) {
      rows.push({ resource: name, reason: `response headers policy ${behavior.ResponseHeadersPolicyId} is unavailable` });
    }
    if (behavior.OriginRequestPolicyId && !originPolicy(behavior.OriginRequestPolicyId, policies)) {
      rows.push({ resource: name, reason: `origin request policy ${behavior.OriginRequestPolicyId} is unavailable` });
    }
    if (behavior.CachePolicyId && !cachePolicy(behavior.CachePolicyId, policies)) {
      rows.push({ resource: name, reason: `cache policy ${behavior.CachePolicyId} is unavailable` });
    }
  }
  return rows;
}

function eventRequest(req) {
  const [uri, ...query] = (req.url ?? '/').split('?');
  const pairs = Object.entries(req.headers).filter(([name]) => name !== 'cookie');
  const headers = fields(pairs.flatMap(([name, value]) => [value].flat().map(item => [name, item])));
  const cookies = fields((req.headers.cookie ?? '').split(/;\s*/).filter(Boolean).map(pair));
  const querystring = fields(query.join('?').split('&').filter(Boolean).map(pair));
  return { method: req.method, uri, querystring, headers, cookies };
}

function queryText(value) {
  if (typeof value === 'string') return value.replace(/^\?/, '');
  return fieldPairs(value).map(([name, item]) => `${name}=${item}`).join('&');
}

function updateRequest(req, request) {
  if (typeof request?.uri !== 'string' || !request.uri.startsWith('/') || typeof request.method !== 'string') throw Error('Invalid request');
  const query = queryText(request.querystring);
  if (/[\s\x00-\x1f]/.test(request.uri + query)) throw Error('Invalid request');
  const headers = Object.create(null);
  for (const [name, value] of fieldPairs(request.headers)) headers[name] = headers[name] === undefined ? value : `${headers[name]}, ${value}`;
  const cookies = fieldPairs(request.cookies);
  if (cookies.length) headers.cookie = cookies.map(([name, value]) => `${name}=${value}`).join('; ');
  req.url = request.uri + (query ? `?${query}` : '');
  req.method = request.method;
  req.headers = headers;
}

function responseBody(body) {
  if (body === undefined) return undefined;
  const value = body && typeof body === 'object' ? body.data : body;
  if (typeof value !== 'string') throw Error('Invalid body');
  return Buffer.from(value, body.encoding === 'base64' ? 'base64' : 'utf8');
}

function responseParts(response) {
  if (!Number.isInteger(response?.statusCode) || response.statusCode < 200 || response.statusCode > 599) throw Error('Invalid response');
  const message = response.statusDescription;
  if (message !== undefined && typeof message !== 'string') throw Error('Invalid status');
  const headers = Object.create(null);
  for (const [name, value] of fieldPairs(response.headers ?? {})) {
    headers[name] = headers[name] === undefined ? value : [headers[name], value].flat();
  }
  const cookies = fieldPairs(response.cookies ?? {}).map(([name, value, attributes]) => `${name}=${value}${attributes ? `; ${attributes}` : ''}`);
  if (cookies.length) headers['set-cookie'] = cookies;
  return { status: response.statusCode, message, headers, body: responseBody(response.body) };
}

function responseEvent(status, headers) {
  const pairs = Object.entries(headers).flatMap(([name, value]) => [value].flat().map(item => [name.toLowerCase(), String(item)]));
  const cookies = pairs.filter(([name]) => name === 'set-cookie').map(([, value]) => {
    const [first, ...attributes] = value.split(/;\s*/);
    return [...pair(first), attributes.join('; ')];
  });
  return {
    statusCode: status,
    statusDescription: http.STATUS_CODES[status] ?? '',
    headers: fields(pairs.filter(([name]) => name !== 'set-cookie')),
    cookies: fields(cookies),
  };
}

export function siteHandler(site, files, origins, policies = [], functions = [], stores = new Map()) {
  const route = req => {
    const raw = (req.url ?? "/").split("?")[0];
    let pathname;
    try {
      pathname = decodeURIComponent(raw);
    } catch {
      return {};
    }
    if (pathname.includes("\0") || pathname.includes("\\") || /%2f|%5c|%00/i.test(raw) || pathname.split("/").some(x => x === "." || x === "..")) return {};
    const behavior = site.behaviors.find(b => pattern(String(b.PathPattern).replace(/^\//, "")).test(pathname.replace(/^\//, ""))) ?? site.defaultBehavior;
    const origin = site.origins.find(o => o.id === behavior?.TargetOriginId);
    return { pathname, behavior, origin };
  };
  const associated = (behavior, type) => (behavior?.FunctionAssociations ?? []).find(item => item.EventType === type);
  const invoke = (req, behavior, type, parts) => {
    const arn = associated(behavior, type).FunctionARN;
    const fn = functions.find(entry => entry.arn === arn && entry.runtime === 'cloudfront-js-2.0');
    if (!fn) throw Error('Function unavailable');
    const context = {
      eventType: type,
      distributionDomainName: site.domainName ?? 'example.test',
      distributionId: 'local',
      requestId: 'local',
    };
    const viewer = { ip: req.socket.remoteAddress ?? '127.0.0.1' };
    return invokeSiteFunction(fn, { version: '1.0', context, viewer, ...parts }, stores);
  };
  /** Ask the viewer request function, if there is one: it gives a response of its own, or a request that `req` then carries. */
  const viewerRequest = async (req, behavior) => {
    const request = eventRequest(req);
    if (!associated(behavior, 'viewer-request')) return { request };
    const answer = await invoke(req, behavior, 'viewer-request', { request });
    if (answer?.statusCode !== undefined) return { response: responseParts(answer) };
    updateRequest(req, answer);
    return { request: eventRequest(req) };
  };
  const handler = async (req, res) => {
    let { pathname, behavior, origin } = route(req);
    if (pathname === undefined) {
      res.writeHead(403).end();
      return;
    }
    let request;
    try {
      const answer = await viewerRequest(req, behavior);
      if (answer.response) {
        const { status, message, headers, body } = answer.response;
        res.writeHead(status, message, headers).end(req.method === 'HEAD' ? undefined : body);
        return;
      }
      request = answer.request;
    } catch {
      res.writeHead(503).end();
      return;
    }
    pathname = route(req).pathname;
    if (pathname === undefined) {
      res.writeHead(403).end();
      return;
    }
    if (associated(behavior, 'viewer-response')) {
      changeHead(res, async (status, headers) => {
        if (status >= 400) return { status, headers };   // CloudFront does not ask the function about an error
        return responseParts(await invoke(req, behavior, 'viewer-response', { request, response: responseEvent(status, headers) }));
      });
    }
    const policy = responsePolicy(behavior?.ResponseHeadersPolicyId, policies);
    if (!policy) {
      res.writeHead(502).end('Response headers policy is unavailable.');
      return;
    }
    const writeHead = res.writeHead;
    res.writeHead = function (status, headers = {}) {
      return writeHead.call(this, status, applyResponsePolicy(req, headers, policy));
    };
    if (pathname === undefined) {
      res.writeHead(403).end();
      return;
    }
    if (!origin) {
      res.writeHead(502, { 'content-type': 'text/plain' }).end('Origin is unavailable.');
      return;
    }
    const upstream = origins.get(origin.domainName);
    if (upstream) {
      const policy = requestPolicies(behavior, policies);
      if (!policy) {
        res.writeHead(502).end('Request policy is unavailable.');
        return;
      }
      const out = http.request(originRequest(req, origin, upstream, policy), response => {
        res.writeHead(response.statusCode, response.headers);
        response.pipe(res);
      });
      out.on('error', () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      req.on('aborted', () => out.destroy());
      res.on('close', () => {
        if (!res.writableEnded) out.destroy();
      });
      req.pipe(out);
      return;
    }
    const bucket = files.get(origin.storage);
    if (!bucket) {
      res.writeHead(502, { 'content-type': 'text/plain' }).end('Origin is unavailable.');
      return;
    }
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(403).end();
      return;
    }
    let key = path.posix.join(origin.originPath || '', pathname === '/' && site.defaultRootObject ? site.defaultRootObject : pathname).replace(/^\/+/, '');
    const get = async name => {
      if (bucket instanceof Map) return bucket.get(name);
      try { return await bucket(name); } catch (error) {
        if (['NotFound', 'NoSuchKey', '404'].includes(error.code)) return undefined;
        throw error;
      }
    };
    let data;
    try {
      data = await get(key);
    } catch {
      res.writeHead(502).end('Origin is unavailable.');
      return;
    }
    let status = 200;
    if (!data) {
      status = 403;
      const error = site.errorResponses.find(e => Number(e.ErrorCode) === 403);
      if (error?.ResponsePagePath) {
        try {
          data = await get(error.ResponsePagePath.replace(/^\/+/, ''));
        } catch {
          res.writeHead(502).end('Origin is unavailable.');
          return;
        }
        if (data) {
          status = Number(error.ResponseCode ?? 403);
          key = error.ResponsePagePath;
        }
      }
    }
    if (!data) {
      res.writeHead(status).end();
      return;
    }
    const tag = '"' + createHash('md5').update(data).digest('hex') + '"';
    const headers = {
      'content-type': types[path.extname(key).toLowerCase()] ?? 'application/octet-stream',
      etag: tag,
      'accept-ranges': 'bytes',
    };
    if (req.headers['if-none-match']?.split(/\s*,\s*/).includes(tag)) {
      res.writeHead(304, headers).end();
      return;
    }
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0, data.length - Number(range[2]));
      let end = range[1] && range[2] ? Number(range[2]) : data.length - 1;
      end = Math.min(end, data.length - 1);
      if (start > end || start >= data.length) {
        res.writeHead(416, { 'content-range': `bytes */${data.length}` }).end();
        return;
      }
      headers['content-range'] = `bytes ${start}-${end}/${data.length}`;
      data = data.subarray(start, end + 1);
      status = 206;
    }
    headers['content-length'] = data.length;
    res.writeHead(status, headers);
    res.end(req.method === 'HEAD' ? undefined : data);
  };
  handler.upgrade = async (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const refuse = (status, headers = {}, body = '') => {
      const lines = Object.entries(headers).flatMap(([name, value]) => [value].flat().map(item => `${name}: ${item}\r\n`));
      socket.end(Buffer.concat([Buffer.from(`HTTP/1.1 ${status} ${http.STATUS_CODES[status] ?? ''}\r\n${lines.join('')}Connection: close\r\n\r\n`), Buffer.from(body)]));
    };
    const { behavior, origin, pathname } = route(req);
    if (pathname === undefined) return refuse(403);
    const upstream = origin && origins.get(origin.domainName);
    const policy = behavior && requestPolicies(behavior, policies);
    if (!upstream || !policy) return refuse(502);
    try {
      const { response } = await viewerRequest(req, behavior);
      if (response) return refuse(response.status, response.headers, response.body);
    } catch {
      return refuse(503);
    }
    if (route(req).pathname === undefined) return refuse(403);
    proxyUpgrade(req, socket, head, originRequest(req, origin, upstream, policy, true));
  };
  return handler;
}
