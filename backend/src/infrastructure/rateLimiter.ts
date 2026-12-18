import { NextFunction, Request, Response } from 'express';
import { RateLimitError } from '../errors/AppError';

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/**
 * Sliding-window rate limiter matching spec Section 5.3:
 * - 1000 req/min per authenticated user
 * - 100 req/min for unauthenticated IP requests
 */
export function rateLimiter(req: Request, res: Response, next: NextFunction): void {
  const isAuthenticated = Boolean(req.user);
  const limit = isAuthenticated ? 1000 : 100;
  const windowMs = 60_000;
  const key = isAuthenticated ? `user:${req.user!.sub}` : `ip:${req.ip || 'unknown'}`;

  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }

  bucket.count += 1;
  const remaining = Math.max(0, limit - bucket.count);
  res.setHeader('X-RateLimit-Limit', String(limit));
  res.setHeader('X-RateLimit-Remaining', String(remaining));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

  if (bucket.count > limit) {
    return next(new RateLimitError());
  }

  next();
}

export function clearRateLimitBuckets(): void {
  buckets.clear();
}
