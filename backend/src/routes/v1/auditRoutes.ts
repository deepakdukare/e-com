import { Router } from 'express';
import { PERMISSIONS } from '../../config/permissions';
import { eventBus } from '../../events/eventBus';
import { authenticate, requirePermission, requireRoles } from '../../middleware/auth';
import { auditLogRepository } from '../../repositories/auditLogRepository';
import { dataArchivalService } from '../../services/archivalService';

const router = Router();

router.get(
  '/audit-logs',
  authenticate,
  requirePermission(PERMISSIONS.AUDIT_READ),
  (req, res) => {
    const vendorId = req.user!.roles.includes('ADMIN')
      ? req.query.vendorId
        ? String(req.query.vendorId)
        : undefined
      : req.user!.vendor_id || undefined;
    const entityType = req.query.entityType ? String(req.query.entityType) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : 50;

    res.json({
      data: auditLogRepository.list({ vendorId, entityType, limit }),
    });
  }
);

router.get(
  '/events',
  authenticate,
  requirePermission(PERMISSIONS.AUDIT_READ),
  (req, res) => {
    const events = eventBus.getRecentEvents(50).filter((e) => {
      if (req.user!.roles.includes('ADMIN')) return true;
      return e.vendorId === req.user!.vendor_id;
    });
    res.json({ data: events });
  }
);

router.post(
  '/archive/run',
  authenticate,
  requireRoles('ADMIN'),
  (_req, res) => {
    const summary = dataArchivalService.runRetentionSweep();
    res.json(summary);
  }
);

export default router;
