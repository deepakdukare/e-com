-- Baseline relational schema matching all 17 JPA entities (+ product_categories join table).
-- Compatible with both PostgreSQL 15 and H2 (PostgreSQL compatibility mode).

CREATE TABLE IF NOT EXISTS vendors (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    uuid VARCHAR(255) NOT NULL UNIQUE,
    tenant_id VARCHAR(255) NOT NULL UNIQUE,
    name VARCHAR(255) NOT NULL,
    slug VARCHAR(255) NOT NULL UNIQUE,
    email VARCHAR(255) NOT NULL,
    status VARCHAR(255) NOT NULL,
    settings TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_vendors_uuid ON vendors (uuid);

CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    tenant_id VARCHAR(255) NOT NULL,
    vendor_id VARCHAR(255),
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    role VARCHAR(255) NOT NULL,
    assigned_warehouse_ids TEXT NOT NULL,
    is_active BOOLEAN NOT NULL,
    mfa_enabled BOOLEAN DEFAULT FALSE,
    mfa_secret VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_tenant_role ON users (tenant_id, role);
CREATE INDEX IF NOT EXISTS idx_users_vendor ON users (vendor_id);

CREATE TABLE IF NOT EXISTS jwt_keys (
    kid VARCHAR(64) NOT NULL PRIMARY KEY,
    encrypted_secret TEXT NOT NULL,
    active BOOLEAN NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    token_hash VARCHAR(255) NOT NULL UNIQUE,
    user_id VARCHAR(255) NOT NULL,
    family_id VARCHAR(255) NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    revoked_at TIMESTAMP WITH TIME ZONE,
    last_active_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_refresh_user ON refresh_tokens (user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_family ON refresh_tokens (family_id);

CREATE TABLE IF NOT EXISTS categories (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    tenant_id VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    slug VARCHAR(255) NOT NULL,
    parent_id VARCHAR(255),
    description VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    CONSTRAINT uk_cat_tenant_slug UNIQUE (tenant_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories (tenant_id, parent_id);

CREATE TABLE IF NOT EXISTS warehouses (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    tenant_id VARCHAR(255) NOT NULL,
    vendor_id VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    code VARCHAR(255) NOT NULL,
    location VARCHAR(255) NOT NULL,
    is_active BOOLEAN NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    CONSTRAINT uk_wh_vendor_code UNIQUE (vendor_id, code)
);
CREATE INDEX IF NOT EXISTS idx_wh_tenant_vendor ON warehouses (tenant_id, vendor_id);

CREATE TABLE IF NOT EXISTS products (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    tenant_id VARCHAR(255) NOT NULL,
    vendor_id VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    description TEXT NOT NULL,
    base_price NUMERIC(12, 2) NOT NULL,
    sku VARCHAR(255) NOT NULL,
    status VARCHAR(255) NOT NULL,
    attributes TEXT NOT NULL,
    version INTEGER NOT NULL,
    deleted_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    CONSTRAINT uk_product_vendor_sku UNIQUE (vendor_id, sku)
);
CREATE INDEX IF NOT EXISTS idx_products_tenant_status_created ON products (tenant_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_products_vendor_id ON products (vendor_id);
CREATE INDEX IF NOT EXISTS idx_products_sku ON products (sku);
CREATE INDEX IF NOT EXISTS idx_products_vendor_deleted ON products (vendor_id, deleted_at);

CREATE TABLE IF NOT EXISTS product_categories (
    product_id VARCHAR(255) NOT NULL,
    category_id VARCHAR(255) NOT NULL,
    CONSTRAINT fk_pc_product FOREIGN KEY (product_id) REFERENCES products (id),
    CONSTRAINT fk_pc_category FOREIGN KEY (category_id) REFERENCES categories (id)
);

CREATE TABLE IF NOT EXISTS skus (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    tenant_id VARCHAR(255) NOT NULL,
    vendor_id VARCHAR(255) NOT NULL,
    product_id VARCHAR(255) NOT NULL,
    sku_code VARCHAR(255) NOT NULL,
    variant_attributes TEXT NOT NULL,
    price NUMERIC(12, 2) NOT NULL,
    cost_price NUMERIC(12, 2) NOT NULL,
    is_active BOOLEAN NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    CONSTRAINT uk_sku_vendor_code UNIQUE (vendor_id, sku_code)
);
CREATE INDEX IF NOT EXISTS idx_skus_product ON skus (product_id);
CREATE INDEX IF NOT EXISTS idx_skus_vendor ON skus (vendor_id);
CREATE INDEX IF NOT EXISTS idx_skus_tenant ON skus (tenant_id);

CREATE TABLE IF NOT EXISTS price_history (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    tenant_id VARCHAR(255) NOT NULL,
    sku_id VARCHAR(255) NOT NULL,
    old_price NUMERIC(12, 2) NOT NULL,
    new_price NUMERIC(12, 2) NOT NULL,
    changed_by VARCHAR(255) NOT NULL,
    reason VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_price_history_sku ON price_history (sku_id, created_at);

CREATE TABLE IF NOT EXISTS inventory_levels (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    tenant_id VARCHAR(255) NOT NULL,
    vendor_id VARCHAR(255) NOT NULL,
    sku_id VARCHAR(255) NOT NULL,
    warehouse_id VARCHAR(255) NOT NULL,
    quantity INTEGER NOT NULL,
    reserved_quantity INTEGER NOT NULL,
    reorder_point INTEGER NOT NULL,
    state VARCHAR(255) NOT NULL,
    expiry_date TIMESTAMP WITH TIME ZONE,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    CONSTRAINT uk_inv_sku_wh UNIQUE (sku_id, warehouse_id)
);
CREATE INDEX IF NOT EXISTS idx_inv_tenant_wh_qty ON inventory_levels (tenant_id, warehouse_id, quantity);
CREATE INDEX IF NOT EXISTS idx_inv_sku_id ON inventory_levels (sku_id);
CREATE INDEX IF NOT EXISTS idx_inv_warehouse_id ON inventory_levels (warehouse_id);
CREATE INDEX IF NOT EXISTS idx_inv_vendor_id ON inventory_levels (vendor_id);
CREATE INDEX IF NOT EXISTS idx_inv_quantity ON inventory_levels (quantity);
CREATE INDEX IF NOT EXISTS idx_inv_vendor_state ON inventory_levels (vendor_id, state);
CREATE INDEX IF NOT EXISTS idx_inv_wh_qty ON inventory_levels (warehouse_id, quantity);

CREATE TABLE IF NOT EXISTS stock_movements (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    tenant_id VARCHAR(255) NOT NULL,
    vendor_id VARCHAR(255) NOT NULL,
    sku_id VARCHAR(255) NOT NULL,
    warehouse_id VARCHAR(255) NOT NULL,
    target_warehouse_id VARCHAR(255),
    type VARCHAR(255) NOT NULL,
    quantity INTEGER NOT NULL,
    previous_qty INTEGER NOT NULL,
    new_qty INTEGER NOT NULL,
    reason VARCHAR(255) NOT NULL,
    reference_id VARCHAR(255),
    initiated_by VARCHAR(255) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_movements_sku_created ON stock_movements (sku_id, created_at);
CREATE INDEX IF NOT EXISTS idx_movements_warehouse ON stock_movements (warehouse_id);
CREATE INDEX IF NOT EXISTS idx_movements_tenant_vendor ON stock_movements (tenant_id, vendor_id, created_at);

CREATE TABLE IF NOT EXISTS orders (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    tenant_id VARCHAR(255) NOT NULL,
    vendor_id VARCHAR(255) NOT NULL,
    customer_id VARCHAR(255),
    order_number VARCHAR(255) NOT NULL UNIQUE,
    customer_name VARCHAR(255) NOT NULL,
    customer_email VARCHAR(255) NOT NULL,
    status VARCHAR(255) NOT NULL,
    total_amount NUMERIC(12, 2) NOT NULL,
    payment_status VARCHAR(255) NOT NULL,
    payment_transaction_id VARCHAR(255),
    shipping_address TEXT NOT NULL,
    notes VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_tenant_status ON orders (tenant_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_vendor_id ON orders (vendor_id);
CREATE INDEX IF NOT EXISTS idx_orders_vendor_created ON orders (vendor_id, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_customer_id ON orders (customer_id);

CREATE TABLE IF NOT EXISTS order_items (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    order_id VARCHAR(255) NOT NULL,
    sku_id VARCHAR(255) NOT NULL,
    product_name VARCHAR(255) NOT NULL,
    sku_code VARCHAR(255) NOT NULL,
    quantity INTEGER NOT NULL,
    unit_price NUMERIC(12, 2) NOT NULL,
    total_price NUMERIC(12, 2) NOT NULL,
    CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES orders (id)
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_sku ON order_items (sku_id);

CREATE TABLE IF NOT EXISTS shipments (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    tenant_id VARCHAR(255) NOT NULL,
    order_id VARCHAR(255) NOT NULL,
    carrier VARCHAR(255) NOT NULL,
    tracking_number VARCHAR(255) NOT NULL UNIQUE,
    label_url VARCHAR(255),
    status VARCHAR(255) NOT NULL,
    shipped_at TIMESTAMP WITH TIME ZONE,
    delivered_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    CONSTRAINT fk_shipments_order FOREIGN KEY (order_id) REFERENCES orders (id)
);
CREATE INDEX IF NOT EXISTS idx_shipments_order ON shipments (order_id);
CREATE INDEX IF NOT EXISTS idx_shipments_tenant ON shipments (tenant_id);

CREATE TABLE IF NOT EXISTS audit_logs (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    tenant_id VARCHAR(255) NOT NULL,
    vendor_id VARCHAR(255),
    user_id VARCHAR(255),
    user_email VARCHAR(255),
    entity_type VARCHAR(255) NOT NULL,
    entity_id VARCHAR(255) NOT NULL,
    action VARCHAR(255) NOT NULL,
    changes TEXT NOT NULL,
    ip_address VARCHAR(255),
    request_id VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs (created_at);
CREATE INDEX IF NOT EXISTS idx_audit_tenant_created ON audit_logs (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_vendor_created ON audit_logs (vendor_id, created_at);

CREATE TABLE IF NOT EXISTS notification_outbox (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    tenant_id VARCHAR(255) NOT NULL,
    vendor_id VARCHAR(255),
    event_id VARCHAR(255) NOT NULL,
    event_name VARCHAR(255) NOT NULL,
    action_type VARCHAR(255) NOT NULL,
    recipient_id VARCHAR(255),
    payload TEXT,
    status VARCHAR(255) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_outbox_tenant_vendor ON notification_outbox (tenant_id, vendor_id, created_at);

CREATE TABLE IF NOT EXISTS analytics_daily_snapshots (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    tenant_id VARCHAR(255) NOT NULL,
    vendor_id VARCHAR(255) NOT NULL,
    snapshot_date VARCHAR(16) NOT NULL,
    total_orders INTEGER NOT NULL,
    fulfilled_orders INTEGER NOT NULL,
    gross_revenue NUMERIC(12, 2) NOT NULL,
    cogs NUMERIC(12, 2) NOT NULL,
    units_on_hand INTEGER NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    CONSTRAINT uk_etl_vendor_date UNIQUE (vendor_id, snapshot_date)
);
CREATE INDEX IF NOT EXISTS idx_etl_tenant_date ON analytics_daily_snapshots (tenant_id, snapshot_date);

CREATE TABLE IF NOT EXISTS archived_records (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    source_table VARCHAR(255) NOT NULL,
    source_id VARCHAR(255) NOT NULL,
    tenant_id VARCHAR(255) NOT NULL,
    payload TEXT NOT NULL,
    archived_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_archived_source ON archived_records (source_table, archived_at);
