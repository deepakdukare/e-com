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
import { productRepository } from '../../repositories/productRepository';
import { vendorRepository } from '../../repositories/vendorRepository';
import { productService } from '../../services/productService';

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

const updatePriceSchema = z.object({
  price: z.coerce.number().nonnegative(),
  reason: z.string().optional(),
});

const createCategorySchema = z.object({
  name: z.string().min(2),
  slug: z.string().min(2).regex(/^[a-z0-9-]+$/),
  parentId: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
});

router.get('/categories', authenticate, (req, res) => {
  const tenantId = req.user!.roles.includes('ADMIN') ? undefined : req.user!.tenant_id;
  const flat = vendorRepository.listCategories(tenantId);
  const tree = vendorRepository.getCategoryTree(tenantId);
  res.json({ data: flat, tree });
});

router.post(
  '/categories',
  authenticate,
  requireRoles('ADMIN', 'VENDOR_OWNER'),
  validateBody(createCategorySchema),
  (req, res, next) => {
    try {
      const existing = vendorRepository
        .listCategories(req.user!.tenant_id)
        .find((c) => c.slug === req.body.slug);
      if (existing) {
        throw new ConflictError(`Category slug "${req.body.slug}" already exists`);
      }
      const category = vendorRepository.createCategory({
        tenantId: req.user!.tenant_id,
        ...req.body,
      });
      res.status(201).json(category);
    } catch (err) {
      next(err);
    }
  }
);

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
  const vendor = vendorRepository.findById(String(req.params.id));
  if (!vendor) return next(new NotFoundError(`Vendor ${String(req.params.id)} not found`));
  res.json(vendor);
});

router.get(
  '/vendors/:id/warehouses',
  authenticate,
  requireVendorAccess('id'),
  (req, res, next) => {
    const vendorId = String(req.params.id);
    const vendor = vendorRepository.findById(vendorId);
    if (!vendor) return next(new NotFoundError(`Vendor ${vendorId} not found`));
    res.json({ data: vendorRepository.listWarehouses(vendorId) });
  }
);

router.post(
  '/vendors/:id/warehouses',
  authenticate,
  requireVendorAccess('id'),
  requireRoles('ADMIN', 'VENDOR_OWNER', 'WAREHOUSE_MANAGER'),
  validateBody(createWarehouseSchema),
  (req, res, next) => {
    try {
      const vendorId = String(req.params.id);
      const vendor = vendorRepository.findById(vendorId);
      if (!vendor) return next(new NotFoundError(`Vendor ${vendorId} not found`));
      const duplicate = vendorRepository
        .listWarehouses(vendorId)
        .find((w) => w.code === req.body.code);
      if (duplicate) {
        throw new ConflictError(`Warehouse code "${req.body.code}" already exists`);
      }
      const wh = vendorRepository.createWarehouse({
        tenantId: vendor.tenantId,
        vendorId: vendor.id,
        ...req.body,
      });
      res.status(201).json(wh);
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/vendors/:id/skus/:skuId/price',
  authenticate,
  requireVendorAccess('id'),
  requirePermission(PERMISSIONS.PRODUCTS_PRICE_WRITE),
  validateBody(updatePriceSchema),
  async (req, res, next) => {
    try {
      const sku = await productService.updateSkuPrice(
        String(req.params.id),
        String(req.params.skuId),
        req.body.price,
        req.user!,
        req.body.reason
      );
      res.json(sku);
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/vendors/:id/skus/:skuId/price-history',
  authenticate,
  requireVendorAccess('id'),
  requirePermission(PERMISSIONS.PRODUCTS_READ),
  (req, res) => {
    res.json({ data: productRepository.getPriceHistory(String(req.params.skuId)) });
  }
);

export default router;
