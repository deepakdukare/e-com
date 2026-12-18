import { ReactNode, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Boxes,
  Building2,
  CheckCircle2,
  LogOut,
  Menu,
  Package,
  Plus,
  Radio,
  Shield,
  ShoppingCart,
  Store,
  X,
  XCircle,
} from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import { apiRequest, createPlatformWebSocket } from '../api/client';
import { AppDispatch, RootState } from '../store';
import { logoutUser, setUser } from '../store/authSlice';
import {
  ActiveTab,
  clearToast,
  fetchVendors,
  setActiveTab,
  setSelectedVendorId,
  showToast,
} from '../store/platformSlice';
import { AuthUser, Vendor } from '../types/api';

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
  const [lastEventName, setLastEventName] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showNewVendor, setShowNewVendor] = useState(false);
  const [vName, setVName] = useState('');
  const [vSlug, setVSlug] = useState('');
  const [vEmail, setVEmail] = useState('');

  const [showProfileModal, setShowProfileModal] = useState(false);
  const [profileName, setProfileName] = useState(user?.name || '');

  const handleCreateVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await apiRequest<Vendor>('/vendors', {
        method: 'POST',
        body: JSON.stringify({
          name: vName,
          slug: vSlug || vName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          email: vEmail,
        }),
      });
      dispatch(showToast({ type: 'success', message: `Vendor "${created.name}" onboarded` }));
      setShowNewVendor(false);
      setVName('');
      setVSlug('');
      setVEmail('');
      await dispatch(fetchVendors());
      dispatch(setSelectedVendorId(created.id));
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ user: AuthUser }>('/auth/me', {
        method: 'PUT',
        body: JSON.stringify({ name: profileName }),
      });
      localStorage.setItem('cc_user', JSON.stringify(res.user));
      dispatch(setUser(res.user));
      dispatch(showToast({ type: 'success', message: 'Account profile updated' }));
      setShowProfileModal(false);
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  useEffect(() => {
    const onExpired = () => {
      dispatch(logoutUser());
    };
    window.addEventListener('cc:session-expired', onExpired);
    return () => window.removeEventListener('cc:session-expired', onExpired);
  }, [dispatch]);

  // Section 9.3: 30-minute idle session timeout
  useEffect(() => {
    const TIMEOUT_MS = 30 * 60 * 1000;
    let timer = setTimeout(() => {
      dispatch(logoutUser());
    }, TIMEOUT_MS);

    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        dispatch(logoutUser());
      }, TIMEOUT_MS);
    };

    const events = ['mousedown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((evt) => window.addEventListener(evt, resetTimer, { passive: true }));
    return () => {
      clearTimeout(timer);
      events.forEach((evt) => window.removeEventListener(evt, resetTimer));
    };
  }, [dispatch]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => {
      dispatch(clearToast());
    }, 4500);
    return () => clearTimeout(timer);
  }, [toast, dispatch]);

  useEffect(() => {
    const ws = createPlatformWebSocket(
      (msg) => {
        if (msg.type === 'domain.event' && msg.event) {
          setLastEventName(msg.event.name);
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

  const activeVendorName =
    vendors.find((v) => v.id === selectedVendorId)?.name ||
    user?.tenantId ||
    'Tenant Scoped';

  const activeNavLabel =
    visibleNav.find((n) => n.id === activeTab)?.label || 'Operations Console';

  const sidebarContent = (
    <>
      <div className="p-5 border-b border-slate-800">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center font-bold text-white shadow shadow-indigo-500/25">
              CC
            </div>
            <div>
              <div className="font-bold text-white leading-tight">CommerceCore</div>
              <div className="text-[11px] text-slate-400">Enterprise Platform v1</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden text-slate-400 hover:text-white"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div className="p-4 border-b border-slate-800">
        <div className="flex items-center justify-between mb-1.5">
          <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <Building2 className="h-3.5 w-3.5" />
            {isCustomer ? 'Select Vendor Store' : 'Tenant Scope'}
          </label>
          {user?.role === 'ADMIN' && (
            <button
              type="button"
              onClick={() => setShowNewVendor(true)}
              className="inline-flex items-center gap-0.5 text-[11px] text-indigo-400 hover:text-indigo-300"
            >
              <Plus className="h-3 w-3" />
              New
            </button>
          )}
        </div>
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
          <div className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-slate-200 truncate">
            {activeVendorName}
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
              onClick={() => {
                dispatch(setActiveTab(item.id));
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition ${
                active
                  ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30 shadow-sm'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-800 space-y-3">
        <button
          type="button"
          onClick={() => {
            setProfileName(user?.name || '');
            setShowProfileModal(true);
          }}
          className="w-full text-left rounded-xl bg-slate-950 border border-slate-800 hover:border-slate-700 p-3 transition"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-white truncate">
            <Shield className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            <span className="truncate">{user?.name}</span>
          </div>
          <div className="text-[11px] text-slate-400 truncate mt-0.5">{user?.email}</div>
          <span className="inline-block mt-2 text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-indigo-300">
            {user?.role}
          </span>
        </button>

        <button
          onClick={() => dispatch(logoutUser())}
          className="w-full flex items-center justify-center gap-2 rounded-xl border border-slate-700 hover:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-300 transition"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign Out
        </button>
      </div>
    </>
  );

  return (
    <div className="min-h-screen flex bg-slate-950 text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 bg-slate-900/95 border-r border-slate-800 flex-col shrink-0">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-slate-900 border-r border-slate-800 flex flex-col z-10">
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Context Header */}
        <header className="sticky top-0 z-30 bg-slate-950/85 backdrop-blur border-b border-slate-800/80 px-4 sm:px-6 lg:px-8 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden rounded-lg p-2 bg-slate-900 border border-slate-800 text-slate-300 hover:text-white"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="text-xs text-slate-400 truncate">
              <span className="text-slate-500">{activeVendorName}</span>
              <span className="mx-2 text-slate-700">/</span>
              <span className="text-slate-200 font-medium">{activeNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {lastEventName && (
              <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-mono px-2.5 py-1 rounded-full bg-slate-900 border border-slate-800 text-slate-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                {lastEventName}
              </span>
            )}
            <span
              title={wsConnected ? 'WebSocket live stream connected' : 'WebSocket offline'}
              className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full border ${
                wsConnected
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : 'bg-slate-900 text-slate-400 border-slate-800'
              }`}
            >
              <Radio className="h-3 w-3" />
              {wsConnected ? 'Live Stream' : 'WS Standby'}
            </span>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto">
          {toast && (
            <div className="fixed bottom-5 right-5 z-50 flex items-center gap-3 rounded-xl border px-4 py-3 text-xs sm:text-sm shadow-2xl bg-slate-900/95 backdrop-blur border-slate-700">
              {toast.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              ) : (
                <XCircle className="h-4 w-4 text-rose-400 shrink-0" />
              )}
              <span
                className={
                  toast.type === 'success' ? 'text-emerald-200' : 'text-rose-200'
                }
              >
                {toast.message}
              </span>
              <button
                onClick={() => dispatch(clearToast())}
                className="text-xs text-slate-400 hover:text-white ml-2"
              >
                Dismiss
              </button>
            </div>
          )}
          <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto">{children}</div>
        </main>
      </div>

      {showNewVendor && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleCreateVendor}
            className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-sm w-full space-y-4"
          >
            <h3 className="text-lg font-bold text-white">Onboard New Vendor Tenant</h3>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Vendor Name</label>
              <input
                required
                value={vName}
                onChange={(e) => setVName(e.target.value)}
                placeholder="VoltTech Systems"
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Tenant Slug</label>
              <input
                value={vSlug}
                onChange={(e) => setVSlug(e.target.value)}
                placeholder="volttech-systems"
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Operations Email</label>
              <input
                type="email"
                required
                value={vEmail}
                onChange={(e) => setVEmail(e.target.value)}
                placeholder="ops@volttech.io"
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewVendor(false)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
              >
                Create Vendor
              </button>
            </div>
          </form>
        </div>
      )}

      {showProfileModal && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleUpdateProfile}
            className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-sm w-full space-y-4"
          >
            <h3 className="text-lg font-bold text-white">Account Settings</h3>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Display Name</label>
              <input
                required
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="text-xs text-slate-400">
              Email: <span className="text-slate-200">{user?.email}</span>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
              >
                Save Profile
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
