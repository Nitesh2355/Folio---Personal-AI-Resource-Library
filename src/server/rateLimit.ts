import type { NextFunction, Response } from 'express';
import type { AuthRequest } from '../middleware/auth.ts';

interface Bucket {
  timestamps: number[];
}

export function createUserRateLimiter(options: { windowMs: number; maxRequests: number; name: string }) {
  const buckets = new Map<string, Bucket>();

  // Periodic cleanup to keep memory bounded
  const cleanupInterval = setInterval(() => {
    const cutoff = Date.now() - options.windowMs;
    for (const [key, bucket] of buckets.entries()) {
      bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
      if (bucket.timestamps.length === 0) {
        buckets.delete(key);
      }
    }
  }, Math.max(options.windowMs, 60_000));
  cleanupInterval.unref?.();

  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const key = req.profile ? `u:${req.profile.id}` : req.ip || 'anon';
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const bucket = buckets.get(key) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

    if (bucket.timestamps.length >= options.maxRequests) {
      const oldest = bucket.timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: `Too many ${options.name} requests. Please wait ${retryAfterSec}s before trying again.`,
      });
    }

    bucket.timestamps.push(now);
    buckets.set(key, bucket);
    next();
  };
}
