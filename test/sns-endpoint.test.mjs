import test from 'node:test';
import assert from 'node:assert/strict';
import { setLocalSnsEndpoint } from '../src/run.mjs';
import { snsEndpoint } from '../runtime/state-machine-runner.mjs';

test('SNS endpoint selection preserves an explicit function value and uses the local service as a fallback', () => {
  const explicit = { AWS_ENDPOINT_URL_SNS: 'explicit' };
  setLocalSnsEndpoint(explicit, { AWS_ENDPOINT_URL_SNS: 'configured' }, { url: 'local' });
  assert.equal(explicit.AWS_ENDPOINT_URL_SNS, 'explicit');
  const configured = {}; setLocalSnsEndpoint(configured, { AWS_ENDPOINT_URL_SNS: 'configured' }, { url: 'local' });
  assert.equal(configured.AWS_ENDPOINT_URL_SNS, 'configured');
  const fallback = {}; setLocalSnsEndpoint(fallback, {}, { url: 'local' });
  assert.equal(fallback.AWS_ENDPOINT_URL_SNS, 'local');
  assert.equal(snsEndpoint({ AWS_ENDPOINT_URL_SNS: 'sns', AWS_ENDPOINT_URL: 'general' }), 'sns');
  assert.equal(snsEndpoint({ AWS_ENDPOINT_URL: 'general' }), 'general');
});
