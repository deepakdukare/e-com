import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { ForbiddenError, UnauthorizedError } from '../errors/AppError';
import { AuthPayload, UserRole } from '../types/domain';

export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return next(new UnauthorizedError('Missing or invalid Authorization header'));
  }

  const token = header.slice('Bearer '.length).trim();
  try {
    const decoded = jwt.verify(token, env.jwtAccessSecret, {
      algorithms: ['HS256'],
    }) as AuthPayload;
    req.user = decoded;
    next();
  } catch {
    next(new UnauthorizedError('Invalid or expired access token'));
  }
}

export function optionalAuthenticate(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice('Bearer '.length).trim();
    try {
      req.user = jwt.verify(token, env.jwtAccessSecret, {
        algorithms: ['HS256'],
      }) as AuthPayload;
    } catch {
      // ignore invalid optional auth
    }
  }
  next();
}

export function requireRoles(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      return next(new UnauthorizedError());
    }
    const hasRole = req.user.roles.some((role) => allowedRoles.includes(role));
    if (!hasRole) {
      return next(new ForbiddenError(`Requires one of roles: ${allowedRoles.join(', ')}`));
    }
    next();
  };
}

export function requirePermission(permission: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      return next(new UnauthorizedError());
    }
    if (!req.user.permissions.includes(permission)) {
      return next(new ForbiddenError(`Missing required permission: ${permission}`));
    }
    next();
  };
}

/**
 * Enforces vendor-level multi-tenant isolation on routes scoped by :id or :vendorId.
 * Platform ADMIN can operate across vendors; all vendor/warehouse users are locked to their vendor_id.
 */
export function requireVendorAccess(paramName = 'id') {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      return next(new UnauthorizedError());
    }
    if (req.user.roles.includes('ADMIN')) {
      return next();
    }
    const targetVendorId = req.params[paramName];
    if (req.user.roles.includes('CUSTOMER')) {
      // Customers can browse active products or create/view their own orders
      return next();
    }
    if (!req.user.vendor_id || req.user.vendor_id !== targetVendorId) {
      return next(new ForbiddenError('Cross-tenant vendor access denied'));
    }
    next();
  };
}
