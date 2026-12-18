import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../../config/permissions';
import { authenticate, requirePermission } from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import { inventoryService } from '../../services/inventoryService';
import { InventoryState, MovementType } from '../../types/domain';

const router = Router();

const adjustSchema = z.object({
  warehouseId: z.string().min(1),
  delta: z.coerce.number().int(),
  type: z.enum(['INBOUND', 'OUTBOUND', 'ADJUSTMENT']).optional(),
  reason: z.string().optional(),
  reorderPoint: z.coerce.number().int().nonnegative().optional(),
  markDiscontinued: z.boolean().optional(),
  expiryDate: z.string().optional().nullable(),
});

const reserveSchema = z.object({
  warehouseId: z.string().min(1),
  quantity: z.coerce.number().int().positive(),
  referenceId: z.string().optional(),
});

const transferSchema = z.object({
  fromWarehouseId: z.string().min(1),
  toWarehouseId: z.string().min(1),
  quantity: z.coerce.number().int().positive(),
  reason: z.string().optional(),
});

router.use(authenticate);

router.get('/', requirePermission(PERMISSIONS.INVENTORY_READ), (req, res) => {
  const vendorId = req.query.vendorId ? String(req.query.vendorId) : undefined;
  const warehouseId = req.query.warehouseId ? String(req.query.warehouseId) : undefined;
  const state = req.query.state ? (String(req.query.state) as InventoryState) : undefined;
  const data = inventoryService.listVendorInventory(
    vendorId,
    { warehouseId, state },
    req.user!
  );
  res.json({ data });
});

router.get('/alerts', requirePermission(PERMISSIONS.INVENTORY_READ), (req, res) => {
  const vendorId = req.query.vendorId ? String(req.query.vendorId) : undefined;
  res.json({ data: inventoryService.getAlerts(vendorId, req.user!) });
});

router.get(
  '/movements/:skuId',
  requirePermission(PERMISSIONS.INVENTORY_READ),
  (req, res, next) => {
    try {
      const warehouseId = req.query.warehouseId
        ? String(req.query.warehouseId)
        : undefined;
      const type = req.query.type ? (String(req.query.type) as MovementType) : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const data = inventoryService.getMovements(
        String(req.params.skuId),
        { warehouseId, type, limit },
        req.user!
      );
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/:skuId/levels',
  requirePermission(PERMISSIONS.INVENTORY_READ),
  (req, res, next) => {
    try {
      res.json({ data: inventoryService.getLevelsBySku(String(req.params.skuId), req.user!) });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:skuId/adjust',
  requirePermission(PERMISSIONS.INVENTORY_WRITE),
  validateBody(adjustSchema),
  (req, res, next) => {
    try {
      res.json(inventoryService.adjustStock(String(req.params.skuId), req.body, req.user!));
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:skuId/reserve',
  requirePermission(PERMISSIONS.INVENTORY_WRITE),
  validateBody(reserveSchema),
  (req, res, next) => {
    try {
      res.json(inventoryService.reserveStock(String(req.params.skuId), req.body, req.user!));
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:skuId/transfer',
  requirePermission(PERMISSIONS.INVENTORY_WRITE),
  validateBody(transferSchema),
  (req, res, next) => {
    try {
      res.json(inventoryService.transferStock(String(req.params.skuId), req.body, req.user!));
    } catch (err) {
      next(err);
    }
  }
);

export default router;
