import assert from 'node:assert/strict';
import test from 'node:test';
import { enforceSharedApiRateLimit } from '../server/sharedApiRateLimit.ts';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ORG_ID = '22222222-2222-4222-8222-222222222222';

function responseMock() {
  const state: { status: number; body: any; headers: Record<string, string> } = {
    status: 200,
    body: null,
    headers: {},
  };
  const response: any = {
    setHeader(name: string, value: string) {
      state.headers[name] = value;
      return response;
    },
    status(value: number) {
      state.status = value;
      return response;
    },
    json(value: any) {
      state.body = value;
      return response;
    },
  };
  return { response, state };
}

function withProductionEnv<T>(run: () => Promise<T>): Promise<T> {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  return run().finally(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  });
}

test('shared API limiter allows a request when the atomic workspace/user bucket permits it', async () => {
  await withProductionEnv(async () => {
    const calls: Array<{ name: string; args: any }> = [];
    const db = {
      rpc: async (name: string, args: any) => {
        calls.push({ name, args });
        return { data: [{ allowed: true, retry_after_seconds: 0, remaining_requests: 3 }], error: null };
      },
    } as any;
    const { response, state } = responseMock();

    const allowed = await enforceSharedApiRateLimit(
      db,
      { user: { id: USER_ID } },
      response,
      { scope: 'paddy-plan', organizationId: ORG_ID, windowSeconds: 300, maxRequests: 8, message: 'Limited' }
    );

    assert.equal(allowed, true);
    assert.equal(state.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].name, 'consume_rate_limit_bucket');
    assert.deepEqual(calls[0].args, {
      p_bucket_key: `api:paddy-plan:${ORG_ID}:${USER_ID}`,
      p_window_seconds: 300,
      p_max_requests: 8,
    });
  });
});

test('shared API limiter returns HTTP 429 and Retry-After when the bucket is exhausted', async () => {
  await withProductionEnv(async () => {
    const db = {
      rpc: async () => ({ data: [{ allowed: false, retry_after_seconds: 17, remaining_requests: 0 }], error: null }),
    } as any;
    const { response, state } = responseMock();

    const allowed = await enforceSharedApiRateLimit(
      db,
      { user: { id: USER_ID } },
      response,
      { scope: 'paddy-image', organizationId: ORG_ID, windowSeconds: 600, maxRequests: 5, message: 'Too many images' }
    );

    assert.equal(allowed, false);
    assert.equal(state.status, 429);
    assert.equal(state.headers['Retry-After'], '17');
    assert.deepEqual(state.body, { error: 'Too many images' });
  });
});

test('shared API limiter fails closed when production protection is unavailable', async () => {
  await withProductionEnv(async () => {
    const { response, state } = responseMock();
    const allowed = await enforceSharedApiRateLimit(
      null,
      { user: { id: USER_ID } },
      response,
      { scope: 'paddy-plan', organizationId: ORG_ID, windowSeconds: 300, maxRequests: 8, message: 'Limited' }
    );
    assert.equal(allowed, false);
    assert.equal(state.status, 503);
  });
});

test('shared API limiter bypasses the shared database call outside production', async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  try {
    const { response, state } = responseMock();
    const allowed = await enforceSharedApiRateLimit(
      null,
      { user: { id: USER_ID } },
      response,
      { scope: 'paddy-plan', organizationId: ORG_ID, windowSeconds: 300, maxRequests: 8, message: 'Limited' }
    );
    assert.equal(allowed, true);
    assert.equal(state.status, 200);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test('shared API limiter rejects missing or malformed user/workspace identity', async () => {
  const { response, state } = responseMock();
  const allowed = await enforceSharedApiRateLimit(
    null,
    { user: { id: 'not-a-uuid' } },
    response,
    { scope: 'paddy-plan', organizationId: ORG_ID, windowSeconds: 300, maxRequests: 8, message: 'Limited' }
  );
  assert.equal(allowed, false);
  assert.equal(state.status, 401);
});
