import { createHash, createHmac } from 'node:crypto';
import { validateLocalEndpoint } from './local-endpoint.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const mac = (key, data) => createHmac('sha256', key).update(data).digest();
const esc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function localAws(config) {
  const endpoint = validateLocalEndpoint(config);
  return { async call(service, operation, input = {}, options = {}) {
    const s3 = service === 's3';
    if (!['dynamodb', 'streams.dynamodb', 'sqs', 's3'].includes(service) || (s3 && !['CreateBucket', 'HeadBucket'].includes(operation))) throw Error(`${service} ${operation}: UnsupportedOperation`);
    const url = new URL(endpoint); url.pathname = endpoint.pathname.replace(/\/$/, '') + (s3 ? '/' + esc(input.Bucket) : '/') || '/';
    const method = s3 ? (operation === 'HeadBucket' ? 'HEAD' : 'PUT') : 'POST';
    const body = s3 ? '' : JSON.stringify(input);
    const stamp = new Date().toISOString().replace(/[:-]|\.\d{3}/g, ''), day = stamp.slice(0, 8), region = 'us-east-1';
    const target = service === 'dynamodb' ? `DynamoDB_20120810.${operation}` : service === 'streams.dynamodb' ? `DynamoDBStreams_20120810.${operation}` : `AmazonSQS.${operation}`;
    const signingService = service === 'streams.dynamodb' ? 'dynamodb' : service;
    const headers = { host: url.host, 'x-amz-date': stamp, ...(s3 ? { 'x-amz-content-sha256': hash(body) } : { 'content-type': 'application/x-amz-json-1.0', 'x-amz-target': target }) };
    const names = Object.keys(headers).sort(), canonicalHeaders = names.map(k => `${k}:${headers[k]}\n`).join('');
    const request = [method, url.pathname, '', canonicalHeaders, names.join(';'), hash(body)].join('\n');
    const scope = `${day}/${region}/${signingService}/aws4_request`;
    const key = mac(mac(mac(mac('AWS4test-secret', day), region), signingService), 'aws4_request');
    headers.authorization = `AWS4-HMAC-SHA256 Credential=test-key/${scope}, SignedHeaders=${names.join(';')}, Signature=${mac(key, `AWS4-HMAC-SHA256\n${stamp}\n${scope}\n${hash(request)}`).toString('hex')}`;
    let response;
    try { response = await fetch(url, { method, headers, ...(body ? { body } : {}), redirect: 'error', signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000) }); }
    catch { throw Object.assign(Error(`${service} ${operation}: RequestFailed`), { code: 'RequestFailed' }); }
    let data = {}, text = '';
    if (method !== 'HEAD') { try { text = await response.text(); data = text ? JSON.parse(text) : {}; } catch { data = {}; } }
    if (!response.ok) {
      const raw = data.__type ?? data.code ?? data.Code ?? response.headers.get('x-amzn-errortype') ?? /<Code>([^<]+)<\/Code>/.exec(text)?.[1] ?? (response.status === 404 ? 'NotFound' : `HTTP${response.status}`);
      const code = String(raw).split('#').pop().split(':')[0].replace(/[^A-Za-z0-9_.-]/g, '') || 'UnknownError';
      throw Object.assign(Error(`${service} ${operation}: ${code}`), { code });
    }
    return data;
  } };
}
