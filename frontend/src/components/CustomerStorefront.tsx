import { useCallback, useEffect, useState } from 'react';
import {
  Download,
  Minus,
  PackageCheck,
  Plus,
  Search,
  ShoppingBag,
  ShoppingCart,
} from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import { apiRequest } from '../api/client';
import { AppDispatch, RootState } from '../store';
import { showToast } from '../store/platformSlice';
import { Order, Product, SKU } from '../types/api';

interface CartItem {
  productName: string;
  sku: SKU;
  quantity: number;
}

export function CustomerStorefront() {
  const dispatch = useDispatch<AppDispatch>();
  const { user } = useSelector((state: RootState) => state.auth);
  const { selectedVendorId } = useSelector((state: RootState) => state.platform);
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [street, setStreet] = useState('450 Market St');
  const [shippingCity, setShippingCity] = useState('San Francisco');
  const [country, setCountry] = useState('US');

  const loadStore = useCallback(async () => {
    if (!selectedVendorId) return;
    try {
      const [prodRes, ordRes] = await Promise.all([
        apiRequest<{ data: Product[] }>(
          `/vendors/${selectedVendorId}/products?status=ACTIVE&limit=50`
        ),
        apiRequest<{ data: Order[] }>(`/vendors/${selectedVendorId}/orders`),
      ]);
      setProducts(prodRes.data);
      setOrders(ordRes.data);
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  }, [selectedVendorId, dispatch]);

  useEffect(() => {
    setCart([]);
    loadStore();
  }, [loadStore]);

  const addToCart = (product: Product, sku: SKU) => {
    setCart((prev) => {
      const existing = prev.find((i) => i.sku.id === sku.id);
      if (existing) {
        return prev.map((i) =>
          i.sku.id === sku.id ? { ...i, quantity: i.quantity + 1 } : i
        );
      }
      return [...prev, { productName: product.name, sku, quantity: 1 }];
    });
  };

  const updateCartQty = (skuId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.sku.id === skuId ? { ...c, quantity: c.quantity + delta } : c))
        .filter((c) => c.quantity > 0)
    );
  };

  const checkout = async () => {
    if (cart.length === 0 || !user) return;
    try {
      await apiRequest(`/vendors/${selectedVendorId}/orders`, {
        method: 'POST',
        body: JSON.stringify({
          customerName: user.name,
          customerEmail: user.email,
          shippingAddress: { street, city: shippingCity, country },
          items: cart.map((c) => ({ skuId: c.sku.id, quantity: c.quantity })),
        }),
      });
      dispatch(showToast({ type: 'success', message: 'Order placed & stock reserved!' }));
      setCart([]);
      loadStore();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const exportGdprData = async () => {
    try {
      const data = await apiRequest<Record<string, unknown>>('/auth/export-my-data');
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gdpr-my-data.json`;
      a.click();
      URL.revokeObjectURL(url);
      dispatch(showToast({ type: 'success', message: 'GDPR personal data exported' }));
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const cancelMyOrder = async (orderId: string) => {
    try {
      await apiRequest(`/vendors/${selectedVendorId}/orders/${orderId}/cancel`, {
        method: 'POST',
      });
      dispatch(showToast({ type: 'success', message: 'Order cancelled & stock released' }));
      loadStore();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const filteredProducts = searchQuery.trim()
    ? products.filter(
        (p) =>
          p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          p.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
          p.sku.toLowerCase().includes(searchQuery.toLowerCase())
      )
    : products;

  const cartTotal = cart.reduce((s, c) => s + c.sku.price * c.quantity, 0);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Customer Storefront &amp; Orders
          </h1>
          <p className="text-sm text-slate-400">
            Browse verified vendor products, place orders, and track fulfillment in real time.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-500 absolute left-3 top-2.5" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter catalog..."
              className="rounded-lg bg-slate-900 border border-slate-800 pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
          <button
            onClick={exportGdprData}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs text-slate-200"
          >
            <Download className="h-3.5 w-3.5" />
            Export My Data (GDPR)
          </button>
        </div>
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 grid sm:grid-cols-2 gap-4">
          {filteredProducts.map((p) => (
            <div
              key={p.id}
              className="rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 transition p-5 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="font-semibold text-white">{p.name}</div>
                <p className="text-xs text-slate-400 mt-1">{p.description}</p>
              </div>
              <div className="space-y-2">
                {(p.skus || []).map((sku) => (
                  <div
                    key={sku.id}
                    className="flex items-center justify-between rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-mono text-indigo-300">{sku.skuCode}</span>
                      <div className="text-slate-400">
                        {Object.values(sku.variantAttributes || {}).join(' · ') || 'Standard'}
                      </div>
                    </div>
                    <button
                      onClick={() => addToCart(p, sku)}
                      className="rounded-md bg-indigo-600 hover:bg-indigo-500 px-2.5 py-1 font-semibold text-white tabular-nums"
                    >
                      ${sku.price.toFixed(2)} + Add
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="rounded-xl bg-slate-900 border border-slate-800 p-5 h-fit space-y-4">
          <div className="flex items-center gap-2 font-semibold text-white">
            <ShoppingCart className="h-4 w-4 text-indigo-400" />
            Shopping Cart ({cart.reduce((s, c) => s + c.quantity, 0)})
          </div>
          {cart.length === 0 ? (
            <p className="text-xs text-slate-400">Add SKUs from the catalog to place an order.</p>
          ) : (
            <div className="space-y-3">
              {cart.map((c) => (
                <div key={c.sku.id} className="flex items-center justify-between text-xs gap-2">
                  <div className="min-w-0">
                    <div className="text-slate-200 truncate">{c.productName}</div>
                    <div className="font-mono text-[11px] text-slate-400">{c.sku.skuCode}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => updateCartQty(c.sku.id, -1)}
                      className="p-1 rounded bg-slate-800 hover:bg-slate-700"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="w-5 text-center tabular-nums">{c.quantity}</span>
                    <button
                      onClick={() => updateCartQty(c.sku.id, 1)}
                      className="p-1 rounded bg-slate-800 hover:bg-slate-700"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                    <span className="text-white font-semibold ml-1 tabular-nums">
                      ${(c.sku.price * c.quantity).toFixed(2)}
                    </span>
                  </div>
                </div>
              ))}
              <div className="pt-3 border-t border-slate-800 space-y-2">
                <label className="block text-[11px] text-slate-400">
                  Shipping Address (Encrypted at rest with AES-256-GCM)
                </label>
                <input
                  value={street}
                  onChange={(e) => setStreet(e.target.value)}
                  placeholder="Street"
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs text-white"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={shippingCity}
                    onChange={(e) => setShippingCity(e.target.value)}
                    placeholder="City"
                    className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs text-white"
                  />
                  <input
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    placeholder="Country"
                    className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs text-white"
                  />
                </div>
              </div>
              <div className="flex justify-between text-sm font-bold text-white pt-2 tabular-nums">
                <span>Total</span>
                <span>${cartTotal.toFixed(2)}</span>
              </div>
              <button
                onClick={checkout}
                className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 py-2 text-xs font-semibold text-white transition"
              >
                Place Order
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center gap-2 text-sm font-semibold text-white">
          <PackageCheck className="h-4 w-4 text-emerald-400" />
          My Orders ({orders.length})
        </div>
        <div className="divide-y divide-slate-800">
          {orders.length === 0 ? (
            <div className="p-5 text-xs text-slate-400 flex items-center gap-2">
              <ShoppingBag className="h-4 w-4" />
              No orders yet for this vendor store.
            </div>
          ) : (
            orders.map((ord) => (
              <div key={ord.id} className="px-5 py-3.5 flex flex-wrap justify-between gap-4 text-xs">
                <div>
                  <span className="font-mono font-semibold text-indigo-300">
                    {ord.orderNumber}
                  </span>
                  <div className="text-slate-400 mt-0.5">
                    {ord.items.map((i) => `${i.quantity}x ${i.productName}`).join(', ')}
                  </div>
                  {ord.shipments.length > 0 && (
                    <div className="font-mono text-[11px] text-cyan-300 mt-0.5">
                      Tracking: {ord.shipments[0].carrier} — {ord.shipments[0].trackingNumber}
                    </div>
                  )}
                </div>
                <div className="text-right tabular-nums flex flex-col items-end gap-1">
                  <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 font-semibold">
                    {ord.status}
                  </span>
                  <div className="text-white font-semibold">
                    ${ord.totalAmount.toFixed(2)}
                  </div>
                  {ord.status === 'PENDING' && (
                    <button
                      onClick={() => cancelMyOrder(ord.id)}
                      className="text-[11px] px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300"
                    >
                      Cancel Order
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
