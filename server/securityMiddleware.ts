import type { Request, Response, NextFunction } from 'express';

interface WindowEntry { count: number; resetAt: number; }
export interface RateLimitOptions {
  windowMs: number;
  max: number;
  message?: string;
  keyGenerator?: (req: Request) => string;
}
const buckets = new Map<string, WindowEntry>();
let lastCleanupAt = 0;

/**
 * Small dependency-free limiter for low-volume sensitive endpoints.
 * For multi-instance production deployments, replace the in-memory store with
 * a shared atomic Redis/Upstash store before relying on global limits.
 */
export function createRateLimit(options: RateLimitOptions) {
  const { windowMs, max } = options;
  const message = options.message || 'Too many attempts. Please wait and try again.';
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (now - lastCleanupAt > Math.min(windowMs, 60_000)) {
      lastCleanupAt = now;
      for (const [key, entry] of buckets) if (entry.resetAt <= now) buckets.delete(key);
    }
    const ip = (options.keyGenerator?.(req) || req.ip || req.socket.remoteAddress || 'unknown').slice(0, 160);
    const key = ip;
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }
    entry.count += 1;
    const remaining = Math.max(0, max - entry.count);
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));
    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
      return res.status(429).json({ error: message });
    }
    return next();
  };
}

export function applyBaselineSecurityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; connect-src 'self' https://fonts.googleapis.com https://*.supabase.co wss://*.supabase.co https://s3.eu-central-003.backblazeb2.com https://*.r2.cloudflarestorage.com https://*.r2.dev; frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com; worker-src 'self' blob:; manifest-src 'self'; upgrade-insecure-requests"
  );
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}