import type { SupabaseClient } from '@supabase/supabase-js';

export interface SharedRateLimitDecision {
  allowed: boolean;
  retryAfterSec: number;
  remainingRequests: number;
}

/**
 * Consumes a globally shared, atomic rate-limit bucket.
 * The database stores only a SHA-256 fingerprint of the supplied key.
 * Production callers must pass a service-role Supabase client.
 */
export async function consumeSharedRateLimit(
  supabase: SupabaseClient | null,
  bucketKey: string,
  windowSeconds: number,
  maxRequests: number
): Promise<SharedRateLimitDecision> {
  if (!supabase) {
    const error = new Error('Shared request protection is unavailable.') as Error & { status?: number };
    error.status = 503;
    throw error;
  }
  if (typeof bucketKey !== 'string' || bucketKey.length < 1 || bucketKey.length > 512) {
    throw new TypeError('Invalid shared rate-limit key.');
  }
  if (!Number.isInteger(windowSeconds) || windowSeconds < 1 || windowSeconds > 86400) {
    throw new RangeError('Invalid shared rate-limit window.');
  }
  if (!Number.isInteger(maxRequests) || maxRequests < 1 || maxRequests > 100000) {
    throw new RangeError('Invalid shared rate-limit maximum.');
  }

  const { data, error } = await supabase.rpc('consume_rate_limit_bucket', {
    p_bucket_key: bucketKey,
    p_window_seconds: windowSeconds,
    p_max_requests: maxRequests,
  });
  const row = Array.isArray(data) ? data[0] : data;
  if (error || !row || typeof row.allowed !== 'boolean') {
    throw new Error('Shared request protection is unavailable.');
  }

  return {
    allowed: row.allowed,
    retryAfterSec: Math.max(0, Number(row.retry_after_seconds || 0)),
    remainingRequests: Math.max(0, Number(row.remaining_requests || 0)),
  };
}
