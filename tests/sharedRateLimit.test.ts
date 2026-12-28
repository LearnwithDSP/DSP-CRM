import assert from 'node:assert/strict';
import test from 'node:test';
import { consumeSharedRateLimit } from '../server/sharedRateLimit.ts';

test('shared rate limiter consumes an atomic Supabase bucket and returns the decision', async () => {
  const calls: Array<{ name: string; args: any }> = [];
  const db = {
    rpc: async (name: string, args: any) => {
      calls.push({ name, args });
      return { data: [{ allowed: false, retry_after_seconds: 23, remaining_requests: 0 }], error: null };
    },
  } as any;

  const result = await consumeSharedRateLimit(db, 'paystack-init:user:org', 60, 5);
  assert.deepEqual(result, { allowed: false, retryAfterSec: 23, remainingRequests: 0 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'consume_rate_limit_bucket');
  assert.deepEqual(calls[0].args, {
    p_bucket_key: 'paystack-init:user:org',
    p_window_seconds: 60,
    p_max_requests: 5,
  });
});

test('shared rate limiter fails closed when Supabase is not available', async () => {
  await assert.rejects(
    consumeSharedRateLimit(null, 'paystack-init:user:org', 60, 5),
    (error: any) => error.status === 503
  );
});

test('shared rate limiter fails closed when the atomic RPC fails or returns an invalid row', async () => {
  const failedDb = { rpc: async () => ({ data: null, error: { message: 'rpc unavailable' } }) } as any;
  const invalidDb = { rpc: async () => ({ data: [{ allowed: 'false' }], error: null }) } as any;

  await assert.rejects(consumeSharedRateLimit(failedDb, 'csv-import:user:org', 300, 3));
  await assert.rejects(consumeSharedRateLimit(invalidDb, 'csv-import:user:org', 300, 3));
});

test('shared rate limiter rejects invalid bucket keys and bounds', async () => {
  const db = { rpc: async () => ({ data: [{ allowed: true }], error: null }) } as any;
  await assert.rejects(consumeSharedRateLimit(db, '', 60, 5), TypeError);
  await assert.rejects(consumeSharedRateLimit(db, 'key', 0, 5), RangeError);
  await assert.rejects(consumeSharedRateLimit(db, 'key', 60, 0), RangeError);
});
