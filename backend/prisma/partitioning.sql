-- PostgreSQL 15+ Declarative Partitioning Blueprint (Section 3.2)
-- Reference DDL for high-volume production deployments using partitioned tables.

-- 1. products: Partitioned by HASH(vendor_id)
CREATE TABLE IF NOT EXISTS products_partitioned (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  vendor_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  base_price NUMERIC(12, 2) NOT NULL,
  sku TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (id, vendor_id)
) PARTITION BY HASH (vendor_id);

CREATE TABLE IF NOT EXISTS products_p0 PARTITION OF products_partitioned FOR VALUES WITH (MODULUS 4, REMAINDER 0);
CREATE TABLE IF NOT EXISTS products_p1 PARTITION OF products_partitioned FOR VALUES WITH (MODULUS 4, REMAINDER 1);
CREATE TABLE IF NOT EXISTS products_p2 PARTITION OF products_partitioned FOR VALUES WITH (MODULUS 4, REMAINDER 2);
CREATE TABLE IF NOT EXISTS products_p3 PARTITION OF products_partitioned FOR VALUES WITH (MODULUS 4, REMAINDER 3);

-- 2. inventory_levels: Partitioned by HASH(warehouse_id, vendor_id)
CREATE TABLE IF NOT EXISTS inventory_levels_partitioned (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  vendor_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  warehouse_id TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  reserved_quantity INTEGER NOT NULL DEFAULT 0,
  reorder_point INTEGER NOT NULL DEFAULT 10,
  state TEXT NOT NULL DEFAULT 'IN_STOCK',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (id, warehouse_id, vendor_id)
) PARTITION BY HASH (warehouse_id, vendor_id);

CREATE TABLE IF NOT EXISTS inventory_levels_p0 PARTITION OF inventory_levels_partitioned FOR VALUES WITH (MODULUS 4, REMAINDER 0);
CREATE TABLE IF NOT EXISTS inventory_levels_p1 PARTITION OF inventory_levels_partitioned FOR VALUES WITH (MODULUS 4, REMAINDER 1);
CREATE TABLE IF NOT EXISTS inventory_levels_p2 PARTITION OF inventory_levels_partitioned FOR VALUES WITH (MODULUS 4, REMAINDER 2);
CREATE TABLE IF NOT EXISTS inventory_levels_p3 PARTITION OF inventory_levels_partitioned FOR VALUES WITH (MODULUS 4, REMAINDER 3);

-- 3. orders: Partitioned by RANGE(created_at) with subpartitioning by HASH(vendor_id)
CREATE TABLE IF NOT EXISTS orders_partitioned (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  vendor_id TEXT NOT NULL,
  order_number TEXT NOT NULL,
  status TEXT NOT NULL,
  total_amount NUMERIC(12, 2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (id, vendor_id, created_at)
) PARTITION BY RANGE (created_at);

CREATE TABLE IF NOT EXISTS orders_2026 PARTITION OF orders_partitioned
  FOR VALUES FROM ('2026-01-01') TO ('2027-01-01')
  PARTITION BY HASH (vendor_id);

CREATE TABLE IF NOT EXISTS orders_2026_v0 PARTITION OF orders_2026 FOR VALUES WITH (MODULUS 2, REMAINDER 0);
CREATE TABLE IF NOT EXISTS orders_2026_v1 PARTITION OF orders_2026 FOR VALUES WITH (MODULUS 2, REMAINDER 1);

-- 4. order_items: Partitioned by HASH(order_id)
CREATE TABLE IF NOT EXISTS order_items_partitioned (
  id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit_price NUMERIC(12, 2) NOT NULL,
  total_price NUMERIC(12, 2) NOT NULL,
  PRIMARY KEY (id, order_id)
) PARTITION BY HASH (order_id);

CREATE TABLE IF NOT EXISTS order_items_p0 PARTITION OF order_items_partitioned FOR VALUES WITH (MODULUS 4, REMAINDER 0);
CREATE TABLE IF NOT EXISTS order_items_p1 PARTITION OF order_items_partitioned FOR VALUES WITH (MODULUS 4, REMAINDER 1);
CREATE TABLE IF NOT EXISTS order_items_p2 PARTITION OF order_items_partitioned FOR VALUES WITH (MODULUS 4, REMAINDER 2);
CREATE TABLE IF NOT EXISTS order_items_p3 PARTITION OF order_items_partitioned FOR VALUES WITH (MODULUS 4, REMAINDER 3);

-- 5. audit_logs: Monthly RANGE(created_at) partitioning
CREATE TABLE IF NOT EXISTS audit_logs_partitioned (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE TABLE IF NOT EXISTS audit_logs_2026_12 PARTITION OF audit_logs_partitioned
  FOR VALUES FROM ('2026-12-01') TO ('2027-01-01');
