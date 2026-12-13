import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { initializePaystackTransaction, verifyPaystackTransaction, verifyPaystackWebhookSignature } from '../server/paystack.ts';

test('accepts timestamped Paystack-Signature with key id', () => {
  const body = Buffer.from(JSON.stringify({ event: 'charge.success' }));
  const secret = 'whsec_test_example';
  const timestamp = 1_800_000_000;
  const digest = crypto.createHmac('sha512', secret).update(`${timestamp}.`).update(body).digest('hex');
  assert.equal(verifyPaystackWebhookSignature(body, `t=${timestamp},v1=whk_test:${digest}`, secret, timestamp), true);
});

test('accepts legacy X-Paystack-Signature', () => {
  const body = Buffer.from('{"event":"charge.success"}');
  const secret = 'sk_test_example';
  const digest = crypto.createHmac('sha512', secret).update(body).digest('hex');
  assert.equal(verifyPaystackWebhookSignature(body, undefined, undefined, undefined, undefined, digest, secret), true);
});

test('rejects modified bodies, stale timestamps, missing secrets and malformed signatures', () => {
  const body = Buffer.from('{}');
  const secret = 'whsec_test_example';
  const timestamp = 1_800_000_000;
  const digest = crypto.createHmac('sha512', secret).update(`${timestamp}.`).update(body).digest('hex');
  const header = `t=${timestamp},v1=whk_test:${digest}`;
  assert.equal(verifyPaystackWebhookSignature(Buffer.from('{"x":1}'), header, secret, timestamp), false);
  assert.equal(verifyPaystackWebhookSignature(body, header, secret, timestamp + 301), false);
  assert.equal(verifyPaystackWebhookSignature(body, header, undefined, timestamp), false);
  assert.equal(verifyPaystackWebhookSignature(body, 'not-a-signature', undefined, timestamp, 300, 'bad', secret), false);
});

test('rejects invalid payment amounts before network access', async () => {
  const config = { secretKey: 'sk_test_example' };
  const base = { email:'customer@example.com', amount:10000, currency:'NGN', reference:'DSP-TEST-REFERENCE-01', callback_url:'https://example.com/billing/callback', metadata:{} };
  for (const amount of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(initializePaystackTransaction(config, { ...base, amount }), /positive integer/);
  }
});

test('rejects malformed transaction references before verification request', async () => {
  await assert.rejects(verifyPaystackTransaction({ secretKey:'sk_test_example' }, '../invalid reference'), /Invalid payment reference/);
});
