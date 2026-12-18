import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../../config/permissions';
import {
  authenticate,
  requirePermission,
  requireVendorAccess,
} from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import { productRepository } from '../../repositories/productRepository';
import { productService } from '../../services/productService';
import { ProductStatus } from '../../types/domain';

const router = Router({ mergeParams: true });

const createProductSchema = z.object({
  name: z.string().min(2),
  description: z.string().optional(),
  basePrice: z.coerce.number().nonnegative(),
  sku: z.string().min(2),
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']).optional(),
  attributes: z.record(z.unknown()).optional(),
  categoryIds: z.array(z.string()).optional(),
  costPrice: z.coerce.number().nonnegative().optional(),
  variantAttributes: z.record(z.string()).optional(),
});

const updateProductSchema = z.object({
  name: z.string().min(2).optional(),
  description: z.string().optional(),
  basePrice: z.coerce.number().nonnegative().optional(),
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']).optional(),
  attributes: z.record(z.unknown()).optional(),
  categoryIds: z.array(z.string()).optional(),
});

const addSkuSchema = z.object({
  skuCode: z.string().min(2),
  variantAttributes: z.record(z.string()).default({}),
  price: z.coerce.number().nonnegative(),
  costPrice: z.coerce.number().nonnegative().optional(),
});

const updatePriceSchema = z.object({
  price: z.coerce.number().nonnegative(),
  reason: z.string().optional(),
});

const importCsvSchema = z.object({
  csv: z.string().min(10),
});

router.use(authenticate, requireVendorAccess('id'));

router.get(
  '/search',
  requirePermission(PERMISSIONS.PRODUCTS_READ),
  (req, res, next) => {
    try {
      const q = String(req.query.q || '');
      const limit = req.query.limit ? Number(req.query.limit) : 25;
      const status = req.query.status as ProductStatus | undefined;
      res.json(productService.searchProducts(req.params.id, q, { limit, status }));
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/export',
  requirePermission(PERMISSIONS.PRODUCTS_READ),
  (req, res, next) => {
    try {
      const csv = productService.exportCsv(req.params.id);
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="catalog-${req.params.id}.csv"`
      );
      res.send(csv);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/import',
  requirePermission(PERMISSIONS.PRODUCTS_WRITE),
  validateBody(importCsvSchema),
  async (req, res, next) => {
    try {
      const result = await productService.importCsv(
        req.params.id,
        req.body.csv,
        req.user!
      );
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/',
  requirePermission(PERMISSIONS.PRODUCTS_WRITE),
  validateBody(createProductSchema),
  async (req, res, next) => {
    try {
      const product = await productService.createProduct(
        req.params.id,
        req.body,
        req.user!,
        req.requestId
      );
      res.status(201).json(product);
    } catch (err) {
      next(err);
    }
  }
);

router.get('/', requirePermission(PERMISSIONS.PRODUCTS_READ), async (req, res, next) => {
  try {
    const limit = req.query.limit ? Number(req.query.limit) : 20;
    const cursor = req.query.cursor ? String(req.query.cursor) : undefined;
    const status = req.query.status
      ? (String(req.query.status).toUpperCase() as ProductStatus)
      : undefined;
    const result = await productService.listProducts(req.params.id, {
      limit,
      cursor,
      status,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get(
  '/:productId',
  requirePermission(PERMISSIONS.PRODUCTS_READ),
  (req, res, next) => {
    try {
      res.json(productService.getProduct(req.params.id, req.params.productId));
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/:productId',
  requirePermission(PERMISSIONS.PRODUCTS_WRITE),
  validateBody(updateProductSchema),
  async (req, res, next) => {
    try {
      const updated = await productService.updateProduct(
        req.params.id,
        req.params.productId,
        req.body,
        req.user!,
        req.requestId
      );
      res.json(updated);
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/:productId',
  requirePermission(PERMISSIONS.PRODUCTS_WRITE),
  async (req, res, next) => {
    try {
      const result = await productService.deleteProduct(
        req.params.id,
        req.params.productId,
        req.user!,
        req.requestId
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:productId/skus',
  requirePermission(PERMISSIONS.PRODUCTS_WRITE),
  validateBody(addSkuSchema),
  async (req, res, next) => {
    try {
      const sku = await productService.addSkuVariant(
        req.params.id,
        req.params.productId,
        req.body,
        req.user!
      );
      res.status(201).json(sku);
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/skus/:skuId/price',
  requirePermission(PERMISSIONS.PRODUCTS_PRICE_WRITE),
  validateBody(updatePriceSchema),
  async (req, res, next) => {
    try {
      const sku = await productService.updateSkuPrice(
        req.params.id,
        req.params.skuId,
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
  '/skus/:skuId/price-history',
  requirePermission(PERMISSIONS.PRODUCTS_READ),
  (req, res) => {
    res.json({ data: productRepository.getPriceHistory(req.params.skuId) });
  }
);

export default router;
