import { NotFoundError, ValidationError } from '../errors/AppError';
import { DomainEventName, eventBus } from '../events/eventBus';
import { auditLogRepository } from '../repositories/auditLogRepository';
import { inventoryRepository } from '../repositories/inventoryRepository';
import { orderRepository } from '../repositories/orderRepository';
import { productRepository } from '../repositories/productRepository';
import { vendorRepository } from '../repositories/vendorRepository';
import { AuthPayload, OrderStatus } from '../types/domain';
import { inventoryService } from './inventoryService';
import { paymentGateway } from './paymentService';

const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED', 'FAILED'],
  CONFIRMED: ['PROCESSING', 'CANCELLED', 'FAILED'],
  PROCESSING: ['READY_TO_SHIP', 'FAILED'],
  READY_TO_SHIP: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED', 'FAILED'],
  DELIVERED: ['RETURNED'],
  CANCELLED: [],
  FAILED: ['PENDING', 'CONFIRMED'],
  RETURNED: [],
};

const STATUS_EVENT_MAP: Partial<Record<OrderStatus, DomainEventName>> = {
  CONFIRMED: 'order.confirmed',
  PROCESSING: 'order.processing',
  READY_TO_SHIP: 'order.ready_to_ship',
  SHIPPED: 'order.shipped',
  DELIVERED: 'order.delivered',
  CANCELLED: 'order.cancelled',
  FAILED: 'order.failed',
  RETURNED: 'order.returned',
};

export class OrderService {
  private assertVendor(vendorId: string) {
    const vendor = vendorRepository.findById(vendorId);
    if (!vendor) throw new NotFoundError(`Vendor ${vendorId} not found`);
    return vendor;
  }

  private pickWarehouseForSku(skuId: string, vendorId: string, neededQty: number): string | null {
    const levels = inventoryRepository.getLevelsBySku(skuId);
    const matching = levels.find((l) => l.quantity - l.reservedQuantity >= neededQty);
    if (matching) return matching.warehouseId;
    if (levels.length > 0) return levels[0].warehouseId;

    const warehouses = vendorRepository.listWarehouses(vendorId);
    return warehouses[0]?.id ?? null;
  }

  public createOrder(
    vendorId: string,
    input: {
      customerName: string;
      customerEmail: string;
      shippingAddress?: Record<string, string>;
      notes?: string;
      items: Array<{ skuId: string; quantity: number }>;
    },
    actor: AuthPayload,
    requestId?: string
  ) {
    const vendor = this.assertVendor(vendorId);
    if (input.items.length === 0) {
      throw new ValidationError('Order must contain at least one item');
    }

    const hydratedItems = input.items.map((line) => {
      const sku = productRepository.findSkuById(line.skuId);
      if (!sku || sku.vendorId !== vendorId) {
        throw new NotFoundError(`SKU ${line.skuId} not found for vendor ${vendorId}`);
      }
      const product = productRepository.findById(vendorId, sku.productId);
      if (!product || product.status === 'ARCHIVED') {
        throw new ValidationError(
          `Product for SKU ${sku.skuCode} is unavailable or archived`
        );
      }
      return {
        skuId: sku.id,
        productName: product.name,
        skuCode: sku.skuCode,
        quantity: line.quantity,
        unitPrice: sku.price,
      };
    });

    // Reserve inventory across vendor warehouses
    const reservedAllocations: Array<{ skuId: string; warehouseId: string; quantity: number }> = [];
    try {
      for (const item of hydratedItems) {
        const warehouseId = this.pickWarehouseForSku(item.skuId, vendorId, item.quantity);
        if (!warehouseId) {
          throw new ValidationError(`No warehouse inventory configured for SKU ${item.skuCode}`);
        }
        inventoryService.reserveStock(
          item.skuId,
          { warehouseId, quantity: item.quantity },
          actor,
          true
        );
        reservedAllocations.push({
          skuId: item.skuId,
          warehouseId,
          quantity: item.quantity,
        });
      }
    } catch (err) {
      // Compensating rollback for partial reservations
      for (const alloc of reservedAllocations) {
        inventoryService.releaseStock(
          alloc.skuId,
          alloc.warehouseId,
          alloc.quantity,
          'order_create_rollback',
          actor.email
        );
      }
      throw err;
    }

    const totalAmount = hydratedItems.reduce(
      (sum, item) => sum + item.quantity * item.unitPrice,
      0
    );
    const paymentAuth = paymentGateway.authorize(totalAmount);
    if (paymentAuth.status === 'FAILED') {
      throw new ValidationError('Payment authorization failed for zero or negative order total');
    }

    const order = orderRepository.create({
      tenantId: vendor.tenantId,
      vendorId,
      customerId: actor.roles.includes('CUSTOMER') ? actor.sub : null,
      customerName: input.customerName,
      customerEmail: input.customerEmail,
      status: 'PENDING',
      paymentStatus: paymentAuth.status,
      shippingAddress: input.shippingAddress,
      notes: input.notes,
      items: hydratedItems,
    });

    auditLogRepository.create({
      tenantId: vendor.tenantId,
      vendorId,
      userId: actor.sub,
      userEmail: actor.email,
      entityType: 'Order',
      entityId: order.id,
      action: 'ORDER_CREATED',
      changes: {
        orderNumber: order.orderNumber,
        totalAmount: order.totalAmount,
        itemCount: order.items.length,
      },
      requestId,
    });

    eventBus.emit(
      'order.created',
      vendor.tenantId,
      { orderId: order.id, orderNumber: order.orderNumber, totalAmount: order.totalAmount },
      vendorId
    );

    return order;
  }

