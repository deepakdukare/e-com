import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest, clearClientCache } from '../api/client';
import App from '../App';
import { AnalyticsDashboard } from '../components/AnalyticsDashboard';
import { AuditModule } from '../components/AuditModule';
import { CatalogModule } from '../components/CatalogModule';
import { CustomerStorefront } from '../components/CustomerStorefront';
import { InventoryModule } from '../components/InventoryModule';
import { Layout } from '../components/Layout';
import { OrdersModule } from '../components/OrdersModule';
import authReducer from '../store/authSlice';
import platformReducer from '../store/platformSlice';
import { AuthUser } from '../types/api';

function makeTestStore(user: AuthUser | null = null) {
  return configureStore({
    reducer: { auth: authReducer, platform: platformReducer },
    preloadedState: {
      auth: { user, loading: false, error: null },
      platform: {
        vendors: [
          {
            id: 'vend_apex',
            uuid: 'u1',
            tenantId: 'tenant_apex',
            name: 'Apex Electronics Co.',
            slug: 'apex-electronics',
            email: 'ops@apex.io',
            status: 'ACTIVE',
          },
        ],
        warehouses: [
          {
            id: 'wh_apex_east',
            tenantId: 'tenant_apex',
            vendorId: 'vend_apex',
            name: 'US-East Hub',
            code: 'EWR-01',
            location: 'Newark, NJ',
            isActive: true,
          },
          {
            id: 'wh_apex_west',
            tenantId: 'tenant_apex',
            vendorId: 'vend_apex',
            name: 'US-West Hub',
            code: 'OAK-02',
            location: 'Oakland, CA',
            isActive: true,
          },
        ],
        selectedVendorId: 'vend_apex',
        activeTab: 'analytics' as const,
        toast: null,
      },
    },
  });
}

function mockFetchJson(payload: unknown) {
  return Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    json: async () => payload,
  } as unknown as Response);
}

