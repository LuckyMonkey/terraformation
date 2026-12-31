import { createHash, createHmac } from 'node:crypto';
const hash = value => createHash('sha256').update(value).digest('hex');
const mac = (key, value) => createHmac('sha256', key).update(value).digest();
const escape = value => encodeURIComponent(value).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
export function sign({ method = 'GET', path, host, body = '', date = new Date(), region = 'us-east-1', unsignedHost = false }) {
  const stamp = date.toISOString().replace(/[:-]|\.\d{3}/g, ''), day = stamp.slice(0, 8);
  const names = unsignedHost ? 'x-amz-date' : 'host;x-amz-date';
  const [pathname, query = ''] = path.split('?');
  const qs = [...new URLSearchParams(query)].map(([k, v]) => [escape(k), escape(v)]).sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1])).map(x => x.join('=')).join('&');
  const headers = (unsignedHost ? '' : `host:${host}\n`) + `x-amz-date:${stamp}\n`;
  const request = [method, pathname.split('/').map(escape).join('/'), qs, headers, names, hash(body)].join('\n');
  const scope = `${day}/${region}/execute-api/aws4_request`;
  const text = `AWS4-HMAC-SHA256\n${stamp}\n${scope}\n${hash(request)}`;
  const key = mac(mac(mac(mac('AWS4test-secret', day), region), 'execute-api'), 'aws4_request');
  return { host, 'x-amz-date': stamp, authorization: `AWS4-HMAC-SHA256 Credential=test-key/${scope}, SignedHeaders=${names}, Signature=${mac(key, text).toString('hex')}` };
}
