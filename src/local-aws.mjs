import { createHash, createHmac } from 'node:crypto';
import { validateLocalEndpoint } from './local-endpoint.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const mac = (key, data) => createHmac('sha256', key).update(data).digest();
const esc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

// The local keys, over every header given.
export function authorization(method, url, headers, body, service, stamp, region = 'us-east-1', credentials = { accessKeyId: 'test-key', secretAccessKey: 'test-secret' }) {
  const day = stamp.slice(0, 8), names = Object.keys(headers).sort(), canonicalHeaders = names.map(k => `${k}:${headers[k]}\n`).join('');
  const request = [method, url.pathname, '', canonicalHeaders, names.join(';'), hash(body)].join('\n'), scope = `${day}/${region}/${service}/aws4_request`;
  const key = mac(mac(mac(mac(`AWS4${credentials.secretAccessKey}`, day), region), service), 'aws4_request');
  return `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${mac(key, `AWS4-HMAC-SHA256\n${stamp}\n${scope}\n${hash(request)}`).toString('hex')}`;
}
const now = () => new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');

export function localAws(config) {
  const endpoint = validateLocalEndpoint(config);
  // A Cognito request as somebody else made it: body and answer are not touched, only the signature is ours.
  const pass = (path, { operation, body, signed } = {}) => {
    const url = new URL(endpoint); url.pathname = endpoint.pathname.replace(/\/$/, '') + path;
    if (!operation) return fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10000) });
    const headers = { host: url.host, 'content-type': 'application/x-amz-json-1.1', 'x-amz-date': now(), 'x-amz-target': `AWSCognitoIdentityProviderService.${operation}` };
    if (signed) headers.authorization = authorization('POST', url, headers, body, 'cognito-idp', headers['x-amz-date']);
    return fetch(url, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(10000) });
  };
  return { pass, async call(service, operation, input = {}, options = {}) {
    const s3 = service === 's3';
    if (!['dynamodb', 'streams.dynamodb', 'sqs', 's3', 'sns', 'secretsmanager', 'ssm', 'cognito-idp'].includes(service) || (s3 && !['CreateBucket', 'HeadBucket', 'GetObject'].includes(operation))) throw Error(`${service} ${operation}: UnsupportedOperation`);
    const url = new URL(endpoint); url.pathname = endpoint.pathname.replace(/\/$/, '') + (s3 ? '/' + esc(input.Bucket) + (operation === 'GetObject' ? '/' + input.Key.split('/').map(esc).join('/') : '') : '/') || '/';
    const method = s3 ? (operation === 'HeadBucket' ? 'HEAD' : operation === 'GetObject' ? 'GET' : 'PUT') : 'POST';
    const sns = service === 'sns';
    const snsInput = { ...input };
    if (sns && operation === 'Publish' && snsInput.MessageAttributes) {
      for (const [i, [name, value]] of Object.entries(Object.entries(snsInput.MessageAttributes))) {
        const prefix = `MessageAttributes.entry.${Number(i) + 1}`;
        snsInput[`${prefix}.Name`] = name;
        for (const [key, item] of Object.entries(value)) snsInput[`${prefix}.Value.${key}`] = item;
      }
      delete snsInput.MessageAttributes;
    }
    const body = s3 ? '' : sns ? new URLSearchParams({ Action: operation, Version: '2010-03-31', ...snsInput }).toString() : JSON.stringify(input);
    const stamp = now();
    const target = service === 'dynamodb' ? `DynamoDB_20120810.${operation}` : service === 'streams.dynamodb' ? `DynamoDBStreams_20120810.${operation}` : service === 'sqs' ? `AmazonSQS.${operation}` : service === 'secretsmanager' ? `secretsmanager.${operation}` : service === 'cognito-idp' ? `AWSCognitoIdentityProviderService.${operation}` : `AmazonSSM.${operation}`;
    const signingService = service === 'streams.dynamodb' ? 'dynamodb' : service;
    const headers = { host: url.host, 'x-amz-date': stamp, ...(s3 ? { 'x-amz-content-sha256': hash(body) } : sns ? { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' } : { 'content-type': ['ssm', 'secretsmanager', 'cognito-idp'].includes(service) ? 'application/x-amz-json-1.1' : 'application/x-amz-json-1.0', 'x-amz-target': target }) };
    headers.authorization = authorization(method, url, headers, body, signingService, stamp, config.region, config.credentials);
    let response;
    try { response = await fetch(url, { method, headers, ...(body ? { body } : {}), redirect: 'error', signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000) }); }
    catch { throw Object.assign(Error(`${service} ${operation}: RequestFailed`), { code: 'RequestFailed' }); }
    if (s3 && operation === 'GetObject' && response.ok) return Buffer.from(await response.arrayBuffer());
    let data = {}, text = '';
    if (method !== 'HEAD') { try { text = await response.text(); data = text ? (sns ? Object.fromEntries([...text.matchAll(/<(TopicArn|SubscriptionArn|NextToken|Protocol|Endpoint|MessageId|SequenceNumber)>([^<]*)<\/\1>/g)].map(m => [m[1], m[2].replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>')])) : JSON.parse(text)) : {}; } catch { data = {}; } }
    if (!response.ok) {
      const raw = data.__type ?? data.code ?? data.Code ?? response.headers.get('x-amzn-errortype') ?? /<Code>([^<]+)<\/Code>/.exec(text)?.[1] ?? (response.status === 404 ? 'NotFound' : `HTTP${response.status}`);
      let code = String(raw).split('#').pop().split(':')[0].replace(/[^A-Za-z0-9_.-]/g, '') || 'UnknownError';
      if (['secretsmanager','ssm','cognito-idp'].includes(service) && !['ResourceNotFoundException','ParameterNotFound','UsernameExistsException','UserNotFoundException'].includes(code)) code = 'ServiceError';
      throw Object.assign(Error(`${service} ${operation}: ${code}`), { code });
    }
    if (sns && operation === 'ListTopics') data.Topics = [...text.matchAll(/<member>\s*<TopicArn>([^<]*)<\/TopicArn>\s*<\/member>/g)].map(m => ({TopicArn:m[1]}));
    if (sns && operation === 'ListSubscriptionsByTopic') data.Subscriptions = [...text.matchAll(/<member>([\s\S]*?)<\/member>/g)].map(m => Object.fromEntries([...m[1].matchAll(/<(SubscriptionArn|Protocol|Endpoint)>([^<]*)<\/\1>/g)].map(x => [x[1], x[2].replaceAll('&amp;', '&')])));
    return data;
  } };
}
