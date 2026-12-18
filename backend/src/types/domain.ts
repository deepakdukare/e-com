export type UserRole =
  | 'ADMIN'
  | 'VENDOR_OWNER'
  | 'VENDOR_MANAGER'
  | 'WAREHOUSE_MANAGER'
  | 'CUSTOMER';

export type ProductStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED';

export type InventoryState =
  | 'IN_STOCK'
  | 'LOW_STOCK'
  | 'OUT_OF_STOCK'
  | 'DISCONTINUED'
  | 'RESERVED';

export type MovementType =
  | 'INBOUND'
  | 'OUTBOUND'
  | 'TRANSFER'
  | 'RESERVED'
  | 'RELEASE'
  | 'ADJUSTMENT';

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

export interface AuthPayload {
  sub: string;
  email: string;
  name: string;
  tenant_id: string;
  vendor_id: string | null;
  roles: UserRole[];
  permissions: string[];
  assignedWarehouseIds: string[];
  iat?: number;
  exp?: number;
}

export interface Vendor {
  id: string;
  uuid: string;
  tenantId: string;
  name: string;
  slug: string;
  email: string;
  status: string;
  settings: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: string;
  tenantId: string;
  vendorId: string | null;
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
  assignedWarehouseIds: string[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RefreshTokenRecord {
  id: string;
  tokenHash: string;
  userId: string;
  familyId: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface Category {
  id: string;
  tenantId: string;
  name: string;
  slug: string;
  parentId: string | null;
  description: string | null;
  createdAt: string;
  children?: Category[];
}

export interface SKU {
  id: string;
  tenantId: string;
  vendorId: string;
  productId: string;
  skuCode: string;
  variantAttributes: Record<string, string>;
  price: number;
  costPrice: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Product {
  id: string;
  tenantId: string;
  vendorId: string;
  name: string;
  description: string;
  basePrice: number;
  sku: string;
  status: ProductStatus;
  attributes: Record<string, unknown>;
  version: number;
  categoryIds: string[];
  skus?: SKU[];
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PriceHistory {
  id: string;
  tenantId: string;
  skuId: string;
  oldPrice: number;
  newPrice: number;
  changedBy: string;
  reason: string | null;
  createdAt: string;
}

export interface Warehouse {
  id: string;
  tenantId: string;
  vendorId: string;
  name: string;
  code: string;
  location: string;
  isActive: boolean;
  createdAt: string;
}

export interface InventoryLevel {
  id: string;
  tenantId: string;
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
  state: InventoryState;
  expiryDate?: string | null;
  updatedAt: string;
}

export interface StockMovement {
  id: string;
  tenantId: string;
  vendorId: string;
  skuId: string;
  warehouseId: string;
  targetWarehouseId: string | null;
  type: MovementType;
  quantity: number;
  previousQty: number;
  newQty: number;
  reason: string;
  referenceId: string | null;
  initiatedBy: string;
  createdAt: string;
}

export interface OrderItem {
  id: string;
  orderId: string;
  skuId: string;
  productName: string;
  skuCode: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

export interface Shipment {
  id: string;
  tenantId: string;
  orderId: string;
  carrier: string;
  trackingNumber: string;
  labelUrl: string | null;
  status: string;
  shippedAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
}

export interface Order {
  id: string;
  tenantId: string;
  vendorId: string;
  customerId: string | null;
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  status: OrderStatus;
  totalAmount: number;
  paymentStatus: string;
  shippingAddress: Record<string, string>;
  notes: string | null;
  items: OrderItem[];
  shipments: Shipment[];
  createdAt: string;
  updatedAt: string;
}

export interface AuditLog {
  id: string;
  tenantId: string;
  vendorId: string | null;
  userId: string | null;
  userEmail: string | null;
  entityType: string;
  entityId: string;
  action: string;
  changes: Record<string, unknown>;
  ipAddress: string | null;
  requestId: string | null;
  createdAt: string;
}

export interface CursorPaginatedResult<T> {
  data: T[];
  hasMore: boolean;
  nextCursor: string | null;
}
