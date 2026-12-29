import type { Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { consumeSharedRateLimit } from './sharedRateLimit.ts';

export interface SharedApiLimitOptions {
  scope: string;
  organizationId: string;
  windowSeconds: number;
  maxRequests: number;
  message: string;
}

export async function enforceSharedApiRateLimit(
  serviceDb: SupabaseClient | null,
  req: any,
  res: Response,
  options: SharedApiLimitOptions
): Promise<boolean> {
  const userId = String(req.user?.id || '').trim();
  const organizationId = String(options.organizationId || '').trim();
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  if (!uuidPattern.test(userId) || !uuidPattern.test(organizationId)) {
    res.status(401).json({ error: 'A verified user and workspace are required for this operation.' });
    return false;
  }

  // Production uses an atomic shared database bucket; tests and local development
  // remain deterministic and do not consume production rate-limit rows.
  if (process.env.NODE_ENV !== 'production') return true;

  if (!serviceDb) {
    res.status(503).json({ error: 'Request protection is temporarily unavailable. Please retry shortly.' });
    return false;
  }

  try {
    const decision = await consumeSharedRateLimit(
      serviceDb,
      `api:${options.scope}:${organizationId}:${userId}`,
      options.windowSeconds,
      options.maxRequests
    );

    if (!decision.allowed) {
      res.setHeader('Retry-After', String(Math.max(1, decision.retryAfterSec)));
      res.status(429).json({ error: options.message });
      return false;
    }
    return true;
  } catch (error: any) {
    console.error('[shared-api-rate-limit] enforcement unavailable:', error?.message || 'unknown error');
    res.status(503).json({ error: 'Request protection is temporarily unavailable. Please retry shortly.' });
    return false;
  }
}
