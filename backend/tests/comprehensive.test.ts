import http from 'node:http';
import request from 'supertest';
import WebSocket from 'ws';
import { createApp } from '../src/app';
import {
  closeSqliteDb,
  getSqliteDb,
  setSqliteDbForTests,
} from '../src/db/sqliteDb';
import { cache } from '../src/infrastructure/cache';
import { clearRateLimitBuckets } from '../src/infrastructure/rateLimiter';
import { realTimeGateway } from '../src/infrastructure/websocket';
import { seedIfEmpty } from '../src/seed/seedData';
import { dataArchivalService } from '../src/services/archivalService';
import { decodeCursor } from '../src/utils/cursor';

const app = createApp();

async function loginAs(email: string) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: 'Password123!' });
  expect(res.status).toBe(200);
  return res.body as {
    accessToken: string;
    refreshToken: string;
    csrfToken: string;
    user: { id: string; role: string; vendorId: string | null };
  };
}

describe('Comprehensive Functional & Endpoint Coverage', () => {
  beforeEach(async () => {
    closeSqliteDb();
    await cache.clear();
    clearRateLimitBuckets();
    const db = getSqliteDb(':memory:');
    setSqliteDbForTests(db);
    await seedIfEmpty();
  });

  afterAll(() => {
    realTimeGateway.close();
    closeSqliteDb();
  });

  it('covers Auth register, logout, CSRF token, GDPR export, and rate-limit headers', async () => {
    // Unauthenticated rate limit header = 100
    const health = await request(app).get('/api/v1/health');
    expect(health.status).toBe(200);
    expect(health.headers['x-ratelimit-limit']).toBe('100');

    const csrfRes = await request(app).get('/api/v1/auth/csrf-token');
    expect(csrfRes.status).toBe(200);
    expect(csrfRes.body.csrfToken).toBeTruthy();

    // Register customer
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'newbuyer@example.com',
      password: 'Password123!',
      name: 'New Buyer',
    });
    expect(reg.status).toBe(201);
    expect(reg.body.user.role).toBe('CUSTOMER');

    // Duplicate email -> 409
    const dup = await request(app).post('/api/v1/auth/register').send({
      email: 'newbuyer@example.com',
      password: 'Password123!',
      name: 'Dup Buyer',
    });
    expect(dup.status).toBe(409);

    // Authenticated rate limit header = 1000
    const me = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${reg.body.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.headers['x-ratelimit-limit']).toBe('1000');

    // GDPR export & account update
    const upd = await request(app)
      .put('/api/v1/auth/me')
      .set('Authorization', `Bearer ${reg.body.accessToken}`)
      .send({ name: 'Updated Buyer' });
    expect(upd.status).toBe(200);
    expect(upd.body.user.name).toBe('Updated Buyer');

    const gdpr = await request(app)
      .get('/api/v1/auth/export-my-data')
      .set('Authorization', `Bearer ${reg.body.accessToken}`);
    expect(gdpr.status).toBe(200);
    expect(gdpr.body.gdprSubject.email).toBe('newbuyer@example.com');

    // Logout revokes refresh token
    const logout = await request(app)
      .post('/api/v1/auth/logout')
      .send({ refreshToken: reg.body.refreshToken });
    expect(logout.status).toBe(200);

    const refreshAfterLogout = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: reg.body.refreshToken });
    expect(refreshAfterLogout.status).toBe(401);
  });

  it('covers Vendors, Warehouses, Categories hierarchy & conflict guards', async () => {
    const admin = await loginAs('admin@platform.io');
    const owner = await loginAs('owner@apexelectronics.io');

    const listVendors = await request(app)
      .get('/api/v1/vendors')
      .set('Authorization', `Bearer ${admin.accessToken}`);
    expect(listVendors.status).toBe(200);
    expect(listVendors.body.data.length).toBeGreaterThanOrEqual(2);

    // Non-admin cannot create vendor
    const forbidVendor = await request(app)
      .post('/api/v1/vendors')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Rogue', slug: 'rogue', email: 'r@r.io' });
    expect(forbidVendor.status).toBe(403);

    // Admin creates vendor
    const newVendor = await request(app)
      .post('/api/v1/vendors')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ name: 'Kinetix Gear', slug: 'kinetix-gear', email: 'ops@kinetix.io' });
    expect(newVendor.status).toBe(201);

    const getVendor = await request(app)
      .get(`/api/v1/vendors/${newVendor.body.id}`)
      .set('Authorization', `Bearer ${admin.accessToken}`);
    expect(getVendor.status).toBe(200);

    // Warehouse creation + duplicate code 409
    const wh = await request(app)
      .post('/api/v1/vendors/vend_apex/warehouses')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Texas Hub', code: 'DFW-03', location: 'Dallas, TX' });
    expect(wh.status).toBe(201);

    const dupWh = await request(app)
      .post('/api/v1/vendors/vend_apex/warehouses')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Texas Dup', code: 'DFW-03', location: 'Dallas, TX' });
    expect(dupWh.status).toBe(409);

    // Category hierarchy creation
    const cat = await request(app)
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Studio Microphones', slug: 'studio-mics', parentId: 'cat_audio' });
    expect(cat.status).toBe(201);
  });

  it('covers Section 5.4 product payload, SKU variants, price history, soft delete, and CSV import/export', async () => {
    const owner = await loginAs('owner@apexelectronics.io');

    // Section 5.4 spec payload with "price" and lowercase "draft"
    const created = await request(app)
      .post('/api/v1/vendors/vend_apex/products')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        name: 'Spec Payload Product',
        description: 'Matches section 5.4 example',
        price: 29.99,
        sku: 'PROD-540',
        status: 'draft',
      });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('DRAFT');
    expect(created.body._links.self).toBeDefined();
    expect(created.body._links.items).toBeDefined();

    // Get product details
    const detail = await request(app)
      .get(`/api/v1/vendors/vend_apex/products/${created.body.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(detail.status).toBe(200);

    // Add SKU variant
    const skuRes = await request(app)
      .post(`/api/v1/vendors/vend_apex/products/${created.body.id}/skus`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        skuCode: 'PROD-540-XL',
        variantAttributes: { size: 'XL', color: 'Black' },
        price: 34.99,
      });
    expect(skuRes.status).toBe(201);

    // Update SKU price & verify price history
    await request(app)
      .put(`/api/v1/vendors/vend_apex/skus/${skuRes.body.id}/price`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ price: 39.99, reason: 'Margin calibration' });

    const ph = await request(app)
      .get(`/api/v1/vendors/vend_apex/skus/${skuRes.body.id}/price-history`)
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(ph.status).toBe(200);
    expect(ph.body.data).toHaveLength(1);
    expect(ph.body.data[0].newPrice).toBe(39.99);

    // Invalid workflow ARCHIVED -> ACTIVE blocked
    await request(app)
      .put(`/api/v1/vendors/vend_apex/products/${created.body.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ status: 'ARCHIVED' });
    const invalidTrans = await request(app)
      .put(`/api/v1/vendors/vend_apex/products/${created.body.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ status: 'ACTIVE' });
    expect(invalidTrans.status).toBe(400);

    // Soft delete -> subsequent GET returns 404
    const del = await request(app)
      .delete(`/api/v1/vendors/vend_apex/products/${created.body.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(del.status).toBe(200);
    const afterDel = await request(app)
      .get(`/api/v1/vendors/vend_apex/products/${created.body.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(afterDel.status).toBe(404);

    // CSV bulk import + export
    const csvImport = await request(app)
      .post('/api/v1/vendors/vend_apex/products/import')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        csv: 'name,sku,basePrice,status,description\nCSV Item,APX-CSV-1,49.50,ACTIVE,Imported\nBadRow,ONLYCOL',
      });
    expect(csvImport.status).toBe(201);
    expect(csvImport.body.importedCount).toBe(1);
    expect(csvImport.body.errorCount).toBe(1);

    const csvExport = await request(app)
      .get('/api/v1/vendors/vend_apex/products/export')
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(csvExport.status).toBe(200);
    expect(csvExport.text).toContain('APX-CSV-1');
  });

  it('covers Inventory edge cases: negative guard, expiry alerts, discontinued state, reserve, and movement filters', async () => {
    const owner = await loginAs('owner@apexelectronics.io');

    // List with filters
    const list = await request(app)
      .get('/api/v1/inventory?vendorId=vend_apex&warehouseId=wh_apex_east')
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(list.status).toBe(200);
    expect(list.body.data.length).toBeGreaterThanOrEqual(1);

    // Cannot reduce below reserved quantity
    const belowRes = await request(app)
      .post('/api/v1/inventory/sku_apex_01a/adjust')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ warehouseId: 'wh_apex_east', delta: -80 });
    expect(belowRes.status).toBe(400);

    // Set expiry date within 5 days -> triggers EXPIRING_SOON alert
    const soon = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
    await request(app)
      .post('/api/v1/inventory/sku_apex_03a/adjust')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ warehouseId: 'wh_apex_east', delta: 0, expiryDate: soon });

    const alerts = await request(app)
      .get('/api/v1/inventory/alerts?vendorId=vend_apex')
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(alerts.status).toBe(200);
    expect(alerts.body.data.some((a: { alertType: string }) => a.alertType === 'EXPIRING_SOON')).toBe(
      true
    );

    // Reserve insufficient stock -> 400
    const badRes = await request(app)
      .post('/api/v1/inventory/sku_apex_01a/reserve')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ warehouseId: 'wh_apex_east', quantity: 9999 });
    expect(badRes.status).toBe(400);

    // Section 4.1.4 example numeric-id cursor decodes cleanly
    const decodedSpecCursor = decodeCursor(
      'eyJpZCI6IDEwMDUsICJjcmVhdGVkX2F0IjogIjIwMjQtMDEtMTUifQ=='
    );
    expect(decodedSpecCursor).toEqual({ id: '1005', createdAt: '2024-01-15' });

    // Discontinued terminal state blocks reservations & further stock adjustments
    await request(app)
      .post('/api/v1/inventory/sku_apex_04a/adjust')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ warehouseId: 'wh_apex_west', delta: 0, markDiscontinued: true });

    const adjDiscontinued = await request(app)
      .post('/api/v1/inventory/sku_apex_04a/adjust')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ warehouseId: 'wh_apex_west', delta: 10 });
    expect(adjDiscontinued.status).toBe(400);

    const resDiscontinued = await request(app)
      .post('/api/v1/inventory/sku_apex_04a/reserve')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ warehouseId: 'wh_apex_west', quantity: 1 });
    expect(resDiscontinued.status).toBe(400);

    // Same-warehouse transfer rejected
    const badTransfer = await request(app)
      .post('/api/v1/inventory/sku_apex_01a/transfer')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        fromWarehouseId: 'wh_apex_east',
        toWarehouseId: 'wh_apex_east',
        quantity: 1,
      });
    expect(badTransfer.status).toBe(400);

    // Movement history filtering
    const moves = await request(app)
      .get('/api/v1/inventory/movements/sku_apex_01a?type=INBOUND&warehouseId=wh_apex_east')
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(moves.status).toBe(200);
    expect(moves.body.data.length).toBeGreaterThanOrEqual(1);
  });

  it('covers Order rollback, customer isolation, full transitions, CSV exports, and live WebSocket delivery', async () => {
    const owner = await loginAs('owner@apexelectronics.io');
    const customer = await loginAs('customer@shopper.io');

    // Multi-item rollback if second item lacks stock
    const beforeLvls = await request(app)
      .get('/api/v1/inventory/sku_apex_03a/levels')
      .set('Authorization', `Bearer ${owner.accessToken}`);
    const initialReserved = beforeLvls.body.data[0].reservedQuantity;

    const failedMulti = await request(app)
      .post('/api/v1/vendors/vend_apex/orders')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        customerName: 'Rollback Check',
        customerEmail: 'rb@acme.io',
        items: [
          { skuId: 'sku_apex_03a', quantity: 3 },
          { skuId: 'sku_apex_02a', quantity: 9999 },
        ],
      });
    expect(failedMulti.status).toBe(400);

    const afterLvls = await request(app)
      .get('/api/v1/inventory/sku_apex_03a/levels')
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(afterLvls.body.data[0].reservedQuantity).toBe(initialReserved);

    // Customer isolation: cannot access another customer's order
    const custOrders = await request(app)
      .get('/api/v1/vendors/vend_apex/orders')
      .set('Authorization', `Bearer ${customer.accessToken}`);
    expect(custOrders.status).toBe(200);
    expect(custOrders.body.data.every((o: { orderNumber: string }) => o.orderNumber !== 'ORD-10422')).toBe(
      true
    );

    const forbiddenOrder = await request(app)
      .get('/api/v1/vendors/vend_apex/orders/ord_seed_02')
      .set('Authorization', `Bearer ${customer.accessToken}`);
    expect(forbiddenOrder.status).toBe(404);

    // Failed -> Retry -> Ship -> Delivered -> Returned
    const ord = await request(app)
      .post('/api/v1/vendors/vend_apex/orders')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        customerName: 'Transition Test',
        customerEmail: 'trans@acme.io',
        items: [{ skuId: 'sku_apex_03a', quantity: 1 }],
      });
    expect(ord.status).toBe(201);

    await request(app)
      .put(`/api/v1/vendors/vend_apex/orders/${ord.body.id}/status`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ status: 'FAILED' });
    const retried = await request(app)
      .put(`/api/v1/vendors/vend_apex/orders/${ord.body.id}/status`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ status: 'CONFIRMED' });
    expect(retried.status).toBe(200);

    const shipRes = await request(app)
      .post(`/api/v1/vendors/vend_apex/orders/${ord.body.id}/shipment`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ carrier: 'DHL' });
    expect(shipRes.status).toBe(201);

    const labelRes = await request(app)
      .get(shipRes.body.shipment.labelUrl)
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(labelRes.status).toBe(200);
    expect(labelRes.text).toContain('COMMERCECORE SHIPPING LABEL');

    // Customer self-service order cancel on PENDING order
    const custOrd = await request(app)
      .post('/api/v1/vendors/vend_apex/orders')
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .send({
        customerName: 'Alex Rivera',
        customerEmail: 'customer@shopper.io',
        items: [{ skuId: 'sku_apex_03a', quantity: 1 }],
      });
    expect(custOrd.status).toBe(201);
    const selfCancel = await request(app)
      .post(`/api/v1/vendors/vend_apex/orders/${custOrd.body.id}/cancel`)
      .set('Authorization', `Bearer ${customer.accessToken}`);
    expect(selfCancel.status).toBe(200);
    expect(selfCancel.body.status).toBe('CANCELLED');
    expect(selfCancel.body.paymentStatus).toBe('REFUNDED');
    await request(app)
      .put(`/api/v1/vendors/vend_apex/orders/${ord.body.id}/status`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ status: 'DELIVERED' });
    const returned = await request(app)
      .put(`/api/v1/vendors/vend_apex/orders/${ord.body.id}/status`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ status: 'RETURNED' });
    expect(returned.status).toBe(200);
    expect(returned.body.status).toBe('RETURNED');

    // Order analytics & CSV report exports
    const ordStats = await request(app)
      .get('/api/v1/vendors/vend_apex/orders/analytics')
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(ordStats.status).toBe(200);
    expect(ordStats.body.totalOrders).toBeGreaterThanOrEqual(5);

    for (const rep of ['sales-top-sellers', 'inventory-turnover', 'financial-summary']) {
      const csv = await request(app)
        .get(`/api/v1/analytics/export/${rep}`)
        .set('Authorization', `Bearer ${owner.accessToken}`);
      expect(csv.status).toBe(200);
      expect(csv.headers['content-type']).toContain('text/csv');
    }

    // Live WebSocket event delivery
    const server = http.createServer(app);
    realTimeGateway.attach(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };

    try {
      const receivedEvents: string[] = [];
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(
          `ws://127.0.0.1:${addr.port}/ws?token=${encodeURIComponent(owner.accessToken)}`
        );
        ws.on('error', reject);
        ws.on('message', async (raw) => {
          const msg = JSON.parse(raw.toString()) as {
            type: string;
            event?: { name: string };
          };
          if (msg.type === 'ws.connected') {
            await request(app)
              .post('/api/v1/vendors/vend_apex/orders')
              .set('Authorization', `Bearer ${owner.accessToken}`)
              .send({
                customerName: 'WS Event Buyer',
                customerEmail: 'ws@acme.io',
                items: [{ skuId: 'sku_apex_03a', quantity: 1 }],
              });
          } else if (msg.type === 'domain.event' && msg.event) {
            receivedEvents.push(msg.event.name);
            ws.close();
            resolve();
          }
        });
      });
      expect(receivedEvents).toContain('order.created');
    } finally {
      realTimeGateway.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('enforces Section 3.2 database archive policies (2y products, 3y orders/items, 7y audit_logs) and Admin archive endpoint', async () => {
    const admin = await loginAs('admin@platform.io');
    const owner = await loginAs('owner@apexelectronics.io');

    // Non-admin cannot run archival endpoint
    const forbid = await request(app)
      .post('/api/v1/archive/run')
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(forbid.status).toBe(403);

    const db = getSqliteDb();
    const threeYearsAgo = new Date(Date.now() - 366 * 3 * 24 * 60 * 60 * 1000).toISOString();
    const fourYearsAgo = new Date(Date.now() - 366 * 4 * 24 * 60 * 60 * 1000).toISOString();
    const eightYearsAgo = new Date(Date.now() - 366 * 8 * 24 * 60 * 60 * 1000).toISOString();

    // Insert aged inactive product (3y ago, > 2y cutoff), completed order (4y ago, > 3y cutoff), and audit log (8y ago, > 7y cutoff)
    db.prepare(
      `INSERT INTO products (id, tenant_id, vendor_id, name, description, base_price, sku, status, attributes, version, deleted_at, created_at, updated_at)
       VALUES ('prod_old_arc', 'tenant_apex', 'vend_apex', 'Old Inactive', '', 10, 'OLD-ARC-1', 'ARCHIVED', '{}', 1, ?, ?, ?)`
    ).run(threeYearsAgo, threeYearsAgo, threeYearsAgo);

    db.prepare(
      `INSERT INTO orders (id, tenant_id, vendor_id, customer_id, order_number, customer_name, customer_email, status, total_amount, payment_status, shipping_address, notes, created_at, updated_at)
       VALUES ('ord_old_arc', 'tenant_apex', 'vend_apex', NULL, 'ORD-OLD-999', 'Old Buyer', 'old@acme.io', 'DELIVERED', 50, 'SETTLED', '{}', NULL, ?, ?)`
    ).run(fourYearsAgo, fourYearsAgo);

    db.prepare(
      `INSERT INTO order_items (id, order_id, sku_id, product_name, sku_code, quantity, unit_price, total_price)
       VALUES ('oi_old_arc', 'ord_old_arc', 'sku_apex_01a', 'Old Item', 'APX-HD-100-BLK', 1, 50, 50)`
    ).run();

    db.prepare(
      `INSERT INTO audit_logs (id, tenant_id, vendor_id, user_id, user_email, entity_type, entity_id, action, changes, ip_address, request_id, created_at)
       VALUES ('aud_old_arc', 'tenant_apex', 'vend_apex', 'usr_admin', 'admin@platform.io', 'System', 'sys', 'OLD_EVENT', '{}', '127.0.0.1', 'req_old', ?)`
    ).run(eightYearsAgo);

    const summary = dataArchivalService.runRetentionSweep();
    expect(summary.archivedProducts).toBe(1);
    expect(summary.archivedOrders).toBe(1);
    expect(summary.archivedOrderItems).toBe(1);
    expect(summary.archivedAuditLogs).toBe(1);

    // Vendors and inventory_levels remain intact
    const vendorsCnt = (db.prepare('SELECT COUNT(*) AS cnt FROM vendors').get() as { cnt: number }).cnt;
    expect(vendorsCnt).toBeGreaterThanOrEqual(2);

    const apiRun = await request(app)
      .post('/api/v1/archive/run')
      .set('Authorization', `Bearer ${admin.accessToken}`);
    expect(apiRun.status).toBe(200);
    expect(apiRun.body.archivedOrders).toBe(0);
  });

  it('verifies Section 3.3 indexing strategy (composite, FTS5 full-text, partial active/draft, and FK indexes)', () => {
    const db = getSqliteDb();
    const indexRows = db
      .prepare("SELECT name FROM sqlite_master WHERE type IN ('index', 'table')")
      .all() as Array<{ name: string }>;
    const names = new Set(indexRows.map((r) => r.name));

    // Composite indexes
    expect(names.has('idx_products_tenant_status_created')).toBe(true);
    expect(names.has('idx_orders_tenant_status')).toBe(true);

    // Full-text search index (FTS5)
    expect(names.has('products_fts')).toBe(true);
    const ftsMatches = db
      .prepare("SELECT product_id FROM products_fts WHERE products_fts MATCH ?")
      .all('"Headphones"*');
    expect(ftsMatches.length).toBeGreaterThanOrEqual(1);

    // Partial index on active/draft records
    expect(names.has('idx_products_active_draft')).toBe(true);
    const plan = db
      .prepare(
        "EXPLAIN QUERY PLAN SELECT * FROM products WHERE vendor_id = 'vend_apex' AND deleted_at IS NULL AND status IN ('ACTIVE', 'DRAFT') ORDER BY created_at DESC"
      )
      .all() as Array<{ detail: string }>;
    expect(plan.some((p) => p.detail.includes('idx_products_active_draft'))).toBe(true);

    // Foreign key indexes
    for (const fkIdx of [
      'idx_users_vendor',
      'idx_refresh_user',
      'idx_categories_parent',
      'idx_product_categories_cat',
      'idx_skus_product',
      'idx_price_history_sku',
      'idx_movements_sku_created',
      'idx_movements_warehouse',
      'idx_order_items_order',
      'idx_order_items_sku',
      'idx_shipments_order',
      'idx_audit_vendor_created',
    ]) {
      expect(names.has(fkIdx)).toBe(true);
    }
  });
});
