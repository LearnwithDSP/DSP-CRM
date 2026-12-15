import crypto from 'node:crypto';

export interface EncryptedPaystackAuthorization {
  ciphertext: string;
  iv: string;
  tag: string;
}

function encryptionKey(raw = process.env.PAYSTACK_AUTH_ENCRYPTION_KEY): Buffer {
  const value = raw?.trim() || '';
  if (!/^[a-f0-9]{64}$/i.test(value)) {
    throw new Error('PAYSTACK_AUTH_ENCRYPTION_KEY must be configured as a 32-byte hexadecimal key.');
  }
  return Buffer.from(value, 'hex');
}

export function encryptPaystackAuthorization(authorizationCode: string): EncryptedPaystackAuthorization {
  if (!authorizationCode || authorizationCode.length > 256) throw new Error('Invalid Paystack authorization code.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(authorizationCode, 'utf8'), cipher.final()]);
  return { ciphertext: ciphertext.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64') };
}

export function decryptPaystackAuthorization(value: EncryptedPaystackAuthorization): string {
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(value.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(value.ciphertext, 'base64')), decipher.final()]).toString('utf8');
}
