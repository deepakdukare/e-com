import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../errors/AppError';
import { eventBus } from '../events/eventBus';
import { auditLogRepository } from '../repositories/auditLogRepository';
import {
  computeInventoryState,
  inventoryRepository,
} from '../repositories/inventoryRepository';
import { productRepository } from '../repositories/productRepository';
import { vendorRepository } from '../repositories/vendorRepository';
import { AuthPayload, InventoryState, MovementType } from '../types/domain';

export class InventoryService {
  private assertSkuAccess(skuId: string, actor: AuthPayload, warehouseId?: string) {
    const sku = productRepository.findSkuById(skuId);
    if (!sku) {
      throw new NotFoundError(`SKU ${skuId} not found`);
    }

    if (!actor.roles.includes('ADMIN') && actor.vendor_id !== sku.vendorId) {
      throw new ForbiddenError('Cross-tenant inventory access denied');
    }

    if (
      warehouseId &&
      actor.roles.includes('WAREHOUSE_MANAGER') &&
      actor.assignedWarehouseIds.length > 0 &&
      !actor.assignedWarehouseIds.includes(warehouseId)
    ) {
      throw new ForbiddenError(`Warehouse Manager not assigned to warehouse ${warehouseId}`);
    }

    return sku;
  }

  public getLevelsBySku(skuId: string, actor: AuthPayload) {
    this.assertSkuAccess(skuId, actor);
    return inventoryRepository.getLevelsBySku(skuId);
  }

  public listVendorInventory(
    vendorId: string | undefined,
    filter: { warehouseId?: string; state?: InventoryState },
    actor: AuthPayload
  ) {
    const targetVendor = actor.roles.includes('ADMIN') ? vendorId : actor.vendor_id || undefined;
    return inventoryRepository.listLevelsByVendor(targetVendor, filter);
  }

  public adjustStock(
    skuId: string,
    input: {
      warehouseId: string;
      delta: number;
      type?: MovementType;
      reason?: string;
      reorderPoint?: number;
      markDiscontinued?: boolean;
      expiryDate?: string | null;
    },
    actor: AuthPayload
  ) {
    const sku = this.assertSkuAccess(skuId, actor, input.warehouseId);
    const warehouse = vendorRepository.findWarehouseById(input.warehouseId);
    if (!warehouse || warehouse.vendorId !== sku.vendorId) {
      throw new NotFoundError(`Warehouse ${input.warehouseId} not found for vendor`);
    }

    const existing = inventoryRepository.getLevel(skuId, input.warehouseId);
    if (existing?.state === 'DISCONTINUED') {
      throw new ValidationError(
        'Inventory item is DISCONTINUED (terminal state) and cannot be adjusted'
      );
    }
    const previousQty = existing ? existing.quantity : 0;
    const reservedQty = existing ? existing.reservedQuantity : 0;
    const newQty = previousQty + input.delta;

    if (newQty < reservedQty) {
      throw new ValidationError(
        `Cannot reduce quantity (${newQty}) below reserved quantity (${reservedQty})`
      );
    }

    const reorderPoint = input.reorderPoint ?? existing?.reorderPoint ?? 10;
    const forcedState: InventoryState | undefined = input.markDiscontinued
      ? 'DISCONTINUED'
      : undefined;
    const nextState =
      forcedState ??
      computeInventoryState(newQty, reservedQty, reorderPoint, existing?.state);

    const level = inventoryRepository.upsertLevel({
      tenantId: sku.tenantId,
      vendorId: sku.vendorId,
      skuId,
      warehouseId: input.warehouseId,
      quantity: newQty,
      reservedQuantity: reservedQty,
      reorderPoint,
      state: nextState,
      expiryDate: input.expiryDate,
    });

    const movementType: MovementType =
      input.type || (input.delta >= 0 ? 'INBOUND' : 'OUTBOUND');

    const movement = inventoryRepository.recordMovement({
      tenantId: sku.tenantId,
      vendorId: sku.vendorId,
      skuId,
      warehouseId: input.warehouseId,
      type: movementType,
      quantity: Math.abs(input.delta),
      previousQty,
      newQty,
      reason: input.reason || 'Manual stock adjustment',
      initiatedBy: actor.email,
    });

    auditLogRepository.create({
      tenantId: sku.tenantId,
      vendorId: sku.vendorId,
      userId: actor.sub,
      userEmail: actor.email,
      entityType: 'InventoryLevel',
      entityId: level.id,
      action: 'INVENTORY_ADJUSTED',
      changes: {
        skuId,
        warehouseId: input.warehouseId,
        previousQty,
        newQty,
        state: level.state,
      },
    });

    eventBus.emit(
      'inventory.adjusted',
      sku.tenantId,
      { skuId, warehouseId: input.warehouseId, quantity: newQty, state: level.state },
      sku.vendorId
    );

    if (level.state === 'LOW_STOCK' || level.state === 'OUT_OF_STOCK') {
      eventBus.emit(
        'inventory.low_stock',
        sku.tenantId,
        {
          skuId,
          skuCode: sku.skuCode,
          warehouseId: input.warehouseId,
          quantity: newQty,
          reorderPoint,
          state: level.state,
        },
        sku.vendorId
      );
    }

    return { level, movement };
  }

