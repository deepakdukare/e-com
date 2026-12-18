import { Router } from 'express';
import { PERMISSIONS } from '../../config/permissions';
import { getSqliteDb } from '../../db/sqliteDb';
import { NotFoundError } from '../../errors/AppError';
import { cache } from '../../infrastructure/cache';
import { metrics } from '../../infrastructure/metrics';
import { realTimeGateway } from '../../infrastructure/websocket';
import { authenticate, requirePermission } from '../../middleware/auth';
import { jwtKeyRing } from '../../security/jwtKeyRing';
import analyticsRoutes from './analyticsRoutes';
import auditRoutes from './auditRoutes';
import authRoutes from './authRoutes';
import inventoryRoutes from './inventoryRoutes';
import orderRoutes from './orderRoutes';
import productRoutes from './productRoutes';
import vendorRoutes from './vendorRoutes';

const router = Router();

router.get('/shipments/:shipmentId/label.pdf', authenticate, (req, res, next) => {
  const db = getSqliteDb();
  const row = db
    .prepare(
      `SELECT s.*, o.order_number, o.customer_name
       FROM shipments s
       JOIN orders o ON o.id = s.order_id
       WHERE s.id = ?`
    )
    .get(String(req.params.shipmentId));

  if (!row) {
    return next(new NotFoundError('Shipment label not found'));
  }

  res.setHeader('Content-Type', 'text/plain');
  res.send(
    `COMMERCECORE SHIPPING LABEL\n` +
      `Shipment ID: ${String(row.id)}\n` +
      `Order: ${String(row.order_number)}\n` +
      `Recipient: ${String(row.customer_name)}\n` +
      `Carrier: ${String(row.carrier)}\n` +
      `Tracking: ${String(row.tracking_number)}\n`
  );
});

router.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'ecommerce-inventory-platform',
    timestamp: new Date().toISOString(),
    cacheMode: cache.isRedisConnected() ? 'redis' : 'in-memory',
    wsClients: realTimeGateway.getConnectedCount(),
    activeJwtKid: jwtKeyRing.getActiveKey().kid,
  });
});

router.get(
  '/metrics/summary',
  authenticate,
  requirePermission(PERMISSIONS.ANALYTICS_READ),
  (_req, res) => {
    res.json(metrics.getSummary());
  }
);

router.use('/auth', authRoutes);
router.use('/', vendorRoutes);
router.use('/vendors/:id/products', productRoutes);
router.use('/vendors/:id/orders', orderRoutes);
router.use('/inventory', inventoryRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/', auditRoutes);

export default router;
