export type UserRole =
  | 'ADMIN'
  | 'VENDOR_OWNER'
  | 'VENDOR_MANAGER'
  | 'WAREHOUSE_MANAGER'
  | 'CUSTOMER';

export interface AuthUser {
  id: string;
  tenantId: string;
  vendorId: string | null;
  email: string;
  name: string;
  role: UserRole;
  assignedWarehouseIds: string[];
  permissions: string[];
}

export interface Vendor {
  id: string;
  uuid: string;
  tenantId: string;
  name: string;
  slug: string;
  email: string;
  status: string;
}

export interface Warehouse {
  id: string;
  tenantId: string;
  vendorId: string;
  name: string;
  code: string;
  location: string;
  isActive: boolean;
}

export interface SKU {
  id: string;
  productId: string;
  skuCode: string;
  variantAttributes: Record<string, string>;
  price: number;
  costPrice: number;
  isActive: boolean;
}

export interface Category {
  id: string;
  tenantId: string;
  name: string;
  slug: string;
  parentId: string | null;
  children?: Category[];
}

export interface Product {
  id: string;
  vendorId: string;
  name: string;
  description: string;
  basePrice: number;
  sku: string;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  version: number;
  categoryIds?: string[];
  skus?: SKU[];
  _links?: Record<string, { href: string }>;
  createdAt: string;
}

export interface PriceHistoryItem {
  id: string;
  skuId: string;
  oldPrice: number;
  newPrice: number;
  changedBy: string;
  reason: string | null;
  createdAt: string;
}

export interface InventoryLevel {
  id: string;
  vendorId: string;
  skuId: string;
  skuCode?: string;
  productName?: string;
  warehouseId: string;
  warehouseName?: string;
  warehouseCode?: string;
  quantity: number;
  reservedQuantity: number;
  reorderPoint: number;
  state: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'DISCONTINUED' | 'RESERVED';
  expiryDate?: string | null;
  alertType?: string;
  updatedAt: string;
}

export interface StockMovement {
  id: string;
  skuId: string;
  warehouseId: string;
  targetWarehouseId: string | null;
  type: string;
  quantity: number;
  previousQty: number;
  newQty: number;
  reason: string;
  initiatedBy: string;
  createdAt: string;
}

export interface OrderItem {
  id: string;
  skuId: string;
  productName: string;
  skuCode: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

export interface Shipment {
  id: string;
  carrier: string;
  trackingNumber: string;
  status: string;
  shippedAt: string | null;
}

export type OrderStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'PROCESSING'
  | 'READY_TO_SHIP'
  | 'SHIPPED'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'FAILED'
  | 'RETURNED';

export interface Order {
  id: string;
  vendorId: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  status: OrderStatus;
  totalAmount: number;
  paymentStatus: string;
  shippingAddress?: Record<string, string>;
  items: OrderItem[];
  shipments: Shipment[];
  createdAt: string;
}

export interface SalesDashboardData {
  kpis: {
    totalRevenue: number;
    totalOrders: number;
    averageOrderValue: number;
    conversionRate: number;
    fulfillmentRate: number;
  };
  series: Array<{ date: string; orders: number; revenue: number }>;
  statusBreakdown: Array<{ status: string; count: number }>;
}

export interface TopSeller {
  skuId: string;
  skuCode: string;
  productName: string;
  unitsSold: number;
  revenue: number;
  grossMargin: number;
}

export interface InventoryTurnoverItem {
  skuId: string;
  skuCode: string;
  productName: string;
  onHand: number;
  reserved: number;
  soldQty: number;
  turnoverRatio: number;
}

export interface AuditLog {
  id: string;
  vendorId: string | null;
  userEmail: string | null;
  entityType: string;
  entityId: string;
  action: string;
  changes: Record<string, unknown>;
  createdAt: string;
}

export interface DomainEvent {
  id: string;
  name: string;
  tenantId: string;
  vendorId?: string;
  payload: Record<string, unknown>;
  occurredAt: string;
}
