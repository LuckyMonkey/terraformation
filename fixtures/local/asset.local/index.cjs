exports.handler = async event => {
  console.log(`asked for ${event.rawPath}`);
  if (event.rawPath === '/bare') return { items: [1, 2] };
  if (event.rawPath === '/binary') return { statusCode: 201, cookies: ['x=1', 'y=2'], body: Buffer.from([0, 255, 42]).toString('base64'), isBase64Encoded: true };
  if (event.rawPath === '/crash') process.exit(42);
  if (event.rawPath === '/hang') return new Promise(() => {});
  return { statusCode: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event, message: process.env.MESSAGE, hook: process.env.HOOK_ANSWER, callerSecret: process.env.TFM_TEST_CALLER_SECRET ?? null }) };
};

exports.hook = async () => ({ PhysicalResourceId: 'local-hook', Data: { Answer: 'hook-value' } });
exports.socket = async event => {
  const crypto = require('node:crypto');
  const url = new URL(process.env.CALLBACK_URL + '/@connections/' + event.requestContext.connectionId);
  const body = Buffer.from('socket-answer');
  const hash = x => crypto.createHash('sha256').update(x).digest('hex');
  const mac = (key, x) => crypto.createHmac('sha256', key).update(x).digest();
  const stamp = new Date().toISOString().replace(/[:-]|\.\d{3}/g, ''), day = stamp.slice(0,8), region = process.env.AWS_REGION;
  const scope = `${day}/${region}/execute-api/aws4_request`;
  const names = 'host;x-amz-date';
  const canonical = ['POST', url.pathname.split('/').map(encodeURIComponent).join('/'), '', `host:${url.host}\nx-amz-date:${stamp}\n`, names, hash(body)].join('\n');
  const key = mac(mac(mac(mac('AWS4' + process.env.AWS_SECRET_ACCESS_KEY, day), region), 'execute-api'), 'aws4_request');
  const signature = mac(key, `AWS4-HMAC-SHA256\n${stamp}\n${scope}\n${hash(canonical)}`).toString('hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${process.env.AWS_ACCESS_KEY_ID}/${scope}, SignedHeaders=${names}, Signature=${signature}`;
  const response = await fetch(url, { method: 'POST', headers: { 'x-amz-date': stamp, authorization }, body });
  if (!response.ok) throw Error(`management ${response.status}`);
  return {};
};
