import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { getPermissionsForRole } from '../config/permissions';
import {
  ConflictError,
  UnauthorizedError,
  ValidationError,
} from '../errors/AppError';
import { auditLogRepository } from '../repositories/auditLogRepository';
import { userRepository } from '../repositories/userRepository';
import { vendorRepository } from '../repositories/vendorRepository';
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
    return jwt.sign(payload, env.jwtAccessSecret, {
      algorithm: 'HS256',
      expiresIn: env.jwtAccessExpiresIn as jwt.SignOptions['expiresIn'],
    });
  }

  private issueRefreshToken(userId: string, existingFamilyId?: string): string {
    const rawToken = crypto.randomBytes(48).toString('hex');
    const tokenHash = hashToken(rawToken);
    const familyId = existingFamilyId || generateId('fam');
    const expiresAt = new Date(
      Date.now() + env.jwtRefreshExpiresDays * 24 * 60 * 60 * 1000
    ).toISOString();

    userRepository.saveRefreshToken({
      tokenHash,
      userId,
      familyId,
      expiresAt,
    });

    return rawToken;
  }

  public async login(email: string, password: string, ipAddress?: string) {
    const user = userRepository.findByEmail(email);
    if (!user || !user.isActive) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const accessToken = this.signAccessToken(user);
    const refreshToken = this.issueRefreshToken(user.id);

    auditLogRepository.create({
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
    const existing = userRepository.findByEmail(input.email);
    if (existing) {
      throw new ConflictError('An account with this email already exists');
    }

    const role: UserRole = input.role || 'CUSTOMER';
    let tenantId = 'tenant_platform';
    let vendorId: string | null = null;

    if (input.vendorId) {
      const vendor = vendorRepository.findById(input.vendorId);
      if (!vendor) {
        throw new ValidationError('Specified vendorId does not exist');
      }
      tenantId = vendor.tenantId;
      vendorId = vendor.id;
    }

    const passwordHash = await bcrypt.hash(input.password, 10);
    const user = userRepository.create({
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
    const record = userRepository.findRefreshTokenByHash(tokenHash);
    if (!record) {
      throw new UnauthorizedError('Invalid refresh token');
    }

    // Refresh token reuse detection
    if (record.revokedAt) {
      userRepository.revokeTokenFamily(record.familyId);
      throw new UnauthorizedError('Refresh token reuse detected; session revoked');
    }

    if (new Date(record.expiresAt).getTime() < Date.now()) {
      userRepository.revokeRefreshToken(record.id);
      throw new UnauthorizedError('Refresh token expired');
    }

    const user = userRepository.findById(record.userId);
    if (!user || !user.isActive) {
      throw new UnauthorizedError('User account inactive');
    }

    // Rotate refresh token
    userRepository.revokeRefreshToken(record.id);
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
    const record = userRepository.findRefreshTokenByHash(hashToken(rawRefreshToken));
    if (record && !record.revokedAt) {
      userRepository.revokeRefreshToken(record.id);
    }
  }
}

export const authService = new AuthService();
