import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../../config/permissions';
import { ConflictError, NotFoundError } from '../../errors/AppError';
import {
  authenticate,
  requirePermission,
  requireRoles,
  requireVendorAccess,
} from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import { vendorRepository } from '../../repositories/vendorRepository';

const router = Router();

const createVendorSchema = z.object({
  name: z.string().min(2),
  slug: z.string().min(2).regex(/^[a-z0-9-]+$/),
  email: z.string().email(),
  settings: z.record(z.unknown()).optional(),
});

const createWarehouseSchema = z.object({
  name: z.string().min(2),
  code: z.string().min(2),
  location: z.string().min(2),
});

router.get('/categories', authenticate, (req, res) => {
  const tenantId = req.user!.roles.includes('ADMIN') ? undefined : req.user!.tenant_id;
  res.json({ data: vendorRepository.listCategories(tenantId) });
});

router.get('/vendors', authenticate, (req, res) => {
  if (req.user!.roles.includes('ADMIN') || req.user!.roles.includes('CUSTOMER')) {
    return res.json({ data: vendorRepository.findAll() });
  }
  const vendor = req.user!.vendor_id
    ? vendorRepository.findById(req.user!.vendor_id)
    : null;
  res.json({ data: vendor ? [vendor] : [] });
});

router.post(
  '/vendors',
  authenticate,
  requireRoles('ADMIN'),
  requirePermission(PERMISSIONS.VENDORS_MANAGE),
  validateBody(createVendorSchema),
  (req, res, next) => {
    try {
      const existing = vendorRepository.findBySlug(req.body.slug);
      if (existing) {
        throw new ConflictError(`Vendor slug "${req.body.slug}" already exists`);
      }
      const vendor = vendorRepository.create(req.body);
      res.status(201).json(vendor);
    } catch (err) {
      next(err);
    }
  }
);

router.get('/vendors/:id', authenticate, requireVendorAccess('id'), (req, res, next) => {
  const vendor = vendorRepository.findById(req.params.id);
  if (!vendor) return next(new NotFoundError(`Vendor ${req.params.id} not found`));
  res.json(vendor);
});

router.get(
  '/vendors/:id/warehouses',
  authenticate,
  requireVendorAccess('id'),
  (req, res, next) => {
    const vendor = vendorRepository.findById(req.params.id);
    if (!vendor) return next(new NotFoundError(`Vendor ${req.params.id} not found`));
    res.json({ data: vendorRepository.listWarehouses(req.params.id) });
  }
);

router.post(
  '/vendors/:id/warehouses',
  authenticate,
  requireVendorAccess('id'),
  requireRoles('ADMIN', 'VENDOR_OWNER', 'WAREHOUSE_MANAGER'),
  validateBody(createWarehouseSchema),
  (req, res, next) => {
    const vendor = vendorRepository.findById(req.params.id);
    if (!vendor) return next(new NotFoundError(`Vendor ${req.params.id} not found`));
    const wh = vendorRepository.createWarehouse({
      tenantId: vendor.tenantId,
      vendorId: vendor.id,
      ...req.body,
    });
    res.status(201).json(wh);
  }
);

export default router;
