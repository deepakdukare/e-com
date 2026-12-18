import { getSqliteDb } from '../db/sqliteDb';
import { generateId } from '../utils/id';

export interface ArchivalSummary {
  executedAt: string;
  archivedProducts: number;
  archivedOrders: number;
  archivedOrderItems: number;
  archivedAuditLogs: number;
}

/**
 * Enforces Section 3.2 Database Archive Policies:
 * - vendors: Never
 * - products: After 2 years inactive (ARCHIVED or soft-deleted)
 * - inventory_levels: None
 * - orders + order_items: After 3 years completed (DELIVERED/CANCELLED/RETURNED)
 * - audit_logs: After 7 years
 */
export class DataArchivalService {
  public runRetentionSweep(referenceDate = new Date()): ArchivalSummary {
    const db = getSqliteDb();
    const nowIso = referenceDate.toISOString();
    const daysAgoIso = (days: number) =>
      new Date(referenceDate.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

    const productCutoff = daysAgoIso(365 * 2);
    const orderCutoff = daysAgoIso(365 * 3);
    const auditCutoff = daysAgoIso(365 * 7);

    const insertArchive = db.prepare(
      `INSERT INTO archived_records (id, source_table, source_id, tenant_id, payload, archived_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    );

    // 1. Products inactive > 2 years (skip products still referenced by active order_items)
    const inactiveProducts = db
      .prepare(
        `SELECT p.* FROM products p
         WHERE (p.status = 'ARCHIVED' OR p.deleted_at IS NOT NULL)
           AND p.updated_at < ?
           AND NOT EXISTS (
             SELECT 1 FROM skus s
             JOIN order_items oi ON oi.sku_id = s.id
             WHERE s.product_id = p.id
           )`
      )
      .all(productCutoff);

    for (const row of inactiveProducts) {
      insertArchive.run(
        generateId('arc'),
        'products',
        String(row.id),
        String(row.tenant_id),
        JSON.stringify(row),
        nowIso
      );
      db.prepare('DELETE FROM products WHERE id = ?').run(String(row.id));
    }

    // 2. Completed orders & order_items > 3 years
    const oldOrders = db
      .prepare(
        `SELECT * FROM orders
         WHERE status IN ('DELIVERED', 'CANCELLED', 'RETURNED')
           AND updated_at < ?`
      )
      .all(orderCutoff);

    let archivedOrderItems = 0;
    for (const ord of oldOrders) {
      const orderId = String(ord.id);
      const tenantId = String(ord.tenant_id);
      const items = db
        .prepare('SELECT * FROM order_items WHERE order_id = ?')
        .all(orderId);

      for (const item of items) {
        insertArchive.run(
          generateId('arc'),
          'order_items',
          String(item.id),
          tenantId,
          JSON.stringify(item),
          nowIso
        );
        archivedOrderItems += 1;
      }

      insertArchive.run(
        generateId('arc'),
        'orders',
        orderId,
        tenantId,
        JSON.stringify(ord),
        nowIso
      );
      db.prepare('DELETE FROM orders WHERE id = ?').run(orderId);
    }

    // 3. Audit logs > 7 years
    const oldAudits = db
      .prepare('SELECT * FROM audit_logs WHERE created_at < ?')
      .all(auditCutoff);

    for (const log of oldAudits) {
      insertArchive.run(
        generateId('arc'),
        'audit_logs',
        String(log.id),
        String(log.tenant_id),
        JSON.stringify(log),
        nowIso
      );
      db.prepare('DELETE FROM audit_logs WHERE id = ?').run(String(log.id));
    }

    return {
      executedAt: nowIso,
      archivedProducts: inactiveProducts.length,
      archivedOrders: oldOrders.length,
      archivedOrderItems,
      archivedAuditLogs: oldAudits.length,
    };
  }
}

export const dataArchivalService = new DataArchivalService();
