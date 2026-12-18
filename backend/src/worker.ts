import { getSqliteDb } from './db/sqliteDb';
import { eventBus } from './events/eventBus';
import { inventoryRepository } from './repositories/inventoryRepository';
import { seedIfEmpty } from './seed/seedData';
import { registerEventSubscribers } from './services/eventSubscribers';

/**
 * Dedicated Async Worker Process (Section 10.3: Worker Pods).
 * Runs asynchronous domain event handlers and periodic stock/expiry alert sweeps.
 */
async function startWorker() {
  getSqliteDb();
  await seedIfEmpty();
  registerEventSubscribers();

  console.log('[Worker] Async event & inventory monitor worker started');

  const sweepAlerts = () => {
    const alerts = inventoryRepository.getAlerts();
    if (alerts.length > 0) {
      console.log(
        `[Worker] Inventory sweep: ${alerts.length} active low-stock/expiry alert(s)`
      );
    }
  };

  sweepAlerts();
  const interval = setInterval(sweepAlerts, 60_000);

  eventBus.subscribe('order.created', (evt) => {
    console.log(`[Worker] Processed order.created event ${evt.id}`);
  });

  process.on('SIGTERM', () => {
    clearInterval(interval);
    process.exit(0);
  });
}

startWorker().catch((err) => {
  console.error('[Worker] Fatal error:', err);
  process.exit(1);
});
