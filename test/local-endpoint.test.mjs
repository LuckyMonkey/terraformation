import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateLocalEndpoint } from '../src/local-endpoint.mjs';

test('local provisioning endpoint permits loopback and explicitly allowed hosts', () => {
  for (const endpoint of ['http://127.0.0.1:4566', 'http://127.9.8.7', 'http://[::1]:4566', 'http://localhost:4566']) assert.ok(validateLocalEndpoint({ AWS_ENDPOINT_URL: endpoint }));
  assert.ok(validateLocalEndpoint({ AWS_ENDPOINT_URL: 'http://standin.internal:4566', allowedEndpoints: ['standin.internal'] }));
});

test('local provisioning endpoint rejects AWS, unlisted and malformed hosts without disclosing URL credentials', () => {
  for (const endpoint of ['https://sqs.us-east-1.amazonaws.com', 'http://amazonaws.com.', 'http://s3.amazonaws.com.cn', 'http://unlisted.internal', 'file:///tmp/x', 'http://user:secret@localhost', 'http://localhost/?secret=token']) {
    assert.throws(() => validateLocalEndpoint({ AWS_ENDPOINT_URL: endpoint, allowedEndpoints: ['sqs.us-east-1.amazonaws.com', 's3.amazonaws.com.cn'] }), error => !error.message.includes('secret') && !error.message.includes('token'));
  }
  assert.throws(() => validateLocalEndpoint({}), /requires AWS_ENDPOINT_URL/);
});
