import fs from 'node:fs';
import path from 'node:path';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (location: string) => SqliteDatabase;
};
import { env } from '../config/env';

export interface SqliteStatement {
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Record<string, unknown>[];
}

export interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

let dbInstance: SqliteDatabase | null = null;

export function getSqliteDb(customPath?: string): SqliteDatabase {
  if (dbInstance && !customPath) {
    return dbInstance;
  }

  const targetPath = customPath || env.sqlitePath;
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initializeSchema(db);

  if (!customPath) {
    dbInstance = db;
  }
  return db;
}

export function setSqliteDbForTests(db: SqliteDatabase): void {
  dbInstance = db;
}

export function closeSqliteDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function initializeSchema(db: SqliteDatabase): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS vendors (
      id TEXT PRIMARY KEY,
      uuid TEXT UNIQUE NOT NULL,
      tenant_id TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      email TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      settings TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      vendor_id TEXT,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      assigned_warehouse_ids TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (vendor_id) REFERENCES vendors(id)
    );
    CREATE INDEX IF NOT EXISTS idx_users_tenant_role ON users(tenant_id, role);
    CREATE INDEX IF NOT EXISTS idx_users_vendor ON users(vendor_id);

    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id TEXT PRIMARY KEY,
      token_hash TEXT UNIQUE NOT NULL,
      user_id TEXT NOT NULL,
      family_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_refresh_user ON refresh_tokens(user_id);

    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      parent_id TEXT,
      description TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(tenant_id, slug)
    );
    CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories(tenant_id, parent_id);

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      vendor_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      base_price REAL NOT NULL,
      sku TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'DRAFT',
      attributes TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      deleted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(vendor_id, sku),
      FOREIGN KEY (vendor_id) REFERENCES vendors(id)
    );
    CREATE INDEX IF NOT EXISTS idx_products_tenant_status_created ON products(tenant_id, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_products_vendor_deleted ON products(vendor_id, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_products_active_draft ON products(vendor_id, created_at DESC) WHERE deleted_at IS NULL AND status IN ('ACTIVE', 'DRAFT');

    CREATE TABLE IF NOT EXISTS product_categories (
      product_id TEXT NOT NULL,
      category_id TEXT NOT NULL,
      PRIMARY KEY (product_id, category_id),
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_product_categories_cat ON product_categories(category_id);

    CREATE TABLE IF NOT EXISTS skus (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      vendor_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      sku_code TEXT NOT NULL,
      variant_attributes TEXT NOT NULL DEFAULT '{}',
      price REAL NOT NULL,
      cost_price REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(vendor_id, sku_code),
      FOREIGN KEY (vendor_id) REFERENCES vendors(id),
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_skus_product ON skus(product_id);

    CREATE TABLE IF NOT EXISTS price_history (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      sku_id TEXT NOT NULL,
      old_price REAL NOT NULL,
      new_price REAL NOT NULL,
      changed_by TEXT NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (sku_id) REFERENCES skus(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_price_history_sku ON price_history(sku_id, created_at);

    CREATE TABLE IF NOT EXISTS warehouses (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      vendor_id TEXT NOT NULL,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      location TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      UNIQUE(vendor_id, code),
      FOREIGN KEY (vendor_id) REFERENCES vendors(id)
    );

    CREATE TABLE IF NOT EXISTS inventory_levels (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      vendor_id TEXT NOT NULL,
      sku_id TEXT NOT NULL,
      warehouse_id TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 0,
      reserved_quantity INTEGER NOT NULL DEFAULT 0,
      reorder_point INTEGER NOT NULL DEFAULT 10,
      state TEXT NOT NULL DEFAULT 'IN_STOCK',
      expiry_date TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(sku_id, warehouse_id),
      FOREIGN KEY (vendor_id) REFERENCES vendors(id),
      FOREIGN KEY (sku_id) REFERENCES skus(id) ON DELETE CASCADE,
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
    );
    CREATE INDEX IF NOT EXISTS idx_inv_vendor_state ON inventory_levels(vendor_id, state);
    CREATE INDEX IF NOT EXISTS idx_inv_wh_qty ON inventory_levels(warehouse_id, quantity);

    CREATE TABLE IF NOT EXISTS stock_movements (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      vendor_id TEXT NOT NULL,
      sku_id TEXT NOT NULL,
      warehouse_id TEXT NOT NULL,
      target_warehouse_id TEXT,
      type TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      previous_qty INTEGER NOT NULL,
      new_qty INTEGER NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      reference_id TEXT,
      initiated_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (sku_id) REFERENCES skus(id) ON DELETE CASCADE,
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
    );
    CREATE INDEX IF NOT EXISTS idx_movements_sku_created ON stock_movements(sku_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_movements_warehouse ON stock_movements(warehouse_id);

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      vendor_id TEXT NOT NULL,
      customer_id TEXT,
      order_number TEXT UNIQUE NOT NULL,
      customer_name TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      total_amount REAL NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'PENDING',
      shipping_address TEXT NOT NULL DEFAULT '{}',
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (vendor_id) REFERENCES vendors(id)
    );
    CREATE INDEX IF NOT EXISTS idx_orders_tenant_status ON orders(tenant_id, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_orders_vendor_created ON orders(vendor_id, created_at);

    CREATE TABLE IF NOT EXISTS order_items (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      sku_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      sku_code TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price REAL NOT NULL,
      total_price REAL NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (sku_id) REFERENCES skus(id)
    );
    CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
    CREATE INDEX IF NOT EXISTS idx_order_items_sku ON order_items(sku_id);

    CREATE TABLE IF NOT EXISTS shipments (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      order_id TEXT NOT NULL,
      carrier TEXT NOT NULL,
      tracking_number TEXT UNIQUE NOT NULL,
      label_url TEXT,
      status TEXT NOT NULL DEFAULT 'LABEL_CREATED',
      shipped_at TEXT,
      delivered_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_shipments_order ON shipments(order_id);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      vendor_id TEXT,
      user_id TEXT,
      user_email TEXT,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      action TEXT NOT NULL,
      changes TEXT NOT NULL DEFAULT '{}',
      ip_address TEXT,
      request_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
    CREATE INDEX IF NOT EXISTS idx_audit_tenant_created ON audit_logs(tenant_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_audit_vendor_created ON audit_logs(vendor_id, created_at);

    -- Full-text search FTS5 index on product names and descriptions (Section 3.3)
    CREATE VIRTUAL TABLE IF NOT EXISTS products_fts USING fts5(
      product_id UNINDEXED,
      name,
      description
    );

    CREATE TRIGGER IF NOT EXISTS trg_products_fts_insert AFTER INSERT ON products BEGIN
      INSERT INTO products_fts(product_id, name, description) VALUES (NEW.id, NEW.name, NEW.description);
    END;
    CREATE TRIGGER IF NOT EXISTS trg_products_fts_update AFTER UPDATE ON products BEGIN
      DELETE FROM products_fts WHERE product_id = OLD.id;
      INSERT INTO products_fts(product_id, name, description) VALUES (NEW.id, NEW.name, NEW.description);
    END;
    CREATE TRIGGER IF NOT EXISTS trg_products_fts_delete AFTER DELETE ON products BEGIN
      DELETE FROM products_fts WHERE product_id = OLD.id;
    END;

    CREATE TABLE IF NOT EXISTS archived_records (
      id TEXT PRIMARY KEY,
      source_table TEXT NOT NULL,
      source_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      archived_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_archived_source ON archived_records(source_table, archived_at);
  `);

  // Safe migration for pre-existing local SQLite databases
  const cols = db.prepare("PRAGMA table_info('inventory_levels')").all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'expiry_date')) {
    db.exec('ALTER TABLE inventory_levels ADD COLUMN expiry_date TEXT;');
  }

  db.exec(`
    INSERT INTO products_fts(product_id, name, description)
    SELECT id, name, description FROM products
    WHERE id NOT IN (SELECT product_id FROM products_fts);
  `);
}
