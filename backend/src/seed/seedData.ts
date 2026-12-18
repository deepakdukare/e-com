import bcrypt from 'bcryptjs';
import { getSqliteDb } from '../db/sqliteDb';
import { generateId } from '../utils/id';

export async function seedIfEmpty(): Promise<void> {
  const db = getSqliteDb();
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM vendors').get() as {
    cnt: number;
  };
  if (countRow && Number(countRow.cnt) > 0) {
    return;
  }

  const now = new Date();
  const isoDaysAgo = (days: number) =>
    new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

  // 1. Vendors
  const vendors = [
    {
      id: 'vend_apex',
      uuid: '11111111-1111-4111-8111-111111111111',
      tenantId: 'tenant_apex',
      name: 'Apex Electronics Co.',
      slug: 'apex-electronics',
      email: 'ops@apexelectronics.io',
      settings: { currency: 'USD', autoReserve: true, defaultReorderPoint: 15 },
    },
    {
      id: 'vend_nordic',
      uuid: '22222222-2222-4222-8222-222222222222',
      tenantId: 'tenant_nordic',
      name: 'Nordic Home & Living',
      slug: 'nordic-home',
      email: 'supply@nordichome.io',
      settings: { currency: 'USD', autoReserve: true, defaultReorderPoint: 10 },
    },
  ];

  const insertVendor = db.prepare(
    `INSERT INTO vendors (id, uuid, tenant_id, name, slug, email, status, settings, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?)`
  );
  for (const v of vendors) {
    insertVendor.run(
      v.id,
      v.uuid,
      v.tenantId,
      v.name,
      v.slug,
      v.email,
      JSON.stringify(v.settings),
      isoDaysAgo(30),
      isoDaysAgo(1)
    );
  }

  // 2. Users (Demo password: Password123!)
  const passwordHash = await bcrypt.hash('Password123!', 10);
  const users = [
    {
      id: 'usr_admin',
      tenantId: 'tenant_platform',
      vendorId: null,
      email: 'admin@platform.io',
      name: 'Elena Vance (CTO / Admin)',
      role: 'ADMIN',
      warehouses: [],
    },
    {
      id: 'usr_apex_owner',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      email: 'owner@apexelectronics.io',
      name: 'Marcus Chen (Vendor Owner)',
      role: 'VENDOR_OWNER',
      warehouses: [],
    },
    {
      id: 'usr_apex_manager',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      email: 'manager@apexelectronics.io',
      name: 'Priya Nair (Vendor Manager)',
      role: 'VENDOR_MANAGER',
      warehouses: [],
    },
    {
      id: 'usr_apex_wh',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      email: 'warehouse@apexelectronics.io',
      name: 'Liam Carter (Warehouse Mgr)',
      role: 'WAREHOUSE_MANAGER',
      warehouses: ['wh_apex_east'],
    },
    {
      id: 'usr_nordic_owner',
      tenantId: 'tenant_nordic',
      vendorId: 'vend_nordic',
      email: 'owner@nordichome.io',
      name: 'Freja Lindqvist (Nordic Owner)',
      role: 'VENDOR_OWNER',
      warehouses: [],
    },
    {
      id: 'usr_customer',
      tenantId: 'tenant_platform',
      vendorId: null,
      email: 'customer@shopper.io',
      name: 'Alex Rivera (Customer)',
      role: 'CUSTOMER',
      warehouses: [],
    },
  ];

  const insertUser = db.prepare(
    `INSERT INTO users (id, tenant_id, vendor_id, email, password_hash, name, role, assigned_warehouse_ids, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  );
  for (const u of users) {
    insertUser.run(
      u.id,
      u.tenantId,
      u.vendorId,
      u.email,
      passwordHash,
      u.name,
      u.role,
      JSON.stringify(u.warehouses),
      isoDaysAgo(28),
      isoDaysAgo(1)
    );
  }

  // 3. Warehouses
  const warehouses = [
    {
      id: 'wh_apex_east',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      name: 'US-East Fulfillment Hub',
      code: 'EWR-01',
      location: 'Newark, NJ',
    },
    {
      id: 'wh_apex_west',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      name: 'US-West Distribution Center',
      code: 'OAK-02',
      location: 'Oakland, CA',
    },
    {
      id: 'wh_nordic_eu',
      tenantId: 'tenant_nordic',
      vendorId: 'vend_nordic',
      name: 'EU Central Depot',
      code: 'CPH-01',
      location: 'Copenhagen, DK',
    },
  ];

  const insertWh = db.prepare(
    `INSERT INTO warehouses (id, tenant_id, vendor_id, name, code, location, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
  );
  for (const w of warehouses) {
    insertWh.run(w.id, w.tenantId, w.vendorId, w.name, w.code, w.location, isoDaysAgo(25));
  }

  // 4. Categories (Hierarchical taxonomy)
  const categories = [
    { id: 'cat_audio', tenantId: 'tenant_apex', name: 'Audio & Acoustics', slug: 'audio', parentId: null },
    { id: 'cat_audio_anc', tenantId: 'tenant_apex', name: 'ANC Headphones', slug: 'anc-headphones', parentId: 'cat_audio' },
    { id: 'cat_displays', tenantId: 'tenant_apex', name: 'Monitors & Displays', slug: 'displays', parentId: null },
    { id: 'cat_smart', tenantId: 'tenant_apex', name: 'Smart Home IoT', slug: 'smart-home', parentId: null },
    { id: 'cat_furniture', tenantId: 'tenant_nordic', name: 'Workspace Furniture', slug: 'furniture', parentId: null },
  ];
  const insertCat = db.prepare(
    `INSERT INTO categories (id, tenant_id, name, slug, parent_id, description, created_at)
     VALUES (?, ?, ?, ?, ?, '', ?)`
  );
  for (const c of categories) {
    insertCat.run(c.id, c.tenantId, c.name, c.slug, c.parentId, isoDaysAgo(25));
  }

  // 5. Products & SKUs
  const products = [
    {
      id: 'prod_apex_01',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      name: 'Pro Studio ANC Headphones',
      description: 'Reference-grade wireless active noise cancelling headphones with 40h battery.',
      basePrice: 299.99,
      sku: 'APX-HD-100',
      status: 'ACTIVE',
      categoryId: 'cat_audio',
      createdAt: isoDaysAgo(20),
      skus: [
        { id: 'sku_apex_01a', code: 'APX-HD-100-BLK', attrs: { color: 'Matte Black' }, price: 299.99, cost: 145 },
        { id: 'sku_apex_01b', code: 'APX-HD-100-SLV', attrs: { color: 'Silver Mist' }, price: 319.99, cost: 152 },
      ],
    },
    {
      id: 'prod_apex_02',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      name: 'UltraView 34" Curved Monitor',
      description: 'WQHD 144Hz IPS creator display with USB-C 96W power delivery.',
      basePrice: 649.0,
      sku: 'APX-MON-34',
      status: 'ACTIVE',
      categoryId: 'cat_displays',
      createdAt: isoDaysAgo(18),
      skus: [
        { id: 'sku_apex_02a', code: 'APX-MON-34-STD', attrs: { stand: 'Ergonomic' }, price: 649.0, cost: 380 },
      ],
    },
    {
      id: 'prod_apex_03',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      name: 'Nexus Smart Thermostat Gen 3',
      description: 'Matter-compatible HVAC controller with room occupancy telemetry.',
      basePrice: 179.5,
      sku: 'APX-IOT-300',
      status: 'ACTIVE',
      categoryId: 'cat_smart',
      createdAt: isoDaysAgo(15),
      skus: [
        { id: 'sku_apex_03a', code: 'APX-IOT-300-WHT', attrs: { finish: 'Ceramic White' }, price: 179.5, cost: 82 },
      ],
    },
    {
      id: 'prod_apex_04',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      name: 'Tactile Mechanical Keyboard 75%',
      description: 'Hot-swappable CNC aluminum wireless mechanical keyboard.',
      basePrice: 189.0,
      sku: 'APX-KB-75',
      status: 'ACTIVE',
      categoryId: 'cat_smart',
      createdAt: isoDaysAgo(12),
      skus: [
        { id: 'sku_apex_04a', code: 'APX-KB-75-BRN', attrs: { switch: 'Tactile Brown' }, price: 189.0, cost: 88 },
      ],
    },
    {
      id: 'prod_apex_05',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      name: 'Thunderbolt 4 Pro Dock (Draft)',
      description: '16-port workstation dock awaiting final FCC certification.',
      basePrice: 249.0,
      sku: 'APX-DCK-400',
      status: 'DRAFT',
      categoryId: 'cat_displays',
      createdAt: isoDaysAgo(4),
      skus: [
        { id: 'sku_apex_05a', code: 'APX-DCK-400-GRY', attrs: { color: 'Space Gray' }, price: 249.0, cost: 120 },
      ],
    },
    {
      id: 'prod_nordic_01',
      tenantId: 'tenant_nordic',
      vendorId: 'vend_nordic',
      name: 'Fjord Solid Oak Standing Desk',
      description: 'Dual-motor sit-stand desk crafted from FSC-certified European oak.',
      basePrice: 890.0,
      sku: 'NRD-DSK-01',
      status: 'ACTIVE',
      categoryId: 'cat_furniture',
      createdAt: isoDaysAgo(16),
      skus: [
        { id: 'sku_nordic_01a', code: 'NRD-DSK-01-160', attrs: { width: '160cm' }, price: 890.0, cost: 460 },
      ],
    },
    {
      id: 'prod_nordic_02',
      tenantId: 'tenant_nordic',
      vendorId: 'vend_nordic',
      name: 'Kanso Architectural Task Lamp',
      description: 'Dimmable anodized aluminum LED desk lamp with CRI 97+.',
      basePrice: 145.0,
      sku: 'NRD-LMP-09',
      status: 'ACTIVE',
      categoryId: 'cat_furniture',
      createdAt: isoDaysAgo(10),
      skus: [
        { id: 'sku_nordic_02a', code: 'NRD-LMP-09-BLK', attrs: { finish: 'Obsidian' }, price: 145.0, cost: 64 },
      ],
    },
  ];

  const insertProd = db.prepare(
    `INSERT INTO products (id, tenant_id, vendor_id, name, description, base_price, sku, status, attributes, version, deleted_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', 1, NULL, ?, ?)`
  );
  const insertProdCat = db.prepare(
    'INSERT INTO product_categories (product_id, category_id) VALUES (?, ?)'
  );
  const insertSku = db.prepare(
    `INSERT INTO skus (id, tenant_id, vendor_id, product_id, sku_code, variant_attributes, price, cost_price, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  );

  for (const p of products) {
    insertProd.run(
      p.id,
      p.tenantId,
      p.vendorId,
      p.name,
      p.description,
      p.basePrice,
      p.sku,
      p.status,
      p.createdAt,
      p.createdAt
    );
    insertProdCat.run(p.id, p.categoryId);
    for (const s of p.skus) {
      insertSku.run(
        s.id,
        p.tenantId,
        p.vendorId,
        p.id,
        s.code,
        JSON.stringify(s.attrs),
        s.price,
        s.cost,
        p.createdAt,
        p.createdAt
      );
    }
  }

  // 6. Inventory Levels across warehouses (mix of IN_STOCK, LOW_STOCK, OUT_OF_STOCK)
  const levels = [
    { tenantId: 'tenant_apex', vendorId: 'vend_apex', skuId: 'sku_apex_01a', wh: 'wh_apex_east', qty: 84, res: 6, rop: 15, state: 'IN_STOCK' },
    { tenantId: 'tenant_apex', vendorId: 'vend_apex', skuId: 'sku_apex_01a', wh: 'wh_apex_west', qty: 42, res: 2, rop: 15, state: 'IN_STOCK' },
    { tenantId: 'tenant_apex', vendorId: 'vend_apex', skuId: 'sku_apex_01b', wh: 'wh_apex_east', qty: 11, res: 3, rop: 15, state: 'LOW_STOCK' },
    { tenantId: 'tenant_apex', vendorId: 'vend_apex', skuId: 'sku_apex_02a', wh: 'wh_apex_east', qty: 28, res: 4, rop: 10, state: 'IN_STOCK' },
    { tenantId: 'tenant_apex', vendorId: 'vend_apex', skuId: 'sku_apex_02a', wh: 'wh_apex_west', qty: 0, res: 0, rop: 10, state: 'OUT_OF_STOCK' },
    { tenantId: 'tenant_apex', vendorId: 'vend_apex', skuId: 'sku_apex_03a', wh: 'wh_apex_east', qty: 120, res: 5, rop: 20, state: 'IN_STOCK' },
    { tenantId: 'tenant_apex', vendorId: 'vend_apex', skuId: 'sku_apex_04a', wh: 'wh_apex_west', qty: 9, res: 1, rop: 12, state: 'LOW_STOCK' },
    { tenantId: 'tenant_nordic', vendorId: 'vend_nordic', skuId: 'sku_nordic_01a', wh: 'wh_nordic_eu', qty: 32, res: 2, rop: 8, state: 'IN_STOCK' },
    { tenantId: 'tenant_nordic', vendorId: 'vend_nordic', skuId: 'sku_nordic_02a', wh: 'wh_nordic_eu', qty: 6, res: 0, rop: 10, state: 'LOW_STOCK' },
  ];

  const insertLevel = db.prepare(
    `INSERT INTO inventory_levels (id, tenant_id, vendor_id, sku_id, warehouse_id, quantity, reserved_quantity, reorder_point, state, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertMove = db.prepare(
    `INSERT INTO stock_movements (id, tenant_id, vendor_id, sku_id, warehouse_id, target_warehouse_id, type, quantity, previous_qty, new_qty, reason, reference_id, initiated_by, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, 'INBOUND', ?, 0, ?, 'Initial warehouse stock receipt', 'PO-INIT-2026', 'system@platform.io', ?)`
  );

  for (const l of levels) {
    insertLevel.run(
      generateId('inv'),
      l.tenantId,
      l.vendorId,
      l.skuId,
      l.wh,
      l.qty,
      l.res,
      l.rop,
      l.state,
      isoDaysAgo(2)
    );
    if (l.qty > 0) {
      insertMove.run(
        generateId('mov'),
        l.tenantId,
        l.vendorId,
        l.skuId,
        l.wh,
        l.qty,
        l.qty,
        isoDaysAgo(7)
      );
    }
  }

  // 7. Orders across past 7 days for rich analytics
  const seedOrders = [
    {
      id: 'ord_seed_01',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      customerId: 'usr_customer',
      orderNumber: 'ORD-10421',
      customerName: 'Alex Rivera',
      customerEmail: 'customer@shopper.io',
      status: 'DELIVERED',
      paymentStatus: 'SETTLED',
      daysAgo: 6,
      items: [
        { skuId: 'sku_apex_01a', name: 'Pro Studio ANC Headphones', code: 'APX-HD-100-BLK', qty: 2, price: 299.99 },
        { skuId: 'sku_apex_03a', name: 'Nexus Smart Thermostat Gen 3', code: 'APX-IOT-300-WHT', qty: 1, price: 179.5 },
      ],
    },
    {
      id: 'ord_seed_02',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      customerId: null,
      orderNumber: 'ORD-10422',
      customerName: 'Jordan Blake',
      customerEmail: 'j.blake@enterprise.co',
      status: 'SHIPPED',
      paymentStatus: 'PAID',
      daysAgo: 5,
      items: [
        { skuId: 'sku_apex_02a', name: 'UltraView 34" Curved Monitor', code: 'APX-MON-34-STD', qty: 3, price: 649.0 },
      ],
    },
    {
      id: 'ord_seed_03',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      customerId: null,
      orderNumber: 'ORD-10423',
      customerName: 'Samantha Brooks',
      customerEmail: 's.brooks@studio.design',
      status: 'READY_TO_SHIP',
      paymentStatus: 'PAID',
      daysAgo: 3,
      items: [
        { skuId: 'sku_apex_04a', name: 'Tactile Mechanical Keyboard 75%', code: 'APX-KB-75-BRN', qty: 2, price: 189.0 },
        { skuId: 'sku_apex_01b', name: 'Pro Studio ANC Headphones', code: 'APX-HD-100-SLV', qty: 1, price: 319.99 },
      ],
    },
    {
      id: 'ord_seed_04',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      customerId: 'usr_customer',
      orderNumber: 'ORD-10424',
      customerName: 'Alex Rivera',
      customerEmail: 'customer@shopper.io',
      status: 'CONFIRMED',
      paymentStatus: 'AUTHORIZED',
      daysAgo: 1,
      items: [
        { skuId: 'sku_apex_01a', name: 'Pro Studio ANC Headphones', code: 'APX-HD-100-BLK', qty: 1, price: 299.99 },
      ],
    },
    {
      id: 'ord_seed_05',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      customerId: null,
      orderNumber: 'ORD-10425',
      customerName: 'Devon Patel',
      customerEmail: 'devon@cloudlabs.ai',
      status: 'PENDING',
      paymentStatus: 'AUTHORIZED',
      daysAgo: 0,
      items: [
        { skuId: 'sku_apex_02a', name: 'UltraView 34" Curved Monitor', code: 'APX-MON-34-STD', qty: 2, price: 649.0 },
      ],
    },
    {
      id: 'ord_seed_06',
      tenantId: 'tenant_nordic',
      vendorId: 'vend_nordic',
      customerId: null,
      orderNumber: 'ORD-20101',
      customerName: 'Henrik Solberg',
      customerEmail: 'henrik@osloarch.no',
      status: 'DELIVERED',
      paymentStatus: 'SETTLED',
      daysAgo: 4,
      items: [
        { skuId: 'sku_nordic_01a', name: 'Fjord Solid Oak Standing Desk', code: 'NRD-DSK-01-160', qty: 2, price: 890.0 },
        { skuId: 'sku_nordic_02a', name: 'Kanso Architectural Task Lamp', code: 'NRD-LMP-09-BLK', qty: 2, price: 145.0 },
      ],
    },
  ];

  const insertOrder = db.prepare(
    `INSERT INTO orders (id, tenant_id, vendor_id, customer_id, order_number, customer_name, customer_email, status, total_amount, payment_status, shipping_address, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
  );
  const insertOrderItem = db.prepare(
    `INSERT INTO order_items (id, order_id, sku_id, product_name, sku_code, quantity, unit_price, total_price)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const o of seedOrders) {
    const total = Number(
      o.items.reduce((sum, i) => sum + i.qty * i.price, 0).toFixed(2)
    );
    const created = isoDaysAgo(o.daysAgo);
    insertOrder.run(
      o.id,
      o.tenantId,
      o.vendorId,
      o.customerId,
      o.orderNumber,
      o.customerName,
      o.customerEmail,
      o.status,
      total,
      o.paymentStatus,
      JSON.stringify({ city: 'New York', country: 'US' }),
      created,
      created
    );
    for (const item of o.items) {
      insertOrderItem.run(
        generateId('oi'),
        o.id,
        item.skuId,
        item.name,
        item.code,
        item.qty,
        item.price,
        Number((item.qty * item.price).toFixed(2))
      );
    }
  }

  // Shipment for shipped/delivered orders
  db.prepare(
    `INSERT INTO shipments (id, tenant_id, order_id, carrier, tracking_number, label_url, status, shipped_at, delivered_at, created_at)
     VALUES ('shp_seed_01', 'tenant_apex', 'ord_seed_02', 'FedEx Express', 'TRK-FED-88412093', '/api/v1/shipments/shp_seed_01/label.pdf', 'IN_TRANSIT', ?, NULL, ?)`
  ).run(isoDaysAgo(4), isoDaysAgo(4));

  // Initial audit log entry
  db.prepare(
    `INSERT INTO audit_logs (id, tenant_id, vendor_id, user_id, user_email, entity_type, entity_id, action, changes, ip_address, request_id, created_at)
     VALUES (?, 'tenant_apex', 'vend_apex', 'usr_apex_owner', 'owner@apexelectronics.io', 'Vendor', 'vend_apex', 'PLATFORM_INITIALIZED', '{"seeded":true}', '127.0.0.1', 'req_init', ?)`
  ).run(generateId('aud'), isoDaysAgo(1));
}
