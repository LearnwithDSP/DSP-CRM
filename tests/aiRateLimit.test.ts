import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSharedAiRateLimit } from '../server/aiOrchestrator.ts';

test('production AI limits are consumed through the shared database RPC', async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const calls: Array<{ name: string; args: any }> = [];
  try {
    const fakeDb = {
      rpc: async (name: string, args: any) => {
        calls.push({ name, args });
        return { data: [{ allowed: false, retry_after_seconds: 17, remaining_requests: 0 }], error: null };
      },
    } as any;
    const result = await checkSharedAiRateLimit(fakeDb, 'ai-orchestrator:user:workspace:org');
    assert.equal(result.allowed, false);
    assert.equal(result.retryAfterSec, 17);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].name, 'consume_rate_limit_bucket');
    assert.equal(calls[0].args.p_window_seconds, 60);
    assert.equal(calls[0].args.p_max_requests, 20);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
  }
});

test('production AI limits fail closed when the shared database limiter is unavailable', async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await assert.rejects(
      checkSharedAiRateLimit(null, 'ai-orchestrator:user:workspace:org'),
      (error: any) => error.status === 503
    );
    const failedDb = {
      rpc: async () => ({ data: null, error: { message: 'function unavailable' } }),
    } as any;
    await assert.rejects(
      checkSharedAiRateLimit(failedDb, 'ai-orchestrator:user:workspace:org'),
      (error: any) => error.status === 503
    );
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
  }
});

test('non-production test runs can use the deterministic local limiter', async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  try {
    const result = await checkSharedAiRateLimit(null, 'test-ai-key');
    assert.equal(result.allowed, true);
    assert.equal(result.retryAfterSec, 0);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
  }
});
