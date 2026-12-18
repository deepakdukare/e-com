import { getSqliteDb, SqliteDatabase } from '../db/sqliteDb';
import { AuditLog } from '../types/domain';
import { generateId } from '../utils/id';

function mapAuditLog(row: Record<string, unknown>): AuditLog {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    vendorId: row.vendor_id ? String(row.vendor_id) : null,
    userId: row.user_id ? String(row.user_id) : null,
    userEmail: row.user_email ? String(row.user_email) : null,
    entityType: String(row.entity_type),
    entityId: String(row.entity_id),
    action: String(row.action),
    changes: JSON.parse(String(row.changes || '{}')) as Record<string, unknown>,
    ipAddress: row.ip_address ? String(row.ip_address) : null,
    requestId: row.request_id ? String(row.request_id) : null,
    createdAt: String(row.created_at),
  };
}

export class AuditLogRepository {
  private get db(): SqliteDatabase {
    return getSqliteDb();
  }

  public create(input: {
    tenantId: string;
    vendorId?: string | null;
    userId?: string | null;
    userEmail?: string | null;
    entityType: string;
    entityId: string;
    action: string;
    changes?: Record<string, unknown>;
    ipAddress?: string | null;
    requestId?: string | null;
  }): AuditLog {
    const id = generateId('aud');
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO audit_logs (id, tenant_id, vendor_id, user_id, user_email, entity_type, entity_id, action, changes, ip_address, request_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.tenantId,
        input.vendorId ?? null,
        input.userId ?? null,
        input.userEmail ?? null,
        input.entityType,
        input.entityId,
        input.action,
        JSON.stringify(input.changes || {}),
        input.ipAddress ?? null,
        input.requestId ?? null,
        now
      );

    const row = this.db.prepare('SELECT * FROM audit_logs WHERE id = ?').get(id)!;
    return mapAuditLog(row);
  }

  public list(filter: {
    vendorId?: string;
    entityType?: string;
    limit?: number;
  }): AuditLog[] {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filter.vendorId) {
      clauses.push('vendor_id = ?');
      params.push(filter.vendorId);
    }
    if (filter.entityType) {
      clauses.push('entity_type = ?');
      params.push(filter.entityType);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(filter.limit || 50, 200);
    params.push(limit);

    const rows = this.db
      .prepare(`SELECT * FROM audit_logs ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params);
    return rows.map(mapAuditLog);
  }
}

export const auditLogRepository = new AuditLogRepository();
