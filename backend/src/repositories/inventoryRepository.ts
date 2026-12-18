import { getSqliteDb, SqliteDatabase } from '../db/sqliteDb';
import {
  InventoryLevel,
  InventoryState,
  MovementType,
  StockMovement,
} from '../types/domain';
import { generateId } from '../utils/id';

export function computeInventoryState(
  quantity: number,
  reservedQuantity: number,
  reorderPoint: number,
  currentState?: InventoryState
): InventoryState {
  if (currentState === 'DISCONTINUED') return 'DISCONTINUED';
  const available = quantity - reservedQuantity;
  if (quantity <= 0) return 'OUT_OF_STOCK';
  if (available <= 0 && reservedQuantity > 0) return 'RESERVED';
  if (available <= reorderPoint) return 'LOW_STOCK';
  return 'IN_STOCK';
}

function mapLevel(row: Record<string, unknown>): InventoryLevel {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    vendorId: String(row.vendor_id),
    skuId: String(row.sku_id),
    skuCode: row.sku_code ? String(row.sku_code) : undefined,
    productName: row.product_name ? String(row.product_name) : undefined,
    warehouseId: String(row.warehouse_id),
    warehouseName: row.warehouse_name ? String(row.warehouse_name) : undefined,
    warehouseCode: row.warehouse_code ? String(row.warehouse_code) : undefined,
    quantity: Number(row.quantity),
    reservedQuantity: Number(row.reserved_quantity),
    reorderPoint: Number(row.reorder_point),
    state: String(row.state) as InventoryState,
    expiryDate: row.expiry_date ? String(row.expiry_date) : null,
    updatedAt: String(row.updated_at),
  };
}

function mapMovement(row: Record<string, unknown>): StockMovement {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    vendorId: String(row.vendor_id),
    skuId: String(row.sku_id),
    warehouseId: String(row.warehouse_id),
    targetWarehouseId: row.target_warehouse_id ? String(row.target_warehouse_id) : null,
    type: String(row.type) as MovementType,
    quantity: Number(row.quantity),
    previousQty: Number(row.previous_qty),
    newQty: Number(row.new_qty),
    reason: String(row.reason || ''),
    referenceId: row.reference_id ? String(row.reference_id) : null,
    initiatedBy: String(row.initiated_by),
    createdAt: String(row.created_at),
  };
}

export class InventoryRepository {
  private get db(): SqliteDatabase {
    return getSqliteDb();
  }

  public getLevelsBySku(skuId: string): InventoryLevel[] {
    const rows = this.db
      .prepare(
        `SELECT il.*, s.sku_code, p.name AS product_name, w.name AS warehouse_name, w.code AS warehouse_code
         FROM inventory_levels il
         JOIN skus s ON s.id = il.sku_id
         JOIN products p ON p.id = s.product_id
         JOIN warehouses w ON w.id = il.warehouse_id
         WHERE il.sku_id = ?
         ORDER BY w.code ASC`
      )
      .all(skuId);
    return rows.map(mapLevel);
  }

  public listLevelsByVendor(
    vendorId?: string,
    filter: { warehouseId?: string; state?: InventoryState } = {}
  ): InventoryLevel[] {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (vendorId) {
      clauses.push('il.vendor_id = ?');
      params.push(vendorId);
    }
    if (filter.warehouseId) {
      clauses.push('il.warehouse_id = ?');
      params.push(filter.warehouseId);
    }
    if (filter.state) {
      clauses.push('il.state = ?');
      params.push(filter.state);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `SELECT il.*, s.sku_code, p.name AS product_name, w.name AS warehouse_name, w.code AS warehouse_code
         FROM inventory_levels il
         JOIN skus s ON s.id = il.sku_id
         JOIN products p ON p.id = s.product_id
         JOIN warehouses w ON w.id = il.warehouse_id
         ${where}
         ORDER BY il.updated_at DESC`
      )
      .all(...params);
    return rows.map(mapLevel);
  }

  public getLevel(skuId: string, warehouseId: string): InventoryLevel | null {
    const row = this.db
      .prepare(
        `SELECT il.*, s.sku_code, p.name AS product_name, w.name AS warehouse_name, w.code AS warehouse_code
         FROM inventory_levels il
         JOIN skus s ON s.id = il.sku_id
         JOIN products p ON p.id = s.product_id
         JOIN warehouses w ON w.id = il.warehouse_id
         WHERE il.sku_id = ? AND il.warehouse_id = ?`
      )
      .get(skuId, warehouseId);
    return row ? mapLevel(row) : null;
  }

