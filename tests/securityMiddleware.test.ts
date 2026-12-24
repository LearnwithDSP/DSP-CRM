import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBaselineSecurityHeaders } from '../server/securityMiddleware.ts';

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
