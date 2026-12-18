import { useCallback, useEffect, useState } from 'react';
import { Eye, Plus, Trash2, Truck } from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import { apiRequest } from '../api/client';
import { AppDispatch, RootState } from '../store';
import { showToast } from '../store/platformSlice';
import { Order, OrderStatus, Product } from '../types/api';

const ORDER_STATUS_BADGE: Record<OrderStatus, string> = {
  PENDING: 'bg-amber-500/15 text-amber-300',
  CONFIRMED: 'bg-sky-500/15 text-sky-300',
  PROCESSING: 'bg-indigo-500/15 text-indigo-300',
  READY_TO_SHIP: 'bg-violet-500/15 text-violet-300',
  SHIPPED: 'bg-cyan-500/15 text-cyan-300',
  DELIVERED: 'bg-emerald-500/15 text-emerald-300',
  CANCELLED: 'bg-rose-500/15 text-rose-300',
  FAILED: 'bg-rose-700/20 text-rose-400',
  RETURNED: 'bg-slate-700 text-slate-300',
};

const NEXT_ACTION: Partial<Record<OrderStatus, { label: string; next: OrderStatus }>> = {
  PENDING: { label: 'Confirm', next: 'CONFIRMED' },
  CONFIRMED: { label: 'Process', next: 'PROCESSING' },
  PROCESSING: { label: 'Ready to Ship', next: 'READY_TO_SHIP' },
  SHIPPED: { label: 'Mark Delivered', next: 'DELIVERED' },
  DELIVERED: { label: 'Return', next: 'RETURNED' },
  FAILED: { label: 'Retry', next: 'CONFIRMED' },
};

const WORKFLOW_STAGES: OrderStatus[] = [
  'PENDING',
  'CONFIRMED',
  'PROCESSING',
  'READY_TO_SHIP',
  'SHIPPED',
  'DELIVERED',
];

