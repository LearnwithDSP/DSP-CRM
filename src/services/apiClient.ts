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

export function resolveSameOriginApiPath(path: string, origin?: string): string {
  const baseOrigin = new URL(
    origin || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost')
  ).origin;

  if (typeof path !== 'string' || !path.startsWith('/api/')) {
    throw new Error('Only same-origin /api requests are permitted.');
  }

  let target: URL;
  try {
    target = new URL(path, baseOrigin);
  } catch {
    throw new Error('Invalid API request path.');
  }

  if (
    target.origin !== baseOrigin ||
    (target.protocol !== 'https:' && target.protocol !== 'http:') ||
    !target.pathname.startsWith('/api/')
  ) {
    throw new Error('Only same-origin /api requests are permitted.');
  }

  // Fragments are never sent in HTTP requests. Keep only the path and query.
  return `${target.pathname}${target.search}`;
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
  const requestPath = resolveSameOriginApiPath(path);
  const safePathLabel = new URL(requestPath, typeof window !== 'undefined' ? window.location.origin : 'http://localhost').pathname;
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

  const res = await fetch(requestPath, {
    ...options,
    headers,
    // Authenticated API calls may not be redirected to another origin.
    redirect: 'error',
    credentials: 'same-origin',
    cache: 'no-store',
  });

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const isJson = contentType.includes('application/json') || contentType.includes('+json');
  const rawBody = await res.text();
  let data: any = rawBody;

  if (isJson && rawBody) {
    try {
      data = JSON.parse(rawBody);
    } catch {
      const parseErr = new Error(`Invalid JSON response from ${safePathLabel} (${res.status})`) as ApiError;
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
        ? `API endpoint ${safePathLabel} returned HTML instead of JSON. Check API routing configuration.`
        : `Unexpected non-JSON response (${contentType || 'unknown'}) from ${safePathLabel}.`
    ) as ApiError;
    err.status = res.status;
    throw err;
  }

  return data as T;
}


/**
 * Same-origin JSON API request with browser upload progress events.
 * Mirrors apiRequest's auth, workspace, redirect and credential protections.
 */
export function apiRequestWithUploadProgress<T>(
  path: string,
  options: RequestInit = {},
  onProgress?: (percent: number) => void
): Promise<T> {
  const requestPath = resolveSameOriginApiPath(path);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (memoryAuthToken) headers.Authorization = `Bearer ${memoryAuthToken}`;
  if (memoryOrgId) headers['X-Organization-Id'] = memoryOrgId;

  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(String(options.method || 'POST'), requestPath, true);
    xhr.withCredentials = false;
    xhr.responseType = 'text';
    Object.entries(headers).forEach(([key, value]) => xhr.setRequestHeader(key, value));

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress?.(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.responseURL && new URL(xhr.responseURL, window.location.origin).origin !== window.location.origin) {
        reject(new Error('The upload endpoint redirected outside this application. Please retry.'));
        return;
      }
      const contentType = (xhr.getResponseHeader('content-type') || '').toLowerCase();
      const rawBody = String(xhr.responseText || '');
      let data: any = rawBody;
      if (rawBody && (contentType.includes('application/json') || contentType.includes('+json'))) {
        try {
          data = JSON.parse(rawBody);
        } catch {
          const parseError = new Error(`Invalid JSON response from ${new URL(requestPath, window.location.origin).pathname} (${xhr.status})`) as ApiError;
          parseError.status = xhr.status;
          reject(parseError);
          return;
        }
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        const apiError = new Error(
          typeof data === 'object' && data?.error ? data.error : `Request failed (${xhr.status})`
        ) as ApiError;
        apiError.status = xhr.status;
        if (typeof data === 'object' && data) {
          apiError.upgradeRequired = Boolean(data.upgradeRequired);
          apiError.upgradePrompt = data.upgradePrompt;
          apiError.payload = data;
        }
        reject(apiError);
        return;
      }
      onProgress?.(100);
      resolve(data as T);
    };

    xhr.onerror = () => reject(new Error('Network error while uploading media. Check your connection and retry.'));
    xhr.onabort = () => reject(new Error('Media upload was cancelled.'));
    xhr.ontimeout = () => reject(new Error('Media upload timed out. Please retry.'));
    xhr.send((options.body as XMLHttpRequestBodyInit | null | undefined) ?? null);
  });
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
