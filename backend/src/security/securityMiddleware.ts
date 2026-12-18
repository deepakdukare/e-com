import crypto from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import { ForbiddenError } from '../errors/AppError';

const SCRIPT_TAG_REGEX = /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi;
const EVENT_HANDLER_REGEX = /\son\w+\s*=\s*(['"]).*?\1/gi;

function sanitizeValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return value
      .replace(SCRIPT_TAG_REGEX, '')
      .replace(EVENT_HANDLER_REGEX, '')
      .replace(/javascript:/gi, '');
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeValue);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeValue(v);
    }
    return out;
  }
  return value;
}

/**
 * Sanitizes incoming JSON payloads against XSS payloads (Section 5.3).
 */
export function sanitizeInput(req: Request, _res: Response, next: NextFunction): void {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeValue(req.body);
  }
  next();
}

/**
 * Issues a double-submit CSRF token cookie for browser clients (Section 5.3).
 */
export function issueCsrfToken(res: Response): string {
  const token = crypto.randomBytes(24).toString('hex');
  res.cookie('XSRF-TOKEN', token, {
    httpOnly: false,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  });
  return token;
}

/**
 * Enforces CSRF token check when a cookie-based browser session uses state-changing methods
 * and sends an XSRF-TOKEN cookie.
 */
export function csrfProtection(req: Request, _res: Response, next: NextFunction): void {
  const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
  if (safeMethods.includes(req.method)) {
    return next();
  }

  const cookieToken = req.cookies?.['XSRF-TOKEN'] as string | undefined;
  if (!cookieToken) {
    // Pure Bearer API / headless clients without XSRF cookie are exempt
    return next();
  }

  const headerToken = req.headers['x-csrf-token'];
  if (typeof headerToken !== 'string' || headerToken !== cookieToken) {
    return next(new ForbiddenError('Invalid or missing CSRF token'));
  }

  next();
}
