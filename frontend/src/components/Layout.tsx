import { ReactNode, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Boxes,
  Building2,
  LogOut,
  Package,
  Radio,
  Shield,
  ShoppingCart,
  Store,
} from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import { createPlatformWebSocket } from '../api/client';
import { AppDispatch, RootState } from '../store';
import { logoutUser } from '../store/authSlice';
import {
  ActiveTab,
  clearToast,
  setActiveTab,
  setSelectedVendorId,
  showToast,
} from '../store/platformSlice';

const NAV_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  icon: typeof BarChart3;
  permission?: string;
}> = [
  { id: 'analytics', label: 'Executive BI (6 Views)', icon: BarChart3, permission: 'analytics:read' },
  { id: 'catalog', label: 'Product Catalog', icon: Package, permission: 'products:read' },
  { id: 'inventory', label: 'Inventory & Warehouses', icon: Boxes, permission: 'inventory:read' },
  { id: 'orders', label: 'Order Pipeline', icon: ShoppingCart, permission: 'orders:read' },
  { id: 'audit', label: 'Audit, Metrics & Events', icon: Activity, permission: 'audit:read' },
];

export function Layout({ children }: { children: ReactNode }) {
  const dispatch = useDispatch<AppDispatch>();
  const { user } = useSelector((state: RootState) => state.auth);
  const { vendors, selectedVendorId, activeTab, toast } = useSelector(
    (state: RootState) => state.platform
  );
  const [wsConnected, setWsConnected] = useState(false);

  useEffect(() => {
    const ws = createPlatformWebSocket(
      (msg) => {
        if (msg.type === 'domain.event' && msg.event) {
          dispatch(
            showToast({
              type: 'success',
              message: `Live Event: ${msg.event.name}`,
            })
          );
        }
      },
      (connected) => setWsConnected(connected)
    );
    return () => {
      ws?.close();
    };
  }, [dispatch, user?.id]);

  const isCustomer = user?.role === 'CUSTOMER';
  const visibleNav = isCustomer
    ? [{ id: 'catalog' as ActiveTab, label: 'Storefront & Orders', icon: Store }]
    : NAV_ITEMS.filter(
        (item) => !item.permission || user?.permissions.includes(item.permission)
      );

  return (
    <div className="min-h-screen flex bg-slate-950 text-slate-100">
      <aside className="w-64 bg-slate-900 border-r border-slate-800 flex flex-col shrink-0">
        <div className="p-5 border-b border-slate-800">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-lg bg-indigo-600 flex items-center justify-center font-bold text-white">
                CC
              </div>
              <div>
                <div className="font-bold text-white leading-tight">CommerceCore</div>
                <div className="text-[11px] text-slate-400">Enterprise Platform v1</div>
              </div>
            </div>
            <span
              title={wsConnected ? 'WebSocket live stream connected' : 'WebSocket offline'}
              className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full border ${
                wsConnected
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              <Radio className="h-2.5 w-2.5" />
              {wsConnected ? 'Live' : 'WS'}
            </span>
          </div>
        </div>

        <div className="p-4 border-b border-slate-800">
          <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
            <Building2 className="h-3.5 w-3.5" />
            {isCustomer ? 'Select Vendor Store' : 'Tenant Scope'}
          </label>
          {(user?.role === 'ADMIN' || isCustomer) && vendors.length > 0 ? (
            <select
              value={selectedVendorId}
              onChange={(e) => dispatch(setSelectedVendorId(e.target.value))}
              className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            >
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          ) : (
            <div className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-slate-200">
              {vendors.find((v) => v.id === selectedVendorId)?.name ||
                user?.tenantId ||
                'Tenant Scoped'}
            </div>
          )}
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = isCustomer || activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => dispatch(setActiveTab(item.id))}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition ${
                  active
                    ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-3">
          <div className="rounded-lg bg-slate-950 border border-slate-800 p-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-white truncate">
              <Shield className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
              <span className="truncate">{user?.name}</span>
            </div>
            <div className="text-[11px] text-slate-400 truncate mt-0.5">{user?.email}</div>
            <span className="inline-block mt-2 text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-indigo-300">
              {user?.role}
            </span>
          </div>

          <button
            onClick={() => dispatch(logoutUser())}
            className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-700 hover:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-300 transition"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto">
        {toast && (
          <div className="fixed top-4 right-4 z-50 flex items-center gap-3 rounded-xl border px-4 py-3 text-sm shadow-xl bg-slate-900 border-slate-700">
            <span
              className={
                toast.type === 'success' ? 'text-emerald-400' : 'text-rose-400'
              }
            >
              {toast.message}
            </span>
            <button
              onClick={() => dispatch(clearToast())}
              className="text-xs text-slate-400 hover:text-white"
            >
              Dismiss
            </button>
          </div>
        )}
        <div className="p-6 lg:p-8 max-w-7xl mx-auto">{children}</div>
      </main>
    </div>
  );
}
