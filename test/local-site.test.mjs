import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { readAssembly } from '../src/assembly.mjs';
import { runLocal } from '../src/run.mjs';

test('a local site serves a deployment snapshot and refuses unsafe paths', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-site-')); let run;
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    Object.assign(stack.Resources, {
      Bucket: { Type: 'AWS::S3::Bucket', Properties: { BucketName: 'example-site' } },
      Deployment: { Type: 'Custom::CDKBucketDeployment', Properties: { DestinationBucketName: { Ref: 'Bucket' }, SourceObjectKeys: ['site.zip'], SourceBucketNames: ['assets'] } },
      Site: { Type: 'AWS::CloudFront::Distribution', Properties: { DistributionConfig: { Enabled: true, DefaultRootObject: 'index.html', Origins: [{ Id: 'files', DomainName: { 'Fn::GetAtt': ['Bucket', 'RegionalDomainName'] }, S3OriginConfig: {} }], DefaultCacheBehavior: { TargetOriginId: 'files', ViewerProtocolPolicy: 'redirect-to-https' }, CustomErrorResponses: [{ ErrorCode: 403, ResponseCode: 200, ResponsePagePath: '/index.html' }] } } }
    });
    await fs.writeFile(file, JSON.stringify(stack)); await fs.mkdir(path.join(dir, 'asset.site')); await fs.writeFile(path.join(dir, 'asset.site/index.html'), 'example page'); await fs.writeFile(path.join(dir, 'asset.site/app.js'), 'example script');
    run = await runLocal(await readAssembly(dir)); const base = run.result.addresses.find(x => x.resource === 'Local/Site').address;
    assert.equal(await (await fetch(base + '/')).text(), 'example page'); assert.equal(await (await fetch(base + '/deep')).text(), 'example page');
    const script = await fetch(base + '/app.js'); assert.match(script.headers.get('content-type'), /javascript/); const tag = script.headers.get('etag');
    assert.equal((await fetch(base + '/app.js', { headers: { 'if-none-match': tag } })).status, 304);
    const range = await fetch(base + '/app.js', { headers: { range: 'bytes=0-6' } }); assert.equal(range.status, 206); assert.equal(await range.text(), 'example');
    assert.equal((await fetch(base + '/app.js', { method: 'HEAD' })).headers.get('content-length'), '14');
    for (const hostile of ['/../x', '/%2e%2e/x', '/a/%2e%2e/x', '/%2fetc', '/%5cetc', '/%00', '/a%2fb', '/a%5cb', '/%2E/x', '/%zz']) {
      const status = await new Promise((resolve, reject) => { const req = http.get({ hostname: '127.0.0.1', port: new URL(base).port, path: hostile }, r => { r.resume(); resolve(r.statusCode); }); req.on('error', reject); }); assert.equal(status, 403, hostile);
    }
    assert.ok(run.result.unavailable.some(x => x.reason.includes('ViewerProtocolPolicy')));
  } finally { await run?.close(); await fs.rm(dir, { recursive: true, force: true }); }
});

test('production plan preserves the site and its unsupported local features', async () => {
  const { mapFridge } = await import('../src/targets/fridge.mjs');
  const { deploymentRecord } = await import('../src/record.mjs');
  const { phase2 } = await import('../src/targets/phase2.mjs');
  const assembly = await readAssembly('fixtures/task-board/prod'), plan = mapFridge(assembly);
  phase2(plan, deploymentRecord(assembly));
  assert.equal(plan.sites.length, 1); assert.equal(plan.sites[0].defaultRootObject, 'index.html');
  assert.ok(plan.sites[0].origins.some(o => o.storage === 'frontend-website-bucket'));
  assert.ok(plan.sites[0].origins.some(o => o.id === 'AgentCoreRuntime'));
  assert.equal(plan.functions.length, 3); assert.equal(plan.keyValueStores.length, 1);
  assert.ok(plan.sites[0].defaultBehavior.FunctionAssociations.length);
  assert.ok(plan.sites[0].defaultBehavior.ResponseHeadersPolicyId);
  const { siteUnavailable } = await import('../src/local-site.mjs');
  const reasons = siteUnavailable('production site', plan.sites[0], new Map([['frontend-website-bucket', true]]), new Map(), plan.sitePolicies, plan.functions, new Map(plan.keyValueStores.map(store => [store.arn, {}]))).map(item => item.reason);
  assert.deepEqual([...new Set(reasons)], [
    'origin SameOriginHttpApi is unavailable',
    'origin AgentCoreRuntime is unavailable',
    'ViewerProtocolPolicy is not enforced locally',
  ]);
});

// Minimal stored ZIP; the reader must reject names before exposing any member.
function zipEntry(name, content = 'example') {
  const n = Buffer.from(name), data = Buffer.from(content), local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
  central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(n.length, 28);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length + n.length, 12); end.writeUInt32LE(local.length + n.length + data.length, 16);
  return Buffer.concat([local, n, data, central, n, end]);
}

