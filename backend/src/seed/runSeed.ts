import { getSqliteDb, closeSqliteDb } from '../db/sqliteDb';
import { seedIfEmpty } from './seedData';

async function main() {
  getSqliteDb();
  await seedIfEmpty();
  console.log('Database seeded successfully.');
  closeSqliteDb();
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
