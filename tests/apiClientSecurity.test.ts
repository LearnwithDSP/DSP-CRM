import assert from 'node:assert/strict';
import test from 'node:test';

import { resolveSameOriginApiPath } from '../src/services/apiClient.ts';

const APP_ORIGIN = 'https://dsp-smart.example';

test('authenticated API paths remain same-origin and preserve safe query parameters', () => {
  assert.equal(
    resolveSameOriginApiPath('/api/workspace/current?include=usage', APP_ORIGIN),
    '/api/workspace/current?include=usage'
  );
});

test('authenticated API paths reject absolute and protocol-relative external URLs', () => {
  assert.throws(
    () => resolveSameOriginApiPath('https://attacker.example/collect', APP_ORIGIN),
    /same-origin/
  );
  assert.throws(
    () => resolveSameOriginApiPath('//attacker.example/api/collect', APP_ORIGIN),
    /same-origin/
  );
});

test('authenticated API paths reject non-API paths and path traversal', () => {
  assert.throws(() => resolveSameOriginApiPath('/dashboard', APP_ORIGIN), /same-origin/);
  assert.throws(() => resolveSameOriginApiPath('/api/../admin', APP_ORIGIN), /same-origin/);
});