export function OrdersModule() {
  const dispatch = useDispatch<AppDispatch>();
  const { user } = useSelector((state: RootState) => state.auth);
  const { selectedVendorId } = useSelector((state: RootState) => state.platform);

  const [orders, setOrders] = useState<Order[]>([]);
  const [orderKpis, setOrderKpis] = useState<{
    totalOrders: number;
    totalRevenue: number;
    averageOrderValue: number;
    fulfillmentRate: number;
  } | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [detailOrder, setDetailOrder] = useState<Order | null>(null);

  const [customerName, setCustomerName] = useState('Jordan Lee');
  const [customerEmail, setCustomerEmail] = useState('jordan@enterprise.io');
  const [shipCity, setShipCity] = useState('New York');
  const [shipCountry, setShipCountry] = useState('US');
  const [orderLines, setOrderLines] = useState<Array<{ skuId: string; quantity: number }>>([
    { skuId: '', quantity: 1 },
  ]);

  const [shipOrder, setShipOrder] = useState<Order | null>(null);
  const [carrier, setCarrier] = useState('FedEx Express');
  const [trackingNumber, setTrackingNumber] = useState('');

  const canManage = user?.permissions.includes('orders:manage');
  const canCreate = user?.permissions.includes('orders:create');
  const canShip = user?.permissions.includes('shipments:create');

  const loadOrders = useCallback(async () => {
    if (!selectedVendorId) return;
    try {
      const q = statusFilter ? `?status=${statusFilter}` : '';
      const [ordRes, kpiRes] = await Promise.all([
        apiRequest<{ data: Order[] }>(`/vendors/${selectedVendorId}/orders${q}`),
        apiRequest<{
          totalOrders: number;
          totalRevenue: number;
          averageOrderValue: number;
          fulfillmentRate: number;
        }>(`/vendors/${selectedVendorId}/orders/analytics`),
      ]);
      setOrders(ordRes.data);
      setOrderKpis(kpiRes);
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  }, [selectedVendorId, statusFilter, dispatch]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const openCreateModal = async () => {
    try {
      const res = await apiRequest<{ data: Product[] }>(
        `/vendors/${selectedVendorId}/products?limit=50&status=ACTIVE`
      );
      setProducts(res.data);
      const firstSku = res.data[0]?.skus?.[0]?.id || '';
      setOrderLines([{ skuId: firstSku, quantity: 1 }]);
      setShowCreate(true);
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const validLines = orderLines.filter((l) => l.skuId && l.quantity > 0);
    if (validLines.length === 0) return;
    try {
      await apiRequest(`/vendors/${selectedVendorId}/orders`, {
        method: 'POST',
        body: JSON.stringify({
          customerName,
          customerEmail,
          shippingAddress: { city: shipCity, country: shipCountry },
          items: validLines,
        }),
      });
      dispatch(showToast({ type: 'success', message: 'Order created & inventory reserved' }));
      setShowCreate(false);
      loadOrders();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleTransition = async (orderId: string, status: OrderStatus) => {
    try {
      await apiRequest(`/vendors/${selectedVendorId}/orders/${orderId}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      dispatch(showToast({ type: 'success', message: `Order moved to ${status}` }));
      loadOrders();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleCreateShipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shipOrder) return;
    try {
      await apiRequest(`/vendors/${selectedVendorId}/orders/${shipOrder.id}/shipment`, {
        method: 'POST',
        body: JSON.stringify({
          carrier,
          trackingNumber: trackingNumber.trim() || undefined,
        }),
      });
      dispatch(showToast({ type: 'success', message: 'Shipment created & dispatched' }));
      setShipOrder(null);
      setTrackingNumber('');
      loadOrders();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const openOrderDetail = async (orderId: string) => {
    try {
      const ord = await apiRequest<Order>(
        `/vendors/${selectedVendorId}/orders/${orderId}`
      );
      setDetailOrder(ord);
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const allSkus = products.flatMap((p) =>
    (p.skus || []).map((s) => ({
      id: s.id,
      label: `${p.name} — ${s.skuCode} ($${s.price.toFixed(2)})`,
    }))
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Order Processing Pipeline
          </h1>
          <p className="text-sm text-slate-400">
            Event-driven order state machine, automated inventory allocation &amp; fulfillment.
          </p>
        </div>

        <div className="flex gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 text-xs text-white"
          >
            <option value="">All Statuses</option>
            {Object.keys(ORDER_STATUS_BADGE).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          {canCreate && (
            <button
              onClick={openCreateModal}
              className="flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-white transition"
            >
              <Plus className="h-4 w-4" />
              Create Order
            </button>
          )}
        </div>
      </div>

      {orderKpis && (
        <div className="grid sm:grid-cols-4 gap-3 tabular-nums">
          <div className="rounded-xl bg-slate-900 border border-slate-800 p-4">
            <div className="text-xs text-slate-400">Vendor Orders</div>
            <div className="text-xl font-bold text-white mt-1">{orderKpis.totalOrders}</div>
          </div>
          <div className="rounded-xl bg-slate-900 border border-slate-800 p-4">
            <div className="text-xs text-slate-400">Order Revenue</div>
            <div className="text-xl font-bold text-emerald-300 mt-1">
              ${orderKpis.totalRevenue.toLocaleString()}
            </div>
          </div>
          <div className="rounded-xl bg-slate-900 border border-slate-800 p-4">
            <div className="text-xs text-slate-400">Avg Order Value</div>
            <div className="text-xl font-bold text-white mt-1">
              ${orderKpis.averageOrderValue.toFixed(2)}
            </div>
          </div>
          <div className="rounded-xl bg-slate-900 border border-slate-800 p-4">
            <div className="text-xs text-slate-400">Fulfillment Rate</div>
            <div className="text-xl font-bold text-cyan-300 mt-1">
              {orderKpis.fulfillmentRate}%
            </div>
          </div>
        </div>
      )}

      <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-950/60 text-xs uppercase text-slate-400">
              <tr>
                <th className="px-5 py-3">Order #</th>
                <th className="px-5 py-3">Customer</th>
                <th className="px-5 py-3">Line Items</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Total</th>
                <th className="px-5 py-3 text-right">Workflow Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {orders.map((ord) => {
                const action = NEXT_ACTION[ord.status];
                const canCancel = ['PENDING', 'CONFIRMED', 'READY_TO_SHIP'].includes(
                  ord.status
                );
                const readyToShip = ['READY_TO_SHIP', 'PROCESSING', 'CONFIRMED'].includes(
                  ord.status
                );
                const canFail = ['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED'].includes(
                  ord.status
                );

                return (
                  <tr key={ord.id} className="hover:bg-slate-800/30 transition">
                    <td className="px-5 py-3.5">
                      <div className="font-mono text-xs font-semibold text-indigo-300">
                        {ord.orderNumber}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {new Date(ord.createdAt).toLocaleDateString()}
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="text-white text-xs font-medium">
                        {ord.customerName}
                      </div>
                      <div className="text-[11px] text-slate-400">{ord.customerEmail}</div>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-300">
                      {ord.items.map((item) => (
                        <div key={item.id}>
                          {item.quantity}x {item.productName}{' '}
                          <span className="text-slate-500 font-mono">({item.skuCode})</span>
                        </div>
                      ))}
                      {ord.shipments.length > 0 && (
                        <div className="text-[11px] text-cyan-300 mt-1 font-mono">
                          {ord.shipments[0].carrier}: {ord.shipments[0].trackingNumber}
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${ORDER_STATUS_BADGE[ord.status]}`}
                      >
                        {ord.status}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right font-semibold text-white tabular-nums">
                      ${ord.totalAmount.toFixed(2)}
                    </td>
                    <td className="px-5 py-3.5 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        onClick={() => openOrderDetail(ord.id)}
                        title="Order Details"
                        className="inline-flex items-center text-slate-300 hover:text-white p-1"
                      >
                        <Eye className="h-4 w-4" />
                      </button>
                      {canManage && action && (
                        <button
                          onClick={() => handleTransition(ord.id, action.next)}
                          className="text-xs px-2.5 py-1 rounded bg-indigo-600/25 hover:bg-indigo-600/40 text-indigo-300"
                        >
                          {action.label}
                        </button>
                      )}
                      {canShip && readyToShip && (
                        <button
                          onClick={() => setShipOrder(ord)}
                          className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded bg-cyan-600/20 hover:bg-cyan-600/35 text-cyan-300"
                        >
                          <Truck className="h-3.5 w-3.5" />
                          Ship
                        </button>
                      )}
                      {canManage && canCancel && (
                        <button
                          onClick={() => handleTransition(ord.id, 'CANCELLED')}
                          className="text-xs px-2.5 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300"
                        >
                          Cancel
                        </button>
                      )}
                      {canManage && canFail && (
                        <button
                          onClick={() => handleTransition(ord.id, 'FAILED')}
                          className="text-xs px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-400"
                        >
                          Fail
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {detailOrder && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-2xl w-full space-y-5 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                Order {detailOrder.orderNumber}
              </h3>
              <button
                onClick={() => setDetailOrder(null)}
                className="text-slate-400 hover:text-white"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-6 gap-1.5">
              {WORKFLOW_STAGES.map((stage, idx) => {
                const currentIdx = WORKFLOW_STAGES.indexOf(detailOrder.status);
                const done = currentIdx >= idx;
                return (
                  <div
                    key={stage}
                    className={`rounded-lg px-2 py-1.5 text-center font-mono text-[10px] border ${
                      done
                        ? 'bg-indigo-600/25 border-indigo-500/40 text-indigo-200'
                        : 'bg-slate-950 border-slate-800 text-slate-500'
                    }`}
                  >
                    {stage}
                  </div>
                );
              })}
            </div>

            <div className="grid sm:grid-cols-2 gap-3 bg-slate-950 p-3.5 rounded-xl border border-slate-800">
              <div>
                <div className="text-slate-400 mb-0.5">Customer</div>
                <div className="text-white font-medium">{detailOrder.customerName}</div>
                <div className="text-slate-400">{detailOrder.customerEmail}</div>
              </div>
              <div>
                <div className="text-slate-400 mb-0.5">
                  Payment &amp; Shipping (AES-256 Decrypted)
                </div>
                <div className="text-emerald-300">{detailOrder.paymentStatus}</div>
                <div className="text-slate-300 font-mono text-[11px]">
                  {JSON.stringify(detailOrder.shippingAddress || {})}
                </div>
              </div>
            </div>

            <div className="divide-y divide-slate-800">
              {detailOrder.items.map((i) => (
                <div key={i.id} className="py-2 flex justify-between tabular-nums">
                  <span>
                    {i.quantity}x {i.productName} ({i.skuCode})
                  </span>
                  <span className="font-semibold text-white">
                    ${i.totalPrice.toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleCreateOrder}
            className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-lg w-full space-y-4"
          >
            <h3 className="text-lg font-bold text-white">Create New Order</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Customer Name</label>
                <input
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  required
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Customer Email</label>
                <input
                  type="email"
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                  required
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Shipping City</label>
                <input
                  value={shipCity}
                  onChange={(e) => setShipCity(e.target.value)}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Country</label>
                <input
                  value={shipCountry}
                  onChange={(e) => setShipCountry(e.target.value)}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs text-slate-300 font-medium">Order Line Items</label>
                <button
                  type="button"
                  onClick={() =>
                    setOrderLines((prev) => [
                      ...prev,
                      { skuId: allSkus[0]?.id || '', quantity: 1 },
                    ])
                  }
                  className="text-xs text-indigo-400 hover:text-indigo-300"
                >
                  + Add Line Item
                </button>
              </div>
              {orderLines.map((line, idx) => (
                <div key={idx} className="flex gap-2 items-center">
                  <select
                    value={line.skuId}
                    onChange={(e) =>
                      setOrderLines((prev) =>
                        prev.map((l, i) => (i === idx ? { ...l, skuId: e.target.value } : l))
                      )
                    }
                    className="flex-1 rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white"
                  >
                    {allSkus.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    value={line.quantity}
                    onChange={(e) =>
                      setOrderLines((prev) =>
                        prev.map((l, i) =>
                          i === idx ? { ...l, quantity: Number(e.target.value) } : l
                        )
                      )
                    }
                    className="w-20 rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-2 text-xs text-white"
                  />
                  {orderLines.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setOrderLines((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-rose-400 hover:text-rose-300 p-1"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
              >
                Submit &amp; Reserve Stock
              </button>
            </div>
          </form>
        </div>
      )}

      {shipOrder && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleCreateShipment}
            className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-sm w-full space-y-4"
          >
            <h3 className="text-lg font-bold text-white">
              Dispatch Shipment: {shipOrder.orderNumber}
            </h3>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Carrier</label>
              <select
                value={carrier}
                onChange={(e) => setCarrier(e.target.value)}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              >
                <option value="FedEx Express">FedEx Express</option>
                <option value="UPS Ground">UPS Ground</option>
                <option value="DHL Global">DHL Global</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Tracking Number (optional auto-generate)
              </label>
              <input
                value={trackingNumber}
                onChange={(e) => setTrackingNumber(e.target.value)}
                placeholder="TRK-AUTO-GENERATED"
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShipOrder(null)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-600 text-white"
              >
                Generate Label &amp; Ship
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
