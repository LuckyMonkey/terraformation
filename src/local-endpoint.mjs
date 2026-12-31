import { isIP } from 'node:net';

// Only provisioning uses this endpoint. Never include the URL in an error: it may contain credentials.
export function validateLocalEndpoint(config) {
  if (typeof config.AWS_ENDPOINT_URL !== 'string') throw Error('provision requires AWS_ENDPOINT_URL');
  let url;
  try { url = new URL(config.AWS_ENDPOINT_URL); } catch { throw Error('invalid AWS_ENDPOINT_URL'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error('invalid AWS_ENDPOINT_URL');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
  if (host === 'amazonaws.com' || host.endsWith('.amazonaws.com') || host === 'amazonaws.com.cn' || host.endsWith('.amazonaws.com.cn')) throw Error('AWS endpoints are forbidden for local provisioning');
  const loopback = host === 'localhost' || (isIP(host) === 4 && host.split('.')[0] === '127') || host === '::1' || /^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.test(host);
  const allowed = Array.isArray(config.allowedEndpoints) && config.allowedEndpoints.some(entry => typeof entry === 'string' && entry.toLowerCase().replace(/\.$/, '') === host);
  if (!loopback && !allowed) throw Error('AWS_ENDPOINT_URL host is not loopback or listed in allowedEndpoints');
  return url;
}
