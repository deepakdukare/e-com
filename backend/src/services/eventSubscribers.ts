import { eventBus } from '../events/eventBus';
import { cache } from '../infrastructure/cache';

let initialized = false;

/**
 * Registers asynchronous domain event handlers for cache invalidation and monitoring.
 */
export function registerEventSubscribers(): void {
  if (initialized) return;
  initialized = true;

  eventBus.subscribe('*', async (evt) => {
    if (evt.name.startsWith('order.') || evt.name.startsWith('inventory.')) {
      await cache.delByPrefix('analytics:');
    }
    if (evt.name.startsWith('product.') && evt.vendorId) {
      await cache.delByPrefix(`products:${evt.vendorId}:`);
    }
  });
}
