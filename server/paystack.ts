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
  id?: number | string;
  authorization?: {
    authorization_code?: string;
    reusable?: boolean;
    last4?: string;
    card_type?: string;
    bank?: string;
    channel?: string;
  };
  customer?: { email?: string; customer_code?: string };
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

export interface ChargePaystackAuthorizationInput {
  email: string;
  amount: number;
  currency: string;
  authorization_code: string;
  reference: string;
  metadata: Record<string, unknown>;
  queue?: boolean;
}

export async function chargePaystackAuthorization(
  config: PaystackConfig,
  input: ChargePaystackAuthorizationInput
): Promise<PaystackTransaction> {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
    throw new Error('Recurring payment amount must be a positive integer in the currency subunit.');
  }
  if (!input.email || !input.authorization_code || !input.reference) {
    throw new Error('Email, reusable authorization and reference are required.');
  }
  return paystackRequest(config, '/transaction/charge_authorization', {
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
 * Verify both current timestamped Paystack-Signature (whsec_) and legacy
 * X-Paystack-Signature (secret key) headers against the exact raw request body.
 */
export function verifyPaystackWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  webhookSecret: string | undefined,
  nowSeconds = Math.floor(Date.now() / 1000),
  toleranceSeconds = 300,
  legacySignatureHeader?: string,
  legacySecretKey?: string
): boolean {
  if (signatureHeader && webhookSecret) {
    const fields = signatureHeader.split(',').map((part) => part.trim());
    let timestamp: number | null = null;
    const signatures: string[] = [];
    for (const field of fields) {
      const separator = field.indexOf('=');
      if (separator < 1) continue;
      const key = field.slice(0, separator).trim();
      const value = field.slice(separator + 1).trim();
      if (key === 't') {
        if (timestamp !== null || !/^\d+$/.test(value)) return false;
        timestamp = Number(value);
      } else if (key === 'v1') {
        const colon = value.indexOf(':');
        if (colon >= 0) signatures.push(value.slice(colon + 1));
      }
    }
    if (timestamp !== null && signatures.length > 0 &&
        Number.isSafeInteger(timestamp) &&
        Math.abs(nowSeconds - timestamp) <= toleranceSeconds) {
      const expected = crypto.createHmac('sha512', webhookSecret)
        .update(`${timestamp}.`).update(rawBody).digest();
      for (const signature of signatures) {
        if (!/^[a-f0-9]{128}$/i.test(signature)) continue;
        const supplied = Buffer.from(signature, 'hex');
        if (supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected)) return true;
      }
    }
  }

  // Legacy header is a raw-body HMAC with no timestamp.
  if (legacySignatureHeader && legacySecretKey && /^[a-f0-9]{128}$/i.test(legacySignatureHeader.trim())) {
    const expected = crypto.createHmac('sha512', legacySecretKey).update(rawBody).digest();
    const supplied = Buffer.from(legacySignatureHeader.trim(), 'hex');
    return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
  }
  return false;
}
