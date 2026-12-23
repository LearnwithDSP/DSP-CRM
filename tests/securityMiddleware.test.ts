import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimit, applyBaselineSecurityHeaders } from '../server/securityMiddleware.ts';

function response() {
  const headers = new Map<string, string>();
  return {
    headers,
    statusCode: 200,
    body: undefined as unknown,
    setHeader(name: string, value: string) { headers.set(name.toLowerCase(), value); },
    status(code: number) { this.statusCode = code; return this; },
    json(value: unknown) { this.body = value; return this; },
  };
}

test('rate limiter allows requests up to the configured maximum and rejects the next', () => {
  const limiter = createRateLimit({ windowMs: 60_000, max: 2, keyGenerator: () => 'security-test-client' });
  const req = { ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } } as any;
  const first = response(); let nextCount = 0;
  limiter(req, first as any, () => { nextCount += 1; });
  const second = response();
  limiter(req, second as any, () => { nextCount += 1; });
  const third = response();
  limiter(req, third as any, () => { nextCount += 1; });
  assert.equal(nextCount, 2);
  assert.equal(third.statusCode, 429);
  assert.ok(third.headers.has('retry-after'));
});

test('baseline headers prevent MIME sniffing and framing', () => {
  const res = response();
  let called = false;
  applyBaselineSecurityHeaders({ path: '/api/auth/me' } as any, res as any, () => { called = true; });
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.match(res.headers.get('content-security-policy') || '', /script-src 'self'/);
  assert.match(res.headers.get('content-security-policy') || '', /object-src 'none'/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(called, true);
});