test('ZIP and folder assets share safe paths and limits', async () => {
  const { readSiteAsset } = await import('../src/site-assets.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-zip-'));
  try {
    const file = path.join(dir, 'asset.zip');
    await fs.writeFile(file, zipEntry('folder/index.html'));
    assert.equal((await readSiteAsset(file, { count: 0, bytes: 0 }))[0][1].toString(), 'example');
    for (const name of ['../x', 'a/../x', '/x', 'a/./x', './x', 'a\\x', 'C:/x', 'a\0x', '..', '.']) {
      await fs.writeFile(file, zipEntry(name));
      await assert.rejects(readSiteAsset(file, { count: 0, bytes: 0 }), undefined, name);
    }
    await fs.mkdir(path.join(dir, 'folder')); await fs.symlink(file, path.join(dir, 'folder/link'));
    await assert.rejects(readSiteAsset(path.join(dir, 'folder'), { count: 0, bytes: 0 }));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('deployment substitutes markers and local addresses without changing binary bytes', async () => {
  const { siteFiles } = await import('../src/local-site.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-values-'));
  try {
    await fs.mkdir(path.join(dir, 'asset.site'));
    await fs.writeFile(path.join(dir, 'asset.site', 'config'), Buffer.concat([Buffer.from([255]), Buffer.from(' MARK https://api.example.test ')]));
    const deployments = [{ stack: { name: 'Example' }, id: 'Deploy', properties: { DestinationBucketName: 'bucket', DestinationBucketKeyPrefix: 'prefix', SourceObjectKeys: ['site.zip'], SourceMarkers: [{ Marker: 'MARK', Value: 'ready' }] } }];
    const buckets = await siteFiles({ directory: dir }, deployments, x => x, [], new Map([['https://api.example.test', 'http://127.0.0.1:1234']]));
    assert.deepEqual(buckets.get('bucket').get('prefix/config'), Buffer.concat([Buffer.from([255]), Buffer.from(' ready http://127.0.0.1:1234 ')]));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('watch reloads site-only changes at the same address and retains a working snapshot on failure', async () => {
  const { watchLocal } = await import('../src/watch.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-site-watch-')); let run;
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json'), stack = JSON.parse(await fs.readFile(file));
    Object.assign(stack.Resources, {
      Bucket: { Type: 'AWS::S3::Bucket', Properties: { BucketName: 'example-site' } },
      Deployment: { Type: 'Custom::CDKBucketDeployment', Properties: { DestinationBucketName: { Ref: 'Bucket' }, SourceObjectKeys: ['site.zip'] } },
      Site: { Type: 'AWS::CloudFront::Distribution', Properties: { DistributionConfig: { DefaultRootObject: 'index.html', Origins: [{ Id: 'files', DomainName: { 'Fn::GetAtt': ['Bucket', 'RegionalDomainName'] }, S3OriginConfig: {} }], DefaultCacheBehavior: { TargetOriginId: 'files' } } } }
    });
    await fs.writeFile(file, JSON.stringify(stack)); await fs.mkdir(path.join(dir, 'asset.site')); const page = path.join(dir, 'asset.site/index.html'); await fs.writeFile(page, 'first');
    run = await watchLocal(await readAssembly(dir), {}, { quiet: 30, say: () => {} }); const base = run.result.addresses.find(x => x.resource === 'Local/Site').address;
    await fs.writeFile(page, 'second');
    const deadline = Date.now() + 5000; let text;
    do { await new Promise(r => setTimeout(r, 40)); text = await (await fetch(base)).text(); } while (text !== 'second' && Date.now() < deadline);
    assert.equal(text, 'second'); assert.equal(run.result.addresses.find(x => x.resource === 'Local/Site').address, base);
    await fs.symlink(page, path.join(dir, 'asset.site/link')); await new Promise(r => setTimeout(r, 300));
    assert.equal(await (await fetch(base)).text(), 'second');
  } finally { await run?.close(); await fs.rm(dir, { recursive: true, force: true }); }
});

test('origin request policies filter headers, cookies, and query strings', async () => {
  const { siteHandler } = await import('../src/local-site.mjs');
  const upstream = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ headers: req.headers, url: req.url }));
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const origin = { id: 'api', domainName: 'api.example.test', originPath: '/stage' };
  const behavior = { TargetOriginId: 'api' };
  const site = { origins: [origin], behaviors: [], defaultBehavior: behavior };
  const custom = { id: 'custom', kind: 'OriginRequestPolicy', configuration: { OriginRequestPolicyConfig: {
    HeadersConfig: { HeaderBehavior: 'whitelist', Headers: ['X-Keep'] },
    CookiesConfig: { CookieBehavior: 'allExcept', Cookies: ['drop'] },
    QueryStringsConfig: { QueryStringBehavior: 'whitelist', QueryStrings: ['keep'] },
  } } };
  const proxy = http.createServer(siteHandler(site, new Map(), new Map([[origin.domainName, `http://127.0.0.1:${upstream.address().port}`]]), [custom]));
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const ask = async id => {
    behavior.OriginRequestPolicyId = id;
    const response = await fetch(`http://127.0.0.1:${proxy.address().port}/path?keep=1&drop=2&keep=3`, { headers: { host: 'viewer.example.test', origin: 'https://example.test', 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-keep', 'x-keep': 'yes', cookie: 'keep=1; drop=2', 'user-agent': 'viewer', referer: 'https://example.test/' } });
    return response.json();
  };
  try {
    const all = await ask('216adef6-5c7f-47e4-b989-5492eafa07d3');
    assert.equal(all.headers.host, `127.0.0.1:${proxy.address().port}`);
    assert.equal(all.headers.cookie, 'keep=1; drop=2');
    assert.equal(all.url, '/stage/path?keep=1&drop=2&keep=3');
    const except = await ask('b689b0a8-53d0-40ab-baf2-68738e2966ac');
    assert.equal(except.headers.host, 'api.example.test');
    assert.equal(except.headers['x-keep'], 'yes');
    for (const [id, allowed] of [
      ['59781a5b-3903-41f3-afcb-af62929ccde1', ['origin']],
      ['88a5eaf4-2fd4-4709-b370-b4c650ea3fcf', ['origin', 'access-control-request-method', 'access-control-request-headers']],
      ['acba4595-bd28-49b8-b9fe-13317c0390fa', ['referer']],
    ]) {
      const result = await ask(id);
      for (const name of ['origin', 'access-control-request-method', 'access-control-request-headers', 'referer']) assert.equal(Boolean(result.headers[name]), allowed.includes(name), `${id} ${name}`);
      assert.equal(result.url, '/stage/path');
      assert.equal(result.headers.cookie, undefined);
    }
    const absent = await ask(undefined);
    assert.equal(absent.headers['x-keep'], undefined);
    assert.equal(absent.url, '/stage/path');
    const own = await ask('custom');
    assert.equal(own.headers['x-keep'], 'yes');
    assert.equal(own.headers.origin, undefined);
    assert.equal(own.headers.cookie, 'keep=1');
    assert.equal(own.url, '/stage/path?keep=1&keep=3');
    custom.configuration.OriginRequestPolicyConfig.CookiesConfig = { CookieBehavior: 'whitelist', Cookies: ['drop'] };
    custom.configuration.OriginRequestPolicyConfig.QueryStringsConfig = { QueryStringBehavior: 'allExcept', QueryStrings: ['drop'] };
    const excluded = await ask('custom');
    assert.equal(excluded.headers.cookie, 'drop=2');
    assert.equal(excluded.url, '/stage/path?keep=1&keep=3');
    behavior.OriginRequestPolicyId = 'unknown';
    assert.equal((await fetch(`http://127.0.0.1:${proxy.address().port}/`)).status, 502);
  } finally {
    proxy.closeAllConnections();
    upstream.closeAllConnections();
    await Promise.all([new Promise(resolve => proxy.close(resolve)), new Promise(resolve => upstream.close(resolve))]);
  }
});

test('site proxies HTTP and WebSocket API requests to local functions', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-site-api-'));
  let run;
  let socket;
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json');
    const stack = JSON.parse(await fs.readFile(file));
    stack.Resources.Policy = { Type: 'AWS::CloudFront::OriginRequestPolicy', Properties: { OriginRequestPolicyConfig: {
      Name: 'example', HeadersConfig: { HeaderBehavior: 'allViewer' }, CookiesConfig: { CookieBehavior: 'all' }, QueryStringsConfig: { QueryStringBehavior: 'all' },
    } } };
    stack.Resources.Site = { Type: 'AWS::CloudFront::Distribution', Properties: { DistributionConfig: {
      Origins: [
        { Id: 'http', DomainName: { 'Fn::Join': ['', [{ Ref: 'Api' }, '.execute-api.us-east-1.amazonaws.com']] }, OriginPath: '/prefix', CustomOriginConfig: {} },
        { Id: 'socket', DomainName: { 'Fn::Join': ['', [{ Ref: 'SocketApi' }, '.execute-api.us-east-1.amazonaws.com']] }, CustomOriginConfig: {} },
        { Id: 'outside', DomainName: 'outside.example.test', CustomOriginConfig: {} },
      ],
      DefaultCacheBehavior: { TargetOriginId: 'http', OriginRequestPolicyId: { Ref: 'Policy' } },
      CacheBehaviors: [{ PathPattern: '/live*', TargetOriginId: 'socket', OriginRequestPolicyId: '216adef6-5c7f-47e4-b989-5492eafa07d3' }, { PathPattern: '/outside*', TargetOriginId: 'outside' }],
    } } };
    await fs.writeFile(file, JSON.stringify(stack));
    run = await runLocal(await readAssembly(dir));
    const base = run.result.addresses.find(x => x.resource === 'Local/Site').address;
    const response = await fetch(base + '/hello?a=1&a=2', { method: 'POST', headers: { 'content-type': 'text/plain', 'x-example': 'value', cookie: 'a=b' }, body: 'example body' });
    const answer = await response.json();
    assert.equal(answer.event.rawPath, '/prefix/hello');
    assert.equal(answer.event.rawQueryString, 'a=1&a=2');
    assert.equal(answer.event.body, 'example body');
    const tooLarge = await fetch(base + '/large', { method: 'POST', body: 'x'.repeat(6 * 1024 * 1024 + 1) });
    assert.equal(tooLarge.status, 413);
    assert.equal(answer.event.headers['x-example'], 'value');
    assert.deepEqual(answer.event.cookies, ['a=b']);
    assert.equal((await fetch(base + '/outside')).status, 502);
    assert.ok(run.result.unavailable.some(x => x.reason.includes('origin outside is unavailable')));
    socket = new WebSocket(base.replace('http:', 'ws:') + '/live');
    const message = new Promise((resolve, reject) => {
      socket.onopen = () => socket.send('{}');
      socket.onmessage = event => resolve(event.data);
      socket.onerror = reject;
      setTimeout(() => reject(Error('WebSocket timeout')), 4000).unref();
    });
    assert.equal(await message, 'socket-answer');
    socket.close();
    await run.close();
    const { watchLocal } = await import('../src/watch.mjs');
    run = await watchLocal(await readAssembly(dir), {}, { say: () => {} });
    const watchBase = run.result.addresses.find(x => x.resource === 'Local/Site').address;
    socket = new WebSocket(watchBase.replace('http:', 'ws:') + '/live');
    const watchMessage = new Promise((resolve, reject) => {
      socket.onopen = () => socket.send('{}');
      socket.onmessage = event => resolve(event.data);
      socket.onerror = reject;
      setTimeout(() => reject(Error('watch WebSocket timeout')), 4000).unref();
    });
    assert.equal(await watchMessage, 'socket-answer');
  } finally {
    socket?.close();
    await run?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('site proxy streams requests and responses before either body ends', async () => {
  const { siteHandler } = await import('../src/local-site.mjs');
  const upstream = http.createServer((req, res) => {
    req.once('data', chunk => {
      res.writeHead(200);
      res.write(chunk);
      req.pipe(res);
    });
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const site = { origins: [{ id: 'api', domainName: 'api.example.test' }], behaviors: [], defaultBehavior: { TargetOriginId: 'api' } };
  const proxy = http.createServer(siteHandler(site, new Map(), new Map([['api.example.test', `http://127.0.0.1:${upstream.address().port}`]])));
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  try {
    const result = await new Promise((resolve, reject) => {
      const request = http.request({ hostname: '127.0.0.1', port: proxy.address().port, method: 'POST', path: '/' }, response => {
        let received = '';
        response.on('data', chunk => {
          received += chunk;
          if (received === 'first') request.end('second');
        });
        response.on('end', () => resolve(received));
      });
      request.on('error', reject);
      request.setTimeout(3000, () => request.destroy(Error('proxy buffered the stream')));
      request.write('first');
    });
    assert.equal(result, 'firstsecond');
  } finally {
    proxy.closeAllConnections();
    upstream.closeAllConnections();
    await Promise.all([new Promise(resolve => proxy.close(resolve)), new Promise(resolve => upstream.close(resolve))]);
  }
});

test('response headers policy applies to deployed files, preflights, and error pages', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-site-headers-'));
  let run;
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json');
    const stack = JSON.parse(await fs.readFile(file));
    Object.assign(stack.Resources, {
      Bucket: { Type: 'AWS::S3::Bucket', Properties: { BucketName: 'example-site' } },
      Deployment: { Type: 'Custom::CDKBucketDeployment', Properties: { DestinationBucketName: { Ref: 'Bucket' }, SourceObjectKeys: ['site.zip'] } },
      Headers: { Type: 'AWS::CloudFront::ResponseHeadersPolicy', Properties: { ResponseHeadersPolicyConfig: {
        Name: 'example',
        CustomHeadersConfig: { Items: [{ Header: 'X-Example', Value: 'policy', Override: true }] },
        CorsConfig: {
          AccessControlAllowOrigins: { Items: ['https://*.example.test'] },
          AccessControlAllowMethods: { Items: ['ALL'] },
          AccessControlAllowHeaders: { Items: ['X-Example', 'Authorization'] },
          AccessControlExposeHeaders: { Items: ['ETag'] },
          AccessControlAllowCredentials: true,
          AccessControlMaxAgeSec: 60,
          OriginOverride: true,
        },
        SecurityHeadersConfig: {
          ContentSecurityPolicy: { ContentSecurityPolicy: "default-src 'self'", Override: true },
          ReferrerPolicy: { ReferrerPolicy: 'no-referrer', Override: false },
          StrictTransportSecurity: { AccessControlMaxAgeSec: 300, IncludeSubdomains: true, Preload: true, Override: true },
          ContentTypeOptions: { Override: true },
          FrameOptions: { FrameOption: 'DENY', Override: true },
          XSSProtection: { Protection: true, ModeBlock: true, Override: true },
        },
        ServerTimingHeadersConfig: { Enabled: true, SamplingRate: 100 },
      } } },
      Site: { Type: 'AWS::CloudFront::Distribution', Properties: { DistributionConfig: {
        DefaultRootObject: 'index.html',
        Origins: [{ Id: 'files', DomainName: { 'Fn::GetAtt': ['Bucket', 'RegionalDomainName'] }, S3OriginConfig: {} }],
        DefaultCacheBehavior: { TargetOriginId: 'files', ResponseHeadersPolicyId: { Ref: 'Headers' } },
        CustomErrorResponses: [{ ErrorCode: 403, ResponseCode: 200, ResponsePagePath: '/index.html' }],
      } } },
    });
    await fs.writeFile(file, JSON.stringify(stack));
    await fs.mkdir(path.join(dir, 'asset.site'));
    await fs.writeFile(path.join(dir, 'asset.site/index.html'), 'example page');
    run = await runLocal(await readAssembly(dir));
    const base = run.result.addresses.find(x => x.resource === 'Local/Site').address;
    const response = await fetch(base + '/deep', { headers: { origin: 'https://app.example.test' } });
    assert.equal(await response.text(), 'example page');
    assert.equal(response.headers.get('x-example'), 'policy');
    assert.equal(response.headers.get('access-control-allow-origin'), 'https://app.example.test');
    assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
    assert.equal(response.headers.get('access-control-expose-headers'), 'ETag');
    assert.equal(response.headers.get('access-control-allow-methods'), null);
    assert.equal(response.headers.get('content-security-policy'), "default-src 'self'");
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(response.headers.get('strict-transport-security'), 'max-age=300; includeSubDomains; preload');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('x-xss-protection'), '1; mode=block');
    assert.equal(response.headers.get('server-timing'), null);
    const cached = await fetch(base + '/', { headers: { 'if-none-match': response.headers.get('etag') } });
    assert.equal(cached.status, 304);
    assert.equal(cached.headers.get('x-example'), 'policy');
    const preflight = await fetch(base + '/', { method: 'OPTIONS', headers: { origin: 'https://app.example.test', 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-example' } });
    assert.equal(preflight.status, 403);
    assert.equal(preflight.headers.get('access-control-allow-methods'), 'DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT');
    assert.equal(preflight.headers.get('access-control-allow-headers'), 'X-Example, Authorization');
    assert.equal(preflight.headers.get('access-control-max-age'), '60');
    const denied = await fetch(base, { headers: { origin: 'https://other.test' } });
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
    assert.ok(!run.result.unavailable.some(x => x.reason.includes('response headers policy')));
  } finally {
    await run?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('response headers policy respects origin override flags on API responses', async () => {
  const { siteHandler } = await import('../src/local-site.mjs');
  const upstream = http.createServer((req, res) => {
    res.writeHead(418, { 'X-Keep': 'origin', 'X-Replace': 'origin', 'X-Frame-Options': 'SAMEORIGIN', 'X-Content-Type-Options': 'origin', 'Access-Control-Allow-Origin': 'https://origin.example.test', 'Cache-Control': 'private', 'Server-Timing': 'origin;dur=1' });
    res.end('example');
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const config = {
    CustomHeadersConfig: { Items: [{ Header: 'x-KEEP', Value: 'policy', Override: false }, { Header: 'X-Replace', Value: 'policy', Override: true }] },
    SecurityHeadersConfig: { FrameOptions: { FrameOption: 'DENY', Override: false }, ContentTypeOptions: { Override: true }, XSSProtection: { Protection: false, ReportUri: 'https://example.test/report', Override: false } },
    CorsConfig: { AccessControlAllowOrigins: { Items: ['*'] }, AccessControlAllowCredentials: true, OriginOverride: false },
  };
  const policies = [{ id: 'custom', kind: 'ResponseHeadersPolicy', configuration: { ResponseHeadersPolicyConfig: config } }];
  const behavior = { TargetOriginId: 'api', ResponseHeadersPolicyId: 'custom' };
  const site = { origins: [{ id: 'api', domainName: 'api.example.test' }], behaviors: [], defaultBehavior: behavior };
  const proxy = http.createServer(siteHandler(site, new Map(), new Map([['api.example.test', `http://127.0.0.1:${upstream.address().port}`]]), policies));
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${proxy.address().port}/`;
    const ask = () => fetch(url, { headers: { origin: 'https://app.example.test' } });
    const response = await ask();
    assert.equal(response.status, 418);
    assert.equal(response.headers.get('x-keep'), 'origin');
    assert.equal(response.headers.get('x-replace'), 'policy');
    assert.equal(response.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-xss-protection'), '0; report=https://example.test/report');
    assert.equal(response.headers.get('access-control-allow-origin'), 'https://origin.example.test');
    assert.equal(response.headers.get('access-control-allow-credentials'), null);
    assert.equal(response.headers.get('cache-control'), 'private');
    assert.equal(response.headers.get('server-timing'), 'origin;dur=1');
    config.CorsConfig.OriginOverride = true;
    const overridden = await ask();
    assert.equal(overridden.headers.get('access-control-allow-origin'), '*');
    assert.equal(overridden.headers.get('access-control-allow-credentials'), 'true');
    for (const [id, cors, secured] of [
      ['60669652-455b-4ae9-85a4-c4c02393f86c', true, false],
      ['5cc3b908-e619-4b99-88e5-2cf7f45965bd', true, false],
      ['67f7725c-6f97-4210-82d7-5512b31e9d03', false, true],
      ['e61eb60c-9c35-4d20-a928-2b84e02af89c', true, true],
      ['eaab4381-ed33-4a86-88ca-d9558dc6cd63', true, true],
    ]) {
      behavior.ResponseHeadersPolicyId = id;
      const result = await ask();
      assert.equal(result.headers.get('access-control-allow-origin'), 'https://origin.example.test');
      assert.equal(result.headers.get('x-content-type-options'), secured ? 'nosniff' : 'origin');
      assert.equal(result.headers.get('referrer-policy'), secured ? 'strict-origin-when-cross-origin' : null);
      if (cors) assert.equal(result.headers.get('access-control-allow-credentials'), null);
    }
    behavior.ResponseHeadersPolicyId = 'custom';
    const options = await fetch(url, { method: 'OPTIONS', headers: { origin: 'https://app.example.test', 'access-control-request-method': 'POST' } });
    assert.equal(options.status, 418);
    assert.equal(options.headers.get('access-control-allow-origin'), '*');
    behavior.ResponseHeadersPolicyId = 'unknown';
    assert.equal((await ask()).status, 502);
  } finally {
    proxy.closeAllConnections();
    upstream.closeAllConnections();
    await Promise.all([new Promise(resolve => proxy.close(resolve)), new Promise(resolve => upstream.close(resolve))]);
  }
});

test('provisioned site reads objects from the stand-in and keeps deployment precedence', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-site-bucket-'));
  const objects = new Map([['index.html', 'stand-in page'], ['app.js', 'example script']]);
  const requests = [];
  let exists = false;
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    assert.match(req.headers.authorization, /^AWS4-HMAC-SHA256 Credential=test-key\//);
    if (req.method === 'HEAD') { res.writeHead(exists ? 200 : 404).end(); return; }
    if (req.method === 'PUT') { exists = true; res.end(); return; }
    const key = decodeURIComponent(req.url.slice('/example-site/'.length));
    if (!objects.has(key)) { res.writeHead(404).end(); return; }
    res.end(objects.get(key));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let run;
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json');
    const stack = JSON.parse(await fs.readFile(file));
    Object.assign(stack.Resources, {
      Bucket: { Type: 'AWS::S3::Bucket', Properties: { BucketName: 'example-site' } },
      Site: { Type: 'AWS::CloudFront::Distribution', Properties: { DistributionConfig: {
        DefaultRootObject: 'index.html',
        Origins: [{ Id: 'files', DomainName: { 'Fn::GetAtt': ['Bucket', 'RegionalDomainName'] }, S3OriginConfig: {} }],
        DefaultCacheBehavior: { TargetOriginId: 'files' },
        CustomErrorResponses: [{ ErrorCode: 403, ResponseCode: 200, ResponsePagePath: '/index.html' }],
      } } },
    });
    await fs.writeFile(file, JSON.stringify(stack));
    const config = { provision: true, AWS_ENDPOINT_URL: `http://127.0.0.1:${server.address().port}` };
    run = await runLocal(await readAssembly(dir), config);
    const base = run.result.addresses.find(item => item.resource === 'Local/Site').address;
    assert.equal(await (await fetch(base)).text(), 'stand-in page');
    assert.equal(await (await fetch(base + '/missing')).text(), 'stand-in page');
    const script = await fetch(base + '/app.js');
    assert.match(script.headers.get('content-type'), /javascript/);
    const tag = script.headers.get('etag');
    assert.equal((await fetch(base + '/app.js', { headers: { 'if-none-match': tag } })).status, 304);
    assert.equal((await fetch(base + '/app.js', { method: 'HEAD' })).headers.get('content-length'), '14');
    const range = await fetch(base + '/app.js', { headers: { range: 'bytes=0-6' } });
    assert.equal(range.status, 206);
    assert.equal(await range.text(), 'example');
    const before = requests.length;
    for (const hostile of ['/%2e%2e/x', '/a/%2e%2e/x', '/%2fetc', '/%5cetc', '/%00', '/a%2fb', '/a%5cb', '/%2E/x', '/%zz', '/a/../x']) {
      const status = await new Promise((resolve, reject) => {
        const req = http.get({ hostname: '127.0.0.1', port: new URL(base).port, path: hostile }, response => { response.resume(); resolve(response.statusCode); });
        req.on('error', reject);
      });
      assert.equal(status, 403, hostile);
    }
    assert.equal(requests.length, before);
    await run.close();
    stack.Resources.Deployment = { Type: 'Custom::CDKBucketDeployment', Properties: { DestinationBucketName: { Ref: 'Bucket' }, SourceObjectKeys: ['site.zip'] } };
    await fs.writeFile(file, JSON.stringify(stack));
    await fs.mkdir(path.join(dir, 'asset.site'));
    await fs.writeFile(path.join(dir, 'asset.site/index.html'), 'deployment page');
    run = await runLocal(await readAssembly(dir), config);
    const deployedBase = run.result.addresses.find(item => item.resource === 'Local/Site').address;
    assert.equal(await (await fetch(deployedBase)).text(), 'deployment page');
    assert.equal(await (await fetch(deployedBase + '/app.js')).text(), 'deployment page');
  } finally {
    await run?.close();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('site reports each open deployment value by name and replaces local API addresses', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-site-open-'));
  let run;
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json');
    const stack = JSON.parse(await fs.readFile(file));
    Object.assign(stack.Resources, {
      Bucket: { Type: 'AWS::S3::Bucket', Properties: { BucketName: 'example-site' } },
      Other: { Type: 'AWS::Example::Other' },
      Deployment: { Type: 'Custom::CDKBucketDeployment', Properties: {
        DestinationBucketName: { Ref: 'Bucket' },
        SourceObjectKeys: ['site.zip'],
        SourceMarkers: [
          { Marker: 'API_MARK', Value: { 'Fn::GetAtt': ['Api', 'ApiEndpoint'] } },
          { Marker: 'FIRST_MARK', Value: { 'Fn::GetAtt': ['Other', 'First'] } },
          { Marker: 'SECOND_MARK', Value: { 'Fn::GetAtt': ['Other', 'Second'] } },
          { Marker: 'UNUSED_MARK', Value: { 'Fn::GetAtt': ['Other', 'Unused'] } },
        ],
      } },
      Site: { Type: 'AWS::CloudFront::Distribution', Properties: { DistributionConfig: {
        DefaultRootObject: 'index.html',
        Origins: [{ Id: 'files', DomainName: { 'Fn::GetAtt': ['Bucket', 'RegionalDomainName'] }, S3OriginConfig: {} }],
        DefaultCacheBehavior: { TargetOriginId: 'files' },
      } } },
    });
    await fs.writeFile(file, JSON.stringify(stack));
    await fs.mkdir(path.join(dir, 'asset.site'));
    await fs.writeFile(path.join(dir, 'asset.site/index.html'), 'API_MARK FIRST_MARK SECOND_MARK');
    run = await runLocal(await readAssembly(dir));
    let issues = run.result.unavailable.filter(item => item.resource === 'Local/Site' && item.reason.startsWith('site value'));
    assert.deepEqual(issues.map(item => item.reason), [
      'site value Local/Other.First is unresolved',
      'site value Local/Other.Second is unresolved',
    ]);
    await run.close();
    run = await runLocal(await readAssembly(dir), { values: { 'Local/Other.Second': 'provided' } });
    const base = run.result.addresses.find(item => item.resource === 'Local/Site').address;
    const api = run.result.addresses.find(item => item.resource === 'local-api').address;
    assert.equal(await (await fetch(base)).text(), `${api} \${tfm:Local/Other.First} provided`);
    issues = run.result.unavailable.filter(item => item.resource === 'Local/Site' && item.reason.startsWith('site value'));
    assert.deepEqual(issues, [{ resource: 'Local/Site', reason: 'site value Local/Other.First is unresolved' }]);
  } finally {
    await run?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('CloudFront functions run viewer events with imported key values and recover from failures', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-site-functions-'));
  let run;
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json');
    const stack = JSON.parse(await fs.readFile(file));
    const code = `import cf from 'cloudfront';
      const kv = cf.kvs();
      async function handler(event) {
        const r = event.request;
        if (r.uri === '/throw') throw Error('example');
        if (r.uri === '/loop') while (true) {}
        if (r.uri === '/invalid') return {};
        if (r.uri === '/unsafe') { r.uri = '/%2e%2e/secret'; return r; }
        if (r.uri === '/direct') return { statusCode: 201, headers: { 'x-test': { value: 'direct' } }, body: 'answer' };
        if (r.uri === '/rewrite') {
          if (typeof process !== 'undefined' || typeof require !== 'undefined' || typeof fetch !== 'undefined' || typeof setTimeout !== 'undefined') throw Error('globals');
          if (event.context.eventType !== 'viewer-request' || r.querystring.a.multiValue.length !== 2 || r.cookies.example.value !== 'yes') throw Error('event');
          if (!(await kv.exists('page')) || await kv.exists('missing')) throw Error('exists');
          if ((await kv.meta()).keyCount !== 2 || (await kv.get('json', { format: 'json' })).ok !== true) throw Error('store');
          r.uri = await kv.get('page');
        }
        return r;
      }`;
    Object.assign(stack.Resources, {
      Bucket: { Type: 'AWS::S3::Bucket', Properties: { BucketName: 'example-site' } },
      Deployment: { Type: 'Custom::CDKBucketDeployment', Properties: { DestinationBucketName: { Ref: 'Bucket' }, SourceObjectKeys: ['site.zip'] } },
      Store: { Type: 'AWS::CloudFront::KeyValueStore', Properties: { Name: 'example', ImportSource: { SourceType: 'S3', SourceARN: 'arn:aws:s3:::example.test/store.json' } } },
      RequestFunction: { Type: 'AWS::CloudFront::Function', Properties: { Name: 'request', FunctionCode: code, FunctionConfig: { Runtime: 'cloudfront-js-2.0', KeyValueStoreAssociations: [{ KeyValueStoreARN: { 'Fn::GetAtt': ['Store', 'Arn'] } }] } } },
      ResponseFunction: { Type: 'AWS::CloudFront::Function', Properties: { Name: 'response', FunctionCode: "function handler(event) { event.response.headers['x-viewer'] = { value: event.request.uri }; return event.response; }", FunctionConfig: { Runtime: 'cloudfront-js-2.0' } } },
      Site: { Type: 'AWS::CloudFront::Distribution', Properties: { DistributionConfig: {
        Origins: [{ Id: 'files', DomainName: { 'Fn::GetAtt': ['Bucket', 'RegionalDomainName'] }, S3OriginConfig: {} }],
        DefaultCacheBehavior: { TargetOriginId: 'files', FunctionAssociations: [
          { EventType: 'viewer-request', FunctionARN: { 'Fn::GetAtt': ['RequestFunction', 'FunctionARN'] } },
          { EventType: 'viewer-response', FunctionARN: { 'Fn::GetAtt': ['ResponseFunction', 'FunctionARN'] } },
        ] },
      } } },
    });
    await fs.writeFile(file, JSON.stringify(stack));
    await fs.writeFile(path.join(dir, 'asset.store.json'), JSON.stringify({ data: [{ key: 'page', value: '/page.txt' }, { key: 'json', value: '{"ok":true}' }] }));
    await fs.mkdir(path.join(dir, 'asset.site'));
    await fs.writeFile(path.join(dir, 'asset.site/page.txt'), 'example page');
    run = await runLocal(await readAssembly(dir));
    const base = run.result.addresses.find(item => item.resource === 'Local/Site').address;
    const result = await fetch(base + '/rewrite?a=1&a=2', { headers: { cookie: 'example=yes' } });
    assert.equal(result.status, 200);
    assert.equal(await result.text(), 'example page');
    assert.equal(result.headers.get('x-viewer'), '/page.txt');
    const direct = await fetch(base + '/direct');
    assert.equal(direct.status, 201);
    assert.equal(await direct.text(), 'answer');
    assert.equal((await fetch(base + '/unsafe')).status, 403);
    for (const route of ['/throw', '/loop', '/invalid']) assert.equal((await fetch(base + route)).status, 503);
    assert.equal((await fetch(base + '/rewrite?a=1&a=2', { headers: { cookie: 'example=yes' } })).status, 200);
    assert.ok(!run.result.unavailable.some(item => item.reason.includes('CloudFront Function')));
    assert.ok(!run.result.unavailable.some(item => /\/(?:Request|Response)Function$/.test(item.resource))); // they run, so they are not listed as missing
  } finally {
    await run?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('cache policies and legacy settings add viewer values to API origin requests', async () => {
  const { siteHandler, siteUnavailable } = await import('../src/local-site.mjs');
  let requests = 0;
  const upstream = http.createServer((req, res) => {
    requests++;
    res.end(JSON.stringify({ headers: req.headers, url: req.url, requests }));
  });
  upstream.on('upgrade', (req, socket) => {
    socket.end(`HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: example\r\nX-Query: ${req.url}\r\nX-Cookie: ${req.headers.cookie}\r\n\r\n`);
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const origin = { id: 'api', domainName: 'api.example.test' };
  const behavior = { TargetOriginId: 'api' };
  const site = { origins: [origin], behaviors: [], defaultBehavior: behavior };
  const config = {
    HeadersConfig: { HeaderBehavior: 'whitelist', Headers: ['X-Cache'] },
    CookiesConfig: { CookieBehavior: 'whitelist', Cookies: ['cache'] },
    QueryStringsConfig: { QueryStringBehavior: 'whitelist', QueryStrings: ['cache'] },
    EnableAcceptEncodingGzip: true,
  };
  const policies = [
    { id: 'own-cache', kind: 'CachePolicy', configuration: { CachePolicyConfig: { ParametersInCacheKeyAndForwardedToOrigin: config } } },
    { id: 'own-origin', kind: 'OriginRequestPolicy', configuration: { OriginRequestPolicyConfig: {
      HeadersConfig: { HeaderBehavior: 'whitelist', Headers: ['X-Origin'] },
      CookiesConfig: { CookieBehavior: 'allExcept', Cookies: ['cache', 'drop'] },
      QueryStringsConfig: { QueryStringBehavior: 'allExcept', QueryStrings: ['cache', 'drop'] },
    } } },
  ];
  const origins = new Map([[origin.domainName, `http://127.0.0.1:${upstream.address().port}`]]);
  const handler = siteHandler(site, new Map(), origins, policies);
  const proxy = http.createServer(handler);
  proxy.on('upgrade', handler.upgrade);
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const port = proxy.address().port;
  const headers = {
    host: 'viewer.example.test', origin: 'https://example.test', authorization: 'example',
    'x-cache': 'cache', 'x-origin': 'origin', 'x-http-method': 'example',
    'accept-encoding': 'deflate, gzip, br', cookie: 'cache=1; origin=2; drop=3',
  };
  const ask = () => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/path?cache=1&origin=2&drop=3&start=4', headers }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve(JSON.parse(body)));
    }).on('error', reject);
  });
  try {
    for (const [id, host, originHeader, auth, cookie, query, encoding] of [
      ['658327ea-f89d-4fab-a63d-7e88639e58f6', false, false, false, false, '', 'br,gzip'],
      ['b2884449-e4de-46a7-ac36-70bc7f1ddd6d', false, false, false, false, '', undefined],
      ['4135ea2d-6df8-44a3-9df3-4b5a84be39ad', false, false, false, false, '', undefined],
      ['83da9c7e-98b4-4e11-a168-04f0df8e2c65', true, true, false, true, '', 'br,gzip'],
      ['4cc15a8a-d715-48a4-82b8-cc0b614638fe', true, true, false, true, '?cache=1&origin=2&drop=3&start=4', 'br,gzip'],
      ['2e54312d-136d-493c-8eb9-b001f22f67d2', true, false, true, true, '?cache=1&origin=2&drop=3&start=4', 'br,gzip'],
      ['08627262-05a9-4f76-9ded-b50ca2e3a84f', false, true, false, false, '?start=4', 'gzip'],
    ]) {
      behavior.CachePolicyId = id;
      const result = await ask();
      assert.equal(result.headers.host, host ? headers.host : origin.domainName, id);
      assert.equal(Boolean(result.headers.origin), originHeader, id);
      assert.equal(Boolean(result.headers.authorization), auth, id);
      assert.equal(Boolean(result.headers.cookie), cookie, id);
      assert.equal(result.url, '/path' + query, id);
      assert.equal(result.headers['accept-encoding'], encoding, id);
      assert.equal(Boolean(result.headers['x-http-method']), id.startsWith('83da') || id.startsWith('4cc'), id);
    }
    behavior.CachePolicyId = '658327ea-f89d-4fab-a63d-7e88639e58f6';
    headers['accept-encoding'] = 'deflate';
    assert.equal((await ask()).headers['accept-encoding'], 'identity');
    delete headers['accept-encoding'];
    assert.equal((await ask()).headers['accept-encoding'], undefined);
    const first = await ask();
    const second = await ask();
    assert.equal(second.requests, first.requests + 1);
    headers['accept-encoding'] = 'deflate, gzip, br';
    behavior.CachePolicyId = 'own-cache';
    behavior.OriginRequestPolicyId = 'own-origin';
    let result = await ask();
    assert.equal(result.headers['x-cache'], 'cache');
    assert.equal(result.headers['x-origin'], 'origin');
    assert.equal(result.headers.cookie, 'cache=1; origin=2');
    assert.equal(result.url, '/path?cache=1&origin=2&start=4');
    assert.equal(result.headers['accept-encoding'], 'gzip');
    const upgrade = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/?cache=1&drop=2', headers: { ...headers, connection: 'Upgrade', upgrade: 'example' } });
      req.on('upgrade', (res, socket) => { socket.destroy(); resolve(res); });
      req.on('error', reject);
      req.end();
    });
    assert.equal(upgrade.headers['x-query'], '/?cache=1');
    assert.equal(upgrade.headers['x-cookie'], 'cache=1; origin=2');
    config.CookiesConfig = { CookieBehavior: 'allExcept', Cookies: ['drop'] };
    config.QueryStringsConfig = { QueryStringBehavior: 'allExcept', QueryStrings: ['drop'] };
    result = await ask();
    assert.equal(result.headers.cookie, 'cache=1; origin=2');
    assert.equal(result.url, '/path?cache=1&origin=2&start=4');
    behavior.CachePolicyId = undefined;
    behavior.OriginRequestPolicyId = undefined;
    behavior.ForwardedValues = { Headers: ['X-Cache'], Cookies: { Forward: 'whitelist', WhitelistedNames: ['cache'] }, QueryString: true, QueryStringCacheKeys: ['cache'] };
    result = await ask();
    assert.equal(result.headers['x-cache'], 'cache');
    assert.equal(result.headers.cookie, 'cache=1');
    assert.equal(result.url, '/path?cache=1');
    behavior.ForwardedValues = { Headers: ['*'], Cookies: { Forward: 'all' }, QueryString: true };
    result = await ask();
    assert.equal(result.headers['x-origin'], 'origin');
    assert.equal(result.headers.cookie, headers.cookie);
    assert.equal(result.url, '/path?cache=1&origin=2&drop=3&start=4');
    behavior.ForwardedValues = { Headers: [], Cookies: { Forward: 'none' }, QueryString: false };
    result = await ask();
    assert.equal(result.headers.cookie, undefined);
    assert.equal(result.url, '/path');
    behavior.CachePolicyId = 'missing';
    assert.deepEqual(siteUnavailable('site', site, new Map(), origins, policies), [{ resource: 'site', reason: 'cache policy missing is unavailable' }]);
    const status = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port }, res => { res.resume(); resolve(res.statusCode); }).on('error', reject);
    });
    assert.equal(status, 502);
  } finally {
    proxy.closeAllConnections();
    upstream.closeAllConnections();
    await Promise.all([new Promise(resolve => proxy.close(resolve)), new Promise(resolve => upstream.close(resolve))]);
  }
});

test('app cache policies resolve through the assembly and forward to the local API', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tfm-cache-policy-'));
  let run;
  try {
    await fs.cp('fixtures/local', dir, { recursive: true });
    const file = path.join(dir, 'stack.json');
    const stack = JSON.parse(await fs.readFile(file));
    Object.assign(stack.Resources, {
      Cache: { Type: 'AWS::CloudFront::CachePolicy', Properties: { CachePolicyConfig: {
        Name: 'example',
        ParametersInCacheKeyAndForwardedToOrigin: {
          HeadersConfig: { HeaderBehavior: 'whitelist', Headers: ['X-Cache'] },
          CookiesConfig: { CookieBehavior: 'all' },
          QueryStringsConfig: { QueryStringBehavior: 'all' },
          EnableAcceptEncodingGzip: false,
          EnableAcceptEncodingBrotli: false,
        },
      } } },
      Site: { Type: 'AWS::CloudFront::Distribution', Properties: { DistributionConfig: {
        Origins: [{ Id: 'api', DomainName: { 'Fn::Join': ['', [{ Ref: 'Api' }, '.execute-api.us-east-1.amazonaws.com']] }, CustomOriginConfig: {} }],
        DefaultCacheBehavior: { TargetOriginId: 'api', CachePolicyId: { Ref: 'Cache' } },
      } } },
    });
    await fs.writeFile(file, JSON.stringify(stack));
    run = await runLocal(await readAssembly(dir));
    assert.ok(!run.result.unavailable.some(item => item.reason.includes('cache policy')));
    const base = run.result.addresses.find(item => item.resource === 'Local/Site').address;
    const response = await fetch(base + '/hello?cache=1', { headers: { 'x-cache': 'yes', cookie: 'cache=1' } });
    const answer = await response.json();
    assert.equal(answer.event.headers['x-cache'], 'yes');
    assert.deepEqual(answer.event.cookies, ['cache=1']);
    assert.equal(answer.event.rawQueryString, 'cache=1');
  } finally {
    await run?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('functions: streaming, raw queries, cookie attributes, errors, WebSocket upgrades and hostile names', async () => {
  const { siteHandler } = await import('../src/local-site.mjs');
  const net = await import('node:net');
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const seen = [];
  const upstream = http.createServer(async (req, res) => {
    seen.push(req.url);
    if (req.url.startsWith('/missing')) { res.writeHead(404, { 'x-origin': 'yes' }).end('not here'); return; }
    if (req.url.startsWith('/big')) { res.end(Buffer.alloc(3_000_000, 'a')); return; }
    res.writeHead(200, { 'set-cookie': ['one=1; Path=/; Secure', 'two=2'] });
    if (req.url.startsWith('/slow')) { res.write('first '); await held; }
    res.end('last');
  });
  upstream.on('upgrade', (req, socket) => {
    seen.push(req.url);
    socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: example\r\n\r\n');
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const request = `async function handler(event) {
    const r = event.request;
    if (r.uri === '/closed') return { statusCode: 403, statusDescription: 'Not Today', headers: { 'x-door': { value: 'shut' } }, cookies: { a: { value: 'b', attributes: 'Path=/' } } };
    if (r.uri === '/text') { r.uri = '/plain'; r.querystring = 'b=2&a=1,3'; }
    if (r.uri === '/inject') r.uri = '/x HTTP/1.1\\r\\nX-Bad: 1';
    if (r.uri === '/upgrade-throw') throw Error('example');
    return r;
  }`;
  const response = `function handler(event) {
    const r = event.response;
    r.headers['x-seen'] = { value: r.statusCode + ' ' + r.statusDescription + ' ' + r.cookies.one?.attributes };
    if (event.request.uri === '/replaced') { r.body = { encoding: 'base64', data: 'bmV3' }; }
    return r;
  }`;
  const origin = { id: 'api', domainName: 'api.example.test' };
  const behavior = {
    TargetOriginId: 'api', OriginRequestPolicyId: '216adef6-5c7f-47e4-b989-5492eafa07d3',
    FunctionAssociations: [{ EventType: 'viewer-request', FunctionARN: 'q' }, { EventType: 'viewer-response', FunctionARN: 's' }],
  };
  const functions = [{ arn: 'q', runtime: 'cloudfront-js-2.0', code: request }, { arn: 's', runtime: 'cloudfront-js-2.0', code: response }];
  const site = { origins: [origin], behaviors: [], errorResponses: [], defaultBehavior: behavior };
  const handler = siteHandler(site, new Map(), new Map([[origin.domainName, `http://127.0.0.1:${upstream.address().port}`]]), [], functions);
  const proxy = http.createServer(handler);
  proxy.on('upgrade', handler.upgrade);
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const port = proxy.address().port;
  const base = `http://127.0.0.1:${port}`;
  const upgrade = target => new Promise((resolve, reject) => {
    let text = '';
    const socket = net.connect(port, '127.0.0.1', () => socket.write(`GET ${target} HTTP/1.1\r\nHost: example.test\r\nConnection: Upgrade\r\nUpgrade: example\r\n\r\n`));
    socket.on('data', chunk => { text += chunk; }).on('close', () => resolve(text)).on('error', reject);
  });
  try {
    const slow = await fetch(base + '/slow');
    const reader = slow.body.getReader();
    assert.equal(Buffer.from((await reader.read()).value).toString(), 'first ', 'the body streams before the origin has finished');
    release();
    assert.equal(Buffer.from((await reader.read()).value).toString(), 'last');
    assert.equal(slow.headers.get('x-seen'), '200 OK Path=/; Secure');
    assert.deepEqual(slow.headers.getSetCookie(), ['one=1; Path=/; Secure', 'two=2']);

    assert.equal((await (await fetch(base + '/big')).arrayBuffer()).byteLength, 3_000_000);
    const missing = await fetch(base + '/missing');
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('x-seen'), null, 'an error does not reach the viewer response function');
    assert.equal(await missing.text(), 'not here');

    const replaced = await fetch(base + '/replaced');
    assert.equal(await replaced.text(), 'new');

    await (await fetch(base + '/raw?b=a%20b+c&empty=&a=1&bare&a=%2F')).text();
    assert.equal(seen.at(-1), '/raw?b=a%20b+c&empty=&a=1&a=%2F&bare=', 'values keep their spelling; one name keeps its values together');
    await (await fetch(base + '/text?x=1')).text();
    assert.equal(seen.at(-1), '/plain?b=2&a=1,3');

    const closed = await fetch(base + '/closed');
    assert.equal(closed.status, 403);
    assert.equal(closed.statusText, 'Not Today');
    assert.deepEqual(closed.headers.getSetCookie(), ['a=b; Path=/']);

    const count = seen.length;
    assert.equal((await fetch(base + '/inject')).status, 503);
    assert.equal(seen.length, count, 'a line break in a rewritten address never reaches the origin');
    assert.equal((await fetch(base + '/proto?__proto__=1&__proto__=2&constructor=3')).status, 200);
    assert.equal(seen.at(-1), '/proto?__proto__=1&__proto__=2&constructor=3');
    assert.equal({}.multiValue, undefined, 'a viewer cannot change shared objects');

    assert.match(await upgrade('/plain?x=1'), /^HTTP\/1\.1 101 /);
    assert.equal(seen.at(-1), '/plain?x=1');
    assert.match(await upgrade('/closed'), /^HTTP\/1\.1 403 [^]*x-door: shut/);
    assert.match(await upgrade('/upgrade-throw'), /^HTTP\/1\.1 503 /);
    assert.match(await upgrade('/%2e%2e/x'), /^HTTP\/1\.1 403 /);
    assert.equal(seen.at(-1), '/plain?x=1');
  } finally {
    release();
    proxy.closeAllConnections();
    upstream.closeAllConnections();
    await new Promise(resolve => proxy.close(resolve));
    await new Promise(resolve => upstream.close(resolve));
  }
});
