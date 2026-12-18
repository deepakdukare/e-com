import { eventBus } from '../events/eventBus';
import { cache } from '../infrastructure/cache';
import { metrics } from '../infrastructure/metrics';

let initialized = false;

/**
 * Registers asynchronous domain event handlers for cache invalidation and metrics.
 */
export function registerEventSubscribers(): void {
  if (initialized) return;
  initialized = true;

  eventBus.subscribe('*', async (evt) => {
    metrics.incCounter(`domain_events_total`);
    if (evt.name === 'order.created') {
      metrics.incCounter('orders_created_total');
    }
    if (evt.name === 'inventory.low_stock') {
      metrics.incCounter('inventory_low_stock_alerts_total');
    }
    if (evt.name.startsWith('order.') || evt.name.startsWith('inventory.')) {
      await cache.delByPrefix('analytics:');
    }
    if (evt.name.startsWith('product.') && evt.vendorId) {
      await cache.delByPrefix(`products:${evt.vendorId}:`);
    }
  });
}