  public listOrders(
    vendorId: string,
    filter: { status?: OrderStatus; limit?: number },
    actor: AuthPayload
  ) {
    this.assertVendor(vendorId);
    const customerId = actor.roles.includes('CUSTOMER') ? actor.sub : undefined;
    return orderRepository.listByVendor(vendorId, { ...filter, customerId });
  }

  public getOrder(vendorId: string, orderId: string, actor: AuthPayload) {
    this.assertVendor(vendorId);
    const order = orderRepository.findById(vendorId, orderId);
    if (!order) {
      throw new NotFoundError(`Order ${orderId} not found`);
    }
    if (actor.roles.includes('CUSTOMER') && order.customerId !== actor.sub) {
      throw new NotFoundError(`Order ${orderId} not found`);
    }
    return order;
  }

  public updateOrderStatus(
    vendorId: string,
    orderId: string,
    nextStatus: OrderStatus,
    actor: AuthPayload,
    requestId?: string
  ) {
    const vendor = this.assertVendor(vendorId);
    const existing = orderRepository.findById(vendorId, orderId);
    if (!existing) {
      throw new NotFoundError(`Order ${orderId} not found`);
    }

    const allowed = ALLOWED_ORDER_TRANSITIONS[existing.status] || [];
    if (!allowed.includes(nextStatus)) {
      throw new ValidationError(
        `Invalid order status transition: ${existing.status} -> ${nextStatus}`
      );
    }

    // Apply inventory side effects based on workflow state
    if (nextStatus === 'CANCELLED') {
      for (const item of existing.items) {
        const levels = inventoryRepository.getLevelsBySku(item.skuId);
        const reservedLevel = levels.find((l) => l.reservedQuantity > 0) || levels[0];
        if (reservedLevel) {
          inventoryService.releaseStock(
            item.skuId,
            reservedLevel.warehouseId,
            item.quantity,
            existing.orderNumber,
            actor.email
          );
        }
      }
    } else if (nextStatus === 'PROCESSING') {
      for (const item of existing.items) {
        const levels = inventoryRepository.getLevelsBySku(item.skuId);
        const target = levels.find((l) => l.reservedQuantity >= item.quantity) || levels[0];
        if (target) {
          inventoryService.fulfillReservedStock(
            item.skuId,
            target.warehouseId,
            item.quantity,
            existing.orderNumber,
            actor.email
          );
        }
      }
    }

    const paymentStatus =
      nextStatus === 'DELIVERED'
        ? paymentGateway.capture(existing.totalAmount).status === 'CAPTURED'
          ? 'SETTLED'
          : existing.paymentStatus
        : nextStatus === 'CANCELLED'
          ? paymentGateway.refund(existing.totalAmount).status
          : existing.paymentStatus;

    const updated = orderRepository.updateStatus(vendorId, orderId, nextStatus, paymentStatus)!;

    auditLogRepository.create({
      tenantId: vendor.tenantId,
      vendorId,
      userId: actor.sub,
      userEmail: actor.email,
      entityType: 'Order',
      entityId: orderId,
      action: 'ORDER_STATUS_UPDATED',
      changes: { from: existing.status, to: nextStatus },
      requestId,
    });

    const eventName = STATUS_EVENT_MAP[nextStatus];
    if (eventName) {
      eventBus.emit(
        eventName,
        vendor.tenantId,
        { orderId, orderNumber: updated.orderNumber, status: nextStatus },
        vendorId
      );
    }

    return updated;
  }

  public createShipment(
    vendorId: string,
    orderId: string,
    input: { carrier: string; trackingNumber?: string },
    actor: AuthPayload,
    requestId?: string
  ) {
    const vendor = this.assertVendor(vendorId);
    const existing = orderRepository.findById(vendorId, orderId);
    if (!existing) {
      throw new NotFoundError(`Order ${orderId} not found`);
    }

    if (!['READY_TO_SHIP', 'PROCESSING', 'CONFIRMED'].includes(existing.status)) {
      throw new ValidationError(
        `Cannot create shipment while order is in ${existing.status} state`
      );
    }

    // If order wasn't yet through PROCESSING, fulfill inventory deduction first
    if (existing.status === 'CONFIRMED') {
      this.updateOrderStatus(vendorId, orderId, 'PROCESSING', actor, requestId);
    }

    const trackingNumber =
      input.trackingNumber ||
      `TRK-${input.carrier.slice(0, 3).toUpperCase()}-${Date.now().toString().slice(-8)}`;

    const shipment = orderRepository.createShipment({
      tenantId: vendor.tenantId,
      orderId,
      carrier: input.carrier,
      trackingNumber,
    });

    const updatedOrder = orderRepository.updateStatus(vendorId, orderId, 'SHIPPED')!;

    auditLogRepository.create({
      tenantId: vendor.tenantId,
      vendorId,
      userId: actor.sub,
      userEmail: actor.email,
      entityType: 'Shipment',
      entityId: shipment.id,
      action: 'SHIPMENT_CREATED',
      changes: { orderId, carrier: shipment.carrier, trackingNumber },
      requestId,
    });

    eventBus.emit(
      'order.shipped',
      vendor.tenantId,
      { orderId, trackingNumber, carrier: shipment.carrier },
      vendorId
    );

    return { shipment, order: updatedOrder };
  }

  public getOrderAnalytics(vendorId: string) {
    this.assertVendor(vendorId);
    return orderRepository.getOrderAnalytics(vendorId);
  }
}

export const orderService = new OrderService();