  public reserveStock(
    skuId: string,
    input: { warehouseId: string; quantity: number; referenceId?: string },
    actor: AuthPayload,
    internalOrderFlow = false
  ) {
    if (input.quantity <= 0) {
      throw new ValidationError('Reservation quantity must be greater than zero');
    }

    const sku = internalOrderFlow
      ? productRepository.findSkuById(skuId)
      : this.assertSkuAccess(skuId, actor, input.warehouseId);
    if (!sku) {
      throw new NotFoundError(`SKU ${skuId} not found`);
    }
    const existing = inventoryRepository.getLevel(skuId, input.warehouseId);
    if (!existing) {
      throw new NotFoundError('No inventory record found at specified warehouse');
    }

    if (existing.state === 'DISCONTINUED') {
      throw new ValidationError('Cannot reserve discontinued SKU');
    }

    const available = existing.quantity - existing.reservedQuantity;
    if (available < input.quantity) {
      throw new ValidationError(
        `Insufficient available stock: requested ${input.quantity}, available ${available}`
      );
    }

    const newReserved = existing.reservedQuantity + input.quantity;
    const nextState = computeInventoryState(
      existing.quantity,
      newReserved,
      existing.reorderPoint,
      existing.state
    );

    const level = inventoryRepository.upsertLevel({
      tenantId: sku.tenantId,
      vendorId: sku.vendorId,
      skuId,
      warehouseId: input.warehouseId,
      quantity: existing.quantity,
      reservedQuantity: newReserved,
      reorderPoint: existing.reorderPoint,
      state: nextState,
    });

    const movement = inventoryRepository.recordMovement({
      tenantId: sku.tenantId,
      vendorId: sku.vendorId,
      skuId,
      warehouseId: input.warehouseId,
      type: 'RESERVED',
      quantity: input.quantity,
      previousQty: available,
      newQty: available - input.quantity,
      reason: 'Order stock allocation',
      referenceId: input.referenceId,
      initiatedBy: actor.email,
    });

    eventBus.emit(
      'inventory.reserved',
      sku.tenantId,
      { skuId, warehouseId: input.warehouseId, reserved: input.quantity },
      sku.vendorId
    );

    return { level, movement };
  }

  public releaseStock(
    skuId: string,
    warehouseId: string,
    quantity: number,
    referenceId: string,
    actorEmail: string
  ) {
    const existing = inventoryRepository.getLevel(skuId, warehouseId);
    if (!existing || existing.reservedQuantity <= 0) return null;

    const releaseQty = Math.min(quantity, existing.reservedQuantity);
    const newReserved = existing.reservedQuantity - releaseQty;
    const nextState = computeInventoryState(
      existing.quantity,
      newReserved,
      existing.reorderPoint,
      existing.state
    );

    const level = inventoryRepository.upsertLevel({
      tenantId: existing.tenantId,
      vendorId: existing.vendorId,
      skuId,
      warehouseId,
      quantity: existing.quantity,
      reservedQuantity: newReserved,
      reorderPoint: existing.reorderPoint,
      state: nextState,
    });

    inventoryRepository.recordMovement({
      tenantId: existing.tenantId,
      vendorId: existing.vendorId,
      skuId,
      warehouseId,
      type: 'RELEASE',
      quantity: releaseQty,
      previousQty: existing.quantity - existing.reservedQuantity,
      newQty: existing.quantity - newReserved,
      reason: 'Reservation released on cancellation',
      referenceId,
      initiatedBy: actorEmail,
    });

    return level;
  }

