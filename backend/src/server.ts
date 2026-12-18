import http from 'node:http';
import { createApp } from './app';
import { env } from './config/env';
import { getSqliteDb } from './db/sqliteDb';
import { realTimeGateway } from './infrastructure/websocket';
import { seedIfEmpty } from './seed/seedData';

async function bootstrap() {
  getSqliteDb();
  await seedIfEmpty();

  const app = createApp();
  const server = http.createServer(app);
  realTimeGateway.attach(server);

  server.listen(env.port, () => {
    console.log(
      `[API] Multi-Vendor E-Commerce & Inventory Platform listening on http://localhost:${env.port} (WebSocket /ws active)`
    );
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
