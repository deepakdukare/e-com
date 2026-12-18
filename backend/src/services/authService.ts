import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { env } from '../config/env';
import { getPermissionsForRole } from '../config/permissions';
import {
  ConflictError,
  UnauthorizedError,
  ValidationError,
} from '../errors/AppError';
import {
  AuditLogRepository,
  auditLogRepository,
} from '../repositories/auditLogRepository';
import { UserRepository, userRepository } from '../repositories/userRepository';
import { VendorRepository, vendorRepository } from '../repositories/vendorRepository';
import { jwtKeyRing } from '../security/jwtKeyRing';
import { AuthPayload, User, UserRole } from '../types/domain';
import { generateId } from '../utils/id';

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function sanitizeUser(user: User) {
  return {
    id: user.id,
    tenantId: user.tenantId,
    vendorId: user.vendorId,
    email: user.email,
    name: user.name,
    role: user.role,
    assignedWarehouseIds: user.assignedWarehouseIds,
    permissions: getPermissionsForRole(user.role),
  };
}

export class AuthService {
  constructor(
    private readonly users: UserRepository = userRepository,
    private readonly vendors: VendorRepository = vendorRepository,
    private readonly audits: AuditLogRepository = auditLogRepository
  ) {}

  private signAccessToken(user: User): string {
    const payload: AuthPayload = {
      sub: user.id,
      email: user.email,
      name: user.name,
      tenant_id: user.tenantId,
      vendor_id: user.vendorId,
      roles: [user.role],
      permissions: getPermissionsForRole(user.role),
      assignedWarehouseIds: user.assignedWarehouseIds,
    };
    return jwtKeyRing.sign(payload);
  }

  private issueRefreshToken(userId: string, existingFamilyId?: string): string {
    const rawToken = crypto.randomBytes(48).toString('hex');
    const tokenHash = hashToken(rawToken);
    const familyId = existingFamilyId || generateId('fam');
    const expiresAt = new Date(
      Date.now() + env.jwtRefreshExpiresDays * 24 * 60 * 60 * 1000
    ).toISOString();

    this.users.saveRefreshToken({
      tokenHash,
      userId,
      familyId,
      expiresAt,
    });

    return rawToken;
  }

  public async login(email: string, password: string, ipAddress?: string) {
    const user = this.users.findByEmail(email);
    if (!user || !user.isActive) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const accessToken = this.signAccessToken(user);
    const refreshToken = this.issueRefreshToken(user.id);

    this.audits.create({
      tenantId: user.tenantId,
      vendorId: user.vendorId,
      userId: user.id,
      userEmail: user.email,
      entityType: 'User',
      entityId: user.id,
      action: 'AUTH_LOGIN',
      ipAddress,
    });

    return {
      accessToken,
      refreshToken,
      user: sanitizeUser(user),
    };
  }

  public async register(input: {
    email: string;
    password: string;
    name: string;
    role?: UserRole;
    vendorId?: string | null;
  }) {
    const existing = this.users.findByEmail(input.email);
    if (existing) {
      throw new ConflictError('An account with this email already exists');
    }

    const role: UserRole = input.role || 'CUSTOMER';
    let tenantId = 'tenant_platform';
    let vendorId: string | null = null;

    if (input.vendorId) {
      const vendor = this.vendors.findById(input.vendorId);
      if (!vendor) {
        throw new ValidationError('Specified vendorId does not exist');
      }
      tenantId = vendor.tenantId;
      vendorId = vendor.id;
    }

    const passwordHash = await bcrypt.hash(input.password, 10);
    const user = this.users.create({
      tenantId,
      vendorId,
      email: input.email,
      passwordHash,
      name: input.name,
      role,
    });

    const accessToken = this.signAccessToken(user);
    const refreshToken = this.issueRefreshToken(user.id);

    return {
      accessToken,
      refreshToken,
      user: sanitizeUser(user),
    };
  }

  public refresh(rawRefreshToken: string) {
    if (!rawRefreshToken) {
      throw new UnauthorizedError('Missing refresh token');
    }

    const tokenHash = hashToken(rawRefreshToken);
    const record = this.users.findRefreshTokenByHash(tokenHash);
    if (!record) {
      throw new UnauthorizedError('Invalid refresh token');
    }

    if (record.revokedAt) {
      this.users.revokeTokenFamily(record.familyId);
      throw new UnauthorizedError('Refresh token reuse detected; session revoked');
    }

    if (new Date(record.expiresAt).getTime() < Date.now()) {
      this.users.revokeRefreshToken(record.id);
      throw new UnauthorizedError('Refresh token expired');
    }

    const user = this.users.findById(record.userId);
    if (!user || !user.isActive) {
      throw new UnauthorizedError('User account inactive');
    }

    this.users.revokeRefreshToken(record.id);
    const accessToken = this.signAccessToken(user);
    const newRefreshToken = this.issueRefreshToken(user.id, record.familyId);

    return {
      accessToken,
      refreshToken: newRefreshToken,
      user: sanitizeUser(user),
    };
  }

  public logout(rawRefreshToken?: string) {
    if (!rawRefreshToken) return;
    const record = this.users.findRefreshTokenByHash(hashToken(rawRefreshToken));
    if (record && !record.revokedAt) {
      this.users.revokeRefreshToken(record.id);
    }
  }

  public rotateSigningKey(actorEmail: string) {
    const newSecret = crypto.randomBytes(32).toString('hex');
    const key = jwtKeyRing.rotateKey(newSecret);
    this.audits.create({
      tenantId: 'tenant_platform',
      userEmail: actorEmail,
      entityType: 'Security',
      entityId: key.kid,
      action: 'JWT_KEY_ROTATED',
      changes: { activeKid: key.kid, ringSize: jwtKeyRing.listKeyIds().length },
    });
    return { activeKid: key.kid, keyIds: jwtKeyRing.listKeyIds() };
  }
}

export const authService = new AuthService();
