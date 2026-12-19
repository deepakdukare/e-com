-- =============================================================================
-- Section 2.3 & 3.3: PostgreSQL 15 Row-Level Security (RLS) & Indexing Strategy
-- =============================================================================

-- 1. Enable Row-Level Security on multi-tenant tables
ALTER TABLE IF EXISTS vendors ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS products ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS skus ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS price_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS warehouses ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS inventory_levels ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS audit_logs ENABLE ROW LEVEL SECURITY;

-- Tenant isolation policies keyed off session parameter `app.current_tenant_id`
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'vendors','products','skus','price_history','warehouses',
    'inventory_levels','stock_movements','orders','shipments','categories','audit_logs'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I USING (
         NULLIF(current_setting(''app.current_tenant_id'', true), '''') = ''platform''
         OR tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')
       )',
      tbl
    );
  END LOOP;
END $$;

-- 2. Section 3.3: Composite indexes on (tenant_id, status, created_at)
CREATE INDEX IF NOT EXISTS idx_products_tenant_status_created ON products (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_tenant_status_created ON orders (tenant_id, status, created_at DESC);

-- 3. Section 3.3: Full-text search GIN index on product names and descriptions
CREATE INDEX IF NOT EXISTS idx_products_fts
  ON products USING GIN (to_tsvector('english', coalesce(name, '') || ' ' || coalesce(description, '')));

-- 4. Section 3.3: Partial indexes on active/draft records to optimize query plans
CREATE INDEX IF NOT EXISTS idx_products_active_draft_partial
  ON products (vendor_id, tenant_id, created_at DESC)
  WHERE status IN ('ACTIVE', 'DRAFT') AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_orders_open_partial
  ON orders (vendor_id, status, created_at DESC)
  WHERE status IN ('PENDING', 'CONFIRMED', 'PROCESSING', 'READY_TO_SHIP', 'SHIPPED');

-- 5. Section 3.3 & 3.2: Foreign-key & table lookup indexes for join performance
CREATE INDEX IF NOT EXISTS idx_products_vendor_id ON products (vendor_id);
CREATE INDEX IF NOT EXISTS idx_products_sku ON products (sku);
CREATE INDEX IF NOT EXISTS idx_skus_product_id ON skus (product_id);
CREATE INDEX IF NOT EXISTS idx_skus_vendor_id ON skus (vendor_id);
CREATE INDEX IF NOT EXISTS idx_inv_sku_id ON inventory_levels (sku_id);
CREATE INDEX IF NOT EXISTS idx_inv_warehouse_id ON inventory_levels (warehouse_id);
CREATE INDEX IF NOT EXISTS idx_inv_vendor_id ON inventory_levels (vendor_id);
CREATE INDEX IF NOT EXISTS idx_inv_quantity ON inventory_levels (quantity);
CREATE INDEX IF NOT EXISTS idx_orders_vendor_id ON orders (vendor_id);
CREATE INDEX IF NOT EXISTS idx_orders_customer_id ON orders (customer_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_sku_id ON order_items (sku_id);
CREATE INDEX IF NOT EXISTS idx_shipments_tenant ON shipments (tenant_id);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs (created_at);
