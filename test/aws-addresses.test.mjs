import test from 'node:test';
import assert from 'node:assert/strict';
import { localAws } from '../src/local-aws.mjs';

test('no Amazon address is ever called, not even one that is on the list of allowed hosts', async () => {
  for (const host of ['dynamodb.eu-west-2.amazonaws.com', 'DynamoDB.eu-west-2.AMAZONAWS.com', 'sqs.eu-west-2.amazonaws.com.', 'sqs.cn-north-1.amazonaws.com.cn',
    'dynamodb.eu-west-2.api.aws', 'abc.lambda-url.eu-west-2.on.aws', 'sqs.eusc-de-east-1.amazonaws.eu']) {
    await assert.rejects(async () => localAws({ AWS_ENDPOINT_URL: `https://${host}`, allowedEndpoints: [host, host.toLowerCase()], region: 'x', credentials: { accessKeyId: 'a', secretAccessKey: 'b' } }).call('sqs', 'ListQueues', {}),
      /AWS endpoints are forbidden/, host);
  }
});

test('a name that only looks like one is no Amazon address', async () => {
  const closed = localAws({ AWS_ENDPOINT_URL: 'http://127.0.0.1:1', region: 'x', credentials: { accessKeyId: 'a', secretAccessKey: 'b' } });
  await assert.rejects(() => closed.call('sqs', 'ListQueues', {}), e => !/forbidden/.test(e.message));
});
