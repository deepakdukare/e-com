import { useCallback, useEffect, useState } from 'react';
import { PackageCheck, ShoppingBag, ShoppingCart } from 'lucide-react';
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
  const [shippingCity, setShippingCity] = useState('San Francisco');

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

  const checkout = async () => {
    if (cart.length === 0 || !user) return;
    try {
      await apiRequest(`/vendors/${selectedVendorId}/orders`, {
        method: 'POST',
        body: JSON.stringify({
          customerName: user.name,
          customerEmail: user.email,
          shippingAddress: { city: shippingCity, country: 'US' },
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

  const cartTotal = cart.reduce((s, c) => s + c.sku.price * c.quantity, 0);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Customer Storefront &amp; Orders</h1>
          <p className="text-sm text-slate-400">
            Browse verified vendor products, place orders, and track fulfillment in real time.
          </p>
        </div>
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 grid sm:grid-cols-2 gap-4">
          {products.map((p) => (
            <div
              key={p.id}
              className="rounded-xl bg-slate-900 border border-slate-800 p-5 flex flex-col justify-between gap-4"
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
                      className="rounded-md bg-indigo-600 hover:bg-indigo-500 px-2.5 py-1 font-semibold text-white"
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
            <div className="space-y-2">
              {cart.map((c) => (
                <div key={c.sku.id} className="flex justify-between text-xs">
                  <span className="text-slate-300">
                    {c.quantity}x {c.sku.skuCode}
                  </span>
                  <span className="text-white font-semibold">
                    ${(c.sku.price * c.quantity).toFixed(2)}
                  </span>
                </div>
              ))}
              <div className="pt-2 border-t border-slate-800">
                <label className="block text-[11px] text-slate-400 mb-1">
                  Shipping City (Encrypted at rest with AES-256)
                </label>
                <input
                  value={shippingCity}
                  onChange={(e) => setShippingCity(e.target.value)}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs text-white"
                />
              </div>
              <div className="flex justify-between text-sm font-bold text-white pt-2">
                <span>Total</span>
                <span>${cartTotal.toFixed(2)}</span>
              </div>
              <button
                onClick={checkout}
                className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 py-2 text-xs font-semibold text-white"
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
                </div>
                <div className="text-right">
                  <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 font-semibold">
                    {ord.status}
                  </span>
                  <div className="text-white font-semibold mt-1">
                    ${ord.totalAmount.toFixed(2)}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
