import { PrismaClient } from '@prisma/client';

let prisma: PrismaClient | null = null;

/**
 * Singleton Prisma client for PostgreSQL 15 production deployments.
 * Also supports setting PostgreSQL session variables for Row-Level Security (RLS).
 */
export function getPrismaClient(): PrismaClient {
  if (!prisma) {
    prisma = new PrismaClient({
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    });
  }
  return prisma;
}

export async function withTenantContext<T>(
  tenantId: string,
  role: string,
  fn: (client: PrismaClient) => Promise<T>
): Promise<T> {
  const client = getPrismaClient();
  await client.$executeRawUnsafe(
    `SELECT set_config('app.current_tenant_id', $1, true), set_config('app.current_role', $2, true)`,
    tenantId,
    role
  );
  return fn(client);
}
