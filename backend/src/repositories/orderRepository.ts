import { getSqliteDb, SqliteDatabase } from '../db/sqliteDb';
import {
  decryptSensitiveField,
  encryptSensitiveField,
} from '../security/encryption';
import { Order, OrderItem, OrderStatus, Shipment } from '../types/domain';
import { generateId } from '../utils/id';

function mapOrderItem(row: Record<string, unknown>): OrderItem {
  return {
    id: String(row.id),
    orderId: String(row.order_id),
    skuId: String(row.sku_id),
    productName: String(row.product_name),
    skuCode: String(row.sku_code),
    quantity: Number(row.quantity),
    unitPrice: Number(row.unit_price),
    totalPrice: Number(row.total_price),
  };
}

function mapShipment(row: Record<string, unknown>): Shipment {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    orderId: String(row.order_id),
    carrier: String(row.carrier),
    trackingNumber: String(row.tracking_number),
    labelUrl: row.label_url ? String(row.label_url) : null,
    status: String(row.status),
    shippedAt: row.shipped_at ? String(row.shipped_at) : null,
    deliveredAt: row.delivered_at ? String(row.delivered_at) : null,
    createdAt: String(row.created_at),
  };
}

export class OrderRepository {
  private get db(): SqliteDatabase {
    return getSqliteDb();
  }

  private hydrateOrders(rows: Record<string, unknown>[]): Order[] {
    if (rows.length === 0) return [];
    const orderIds = rows.map((r) => String(r.id));
    const placeholders = orderIds.map(() => '?').join(',');

    const itemRows = this.db
      .prepare(`SELECT * FROM order_items WHERE order_id IN (${placeholders})`)
      .all(...orderIds);
    const shipRows = this.db
      .prepare(`SELECT * FROM shipments WHERE order_id IN (${placeholders})`)
      .all(...orderIds);

    const itemsByOrder = new Map<string, OrderItem[]>();
    for (const row of itemRows) {
      const item = mapOrderItem(row);
      const list = itemsByOrder.get(item.orderId) || [];
      list.push(item);
      itemsByOrder.set(item.orderId, list);
    }

    const shipsByOrder = new Map<string, Shipment[]>();
    for (const row of shipRows) {
      const ship = mapShipment(row);
      const list = shipsByOrder.get(ship.orderId) || [];
      list.push(ship);
      shipsByOrder.set(ship.orderId, list);
    }

    return rows.map((row) => {
      const id = String(row.id);
      return {
        id,
        tenantId: String(row.tenant_id),
        vendorId: String(row.vendor_id),
        customerId: row.customer_id ? String(row.customer_id) : null,
        orderNumber: String(row.order_number),
        customerName: String(row.customer_name),
        customerEmail: String(row.customer_email),
        status: String(row.status) as OrderStatus,
        totalAmount: Number(row.total_amount),
        paymentStatus: String(row.payment_status),
        shippingAddress: JSON.parse(
          decryptSensitiveField(String(row.shipping_address || '{}'))
        ) as Record<string, string>,
        notes: row.notes ? String(row.notes) : null,
        items: itemsByOrder.get(id) || [],
        shipments: shipsByOrder.get(id) || [],
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
      };
    });
  }

  public create(input: {
    tenantId: string;
    vendorId: string;
    customerId?: string | null;
    customerName: string;
    customerEmail: string;
    status?: OrderStatus;
    paymentStatus?: string;
    shippingAddress?: Record<string, string>;
    notes?: string | null;
    items: Array<{
      skuId: string;
      productName: string;
      skuCode: string;
      quantity: number;
      unitPrice: number;
    }>;
  }): Order {
    const id = generateId('ord');
    const now = new Date().toISOString();
    const orderNumber = `ORD-${Date.now().toString().slice(-6)}-${Math.floor(
      100 + Math.random() * 900
    )}`;
    const totalAmount = Number(
      input.items
        .reduce((acc, item) => acc + item.quantity * item.unitPrice, 0)
        .toFixed(2)
    );

    this.db
      .prepare(
        `INSERT INTO orders (id, tenant_id, vendor_id, customer_id, order_number, customer_name, customer_email, status, total_amount, payment_status, shipping_address, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.tenantId,
        input.vendorId,
        input.customerId ?? null,
        orderNumber,
        input.customerName,
        input.customerEmail,
        input.status || 'PENDING',
        totalAmount,
        input.paymentStatus || 'PAID',
        encryptSensitiveField(JSON.stringify(input.shippingAddress || {})),
        input.notes ?? null,
        now,
        now
      );

    const itemStmt = this.db.prepare(
      `INSERT INTO order_items (id, order_id, sku_id, product_name, sku_code, quantity, unit_price, total_price)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const item of input.items) {
      itemStmt.run(
        generateId('oi'),
        id,
        item.skuId,
        item.productName,
        item.skuCode,
        item.quantity,
        item.unitPrice,
        Number((item.quantity * item.unitPrice).toFixed(2))
      );
    }

    return this.findById(input.vendorId, id)!;
  }

