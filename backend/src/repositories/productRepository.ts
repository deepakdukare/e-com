import { getSqliteDb, SqliteDatabase } from '../db/sqliteDb';
import {
  CursorPaginatedResult,
  PriceHistory,
  Product,
  ProductStatus,
  SKU,
} from '../types/domain';
import { decodeCursor, encodeCursor } from '../utils/cursor';
import { generateId } from '../utils/id';

function mapSku(row: Record<string, unknown>): SKU {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    vendorId: String(row.vendor_id),
    productId: String(row.product_id),
    skuCode: String(row.sku_code),
    variantAttributes: JSON.parse(
      String(row.variant_attributes || '{}')
    ) as Record<string, string>,
    price: Number(row.price),
    costPrice: Number(row.cost_price),
    isActive: Boolean(row.is_active),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapProduct(
  row: Record<string, unknown>,
  skus: SKU[] = [],
  categoryIds: string[] = []
): Product {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    vendorId: String(row.vendor_id),
    name: String(row.name),
    description: String(row.description || ''),
    basePrice: Number(row.base_price),
    sku: String(row.sku),
    status: String(row.status) as ProductStatus,
    attributes: JSON.parse(String(row.attributes || '{}')) as Record<string, unknown>,
    version: Number(row.version),
    categoryIds,
    skus,
    deletedAt: row.deleted_at ? String(row.deleted_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class ProductRepository {
  private get db(): SqliteDatabase {
    return getSqliteDb();
  }

  private hydrateProducts(rows: Record<string, unknown>[]): Product[] {
    if (rows.length === 0) return [];
    const productIds = rows.map((r) => String(r.id));
    const placeholders = productIds.map(() => '?').join(',');

    const skuRows = this.db
      .prepare(`SELECT * FROM skus WHERE product_id IN (${placeholders}) ORDER BY created_at ASC`)
      .all(...productIds);
    const catRows = this.db
      .prepare(`SELECT * FROM product_categories WHERE product_id IN (${placeholders})`)
      .all(...productIds);

    const skusByProduct = new Map<string, SKU[]>();
    for (const s of skuRows) {
      const mapped = mapSku(s);
      const list = skusByProduct.get(mapped.productId) || [];
      list.push(mapped);
      skusByProduct.set(mapped.productId, list);
    }

    const catsByProduct = new Map<string, string[]>();
    for (const c of catRows) {
      const pid = String(c.product_id);
      const list = catsByProduct.get(pid) || [];
      list.push(String(c.category_id));
      catsByProduct.set(pid, list);
    }

    return rows.map((row) => {
      const id = String(row.id);
      return mapProduct(row, skusByProduct.get(id) || [], catsByProduct.get(id) || []);
    });
  }

  public listByVendorCursor(
    vendorId: string,
    options: { limit?: number; cursor?: string; status?: ProductStatus }
  ): CursorPaginatedResult<Product> {
    const limit = Math.min(Math.max(options.limit || 20, 1), 100);
    const clauses = ['vendor_id = ?', 'deleted_at IS NULL'];
    const params: unknown[] = [vendorId];

    if (options.status) {
      clauses.push('status = ?');
      params.push(options.status);
    }

    if (options.cursor) {
      const decoded = decodeCursor(options.cursor);
      if (decoded) {
        clauses.push('(created_at < ? OR (created_at = ? AND id < ?))');
        params.push(decoded.createdAt, decoded.createdAt, decoded.id);
      }
    }

    params.push(limit + 1);
    const rows = this.db
      .prepare(
        `SELECT * FROM products
         WHERE ${clauses.join(' AND ')}
         ORDER BY created_at DESC, id DESC
         LIMIT ?`
      )
      .all(...params);

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const data = this.hydrateProducts(sliced);
    const last = data[data.length - 1];
    const nextCursor =
      hasMore && last ? encodeCursor({ id: last.id, createdAt: last.createdAt }) : null;

    return { data, hasMore, nextCursor };
  }

  public search(
    vendorId: string,
    query: string,
    options: { limit?: number; status?: ProductStatus } = {}
  ): Product[] {
    const limit = Math.min(Math.max(options.limit || 25, 1), 100);
    const trimmed = query.trim();
    const tokens = trimmed
      .split(/\s+/)
      .map((t) => t.replace(/[^a-zA-Z0-9_-]/g, ''))
      .filter(Boolean);
    const ftsQuery = tokens.map((t) => `"${t}"*`).join(' ');
    const likePattern = `%${trimmed.toLowerCase()}%`;

    const clauses = ['p.vendor_id = ?', 'p.deleted_at IS NULL'];
    const params: unknown[] = [vendorId];

    if (ftsQuery) {
      clauses.push(
        `(p.id IN (SELECT product_id FROM products_fts WHERE products_fts MATCH ?) OR lower(p.sku) LIKE ? OR EXISTS (SELECT 1 FROM skus s WHERE s.product_id = p.id AND lower(s.sku_code) LIKE ?))`
      );
      params.push(ftsQuery, likePattern, likePattern);
    } else {
      clauses.push(
        `(lower(p.name) LIKE ? OR lower(p.description) LIKE ? OR lower(p.sku) LIKE ?)`
      );
      params.push(likePattern, likePattern, likePattern);
    }

    if (options.status) {
      clauses.push('p.status = ?');
      params.push(options.status);
    }
    params.push(limit);

    const rows = this.db
      .prepare(
        `SELECT p.* FROM products p
         WHERE ${clauses.join(' AND ')}
         ORDER BY p.created_at DESC
         LIMIT ?`
      )
      .all(...params);

    return this.hydrateProducts(rows);
  }

  public findById(vendorId: string, productId: string): Product | null {
    const row = this.db
      .prepare(
        'SELECT * FROM products WHERE id = ? AND vendor_id = ? AND deleted_at IS NULL'
      )
      .get(productId, vendorId);
    if (!row) return null;
    return this.hydrateProducts([row])[0];
  }

  public findBySku(vendorId: string, sku: string): Product | null {
    const row = this.db
      .prepare(
        'SELECT * FROM products WHERE vendor_id = ? AND sku = ? AND deleted_at IS NULL'
      )
      .get(vendorId, sku);
    if (!row) return null;
    return this.hydrateProducts([row])[0];
  }

  public create(input: {
    tenantId: string;
    vendorId: string;
    name: string;
    description?: string;
    basePrice: number;
    sku: string;
    status?: ProductStatus;
    attributes?: Record<string, unknown>;
    categoryIds?: string[];
    costPrice?: number;
    variantAttributes?: Record<string, string>;
  }): Product {
    const id = generateId('prod');
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO products (id, tenant_id, vendor_id, name, description, base_price, sku, status, attributes, version, deleted_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)`
      )
      .run(
        id,
        input.tenantId,
        input.vendorId,
        input.name,
        input.description || '',
        input.basePrice,
        input.sku,
        input.status || 'DRAFT',
        JSON.stringify(input.attributes || {}),
        now,
        now
      );

    if (input.categoryIds && input.categoryIds.length > 0) {
      const stmt = this.db.prepare(
        'INSERT OR IGNORE INTO product_categories (product_id, category_id) VALUES (?, ?)'
      );
      for (const catId of input.categoryIds) {
        stmt.run(id, catId);
      }
    }

    // Create default primary SKU for inventory tracking
    const skuId = generateId('sku');
    this.db
      .prepare(
        `INSERT INTO skus (id, tenant_id, vendor_id, product_id, sku_code, variant_attributes, price, cost_price, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        skuId,
        input.tenantId,
        input.vendorId,
        id,
        input.sku,
        JSON.stringify(input.variantAttributes || { variant: 'Standard' }),
        input.basePrice,
        input.costPrice ?? Number((input.basePrice * 0.55).toFixed(2)),
        now,
        now
      );

    return this.findById(input.vendorId, id)!;
  }

  public update(
    vendorId: string,
    productId: string,
    input: {
      name?: string;
      description?: string;
      basePrice?: number;
      status?: ProductStatus;
      attributes?: Record<string, unknown>;
      categoryIds?: string[];
    }
  ): Product | null {
    const existing = this.findById(vendorId, productId);
    if (!existing) return null;

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE products
         SET name = ?, description = ?, base_price = ?, status = ?, attributes = ?, version = version + 1, updated_at = ?
         WHERE id = ? AND vendor_id = ?`
      )
      .run(
        input.name ?? existing.name,
        input.description ?? existing.description,
        input.basePrice ?? existing.basePrice,
        input.status ?? existing.status,
        JSON.stringify(input.attributes ?? existing.attributes),
        now,
        productId,
        vendorId
      );

    if (input.categoryIds) {
      this.db.prepare('DELETE FROM product_categories WHERE product_id = ?').run(productId);
      const stmt = this.db.prepare(
        'INSERT OR IGNORE INTO product_categories (product_id, category_id) VALUES (?, ?)'
      );
      for (const catId of input.categoryIds) {
        stmt.run(productId, catId);
      }
    }

    return this.findById(vendorId, productId);
  }

  public softDelete(vendorId: string, productId: string): boolean {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE products SET deleted_at = ?, status = 'ARCHIVED', updated_at = ?
         WHERE id = ? AND vendor_id = ? AND deleted_at IS NULL`
      )
      .run(now, now, productId, vendorId);
    return res.changes > 0;
  }

  public findSkuById(skuId: string): SKU | null {
    const row = this.db.prepare('SELECT * FROM skus WHERE id = ?').get(skuId);
    return row ? mapSku(row) : null;
  }

  public findSkuByCode(vendorId: string, skuCode: string): SKU | null {
    const row = this.db
      .prepare('SELECT * FROM skus WHERE vendor_id = ? AND sku_code = ?')
      .get(vendorId, skuCode);
    return row ? mapSku(row) : null;
  }

  public addSku(input: {
    tenantId: string;
    vendorId: string;
    productId: string;
    skuCode: string;
    variantAttributes: Record<string, string>;
    price: number;
    costPrice?: number;
  }): SKU {
    const id = generateId('sku');
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO skus (id, tenant_id, vendor_id, product_id, sku_code, variant_attributes, price, cost_price, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        id,
        input.tenantId,
        input.vendorId,
        input.productId,
        input.skuCode,
        JSON.stringify(input.variantAttributes || {}),
        input.price,
        input.costPrice ?? Number((input.price * 0.55).toFixed(2)),
        now,
        now
      );
    return this.findSkuById(id)!;
  }

  public updateSkuPrice(
    skuId: string,
    newPrice: number,
    changedBy: string,
    reason?: string
  ): SKU | null {
    const existing = this.findSkuById(skuId);
    if (!existing) return null;

    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE skus SET price = ?, updated_at = ? WHERE id = ?')
      .run(newPrice, now, skuId);

    this.db
      .prepare(
        `INSERT INTO price_history (id, tenant_id, sku_id, old_price, new_price, changed_by, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        generateId('ph'),
        existing.tenantId,
        skuId,
        existing.price,
        newPrice,
        changedBy,
        reason || 'Price update',
        now
      );

    return this.findSkuById(skuId);
  }

  public getPriceHistory(skuId: string): PriceHistory[] {
    const rows = this.db
      .prepare('SELECT * FROM price_history WHERE sku_id = ? ORDER BY created_at DESC')
      .all(skuId);
    return rows.map((r) => ({
      id: String(r.id),
      tenantId: String(r.tenant_id),
      skuId: String(r.sku_id),
      oldPrice: Number(r.old_price),
      newPrice: Number(r.new_price),
      changedBy: String(r.changed_by),
      reason: r.reason ? String(r.reason) : null,
      createdAt: String(r.created_at),
    }));
  }
}

export const productRepository = new ProductRepository();
