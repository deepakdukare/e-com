-- Multi-Tenant Row-Level Security (RLS) Policies & PostgreSQL Performance Indexes
-- Apply after Prisma schema migration in PostgreSQL 15+

-- Enable Row-Level Security on tenant-scoped tables
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE skus ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouses ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_levels ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- Tenant isolation policies driven by session variable app.current_tenant_id
CREATE POLICY tenant_isolation_products ON products
  USING (tenant_id = current_setting('app.current_tenant_id', true)
         OR current_setting('app.current_role', true) = 'ADMIN');

CREATE POLICY tenant_isolation_skus ON skus
  USING (tenant_id = current_setting('app.current_tenant_id', true)
         OR current_setting('app.current_role', true) = 'ADMIN');

CREATE POLICY tenant_isolation_warehouses ON warehouses
  USING (tenant_id = current_setting('app.current_tenant_id', true)
         OR current_setting('app.current_role', true) = 'ADMIN');

CREATE POLICY tenant_isolation_inventory_levels ON inventory_levels
  USING (tenant_id = current_setting('app.current_tenant_id', true)
         OR current_setting('app.current_role', true) = 'ADMIN');

CREATE POLICY tenant_isolation_stock_movements ON stock_movements
  USING (tenant_id = current_setting('app.current_tenant_id', true)
         OR current_setting('app.current_role', true) = 'ADMIN');

CREATE POLICY tenant_isolation_orders ON orders
  USING (tenant_id = current_setting('app.current_tenant_id', true)
         OR current_setting('app.current_role', true) = 'ADMIN');

CREATE POLICY tenant_isolation_audit_logs ON audit_logs
  USING (tenant_id = current_setting('app.current_tenant_id', true)
         OR current_setting('app.current_role', true) = 'ADMIN');

-- Full-text search GIN index on product names and descriptions
CREATE INDEX IF NOT EXISTS idx_products_fulltext
  ON products USING GIN (to_tsvector('english', coalesce(name, '') || ' ' || coalesce(description, '')));

-- Partial index on active & draft products for fast catalog listing
CREATE INDEX IF NOT EXISTS idx_products_active_draft
  ON products (vendor_id, created_at DESC)
  WHERE deleted_at IS NULL AND status IN ('ACTIVE', 'DRAFT');
