import crypto from 'node:crypto';

export interface PaystackConfig {
  secretKey: string;
  webhookSecret?: string;
  apiBaseUrl?: string;
}

export interface PaystackTransaction {
  reference: string;
  amount: number;
  currency: string;
  status: string;
  gateway_response?: string;
  customer?: { email?: string };
  metadata?: Record<string, unknown> | string | null;
}

export interface InitializePaystackInput {
  email: string;
  amount: number;
  currency: string;
  reference: string;
  callback_url: string;
  metadata: Record<string, unknown>;
}

function requiredSecret(config: PaystackConfig): string {
  const secret = config.secretKey?.trim();
  if (!secret) throw new Error('Paystack is not configured on the server.');
  return secret;
}

async function paystackRequest<T>(
  config: PaystackConfig,
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const secret = requiredSecret(config);
  const response = await fetch(`${config.apiBaseUrl || 'https://api.paystack.co'}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const payload = await response.json().catch(() => null) as
    | { status?: boolean; message?: string; data?: T }
    | null;
  if (!response.ok || !payload?.status || payload.data === undefined) {
    throw new Error(payload?.message || `Paystack request failed (${response.status}).`);
  }
  return payload.data;
}

export async function initializePaystackTransaction(
  config: PaystackConfig,
  input: InitializePaystackInput
): Promise<{ authorization_url: string; access_code: string; reference: string }> {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
    throw new Error('Payment amount must be a positive integer in the currency subunit.');
  }
  if (!input.email || !input.reference || !input.callback_url) {
    throw new Error('Email, reference and callback URL are required.');
  }
  return paystackRequest(config, '/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function verifyPaystackTransaction(
  config: PaystackConfig,
  reference: string
): Promise<PaystackTransaction> {
  if (!reference || !/^[a-zA-Z0-9._-]{8,100}$/.test(reference)) {
    throw new Error('Invalid payment reference.');
  }
  return paystackRequest(config, `/transaction/verify/${encodeURIComponent(reference)}`);
}

/**
 * Verify Paystack's current timestamped webhook signature.
 * Paystack signs: timestamp + "." + raw request body using HMAC-SHA512.
 */
export function verifyPaystackWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  webhookSecret: string | undefined,
  nowSeconds = Math.floor(Date.now() / 1000),
  toleranceSeconds = 300
): boolean {
  if (!signatureHeader || !webhookSecret) return false;
  const match = /^t=(\d+),v1=([a-f0-9]{128})$/i.exec(signatureHeader.trim());
  if (!match) return false;
  const timestamp = Number(match[1]);
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    return false;
  }
  const expected = crypto
    .createHmac('sha512', webhookSecret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest('hex');
  const supplied = Buffer.from(match[2], 'hex');
  const calculated = Buffer.from(expected, 'hex');
  return supplied.length === calculated.length && crypto.timingSafeEqual(supplied, calculated);
}
