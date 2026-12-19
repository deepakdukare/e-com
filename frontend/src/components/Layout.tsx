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
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Radio,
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
  section: 'Operations' | 'Governance';
  icon: typeof BarChart3;
  permission?: string;
}> = [
  { id: 'analytics', label: 'Executive BI', section: 'Operations', icon: BarChart3, permission: 'analytics:read' },
  { id: 'catalog', label: 'Product Catalog', section: 'Operations', icon: Package, permission: 'products:read' },
  { id: 'inventory', label: 'Inventory', section: 'Operations', icon: Boxes, permission: 'inventory:read' },
  { id: 'orders', label: 'Order Pipeline', section: 'Operations', icon: ShoppingCart, permission: 'orders:read' },
  { id: 'audit', label: 'Audit & Telemetry', section: 'Governance', icon: Activity, permission: 'audit:read' },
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
  const [collapsed, setCollapsed] = useState(false);
  const [alertCount, setAlertCount] = useState(0);
  const [showNewVendor, setShowNewVendor] = useState(false);
  const [vName, setVName] = useState('');
  const [vSlug, setVSlug] = useState('');
  const [vEmail, setVEmail] = useState('');

  const [showProfileModal, setShowProfileModal] = useState(false);
  const [profileName, setProfileName] = useState(user?.name || '');
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [mfaVerifyCode, setMfaVerifyCode] = useState('');
  const [mfaVerified, setMfaVerified] = useState(false);

  const handleEnableMfa = async () => {
    try {
      const res = await apiRequest<{ mfaEnabled: boolean; secret: string; otpauthUri: string }>(
        '/auth/mfa/enable',
        { method: 'POST' }
      );
      setMfaSetup({ secret: res.secret, otpauthUri: res.otpauthUri });
      setMfaVerified(false);
      dispatch(showToast({ type: 'success', message: 'TOTP MFA enabled for your account' }));
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleVerifyMfa = async () => {
    try {
      const res = await apiRequest<{ verified: boolean }>('/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({ code: mfaVerifyCode }),
      });
      if (res.verified) {
        setMfaVerified(true);
        dispatch(showToast({ type: 'success', message: 'TOTP MFA code verified' }));
      }
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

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

  useEffect(() => {
    if (!user || isCustomer || !selectedVendorId || !user.permissions.includes('inventory:read')) {
      setAlertCount(0);
      return;
    }
    apiRequest<{ data: unknown[] }>(`/inventory/alerts?vendorId=${selectedVendorId}`)
      .then((res) => setAlertCount(res.data?.length || 0))
      .catch(() => setAlertCount(0));
  }, [user, isCustomer, selectedVendorId, lastEventName]);

  const visibleNav = isCustomer
    ? [{ id: 'catalog' as ActiveTab, label: 'Storefront & Orders', section: 'Operations' as const, icon: Store }]
    : NAV_ITEMS.filter(
        (item) => !item.permission || user?.permissions.includes(item.permission)
      );

  const initials = (user?.name || 'U')
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const activeVendorName =
    vendors.find((v) => v.id === selectedVendorId)?.name ||
    user?.tenantId ||
    'Tenant Scoped';

  const activeNavLabel =
    visibleNav.find((n) => n.id === activeTab)?.label || 'Operations Console';

  const renderSidebarContent = (isCompact = false) => {
    const sections: Array<'Operations' | 'Governance'> = ['Operations', 'Governance'];

    return (
      <div className="flex flex-col h-full bg-slate-900/95">
        {/* Brand Header */}
        <div className={`h-14 border-b border-slate-800/80 flex items-center ${isCompact ? 'justify-center px-2' : 'justify-between px-4'}`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center text-xs font-bold text-white shadow-md shadow-indigo-500/25 shrink-0">
              CC
            </div>
            {!isCompact && (
              <div className="min-w-0">
                <div className="text-sm font-bold text-white tracking-tight truncate">
                  CommerceCore
                </div>
                <div className="text-[10px] text-slate-400 truncate">
                  Multi-Tenant Ops
                </div>
              </div>
            )}
          </div>

          {!isCompact && (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              title="Collapse sidebar"
              className="hidden lg:inline-flex p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 transition"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Expand button when collapsed */}
        {isCompact && (
          <div className="hidden lg:flex justify-center py-2.5 border-b border-slate-800/80">
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              title="Expand sidebar"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 transition"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Tenant Switcher */}
        {!isCompact ? (
          <div className="px-4 py-3.5 border-b border-slate-800/80">
            <div className="flex items-center justify-between mb-1.5">
              <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                <Building2 className="h-3 w-3 text-indigo-400" />
                {isCustomer ? 'Vendor Store' : 'Tenant Scope'}
              </span>
              {user?.role === 'ADMIN' && (
                <button
                  type="button"
                  onClick={() => setShowNewVendor(true)}
                  className="inline-flex items-center gap-0.5 text-[11px] font-medium text-indigo-400 hover:text-indigo-300"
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
                className="w-full rounded-lg bg-slate-950/80 border border-slate-800 hover:border-slate-700 px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500 transition"
              >
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            ) : (
              <div className="rounded-lg bg-slate-950/60 border border-slate-800/80 px-2.5 py-1.5 text-xs text-slate-200 truncate">
                {activeVendorName}
              </div>
            )}
          </div>
        ) : (
          <div className="py-3 border-b border-slate-800/80 flex justify-center" title={activeVendorName}>
            <div className="h-8 w-8 rounded-lg bg-slate-950 border border-slate-800 flex items-center justify-center text-indigo-400">
              <Building2 className="h-4 w-4" />
            </div>
          </div>
        )}

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
          {sections.map((section) => {
            const items = visibleNav.filter((i) => i.section === section);
            if (items.length === 0) return null;
            return (
              <div key={section} className="space-y-1">
                {!isCompact && (
                  <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {section}
                  </div>
                )}
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = isCustomer || activeTab === item.id;
                  const showBadge = item.id === 'inventory' && alertCount > 0;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        dispatch(setActiveTab(item.id));
                        setMobileMenuOpen(false);
                      }}
                      title={isCompact ? item.label : undefined}
                      className={`relative w-full flex items-center ${
                        isCompact ? 'justify-center px-2' : 'justify-between px-3'
                      } py-2 rounded-lg text-[13px] font-medium transition group ${
                        active
                          ? 'bg-indigo-500/15 text-white'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                      }`}
                    >
                      {active && (
                        <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r bg-indigo-400" />
                      )}
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            active
                              ? 'text-indigo-400'
                              : 'text-slate-500 group-hover:text-slate-300'
                          }`}
                        />
                        {!isCompact && <span className="truncate">{item.label}</span>}
                      </span>
                      {!isCompact && showBadge && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 tabular-nums">
                          {alertCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* Compact Profile & Sign Out Footer */}
        <div className="p-3 border-t border-slate-800/80">
          {isCompact ? (
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setProfileName(user?.name || '');
                  setShowProfileModal(true);
                }}
                title={`${user?.name} (${user?.role})`}
                className="h-8 w-8 rounded-full bg-indigo-600/25 border border-indigo-500/40 text-xs font-semibold text-indigo-200 flex items-center justify-center"
              >
                {initials}
              </button>
              <button
                onClick={() => dispatch(logoutUser())}
                title="Sign Out"
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-slate-800/70 transition"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-950/70 border border-slate-800/80 px-2.5 py-2">
              <button
                type="button"
                onClick={() => {
                  setProfileName(user?.name || '');
                  setShowProfileModal(true);
                }}
                className="flex items-center gap-2.5 min-w-0 text-left group"
              >
                <div className="h-8 w-8 rounded-full bg-gradient-to-br from-indigo-500/30 to-violet-500/30 border border-indigo-500/40 text-xs font-semibold text-indigo-200 flex items-center justify-center shrink-0">
                  {initials}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate group-hover:text-indigo-300 transition">
                    {user?.name}
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 truncate">
                    {user?.role}
                  </div>
                </div>
              </button>
              <button
                onClick={() => dispatch(logoutUser())}
                title="Sign Out"
                aria-label="Sign Out"
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-slate-800 transition shrink-0"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen flex bg-slate-950 text-slate-100">
      {/* Sticky Desktop Sidebar */}
      <aside
        className={`hidden lg:block sticky top-0 h-screen border-r border-slate-800/80 shrink-0 transition-all duration-200 ${
          collapsed ? 'w-[68px]' : 'w-64'
        }`}
      >
        {renderSidebarContent(collapsed)}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] h-full border-r border-slate-800 z-10">
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Context Header */}
        <header className="sticky top-0 z-30 h-14 bg-slate-950/85 backdrop-blur border-b border-slate-800/80 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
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
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-200">
                  Two-Factor Auth (RFC 6238 TOTP)
                </span>
                <button
                  type="button"
                  onClick={handleEnableMfa}
                  className="text-[11px] px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-300 border border-emerald-500/30"
                >
                  {mfaSetup ? 'Regenerate MFA' : 'Enable MFA'}
                </button>
              </div>
              {mfaSetup && (
                <div className="space-y-2 text-[11px]">
                  <div className="text-slate-400 break-all font-mono">
                    Secret: <span className="text-amber-300">{mfaSetup.secret}</span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={mfaVerifyCode}
                      onChange={(e) => setMfaVerifyCode(e.target.value)}
                      placeholder="6-digit code"
                      className="flex-1 rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1 text-xs text-white font-mono"
                    />
                    <button
                      type="button"
                      onClick={handleVerifyMfa}
                      className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs"
                    >
                      Verify
                    </button>
                  </div>
                  {mfaVerified && (
                    <div className="text-emerald-400">MFA verification confirmed.</div>
                  )}
                </div>
              )}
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
