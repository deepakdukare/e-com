import { EventEmitter } from 'node:events';

export type DomainEventName =
  | 'order.created'
  | 'order.confirmed'
  | 'order.processing'
  | 'order.ready_to_ship'
  | 'order.shipped'
  | 'order.delivered'
  | 'order.cancelled'
  | 'order.failed'
  | 'order.returned'
  | 'inventory.adjusted'
  | 'inventory.reserved'
  | 'inventory.low_stock'
  | 'product.created'
  | 'product.updated'
  | 'product.deleted';

export interface DomainEvent<T = Record<string, unknown>> {
  id: string;
  name: DomainEventName;
  tenantId: string;
  vendorId?: string;
  payload: T;
  occurredAt: string;
}

/**
 * In-process event bus implementing the event-driven domain architecture.
 * Can be backed by RabbitMQ / AWS SQS in distributed deployments.
 */
class DomainEventBus {
  private emitter = new EventEmitter();
  private history: DomainEvent[] = [];

  constructor() {
    this.emitter.setMaxListeners(50);
  }

  public emit<T extends Record<string, unknown>>(
    name: DomainEventName,
    tenantId: string,
    payload: T,
    vendorId?: string
  ): DomainEvent<T> {
    const event: DomainEvent<T> = {
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      name,
      tenantId,
      vendorId,
      payload,
      occurredAt: new Date().toISOString(),
    };

    this.history.unshift(event);
    if (this.history.length > 500) {
      this.history.pop();
    }

    // Deliver asynchronously like a message queue consumer
    queueMicrotask(() => {
      this.emitter.emit(name, event);
      this.emitter.emit('*', event);
    });

    return event;
  }

  public subscribe(
    eventName: DomainEventName | '*',
    handler: (event: DomainEvent) => void | Promise<void>
  ): () => void {
    const wrapped = (evt: DomainEvent) => {
      Promise.resolve(handler(evt)).catch((err) => {
        console.error(`[EventBus] Handler failed for ${evt.name}:`, err);
      });
    };
    this.emitter.on(eventName, wrapped);
    return () => this.emitter.off(eventName, wrapped);
  }

  public getRecentEvents(limit = 50): DomainEvent[] {
    return this.history.slice(0, limit);
  }

  public clear(): void {
    this.history = [];
  }
}

export const eventBus = new DomainEventBus();
