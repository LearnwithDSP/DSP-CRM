export interface ApiError extends Error {
  status?: number;
  upgradeRequired?: boolean;
  upgradePrompt?: {
    trigger: string;
    currentUsed?: number;
    limit?: number;
    warningTier: 0 | 50 | 80 | 100;
    lifecycleState: string;
  };
  payload?: Record<string, any>;
}

let memoryAuthToken: string | null = null;
let memoryOrgId: string = 'org-dsp';

export function setApiToken(token: string | null) {
  memoryAuthToken = token;
}

export function getApiToken(): string | null {
  return memoryAuthToken;
}

export function setApiOrgId(orgId: string) {
  memoryOrgId = orgId;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };

  if (memoryAuthToken) {
    headers['Authorization'] = `Bearer ${memoryAuthToken}`;
  }
  if (memoryOrgId) {
    headers['X-Organization-Id'] = memoryOrgId;
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const isJson = contentType.includes('application/json') || contentType.includes('+json');
  const rawBody = await res.text();
  let data: any = rawBody;

  if (isJson && rawBody) {
    try {
      data = JSON.parse(rawBody);
    } catch {
      const parseErr = new Error(`Invalid JSON response from ${path} (${res.status})`) as ApiError;
      parseErr.status = res.status;
      throw parseErr;
    }
  }

  if (!res.ok) {
    const err = new Error(
      typeof data === 'object' && data?.error ? data.error : `Request failed (${res.status})`
    ) as ApiError;
    err.status = res.status;
    if (typeof data === 'object' && data) {
      err.upgradeRequired = Boolean(data.upgradeRequired);
      err.upgradePrompt = data.upgradePrompt;
      err.payload = data;
    }
    throw err;
  }

  const trimmedBody = typeof rawBody === 'string' ? rawBody.trimStart().toLowerCase() : '';
  const looksLikeHtml =
    contentType.includes('text/html') ||
    trimmedBody.startsWith('<!doctype html') ||
    trimmedBody.startsWith('<html');

  if (!isJson && (path.startsWith('/api/') || looksLikeHtml)) {
    const err = new Error(
      looksLikeHtml
        ? `API endpoint ${path} returned HTML instead of JSON. Check API routing configuration.`
        : `Unexpected non-JSON response (${contentType || 'unknown'}) from ${path}.`
    ) as ApiError;
    err.status = res.status;
    throw err;
  }

  return data as T;
}

export function formatMoneyMinor(
  minor: number,
  currency: 'NGN' | 'GHS' | 'KES' | 'ZAR' | 'USD' = 'NGN'
): string {
  const major = Math.round(minor) / 100;
  const symbols: Record<'NGN' | 'GHS' | 'KES' | 'ZAR' | 'USD', string> = {
    NGN: '₦',
    GHS: 'GH₵',
    KES: 'KSh ',
    ZAR: 'R',
    USD: '$',
  };
  const symbol = symbols[currency] || '₦';
  if (major >= 1_000_000) {
    return `${symbol}${(major / 1_000_000).toFixed(2)}M`;
  }
  return `${symbol}${major.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}
