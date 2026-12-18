-- =============================================================================
-- Section 3.2: PostgreSQL 15 Partitioning DDL & Archive Lifecycle Reference
-- =============================================================================
-- Mirrors Section 3.2 Database Schema Design:
--   vendors          : None (id PK, uuid UNIQUE; archive: Never)
--   products         : vendor_id (HASH partitioned; archive: After 2 years inactive)
--   inventory_levels : warehouse_id, vendor_id (HASH partitioned; archive: None)
--   orders           : vendor_id, created_at RANGE (quarterly/monthly; archive: After 3 years completed)
--   order_items      : order_id (HASH partitioned; archive: After 3 years)
--   audit_logs       : created_at monthly RANGE (archive: After 7 years)

CREATE SCHEMA IF NOT EXISTS partitioned_analytics;

-- Products partitioned by vendor_id
CREATE TABLE IF NOT EXISTS partitioned_analytics.products_part (
  id varchar(64) NOT NULL,
  tenant_id varchar(64) NOT NULL,
  vendor_id varchar(64) NOT NULL,
  name varchar(255) NOT NULL,
  description text NOT NULL DEFAULT '',
  base_price numeric(12,2) NOT NULL,
  sku varchar(128) NOT NULL,
  status varchar(32) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  PRIMARY KEY (vendor_id, id)
) PARTITION BY HASH (vendor_id);

CREATE TABLE IF NOT EXISTS partitioned_analytics.products_part_p0
  PARTITION OF partitioned_analytics.products_part FOR VALUES WITH (MODULUS 4, REMAINDER 0);
CREATE TABLE IF NOT EXISTS partitioned_analytics.products_part_p1
  PARTITION OF partitioned_analytics.products_part FOR VALUES WITH (MODULUS 4, REMAINDER 1);
CREATE TABLE IF NOT EXISTS partitioned_analytics.products_part_p2
  PARTITION OF partitioned_analytics.products_part FOR VALUES WITH (MODULUS 4, REMAINDER 2);
CREATE TABLE IF NOT EXISTS partitioned_analytics.products_part_p3
  PARTITION OF partitioned_analytics.products_part FOR VALUES WITH (MODULUS 4, REMAINDER 3);

-- Inventory levels partitioned by (warehouse_id, vendor_id)
CREATE TABLE IF NOT EXISTS partitioned_analytics.inventory_levels_part (
  id varchar(64) NOT NULL,
  tenant_id varchar(64) NOT NULL,
  vendor_id varchar(64) NOT NULL,
  sku_id varchar(64) NOT NULL,
  warehouse_id varchar(64) NOT NULL,
  quantity int NOT NULL DEFAULT 0,
  reserved_quantity int NOT NULL DEFAULT 0,
  reorder_point int NOT NULL DEFAULT 10,
  state varchar(32) NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (warehouse_id, vendor_id, id)
) PARTITION BY HASH (warehouse_id, vendor_id);

CREATE TABLE IF NOT EXISTS partitioned_analytics.inventory_levels_part_p0
  PARTITION OF partitioned_analytics.inventory_levels_part FOR VALUES WITH (MODULUS 4, REMAINDER 0);
CREATE TABLE IF NOT EXISTS partitioned_analytics.inventory_levels_part_p1
  PARTITION OF partitioned_analytics.inventory_levels_part FOR VALUES WITH (MODULUS 4, REMAINDER 1);
CREATE TABLE IF NOT EXISTS partitioned_analytics.inventory_levels_part_p2
  PARTITION OF partitioned_analytics.inventory_levels_part FOR VALUES WITH (MODULUS 4, REMAINDER 2);
CREATE TABLE IF NOT EXISTS partitioned_analytics.inventory_levels_part_p3
  PARTITION OF partitioned_analytics.inventory_levels_part FOR VALUES WITH (MODULUS 4, REMAINDER 3);

-- Orders partitioned by created_at (RANGE) and subpartitioned by vendor_id (HASH)
CREATE TABLE IF NOT EXISTS partitioned_analytics.orders_part (
  id varchar(64) NOT NULL,
  tenant_id varchar(64) NOT NULL,
  vendor_id varchar(64) NOT NULL,
  order_number varchar(64) NOT NULL,
  status varchar(32) NOT NULL,
  total_amount numeric(12,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (created_at, vendor_id, id)
) PARTITION BY RANGE (created_at);

CREATE TABLE IF NOT EXISTS partitioned_analytics.orders_2026
  PARTITION OF partitioned_analytics.orders_part
  FOR VALUES FROM ('2026-01-01T00:00:00Z') TO ('2027-01-01T00:00:00Z')
  PARTITION BY HASH (vendor_id);

CREATE TABLE IF NOT EXISTS partitioned_analytics.orders_2026_v0
  PARTITION OF partitioned_analytics.orders_2026 FOR VALUES WITH (MODULUS 2, REMAINDER 0);
CREATE TABLE IF NOT EXISTS partitioned_analytics.orders_2026_v1
  PARTITION OF partitioned_analytics.orders_2026 FOR VALUES WITH (MODULUS 2, REMAINDER 1);

-- Order items partitioned by order_id
CREATE TABLE IF NOT EXISTS partitioned_analytics.order_items_part (
  id varchar(64) NOT NULL,
  order_id varchar(64) NOT NULL,
  sku_id varchar(64) NOT NULL,
  quantity int NOT NULL,
  unit_price numeric(12,2) NOT NULL,
  total_price numeric(12,2) NOT NULL,
  PRIMARY KEY (order_id, id)
) PARTITION BY HASH (order_id);

CREATE TABLE IF NOT EXISTS partitioned_analytics.order_items_part_p0
  PARTITION OF partitioned_analytics.order_items_part FOR VALUES WITH (MODULUS 4, REMAINDER 0);
CREATE TABLE IF NOT EXISTS partitioned_analytics.order_items_part_p1
  PARTITION OF partitioned_analytics.order_items_part FOR VALUES WITH (MODULUS 4, REMAINDER 1);
CREATE TABLE IF NOT EXISTS partitioned_analytics.order_items_part_p2
  PARTITION OF partitioned_analytics.order_items_part FOR VALUES WITH (MODULUS 4, REMAINDER 2);
CREATE TABLE IF NOT EXISTS partitioned_analytics.order_items_part_p3
  PARTITION OF partitioned_analytics.order_items_part FOR VALUES WITH (MODULUS 4, REMAINDER 3);

-- Audit logs partitioned monthly by created_at (RANGE)
CREATE TABLE IF NOT EXISTS partitioned_analytics.audit_logs_part (
  id varchar(64) NOT NULL,
  tenant_id varchar(64) NOT NULL,
  entity_type varchar(64) NOT NULL,
  entity_id varchar(64) NOT NULL,
  action varchar(128) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (created_at, id)
) PARTITION BY RANGE (created_at);

CREATE TABLE IF NOT EXISTS partitioned_analytics.audit_logs_2026_12
  PARTITION OF partitioned_analytics.audit_logs_part
  FOR VALUES FROM ('2026-12-01T00:00:00Z') TO ('2027-01-01T00:00:00Z');

-- Nightly maintenance & slow-query optimization helper (Section 8.2)
-- Schedule via pg_cron or RDS maintenance job:
-- SELECT cron.schedule('nightly-vacuum-analyze', '0 3 * * *', $$VACUUM ANALYZE vendors, products, skus, inventory_levels, orders, order_items, audit_logs;$$);
