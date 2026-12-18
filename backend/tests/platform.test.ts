import request from 'supertest';
import { createApp } from '../src/app';
import { container } from '../src/container';
import { TOKENS } from '../src/bootstrapContainer';
import {
  closeSqliteDb,
  getSqliteDb,
  setSqliteDbForTests,
} from '../src/db/sqliteDb';
import { cache } from '../src/infrastructure/cache';
import { clearRateLimitBuckets } from '../src/infrastructure/rateLimiter';
import { decryptSensitiveField, encryptSensitiveField } from '../src/security/encryption';
import { seedIfEmpty } from '../src/seed/seedData';

const app = createApp();

async function loginAs(email: string) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: 'Password123!' });
  expect(res.status).toBe(200);
  return res.body as {
    accessToken: string;
    refreshToken: string;
    user: { id: string; role: string; vendorId: string | null };
  };
}

describe('Multi-Vendor E-Commerce & Inventory Platform API', () => {
  beforeEach(async () => {
    closeSqliteDb();
    await cache.clear();
    clearRateLimitBuckets();
    const db = getSqliteDb(':memory:');
    setSqliteDbForTests(db);
    await seedIfEmpty();
  });

  afterAll(() => {
    closeSqliteDb();
  });

  describe('Auth, Refresh Token Rotation & RBAC', () => {
    it('rotates refresh tokens and revokes token family on reuse', async () => {
      const login = await loginAs('owner@apexelectronics.io');

      // First refresh succeeds
      const refresh1 = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: login.refreshToken });
      expect(refresh1.status).toBe(200);
      expect(refresh1.body.accessToken).toBeTruthy();
      expect(refresh1.body.refreshToken).not.toBe(login.refreshToken);

      // Reusing old refresh token triggers reuse detection
      const reuse = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: login.refreshToken });
      expect(reuse.status).toBe(401);

      // New token in compromised family is also revoked
      const blocked = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: refresh1.body.refreshToken });
      expect(blocked.status).toBe(401);
    });

    it('enforces multi-tenant vendor isolation and RBAC permissions', async () => {
      const apexOwner = await loginAs('owner@apexelectronics.io');
      const apexManager = await loginAs('manager@apexelectronics.io');

      // Cross-tenant access to Nordic Home is blocked
      const crossTenant = await request(app)
        .get('/api/v1/vendors/vend_nordic/products')
        .set('Authorization', `Bearer ${apexOwner.accessToken}`);
      expect(crossTenant.status).toBe(403);

      // Vendor Manager can read orders/analytics, but cannot change SKU pricing
      const mgrOrders = await request(app)
        .get('/api/v1/vendors/vend_apex/orders')
        .set('Authorization', `Bearer ${apexManager.accessToken}`);
      expect(mgrOrders.status).toBe(200);

      const mgrPrice = await request(app)
        .put('/api/v1/vendors/vend_apex/skus/sku_apex_01a/price')
        .set('Authorization', `Bearer ${apexManager.accessToken}`)
        .send({ price: 199.99 });
      expect(mgrPrice.status).toBe(403);

      // Vendor Owner CAN update SKU pricing and creates price history
      const ownerPrice = await request(app)
        .put('/api/v1/vendors/vend_apex/skus/sku_apex_01a/price')
        .set('Authorization', `Bearer ${apexOwner.accessToken}`)
        .send({ price: 279.99, reason: 'Seasonal promo' });
      expect(ownerPrice.status).toBe(200);
      expect(ownerPrice.body.price).toBe(279.99);
    });
  });

  describe('Product Catalog, Cursor Pagination & Search', () => {
    it('supports cursor-based pagination, search, CRUD, and CSV export', async () => {
      const owner = await loginAs('owner@apexelectronics.io');

      const page1 = await request(app)
        .get('/api/v1/vendors/vend_apex/products?limit=2')
        .set('Authorization', `Bearer ${owner.accessToken}`);
      expect(page1.status).toBe(200);
      expect(page1.body.data).toHaveLength(2);
      expect(page1.body.hasMore).toBe(true);
      expect(page1.body.nextCursor).toBeTruthy();

      const page2 = await request(app)
        .get(`/api/v1/vendors/vend_apex/products?limit=2&cursor=${encodeURIComponent(page1.body.nextCursor)}`)
        .set('Authorization', `Bearer ${owner.accessToken}`);
      expect(page2.status).toBe(200);
      expect(page2.body.data).toHaveLength(2);
      expect(page2.body.data[0].id).not.toBe(page1.body.data[0].id);

      // Full-text search
      const searchRes = await request(app)
        .get('/api/v1/vendors/vend_apex/products/search?q=Headphones')
        .set('Authorization', `Bearer ${owner.accessToken}`);
      expect(searchRes.status).toBe(200);
      expect(searchRes.body.data.length).toBeGreaterThanOrEqual(1);

      // Create product & verify HATEOAS links
      const created = await request(app)
        .post('/api/v1/vendors/vend_apex/products')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          name: 'USB-C Studio Microphone',
          description: 'Broadcast condenser microphone',
          basePrice: 149.99,
          sku: 'APX-MIC-900',
          status: 'DRAFT',
        });
      expect(created.status).toBe(201);
      expect(created.body._links.self.href).toContain(created.body.id);

      // Transition DRAFT -> ACTIVE
      const activated = await request(app)
        .put(`/api/v1/vendors/vend_apex/products/${created.body.id}`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ status: 'ACTIVE' });
      expect(activated.status).toBe(200);
      expect(activated.body.status).toBe('ACTIVE');
      expect(activated.body.version).toBe(2);
    });
  });

  describe('Inventory Tracking & Inter-Warehouse Transfers', () => {
    it('adjusts, reserves, transfers stock and enforces warehouse manager scope', async () => {
      const whMgr = await loginAs('warehouse@apexelectronics.io');

      // Assigned to wh_apex_east -> succeeds
      const adjEast = await request(app)
        .post('/api/v1/inventory/sku_apex_01a/adjust')
        .set('Authorization', `Bearer ${whMgr.accessToken}`)
        .send({ warehouseId: 'wh_apex_east', delta: 10, reason: 'Restock PO-99' });
      expect(adjEast.status).toBe(200);
      expect(adjEast.body.level.quantity).toBe(94);

      // Unassigned wh_apex_west -> forbidden
      const adjWest = await request(app)
        .post('/api/v1/inventory/sku_apex_01a/adjust')
        .set('Authorization', `Bearer ${whMgr.accessToken}`)
        .send({ warehouseId: 'wh_apex_west', delta: 5 });
      expect(adjWest.status).toBe(403);

      // Transfer from East to West as Vendor Owner
      const owner = await loginAs('owner@apexelectronics.io');
      const transfer = await request(app)
        .post('/api/v1/inventory/sku_apex_01a/transfer')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          fromWarehouseId: 'wh_apex_east',
          toWarehouseId: 'wh_apex_west',
          quantity: 14,
          reason: 'Rebalance west coast stock',
        });
      expect(transfer.status).toBe(200);
      expect(transfer.body.source.quantity).toBe(80);
      expect(transfer.body.destination.quantity).toBe(56);

      // Alerts endpoint returns low/out of stock items
      const alerts = await request(app)
        .get('/api/v1/inventory/alerts')
        .set('Authorization', `Bearer ${owner.accessToken}`);
      expect(alerts.status).toBe(200);
      expect(alerts.body.data.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('Order Pipeline & Analytics', () => {
    it('creates order, reserves stock, transitions workflow, ships, and updates analytics', async () => {
      const owner = await loginAs('owner@apexelectronics.io');

      const created = await request(app)
        .post('/api/v1/vendors/vend_apex/orders')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          customerName: 'Taylor Quinn',
          customerEmail: 'taylor@acme.io',
          items: [{ skuId: 'sku_apex_03a', quantity: 5 }],
        });
      expect(created.status).toBe(201);
      expect(created.body.status).toBe('PENDING');

      const confirm = await request(app)
        .put(`/api/v1/vendors/vend_apex/orders/${created.body.id}/status`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ status: 'CONFIRMED' });
      expect(confirm.status).toBe(200);

      const processRes = await request(app)
        .put(`/api/v1/vendors/vend_apex/orders/${created.body.id}/status`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ status: 'PROCESSING' });
      expect(processRes.status).toBe(200);

      const ship = await request(app)
        .post(`/api/v1/vendors/vend_apex/orders/${created.body.id}/shipment`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ carrier: 'UPS Ground' });
      expect(ship.status).toBe(201);
      expect(ship.body.order.status).toBe('SHIPPED');

      const salesAnalytics = await request(app)
        .get('/api/v1/analytics/dashboard/sales')
        .set('Authorization', `Bearer ${owner.accessToken}`);
      expect(salesAnalytics.status).toBe(200);
      expect(salesAnalytics.body.kpis.totalOrders).toBeGreaterThanOrEqual(6);
    });

    it('releases reserved inventory when an order is cancelled', async () => {
      const owner = await loginAs('owner@apexelectronics.io');
      const beforeLevels = await request(app)
        .get('/api/v1/inventory/sku_apex_03a/levels')
        .set('Authorization', `Bearer ${owner.accessToken}`);
      const initialReserved = beforeLevels.body.data[0].reservedQuantity;

      const created = await request(app)
        .post('/api/v1/vendors/vend_apex/orders')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          customerName: 'Cancel Test',
          customerEmail: 'cancel@acme.io',
          items: [{ skuId: 'sku_apex_03a', quantity: 4 }],
        });
      expect(created.status).toBe(201);

      const cancelled = await request(app)
        .put(`/api/v1/vendors/vend_apex/orders/${created.body.id}/status`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ status: 'CANCELLED' });
      expect(cancelled.status).toBe(200);

      const afterLevels = await request(app)
        .get('/api/v1/inventory/sku_apex_03a/levels')
        .set('Authorization', `Bearer ${owner.accessToken}`);
      expect(afterLevels.body.data[0].reservedQuantity).toBe(initialReserved);
    });
  });

  describe('Deep Enterprise Security, BI Analytics, IoC & Observability', () => {
    it('encrypts shipping address PII at rest with AES-256-GCM and decrypts on read', async () => {
      const cipher = encryptSensitiveField('{"city":"Austin"}');
      expect(cipher.startsWith('enc:v1:')).toBe(true);
      expect(decryptSensitiveField(cipher)).toBe('{"city":"Austin"}');

      const owner = await loginAs('owner@apexelectronics.io');
      const created = await request(app)
        .post('/api/v1/vendors/vend_apex/orders')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          customerName: 'PII Test',
          customerEmail: 'pii@acme.io',
          shippingAddress: { city: 'Seattle', country: 'US' },
          items: [{ skuId: 'sku_apex_03a', quantity: 1 }],
        });
      expect(created.status).toBe(201);
      expect(created.body.shippingAddress).toEqual({ city: 'Seattle', country: 'US' });

      const db = getSqliteDb();
      const rawRow = db
        .prepare('SELECT shipping_address FROM orders WHERE id = ?')
        .get(created.body.id) as { shipping_address: string };
      expect(rawRow.shipping_address.startsWith('enc:v1:')).toBe(true);
    });

    it('rotates JWT signing keys seamlessly while verifying prior active tokens', async () => {
      const admin = await loginAs('admin@platform.io');
      const rotated = await request(app)
        .post('/api/v1/auth/rotate-key')
        .set('Authorization', `Bearer ${admin.accessToken}`);
      expect(rotated.status).toBe(200);
      expect(rotated.body.keyIds.length).toBeGreaterThanOrEqual(2);

      // Existing token signed with previous kid still authenticates
      const me = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${admin.accessToken}`);
      expect(me.status).toBe(200);
    });

    it('sanitizes XSS payloads, enforces CSRF cookie check, and exposes 6 BI dashboards + Prometheus metrics', async () => {
      const owner = await loginAs('owner@apexelectronics.io');

      // XSS sanitization
      const prod = await request(app)
        .post('/api/v1/vendors/vend_apex/products')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          name: 'Safe Speaker',
          description: '<script>alert("xss")</script>Studio audio',
          basePrice: 99,
          sku: 'APX-XSS-01',
        });
      expect(prod.status).toBe(201);
      expect(prod.body.description).toBe('Studio audio');

      // CSRF protection when XSRF-TOKEN cookie is present
      const csrfFail = await request(app)
        .post('/api/v1/vendors/vend_apex/products')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .set('Cookie', ['XSRF-TOKEN=valid_csrf_123'])
        .set('X-CSRF-Token', 'wrong_token')
        .send({ name: 'Blocked', basePrice: 10, sku: 'APX-CSRF-1' });
      expect(csrfFail.status).toBe(403);

      // Category tree & 6 BI endpoints
      const catRes = await request(app)
        .get('/api/v1/categories')
        .set('Authorization', `Bearer ${owner.accessToken}`);
      expect(catRes.status).toBe(200);
      expect(catRes.body.tree.length).toBeGreaterThanOrEqual(1);

      const endpoints = [
        '/api/v1/analytics/dashboard/sales',
        '/api/v1/analytics/inventory/health',
        '/api/v1/analytics/orders/performance',
        '/api/v1/analytics/products/analytics',
        '/api/v1/analytics/customers/insights',
        '/api/v1/analytics/financial/reports',
        '/api/v1/analytics/custom-report',
        '/api/v1/metrics/summary',
      ];
      for (const ep of endpoints) {
        const res = await request(app)
          .get(ep)
          .set('Authorization', `Bearer ${owner.accessToken}`);
        expect(res.status).toBe(200);
      }

      const prom = await request(app).get('/metrics');
      expect(prom.status).toBe(200);
      expect(prom.text).toContain('http_requests_total');

      expect(container.has(TOKENS.AuthService)).toBe(true);
      expect(container.resolve(TOKENS.AuthService)).toBeDefined();
      expect(() => container.resolve('NON_EXISTENT')).toThrow();

      const auditRes = await request(app)
        .get('/api/v1/audit-logs?vendorId=vend_apex')
        .set('Authorization', `Bearer ${owner.accessToken}`);
      expect(auditRes.status).toBe(200);
      expect(auditRes.body.data.length).toBeGreaterThanOrEqual(1);

      const evtRes = await request(app)
        .get('/api/v1/events')
        .set('Authorization', `Bearer ${owner.accessToken}`);
      expect(evtRes.status).toBe(200);

      for (const cachedEp of [
        '/api/v1/analytics/products/top-sellers',
        '/api/v1/analytics/inventory/turnover',
        '/api/v1/vendors/vend_apex/products?limit=2',
      ]) {
        const r1 = await request(app)
          .get(cachedEp)
          .set('Authorization', `Bearer ${owner.accessToken}`);
        const r2 = await request(app)
          .get(cachedEp)
          .set('Authorization', `Bearer ${owner.accessToken}`);
        expect(r1.status).toBe(200);
        expect(r2.status).toBe(200);
      }

      const notFound = await request(app)
        .get('/api/v1/unknown-endpoint')
        .set('Authorization', `Bearer ${owner.accessToken}`);
      expect(notFound.status).toBe(404);
    });
  });
});
