import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config();

const accessSecret =
  process.env.JWT_ACCESS_SECRET || 'dev-access-secret-change-in-production-32bytes';

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 4000),
  dbDriver: (process.env.DB_DRIVER || 'sqlite') as 'sqlite' | 'prisma',
  sqlitePath:
    process.env.SQLITE_PATH || path.resolve(process.cwd(), 'data', 'platform.sqlite'),
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgresql://postgres:postgres@localhost:5432/ecommerce_platform?schema=public',
  redisUrl: process.env.REDIS_URL || '',
  jwtAccessSecret: accessSecret,
  jwtSigningKeys: process.env.JWT_SIGNING_KEYS
    ? process.env.JWT_SIGNING_KEYS.split(',').map((s) => s.trim()).filter(Boolean)
    : [accessSecret],
  jwtRefreshSecret:
    process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret-change-in-production-32bytes',
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
  jwtRefreshExpiresDays: Number(process.env.JWT_REFRESH_EXPIRES_DAYS || 7),
  encryptionKey:
    process.env.AES_ENCRYPTION_KEY || 'dev-aes-256-encryption-key-change-in-prod',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
};
