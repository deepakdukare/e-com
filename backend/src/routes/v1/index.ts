import { Router } from 'express';
import { cache } from '../../infrastructure/cache';
import analyticsRoutes from './analyticsRoutes';
import auditRoutes from './auditRoutes';
import authRoutes from './authRoutes';
import inventoryRoutes from './inventoryRoutes';
import orderRoutes from './orderRoutes';
import productRoutes from './productRoutes';
import vendorRoutes from './vendorRoutes';

const router = Router();

router.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'ecommerce-inventory-platform',
    timestamp: new Date().toISOString(),
    cacheMode: cache.isRedisConnected() ? 'redis' : 'in-memory',
  });
});

router.use('/auth', authRoutes);
router.use('/', vendorRoutes);
router.use('/vendors/:id/products', productRoutes);
router.use('/vendors/:id/orders', orderRoutes);
router.use('/inventory', inventoryRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/', auditRoutes);

export default router;
