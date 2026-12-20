-- PostgreSQL 15 Row-Level Security (RLS), GIN Full-Text Search, and Partial Indexes.
-- Executed automatically by Flyway in the `prod` profile via `classpath:db/migration-postgresql`.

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
ALTER TABLE IF EXISTS notification_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS analytics_daily_snapshots ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'vendors','products','skus','price_history','warehouses',
    'inventory_levels','stock_movements','orders','shipments',
    'categories','audit_logs','notification_outbox','analytics_daily_snapshots'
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

CREATE INDEX IF NOT EXISTS idx_products_fts
  ON products USING GIN (to_tsvector('english', coalesce(name, '') || ' ' || coalesce(description, '')));

CREATE INDEX IF NOT EXISTS idx_products_active_draft_partial
  ON products (vendor_id, tenant_id, created_at DESC)
  WHERE status IN ('ACTIVE', 'DRAFT') AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_orders_open_partial
  ON orders (vendor_id, status, created_at DESC)
  WHERE status IN ('PENDING', 'CONFIRMED', 'PROCESSING', 'READY_TO_SHIP', 'SHIPPED');
