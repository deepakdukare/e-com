import { createApp } from './app';
import { env } from './config/env';
import { getSqliteDb } from './db/sqliteDb';
import { seedIfEmpty } from './seed/seedData';

async function bootstrap() {
  getSqliteDb();
  await seedIfEmpty();

  const app = createApp();
  app.listen(env.port, () => {
    console.log(
      `[API] Multi-Vendor E-Commerce & Inventory Platform listening on http://localhost:${env.port}`
    );
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
