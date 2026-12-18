import { Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../../config/permissions';
import { ValidationError } from '../../errors/AppError';
import {
  authenticate,
  requirePermission,
  requireVendorAccess,
} from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import { orderService } from '../../services/orderService';
import { OrderStatus } from '../../types/domain';

const router = Router({ mergeParams: true });

const createOrderSchema = z.object({
  customerName: z.string().min(2),
  customerEmail: z.string().email(),
  shippingAddress: z.record(z.string()).optional(),
  notes: z.string().optional(),
  items: z
    .array(
      z.object({
        skuId: z.string().min(1),
        quantity: z.coerce.number().int().positive(),
      })
    )
    .min(1),
});

const updateStatusSchema = z.object({
  status: z.enum([
    'PENDING',
    'CONFIRMED',
    'PROCESSING',
    'READY_TO_SHIP',
    'SHIPPED',
    'DELIVERED',
    'CANCELLED',
    'FAILED',
    'RETURNED',
  ]),
});

const createShipmentSchema = z.object({
  carrier: z.string().min(2),
  trackingNumber: z.string().optional(),
});

router.use(authenticate, requireVendorAccess('id'));

router.get(
  '/analytics',
  requirePermission(PERMISSIONS.ORDERS_READ),
  (req, res, next) => {
    try {
      res.json(orderService.getOrderAnalytics(String(req.params.id)));
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/',
  requirePermission(PERMISSIONS.ORDERS_CREATE),
  validateBody(createOrderSchema),
  (req, res, next) => {
    try {
      const order = orderService.createOrder(
        String(req.params.id),
        req.body,
        req.user!,
        req.requestId
      );
      res.status(201).json(order);
    } catch (err) {
      next(err);
    }
  }
);

router.get('/', requirePermission(PERMISSIONS.ORDERS_READ), (req, res, next) => {
  try {
    const status = req.query.status ? (String(req.query.status) as OrderStatus) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const data = orderService.listOrders(String(req.params.id), { status, limit }, req.user!);
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

router.get('/:orderId', requirePermission(PERMISSIONS.ORDERS_READ), (req, res, next) => {
  try {
    res.json(
      orderService.getOrder(
        String(req.params.id),
        String(req.params.orderId),
        req.user!
      )
    );
  } catch (err) {
    next(err);
  }
});

router.put(
  '/:orderId/status',
  requirePermission(PERMISSIONS.ORDERS_MANAGE),
  validateBody(updateStatusSchema),
  (req, res, next) => {
    try {
      const updated = orderService.updateOrderStatus(
        String(req.params.id),
        String(req.params.orderId),
        req.body.status,
        req.user!,
        req.requestId
      );
      res.json(updated);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:orderId/cancel',
  requirePermission(PERMISSIONS.ORDERS_READ),
  (req, res, next) => {
    try {
      const order = orderService.getOrder(
        String(req.params.id),
        String(req.params.orderId),
        req.user!
      );
      if (order.status !== 'PENDING') {
        throw new ValidationError('Only PENDING orders can be self-cancelled');
      }
      const updated = orderService.updateOrderStatus(
        String(req.params.id),
        String(req.params.orderId),
        'CANCELLED',
        req.user!,
        req.requestId
      );
      res.json(updated);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:orderId/shipment',
  requirePermission(PERMISSIONS.SHIPMENTS_CREATE),
  validateBody(createShipmentSchema),
  (req, res, next) => {
    try {
      const result = orderService.createShipment(
        String(req.params.id),
        String(req.params.orderId),
        req.body,
        req.user!,
        req.requestId
      );
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  }
);

export default router;
