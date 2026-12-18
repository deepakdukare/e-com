import { getSqliteDb, SqliteDatabase } from '../db/sqliteDb';
import { Category, Vendor, Warehouse } from '../types/domain';
import { generateId } from '../utils/id';

function mapVendor(row: Record<string, unknown>): Vendor {
  return {
    id: String(row.id),
    uuid: String(row.uuid),
    tenantId: String(row.tenant_id),
    name: String(row.name),
    slug: String(row.slug),
    email: String(row.email),
    status: String(row.status),
    settings: JSON.parse(String(row.settings || '{}')) as Record<string, unknown>,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapWarehouse(row: Record<string, unknown>): Warehouse {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    vendorId: String(row.vendor_id),
    name: String(row.name),
    code: String(row.code),
    location: String(row.location),
    isActive: Boolean(row.is_active),
    createdAt: String(row.created_at),
  };
}

function mapCategory(row: Record<string, unknown>): Category {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    name: String(row.name),
    slug: String(row.slug),
    parentId: row.parent_id ? String(row.parent_id) : null,
    description: row.description ? String(row.description) : null,
    createdAt: String(row.created_at),
  };
}

export class VendorRepository {
  private get db(): SqliteDatabase {
    return getSqliteDb();
  }

  public findAll(): Vendor[] {
    const rows = this.db.prepare('SELECT * FROM vendors ORDER BY created_at ASC').all();
    return rows.map(mapVendor);
  }

  public findById(id: string): Vendor | null {
    const row = this.db.prepare('SELECT * FROM vendors WHERE id = ?').get(id);
    return row ? mapVendor(row) : null;
  }

  public findBySlug(slug: string): Vendor | null {
    const row = this.db.prepare('SELECT * FROM vendors WHERE slug = ?').get(slug);
    return row ? mapVendor(row) : null;
  }

  public create(input: {
    name: string;
    slug: string;
    email: string;
    settings?: Record<string, unknown>;
  }): Vendor {
    const now = new Date().toISOString();
    const id = generateId('vend');
    const uuid = crypto.randomUUID();
    const tenantId = `tenant_${input.slug}`;

    this.db
      .prepare(
        `INSERT INTO vendors (id, uuid, tenant_id, name, slug, email, status, settings, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?)`
      )
      .run(
        id,
        uuid,
        tenantId,
        input.name,
        input.slug,
        input.email,
        JSON.stringify(input.settings || {}),
        now,
        now
      );

    return this.findById(id)!;
  }

  public listWarehouses(vendorId?: string): Warehouse[] {
    if (vendorId) {
      const rows = this.db
        .prepare('SELECT * FROM warehouses WHERE vendor_id = ? ORDER BY created_at ASC')
        .all(vendorId);
      return rows.map(mapWarehouse);
    }
    const rows = this.db.prepare('SELECT * FROM warehouses ORDER BY created_at ASC').all();
    return rows.map(mapWarehouse);
  }

  public findWarehouseById(id: string): Warehouse | null {
    const row = this.db.prepare('SELECT * FROM warehouses WHERE id = ?').get(id);
    return row ? mapWarehouse(row) : null;
  }

  public createWarehouse(input: {
    tenantId: string;
    vendorId: string;
    name: string;
    code: string;
    location: string;
  }): Warehouse {
    const id = generateId('wh');
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO warehouses (id, tenant_id, vendor_id, name, code, location, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(id, input.tenantId, input.vendorId, input.name, input.code, input.location, now);
    return this.findWarehouseById(id)!;
  }

  public listCategories(tenantId?: string): Category[] {
    const rows = tenantId
      ? this.db
          .prepare('SELECT * FROM categories WHERE tenant_id = ? ORDER BY name ASC')
          .all(tenantId)
      : this.db.prepare('SELECT * FROM categories ORDER BY name ASC').all();
    return rows.map(mapCategory);
  }

  public getCategoryTree(tenantId?: string): Category[] {
    const flat = this.listCategories(tenantId);
    const byId = new Map<string, Category>();
    for (const c of flat) {
      byId.set(c.id, { ...c, children: [] });
    }
    const roots: Category[] = [];
    for (const node of byId.values()) {
      if (node.parentId && byId.has(node.parentId)) {
        byId.get(node.parentId)!.children!.push(node);
      } else {
        roots.push(node);
      }
    }
    return roots;
  }

  public createCategory(input: {
    tenantId: string;
    name: string;
    slug: string;
    parentId?: string | null;
    description?: string | null;
  }): Category {
    const id = generateId('cat');
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO categories (id, tenant_id, name, slug, parent_id, description, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.tenantId,
        input.name,
        input.slug,
        input.parentId ?? null,
        input.description ?? null,
        now
      );
    const row = this.db.prepare('SELECT * FROM categories WHERE id = ?').get(id)!;
    return mapCategory(row);
  }
}

export const vendorRepository = new VendorRepository();
