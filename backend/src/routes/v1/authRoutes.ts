import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env';
import { authenticate, requireRoles } from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import { auditLogRepository } from '../../repositories/auditLogRepository';
import { userRepository } from '../../repositories/userRepository';
import { issueCsrfToken } from '../../security/securityMiddleware';
import { authService } from '../../services/authService';

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(2),
  role: z.enum(['CUSTOMER', 'VENDOR_OWNER']).optional(),
  vendorId: z.string().optional().nullable(),
});

function setRefreshCookie(res: import('express').Response, token: string) {
  res.cookie('refreshToken', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.nodeEnv === 'production',
    maxAge: env.jwtRefreshExpiresDays * 24 * 60 * 60 * 1000,
    path: '/api/v1/auth',
  });
}

router.get('/csrf-token', (_req, res) => {
  const csrfToken = issueCsrfToken(res);
  res.json({ csrfToken });
});

router.post('/login', validateBody(loginSchema), async (req, res, next) => {
  try {
    const result = await authService.login(req.body.email, req.body.password, req.ip);
    setRefreshCookie(res, result.refreshToken);
    const csrfToken = issueCsrfToken(res);
    res.json({
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      csrfToken,
      user: result.user,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/register', validateBody(registerSchema), async (req, res, next) => {
  try {
    const result = await authService.register(req.body);
    setRefreshCookie(res, result.refreshToken);
    const csrfToken = issueCsrfToken(res);
    res.status(201).json({
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      csrfToken,
      user: result.user,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/refresh', (req, res, next) => {
  try {
    const token =
      (req.cookies?.refreshToken as string | undefined) ||
      (req.body?.refreshToken as string | undefined) ||
      '';
    const result = authService.refresh(token);
    setRefreshCookie(res, result.refreshToken);
    res.json({
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      user: result.user,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (req, res) => {
  const token =
    (req.cookies?.refreshToken as string | undefined) ||
    (req.body?.refreshToken as string | undefined);
  authService.logout(token);
  res.clearCookie('refreshToken', { path: '/api/v1/auth' });
  res.json({ success: true });
});

router.post('/rotate-key', authenticate, requireRoles('ADMIN'), (req, res) => {
  const rotated = authService.rotateSigningKey(req.user!.email);
  res.json(rotated);
});

router.get('/me', authenticate, (req, res) => {
  res.json({ user: req.user });
});

const updateAccountSchema = z.object({
  name: z.string().min(2).max(100),
});

router.put('/me', authenticate, validateBody(updateAccountSchema), (req, res) => {
  const updated = userRepository.updateName(req.user!.sub, req.body.name);
  res.json({
    user: updated
      ? {
          id: updated.id,
          tenantId: updated.tenantId,
          vendorId: updated.vendorId,
          email: updated.email,
          name: updated.name,
          role: updated.role,
          assignedWarehouseIds: updated.assignedWarehouseIds,
          permissions: req.user!.permissions,
        }
      : req.user,
  });
});

router.get('/export-my-data', authenticate, (req, res) => {
  const user = userRepository.findById(req.user!.sub);
  const logs = auditLogRepository
    .list({ vendorId: req.user!.vendor_id || undefined, limit: 100 })
    .filter((l) => l.userId === req.user!.sub || l.userEmail === req.user!.email);

  res.json({
    exportedAt: new Date().toISOString(),
    gdprSubject: user
      ? {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          tenantId: user.tenantId,
          createdAt: user.createdAt,
        }
      : req.user,
    auditRecords: logs,
  });
});

export default router;
