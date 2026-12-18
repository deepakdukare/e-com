import { getSqliteDb, SqliteDatabase } from '../db/sqliteDb';
import { RefreshTokenRecord, User, UserRole } from '../types/domain';
import { generateId } from '../utils/id';

function mapUser(row: Record<string, unknown>): User {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    vendorId: row.vendor_id ? String(row.vendor_id) : null,
    email: String(row.email),
    passwordHash: String(row.password_hash),
    name: String(row.name),
    role: String(row.role) as UserRole,
    assignedWarehouseIds: JSON.parse(
      String(row.assigned_warehouse_ids || '[]')
    ) as string[],
    isActive: Boolean(row.is_active),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapRefreshToken(row: Record<string, unknown>): RefreshTokenRecord {
  return {
    id: String(row.id),
    tokenHash: String(row.token_hash),
    userId: String(row.user_id),
    familyId: String(row.family_id),
    expiresAt: String(row.expires_at),
    revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    createdAt: String(row.created_at),
  };
}

export class UserRepository {
  private get db(): SqliteDatabase {
    return getSqliteDb();
  }

  public findByEmail(email: string): User | null {
    const row = this.db
      .prepare('SELECT * FROM users WHERE lower(email) = lower(?)')
      .get(email);
    return row ? mapUser(row) : null;
  }

  public findById(id: string): User | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    return row ? mapUser(row) : null;
  }

  public updateName(id: string, name: string): User | null {
    this.db
      .prepare('UPDATE users SET name = ?, updated_at = ? WHERE id = ?')
      .run(name, new Date().toISOString(), id);
    return this.findById(id);
  }

  public create(input: {
    tenantId: string;
    vendorId: string | null;
    email: string;
    passwordHash: string;
    name: string;
    role: UserRole;
    assignedWarehouseIds?: string[];
  }): User {
    const id = generateId('usr');
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO users (id, tenant_id, vendor_id, email, password_hash, name, role, assigned_warehouse_ids, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        id,
        input.tenantId,
        input.vendorId,
        input.email.toLowerCase(),
        input.passwordHash,
        input.name,
        input.role,
        JSON.stringify(input.assignedWarehouseIds || []),
        now,
        now
      );
    return this.findById(id)!;
  }

  public saveRefreshToken(input: {
    tokenHash: string;
    userId: string;
    familyId: string;
    expiresAt: string;
  }): RefreshTokenRecord {
    const id = generateId('rt');
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO refresh_tokens (id, token_hash, user_id, family_id, expires_at, revoked_at, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?)`
      )
      .run(id, input.tokenHash, input.userId, input.familyId, input.expiresAt, now);

    const row = this.db.prepare('SELECT * FROM refresh_tokens WHERE id = ?').get(id)!;
    return mapRefreshToken(row);
  }

  public findRefreshTokenByHash(tokenHash: string): RefreshTokenRecord | null {
    const row = this.db
      .prepare('SELECT * FROM refresh_tokens WHERE token_hash = ?')
      .get(tokenHash);
    return row ? mapRefreshToken(row) : null;
  }

  public revokeRefreshToken(id: string): void {
    this.db
      .prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?')
      .run(new Date().toISOString(), id);
  }

  public revokeTokenFamily(familyId: string): void {
    this.db
      .prepare(
        'UPDATE refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL'
      )
      .run(new Date().toISOString(), familyId);
  }
}

export const userRepository = new UserRepository();