  public upsertLevel(input: {
    tenantId: string;
    vendorId: string;
    skuId: string;
    warehouseId: string;
    quantity: number;
    reservedQuantity?: number;
    reorderPoint?: number;
    state?: InventoryState;
    expiryDate?: string | null;
  }): InventoryLevel {
    const existing = this.getLevel(input.skuId, input.warehouseId);
    const now = new Date().toISOString();
    const reserved = input.reservedQuantity ?? existing?.reservedQuantity ?? 0;
    const reorderPoint = input.reorderPoint ?? existing?.reorderPoint ?? 10;
    const expiryDate =
      input.expiryDate !== undefined ? input.expiryDate : (existing?.expiryDate ?? null);
    const state =
      input.state ??
      computeInventoryState(input.quantity, reserved, reorderPoint, existing?.state);

    if (existing) {
      this.db
        .prepare(
          `UPDATE inventory_levels
           SET quantity = ?, reserved_quantity = ?, reorder_point = ?, state = ?, expiry_date = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(input.quantity, reserved, reorderPoint, state, expiryDate, now, existing.id);
    } else {
      this.db
        .prepare(
          `INSERT INTO inventory_levels (id, tenant_id, vendor_id, sku_id, warehouse_id, quantity, reserved_quantity, reorder_point, state, expiry_date, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          generateId('inv'),
          input.tenantId,
          input.vendorId,
          input.skuId,
          input.warehouseId,
          input.quantity,
          reserved,
          reorderPoint,
          state,
          expiryDate,
          now
        );
    }

    return this.getLevel(input.skuId, input.warehouseId)!;
  }

  public recordMovement(input: {
    tenantId: string;
    vendorId: string;
    skuId: string;
    warehouseId: string;
    targetWarehouseId?: string | null;
    type: MovementType;
    quantity: number;
    previousQty: number;
    newQty: number;
    reason: string;
    referenceId?: string | null;
    initiatedBy: string;
  }): StockMovement {
    const id = generateId('mov');
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO stock_movements (id, tenant_id, vendor_id, sku_id, warehouse_id, target_warehouse_id, type, quantity, previous_qty, new_qty, reason, reference_id, initiated_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.tenantId,
        input.vendorId,
        input.skuId,
        input.warehouseId,
        input.targetWarehouseId ?? null,
        input.type,
        input.quantity,
        input.previousQty,
        input.newQty,
        input.reason,
        input.referenceId ?? null,
        input.initiatedBy,
        now
      );

    const row = this.db.prepare('SELECT * FROM stock_movements WHERE id = ?').get(id)!;
    return mapMovement(row);
  }

  public getMovementsBySku(
    skuId: string,
    options: { warehouseId?: string; type?: MovementType; limit?: number } = {}
  ): StockMovement[] {
    const clauses = ['sku_id = ?'];
    const params: unknown[] = [skuId];

    if (options.warehouseId) {
      clauses.push('warehouse_id = ?');
      params.push(options.warehouseId);
    }
    if (options.type) {
      clauses.push('type = ?');
      params.push(options.type);
    }

    const limit = Math.min(options.limit || 50, 200);
    params.push(limit);

    const rows = this.db
      .prepare(
        `SELECT * FROM stock_movements
         WHERE ${clauses.join(' AND ')}
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(...params);
    return rows.map(mapMovement);
  }

  public getAlerts(vendorId?: string): Array<InventoryLevel & { alertType: string }> {
    const thirtyDaysFromNow = new Date(
      Date.now() + 30 * 24 * 60 * 60 * 1000
    ).toISOString();
    const clauses = [
      "(il.state IN ('LOW_STOCK', 'OUT_OF_STOCK') OR (il.expiry_date IS NOT NULL AND il.expiry_date <= ? AND il.quantity > 0))",
    ];
    const params: unknown[] = [thirtyDaysFromNow];

    if (vendorId) {
      clauses.push('il.vendor_id = ?');
      params.push(vendorId);
    }

    const rows = this.db
      .prepare(
        `SELECT il.*, s.sku_code, p.name AS product_name, w.name AS warehouse_name, w.code AS warehouse_code
         FROM inventory_levels il
         JOIN skus s ON s.id = il.sku_id
         JOIN products p ON p.id = s.product_id
         JOIN warehouses w ON w.id = il.warehouse_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY il.quantity ASC`
      )
      .all(...params);
    return rows.map((r) => {
      const mapped = mapLevel(r);
      const alertType =
        mapped.state === 'OUT_OF_STOCK'
          ? 'OUT_OF_STOCK'
          : mapped.state === 'LOW_STOCK'
            ? 'LOW_STOCK'
            : 'EXPIRING_SOON';
      return { ...mapped, alertType };
    });
  }
}

export const inventoryRepository = new InventoryRepository();