  public listByVendor(
    vendorId: string,
    filter: { status?: OrderStatus; customerId?: string; limit?: number } = {}
  ): Order[] {
    const clauses = ['vendor_id = ?'];
    const params: unknown[] = [vendorId];

    if (filter.status) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    if (filter.customerId) {
      clauses.push('customer_id = ?');
      params.push(filter.customerId);
    }

    const limit = Math.min(filter.limit || 50, 200);
    params.push(limit);

    const rows = this.db
      .prepare(
        `SELECT * FROM orders
         WHERE ${clauses.join(' AND ')}
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(...params);
    return this.hydrateOrders(rows);
  }

  public findById(vendorId: string, orderId: string): Order | null {
    const row = this.db
      .prepare('SELECT * FROM orders WHERE id = ? AND vendor_id = ?')
      .get(orderId, vendorId);
    if (!row) return null;
    return this.hydrateOrders([row])[0];
  }

  public updateStatus(
    vendorId: string,
    orderId: string,
    status: OrderStatus,
    paymentStatus?: string
  ): Order | null {
    const existing = this.findById(vendorId, orderId);
    if (!existing) return null;

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE orders SET status = ?, payment_status = ?, updated_at = ?
         WHERE id = ? AND vendor_id = ?`
      )
      .run(status, paymentStatus ?? existing.paymentStatus, now, orderId, vendorId);

    return this.findById(vendorId, orderId);
  }

  public createShipment(input: {
    tenantId: string;
    orderId: string;
    carrier: string;
    trackingNumber: string;
  }): Shipment {
    const id = generateId('shp');
    const now = new Date().toISOString();
    const labelUrl = `/api/v1/shipments/${id}/label.pdf`;

    this.db
      .prepare(
        `INSERT INTO shipments (id, tenant_id, order_id, carrier, tracking_number, label_url, status, shipped_at, delivered_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'SHIPPED', ?, NULL, ?)`
      )
      .run(id, input.tenantId, input.orderId, input.carrier, input.trackingNumber, labelUrl, now, now);

    const row = this.db.prepare('SELECT * FROM shipments WHERE id = ?').get(id)!;
    return mapShipment(row);
  }

  public getOrderAnalytics(vendorId: string): {
    totalOrders: number;
    totalRevenue: number;
    averageOrderValue: number;
    byStatus: Record<string, number>;
    fulfillmentRate: number;
  } {
    const rows = this.db
      .prepare('SELECT status, total_amount FROM orders WHERE vendor_id = ?')
      .all(vendorId);

    const byStatus: Record<string, number> = {};
    let totalRevenue = 0;
    let activeOrders = 0;
    let fulfilledOrders = 0;

    for (const r of rows) {
      const status = String(r.status);
      byStatus[status] = (byStatus[status] || 0) + 1;
      if (status !== 'CANCELLED' && status !== 'FAILED') {
        totalRevenue += Number(r.total_amount);
        activeOrders += 1;
      }
      if (status === 'SHIPPED' || status === 'DELIVERED') {
        fulfilledOrders += 1;
      }
    }

    const totalOrders = rows.length;
    const averageOrderValue =
      activeOrders > 0 ? Number((totalRevenue / activeOrders).toFixed(2)) : 0;
    const fulfillmentRate =
      activeOrders > 0 ? Number(((fulfilledOrders / activeOrders) * 100).toFixed(1)) : 0;

    return {
      totalOrders,
      totalRevenue: Number(totalRevenue.toFixed(2)),
      averageOrderValue,
      byStatus,
      fulfillmentRate,
    };
  }
}

export const orderRepository = new OrderRepository();
