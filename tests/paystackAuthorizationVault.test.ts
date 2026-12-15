import test from 'node:test';
import assert from 'node:assert/strict';
import { encryptPaystackAuthorization, decryptPaystackAuthorization } from '../server/paystackAuthorizationVault.ts';

test('encrypts and decrypts a reusable authorization without storing plaintext', () => {
  const previous = process.env.PAYSTACK_AUTH_ENCRYPTION_KEY;
  process.env.PAYSTACK_AUTH_ENCRYPTION_KEY = 'a'.repeat(64);
  try {
    const encrypted = encryptPaystackAuthorization('AUTH_test_reusable_123');
    assert.notEqual(encrypted.ciphertext, 'AUTH_test_reusable_123');
    assert.equal(decryptPaystackAuthorization(encrypted), 'AUTH_test_reusable_123');
    assert.notEqual(encrypted.iv, encryptPaystackAuthorization('AUTH_test_reusable_123').iv);
  } finally {
    if (previous === undefined) delete process.env.PAYSTACK_AUTH_ENCRYPTION_KEY;
    else process.env.PAYSTACK_AUTH_ENCRYPTION_KEY = previous;
  }
});

test('rejects a missing or invalid encryption key', () => {
  const previous = process.env.PAYSTACK_AUTH_ENCRYPTION_KEY;
  delete process.env.PAYSTACK_AUTH_ENCRYPTION_KEY;
  try { assert.throws(() => encryptPaystackAuthorization('AUTH_test')); }
  finally { if (previous !== undefined) process.env.PAYSTACK_AUTH_ENCRYPTION_KEY = previous; }
});