  public fulfillReservedStock(
    skuId: string,
    warehouseId: string,
    quantity: number,
    referenceId: string,
    actorEmail: string
  ) {
    const existing = inventoryRepository.getLevel(skuId, warehouseId);
    if (!existing) return null;

    const deductReserved = Math.min(quantity, existing.reservedQuantity);
    const newQty = Math.max(0, existing.quantity - quantity);
    const newReserved = existing.reservedQuantity - deductReserved;
    const nextState = computeInventoryState(
      newQty,
      newReserved,
      existing.reorderPoint,
      existing.state
    );

    const level = inventoryRepository.upsertLevel({
      tenantId: existing.tenantId,
      vendorId: existing.vendorId,
      skuId,
      warehouseId,
      quantity: newQty,
      reservedQuantity: newReserved,
      reorderPoint: existing.reorderPoint,
      state: nextState,
    });

    inventoryRepository.recordMovement({
      tenantId: existing.tenantId,
      vendorId: existing.vendorId,
      skuId,
      warehouseId,
      type: 'OUTBOUND',
      quantity,
      previousQty: existing.quantity,
      newQty,
      reason: 'Order fulfillment deduction',
      referenceId,
      initiatedBy: actorEmail,
    });

    return level;
  }

  public transferStock(
    skuId: string,
    input: {
      fromWarehouseId: string;
      toWarehouseId: string;
      quantity: number;
      reason?: string;
    },
    actor: AuthPayload
  ) {
    if (input.quantity <= 0) {
      throw new ValidationError('Transfer quantity must be positive');
    }
    if (input.fromWarehouseId === input.toWarehouseId) {
      throw new ValidationError('Source and destination warehouses must differ');
    }

    const sku = this.assertSkuAccess(skuId, actor, input.fromWarehouseId);
    const targetWh = vendorRepository.findWarehouseById(input.toWarehouseId);
    if (!targetWh || targetWh.vendorId !== sku.vendorId) {
      throw new NotFoundError('Destination warehouse not found for vendor');
    }

    const source = inventoryRepository.getLevel(skuId, input.fromWarehouseId);
    if (!source) {
      throw new NotFoundError('Source warehouse has no inventory for this SKU');
    }
    if (source.state === 'DISCONTINUED') {
      throw new ValidationError('Cannot transfer a DISCONTINUED inventory item');
    }

    const available = source.quantity - source.reservedQuantity;
    if (available < input.quantity) {
      throw new ValidationError(
        `Insufficient available stock for transfer: available ${available}, requested ${input.quantity}`
      );
    }

    const sourceNewQty = source.quantity - input.quantity;
    const updatedSource = inventoryRepository.upsertLevel({
      tenantId: sku.tenantId,
      vendorId: sku.vendorId,
      skuId,
      warehouseId: input.fromWarehouseId,
      quantity: sourceNewQty,
      reservedQuantity: source.reservedQuantity,
      reorderPoint: source.reorderPoint,
    });

    const dest = inventoryRepository.getLevel(skuId, input.toWarehouseId);
    const destPrevQty = dest ? dest.quantity : 0;
    const destNewQty = destPrevQty + input.quantity;
    const updatedDest = inventoryRepository.upsertLevel({
      tenantId: sku.tenantId,
      vendorId: sku.vendorId,
      skuId,
      warehouseId: input.toWarehouseId,
      quantity: destNewQty,
      reservedQuantity: dest?.reservedQuantity ?? 0,
      reorderPoint: dest?.reorderPoint ?? source.reorderPoint,
    });

    const movement = inventoryRepository.recordMovement({
      tenantId: sku.tenantId,
      vendorId: sku.vendorId,
      skuId,
      warehouseId: input.fromWarehouseId,
      targetWarehouseId: input.toWarehouseId,
      type: 'TRANSFER',
      quantity: input.quantity,
      previousQty: source.quantity,
      newQty: sourceNewQty,
      reason: input.reason || 'Inter-warehouse transfer',
      initiatedBy: actor.email,
    });

    return { source: updatedSource, destination: updatedDest, movement };
  }

  public getMovements(
    skuId: string,
    filter: { warehouseId?: string; type?: MovementType; limit?: number },
    actor: AuthPayload
  ) {
    this.assertSkuAccess(skuId, actor);
    return inventoryRepository.getMovementsBySku(skuId, filter);
  }

  public getAlerts(vendorId: string | undefined, actor: AuthPayload) {
    const targetVendor = actor.roles.includes('ADMIN') ? vendorId : actor.vendor_id || undefined;
    return inventoryRepository.getAlerts(targetVendor);
  }
}

export const inventoryService = new InventoryService();