describe('CommerceCore Frontend Modules', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // Mock ResizeObserver for Recharts ResponsiveContainer in jsdom
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  it('renders login console, registration toggle, and RBAC demo personas', () => {
    const testStore = makeTestStore(null);
    render(
      <Provider store={testStore}>
        <App />
      </Provider>
    );

    expect(screen.getByText(/CommerceCore/i)).toBeInTheDocument();
    expect(screen.getByText(/Sign in to Console/i)).toBeInTheDocument();
    expect(screen.getByText(/Register Customer/i)).toBeInTheDocument();
    expect(screen.getByText(/Apex Vendor Owner/i)).toBeInTheDocument();
    expect(screen.getByText(/Customer Storefront Buyer/i)).toBeInTheDocument();
  });

  it('renders all 6 Executive BI tabs in AnalyticsDashboard', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const s = String(url);
      if (s.includes('/dashboard/sales')) {
        return mockFetchJson({
          kpis: { totalRevenue: 5200, totalOrders: 6, averageOrderValue: 866.67, conversionRate: 3.2, fulfillmentRate: 60 },
          series: [{ date: '2026-12-18', orders: 2, revenue: 1200 }],
          statusBreakdown: [{ status: 'DELIVERED', count: 3 }],
        });
      }
      if (s.includes('/inventory/health')) {
        return mockFetchJson({
          totalOnHand: 150,
          totalReserved: 12,
          lowStockSkus: 2,
          outOfStockSkus: 1,
          averageTurnover: 0.45,
          shrinkageRate: 0,
          turnoverItems: [],
        });
      }
      if (s.includes('/orders/performance')) {
        return mockFetchJson({
          totalOrders: 6,
          fulfillmentRate: 60,
          returnRate: 0,
          cancellationRate: 0,
          failureCount: 0,
          avgDeliveryHours: 24,
        });
      }
      if (s.includes('/products/analytics')) {
        return mockFetchJson({ topSellers: [], deadStock: [] });
      }
      if (s.includes('/customers/insights')) {
        return mockFetchJson({
          uniqueCustomers: 4,
          repeatCustomers: 1,
          retentionRate: 25,
          averageLtv: 1300,
          estimatedCac: 42.5,
          topCustomers: [],
        });
      }
      if (s.includes('/financial/reports')) {
        return mockFetchJson({
          grossRevenue: 5200,
          cogs: 2800,
          grossProfit: 2400,
          grossMarginPct: 46.2,
          projected30DayRevenue: 6136,
          projected30DayProfit: 2832,
        });
      }
      return mockFetchJson({});
    });

    const testStore = makeTestStore({
      id: 'u1',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      email: 'owner@apex.io',
      name: 'Owner',
      role: 'VENDOR_OWNER',
      assignedWarehouseIds: [],
      permissions: ['analytics:read', 'analytics:export'],
    });

    render(
      <Provider store={testStore}>
        <AnalyticsDashboard />
      </Provider>
    );

    await waitFor(() => expect(screen.getByText('$5,200')).toBeInTheDocument());
    fireEvent.click(screen.getByText(/Financial Reports/i));
    expect(screen.getByText('46.2%')).toBeInTheDocument();
    fireEvent.click(screen.getByText(/Customer Insights/i));
    expect(screen.getByText('25%')).toBeInTheDocument();
  });

  it('renders CatalogModule with RBAC pricing guard for VENDOR_MANAGER', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const s = String(url);
      if (s.includes('/categories')) {
        return mockFetchJson({
          data: [{ id: 'cat_1', tenantId: 'tenant_apex', name: 'Audio', slug: 'audio', parentId: null }],
          tree: [{ id: 'cat_1', tenantId: 'tenant_apex', name: 'Audio', slug: 'audio', parentId: null, children: [] }],
        });
      }
      return mockFetchJson({
        data: [
          {
            id: 'prod_1',
            vendorId: 'vend_apex',
            name: 'Pro Headphones',
            description: 'Studio ANC',
            basePrice: 299.99,
            sku: 'APX-HD-1',
            status: 'ACTIVE',
            version: 1,
            skus: [{ id: 'sku_1', productId: 'prod_1', skuCode: 'APX-HD-1', variantAttributes: {}, price: 299.99, costPrice: 140, isActive: true }],
            createdAt: new Date().toISOString(),
          },
        ],
        hasMore: false,
        nextCursor: null,
      });
    });

    const mgrStore = makeTestStore({
      id: 'u2',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      email: 'mgr@apex.io',
      name: 'Manager',
      role: 'VENDOR_MANAGER',
      assignedWarehouseIds: [],
      permissions: ['products:read'],
    });

    render(
      <Provider store={mgrStore}>
        <CatalogModule />
      </Provider>
    );

    await waitFor(() => expect(screen.getByText(/Pro Headphones/i)).toBeInTheDocument());
    expect(screen.getByText(/read-only pricing access/i)).toBeInTheDocument();
  });

  it('renders InventoryModule alerts and stock operations', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const s = String(url);
      if (s.includes('/alerts')) {
        return mockFetchJson({
          data: [
            {
              id: 'inv_1',
              vendorId: 'vend_apex',
              skuId: 'sku_1',
              skuCode: 'APX-LOW-1',
              warehouseId: 'wh_apex_east',
              warehouseCode: 'EWR-01',
              quantity: 4,
              reservedQuantity: 0,
              reorderPoint: 10,
              state: 'LOW_STOCK',
              alertType: 'LOW_STOCK',
              updatedAt: new Date().toISOString(),
            },
          ],
        });
      }
      return mockFetchJson({
        data: [
          {
            id: 'inv_1',
            vendorId: 'vend_apex',
            skuId: 'sku_1',
            skuCode: 'APX-LOW-1',
            productName: 'Smart Sensor',
            warehouseId: 'wh_apex_east',
            warehouseName: 'US-East Hub',
            warehouseCode: 'EWR-01',
            quantity: 4,
            reservedQuantity: 1,
            reorderPoint: 10,
            state: 'LOW_STOCK',
            updatedAt: new Date().toISOString(),
          },
        ],
      });
    });

    const ownerStore = makeTestStore({
      id: 'u1',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      email: 'owner@apex.io',
      name: 'Owner',
      role: 'VENDOR_OWNER',
      assignedWarehouseIds: [],
      permissions: ['inventory:read', 'inventory:write'],
    });

    render(
      <Provider store={ownerStore}>
        <InventoryModule />
      </Provider>
    );

    await waitFor(() => expect(screen.getByText(/Smart Sensor/i)).toBeInTheDocument());
    expect(screen.getByText(/Stock & Expiry Alert/i)).toBeInTheDocument();
  });

  it('renders OrdersModule, CustomerStorefront cart flow, and AuditModule telemetry', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const s = String(url);
      if (s.includes('/orders/analytics')) {
        return mockFetchJson({ totalOrders: 1, totalRevenue: 299.99, averageOrderValue: 299.99, fulfillmentRate: 100 });
      }
      if (s.includes('/orders')) {
        return mockFetchJson({
          data: [
            {
              id: 'ord_1',
              vendorId: 'vend_apex',
              orderNumber: 'ORD-9001',
              customerName: 'Alex',
              customerEmail: 'alex@shop.io',
              status: 'PENDING',
              totalAmount: 299.99,
              paymentStatus: 'AUTHORIZED',
              items: [{ id: 'oi_1', skuId: 'sku_1', productName: 'Headphones', skuCode: 'APX-1', quantity: 1, unitPrice: 299.99, totalPrice: 299.99 }],
              shipments: [],
              createdAt: new Date().toISOString(),
            },
          ],
        });
      }
      if (s.includes('/products')) {
        return mockFetchJson({
          data: [
            {
              id: 'prod_1',
              vendorId: 'vend_apex',
              name: 'Studio Headphones',
              description: 'Wireless',
              basePrice: 299.99,
              sku: 'APX-1',
              status: 'ACTIVE',
              version: 1,
              skus: [{ id: 'sku_1', productId: 'prod_1', skuCode: 'APX-1', variantAttributes: { color: 'Black' }, price: 299.99, costPrice: 120, isActive: true }],
              createdAt: new Date().toISOString(),
            },
          ],
        });
      }
      if (s.includes('/audit-logs')) {
        return mockFetchJson({
          data: [{ id: 'aud_1', vendorId: 'vend_apex', userEmail: 'owner@apex.io', entityType: 'Order', entityId: 'ord_1', action: 'ORDER_CREATED', changes: {}, createdAt: new Date().toISOString() }],
        });
      }
      if (s.includes('/events')) {
        return mockFetchJson({
          data: [{ id: 'evt_1', name: 'order.created', tenantId: 'tenant_apex', payload: { orderId: 'ord_1' }, occurredAt: new Date().toISOString() }],
        });
      }
      if (s.includes('/metrics/summary')) {
        return mockFetchJson({
          uptimeSeconds: 42,
          memoryMb: 64,
          businessCounters: { orders_created_total: 1 },
          routes: [{ route: 'GET /api/v1/health', count: 5, errors: 0, p50Ms: 1.2, p95Ms: 2.1, p99Ms: 3.0 }],
        });
      }
      return mockFetchJson({});
    });

    const ownerStore = makeTestStore({
      id: 'u1',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      email: 'owner@apex.io',
      name: 'Owner',
      role: 'VENDOR_OWNER',
      assignedWarehouseIds: [],
      permissions: ['orders:read', 'orders:create', 'orders:manage', 'shipments:create', 'audit:read', 'analytics:read'],
    });

    const { unmount } = render(
      <Provider store={ownerStore}>
        <OrdersModule />
      </Provider>
    );
    await waitFor(() => expect(screen.getByText('ORD-9001')).toBeInTheDocument());
    unmount();

    const custStore = makeTestStore({
      id: 'u3',
      tenantId: 'tenant_platform',
      vendorId: null,
      email: 'customer@shopper.io',
      name: 'Alex Rivera',
      role: 'CUSTOMER',
      assignedWarehouseIds: [],
      permissions: ['products:read', 'orders:read', 'orders:create'],
    });
    const { unmount: unmountCust } = render(
      <Provider store={custStore}>
        <CustomerStorefront />
      </Provider>
    );
    await waitFor(() => expect(screen.getByText(/Studio Headphones/i)).toBeInTheDocument());
    fireEvent.click(screen.getByText(/\$299\.99 \+ Add/i));
    expect(screen.getByText(/Shopping Cart \(1\)/i)).toBeInTheDocument();
    unmountCust();

    render(
      <Provider store={ownerStore}>
        <AuditModule />
      </Provider>
    );
    await waitFor(() => expect(screen.getByText('ORDER_CREATED')).toBeInTheDocument());
    expect(screen.getByText(/GET \/api\/v1\/health/i)).toBeInTheDocument();
  });

  it('renders sticky collapsible Layout sidebar with sections and live alert badge', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).includes('/inventory/alerts')) {
        return mockFetchJson({ data: [{ id: 'a1' }, { id: 'a2' }] });
      }
      return mockFetchJson({});
    });

    const ownerStore = makeTestStore({
      id: 'u1',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      email: 'owner@apex.io',
      name: 'Marcus Chen',
      role: 'VENDOR_OWNER',
      assignedWarehouseIds: [],
      permissions: ['analytics:read', 'products:read', 'inventory:read', 'orders:read', 'audit:read'],
    });

    render(
      <Provider store={ownerStore}>
        <Layout>
          <div>Workspace Body</div>
        </Layout>
      </Provider>
    );

    expect(screen.getByText('Operations')).toBeInTheDocument();
    expect(screen.getByText('Governance')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('2')).toBeInTheDocument());

    fireEvent.click(screen.getByTitle('Collapse sidebar'));
    expect(screen.getByTitle('Expand sidebar')).toBeInTheDocument();
  });

  it('supports MFA setup modal, XLSX export button, and client-side TTL cache invalidation', async () => {
    clearClientCache();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const s = String(url);
      if (s.includes('/inventory/alerts')) return mockFetchJson({ data: [] });
      if (s.includes('/auth/mfa/enable')) {
        return mockFetchJson({
          mfaEnabled: true,
          secret: 'JBSWY3DPEHPK3PXP',
          otpauthUri: 'otpauth://totp/CommerceCore:owner@apex.io',
        });
      }
      return mockFetchJson({ data: [{ id: 'vend_apex' }] });
    });

    const ownerStore = makeTestStore({
      id: 'u1',
      tenantId: 'tenant_apex',
      vendorId: 'vend_apex',
      email: 'owner@apex.io',
      name: 'Marcus Chen',
      role: 'VENDOR_OWNER',
      assignedWarehouseIds: [],
      permissions: ['analytics:read', 'products:read', 'inventory:read', 'orders:read', 'audit:read'],
    });

    render(
      <Provider store={ownerStore}>
        <Layout>
          <div>Body</div>
        </Layout>
      </Provider>
    );

    fireEvent.click(screen.getAllByText('Marcus Chen')[0]);
    expect(screen.getByText(/Two-Factor Auth \(RFC 6238 TOTP\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Enable MFA'));
    await waitFor(() => expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument());

    // Client-side TTL cache deduplicates GET /vendors then invalidates on mutation
    fetchMock.mockClear();
    await apiRequest('/vendors', { cacheTtlMs: 30_000 });
    await apiRequest('/vendors', { cacheTtlMs: 30_000 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await apiRequest('/vendors', { method: 'POST', body: '{}' });
    await apiRequest('/vendors', { cacheTtlMs: 30_000 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
