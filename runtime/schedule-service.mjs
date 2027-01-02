import { readRule, startClocks } from '../src/schedules.mjs';
import { authorization } from '../src/local-aws.mjs';
import { pathToFileURL } from 'node:url';

export function startSchedule(description, { endpoint, region, credentials, now, clocks = startClocks } = {}) {
  const { properties, type, name, title, arn, target } = description;
  const rule = readRule(properties, { type, name, title, arn, refuse: reason => { throw Error(reason); }, find: () => ({ name: target.arn, async send(input) {
    const url = new URL(endpoint), machine = target.kind === 'machine';
    const body = JSON.stringify(machine ? { stateMachineArn: target.arn, input: JSON.stringify(input) } : input);
    const headers = { 'content-type': machine ? 'application/x-amz-json-1.0' : 'application/json' };
    if (machine) {
      const stamp = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
      Object.assign(headers, { host: url.host, 'x-amz-date': stamp, 'x-amz-target': 'AWSStepFunctions.StartExecution' });
      headers.authorization = authorization('POST', url, headers, body, 'states', stamp, region, credentials);
    }
    const response = await fetch(url, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Error(`HTTP ${response.status}`);
  } }) });
  return rule ? clocks([rule], { account: description.account, region }, new Map(), now) : () => {};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const description = JSON.parse(process.env.TFM_SCHEDULE_JSON);
  const credentials = { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY };
  if (description.target.kind === 'machine' && (!credentials.accessKeyId || !credentials.secretAccessKey)) throw Error('schedule credentials are required');
  const stop = startSchedule(description, { endpoint: process.env.TFM_TARGET_URL, region: process.env.AWS_REGION, credentials });
  const shutdown = () => { stop(); process.exit(0); };
  process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
}
