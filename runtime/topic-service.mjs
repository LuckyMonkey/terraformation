import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { startTopics } from './topic-core.mjs';
import { localAws } from '../src/local-aws.mjs';

export function topicDescriptions(descriptions) {
  return new Map(descriptions.filter(t => !t.fifo).map(topic => [topic.arn, { ...topic, subscriptions: topic.subscriptions.filter(s => !s.reason && s.target).map((s, i) => ({
    ...s, name: `${s.stack}/${s.logicalId}`, arn: `${topic.arn}:${s.logicalId}-${i}`, target: s.protocol === 'lambda' ? s.target.workload : { queue: s.target.queue, account: s.endpoint.split(':')[4] }
  })) }]));
}

export async function startTopicService(descriptions, { credentials, endpoint, workloadUrl = 'http://{workload}:8080/invoke', host = '0.0.0.0', port = 8080, maxPending = 1000, retryMs = 250, report = console.error } = {}) {
  if (!credentials?.accessKeyId || !credentials?.secretAccessKey || !credentials?.region) throw Error('topic credentials and region are required');
  if (!endpoint) throw Error('SQS endpoint is required');
  const url = new URL(endpoint);
  const sqs = localAws({ AWS_ENDPOINT_URL: endpoint, allowedEndpoints: [url.hostname], credentials, region: credentials.region });
  const invoke = async (workload, event, { signal } = {}) => {
    const response = await fetch(workloadUrl.replace('{workload}', workload), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000), redirect: 'error' });
    if (!response.ok) throw Error('workload invocation failed');
  };
  const send = (target, body, options) => {
    const queueUrl = `${endpoint.replace(/\/$/, '')}/${encodeURIComponent(target.account)}/${encodeURIComponent(target.queue)}`;
    return sqs.call('sqs', 'SendMessage', { QueueUrl: queueUrl, MessageBody: body.body, MessageAttributes: body.messageAttributes }, options);
  };
  return startTopics(topicDescriptions(descriptions), invoke, send, report, { credentials: [credentials], host, port, maxPending, retryMs });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const env = process.env;
  const credentials = env.TFM_TOPIC_CREDENTIALS_FILE ? JSON.parse(fs.readFileSync(env.TFM_TOPIC_CREDENTIALS_FILE, 'utf8')) : { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY, region: env.AWS_REGION };
  const descriptions = JSON.parse(env.TFM_TOPICS_JSON ?? fs.readFileSync(env.TFM_TOPICS ?? '/tfm/topics.json', 'utf8')).topics;
  const service = await startTopicService(descriptions, { credentials, endpoint: env.AWS_ENDPOINT_URL_SQS ?? env.AWS_ENDPOINT_URL, workloadUrl: env.TFM_WORKLOAD_URL, port: Number(env.PORT ?? 8080), maxPending: Number(env.TFM_TOPIC_MAX_PENDING ?? 1000) });
  console.log(`topic service listening on ${service.server.address().port}`);
  process.once('SIGTERM', async () => {
    service.server.close(); service.server.closeIdleConnections();
    await service.drain(Number(env.TFM_TOPIC_SHUTDOWN_MS ?? 30000));
    service.server.closeAllConnections();
  });
}
