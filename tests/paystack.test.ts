import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyPaystackWebhookSignature } from '../server/paystack.ts';

test('accepts a valid timestamped Paystack webhook signature', () => {
  const body = Buffer.from(JSON.stringify({ event: 'charge.success' }));
  const secret = 'test-webhook-secret';
  const timestamp = 1_800_000_000;
  const digest = crypto.createHmac('sha512', secret)
    .update(`${timestamp}.`).update(body).digest('hex');
  assert.equal(
    verifyPaystackWebhookSignature(body, `t=${timestamp},v1=${digest}`, secret, timestamp),
    true
  );
});

test('rejects a webhook signature with a modified body', () => {
  const body = Buffer.from('{"event":"charge.success"}');
  const secret = 'test-webhook-secret';
  const timestamp = 1_800_000_000;
  const digest = crypto.createHmac('sha512', secret)
    .update(`${timestamp}.`).update(body).digest('hex');
  assert.equal(
    verifyPaystackWebhookSignature(Buffer.from('{"event":"charge.failed"}'), `t=${timestamp},v1=${digest}`, secret, timestamp),
    false
  );
});

test('rejects stale signatures and missing signing secrets', () => {
  const body = Buffer.from('{}');
  const secret = 'test-webhook-secret';
  const timestamp = 1_800_000_000;
  const digest = crypto.createHmac('sha512', secret)
    .update(`${timestamp}.`).update(body).digest('hex');
  const header = `t=${timestamp},v1=${digest}`;
  assert.equal(verifyPaystackWebhookSignature(body, header, secret, timestamp + 301), false);
  assert.equal(verifyPaystackWebhookSignature(body, header, undefined, timestamp), false);
});
