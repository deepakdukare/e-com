import { useState } from 'react';
import { useForm } from 'react-hook-form';
import {
  ArrowRight,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  Sparkles,
  Store,
  UserPlus,
} from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import { apiRequest, setAuthTokens } from '../api/client';
import { AppDispatch, RootState } from '../store';
import { clearAuthError, loginUser, setUser } from '../store/authSlice';
import { AuthUser } from '../types/api';

interface AuthForm {
  name?: string;
  email: string;
  password: string;
  mfaCode?: string;
}

const DEMO_PERSONAS = [
  {
    label: 'Platform CTO / Admin',
    email: 'admin@platform.io',
    scope: 'All vendors, RBAC, Key Rotation, Audit',
    badge: 'ADMIN',
    pill: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
  },
  {
    label: 'Apex Vendor Owner',
    email: 'owner@apexelectronics.io',
    scope: 'Full catalog, pricing, inventory & orders',
    badge: 'VENDOR_OWNER',
    pill: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  },
  {
    label: 'Apex Vendor Manager',
    email: 'manager@apexelectronics.io',
    scope: 'Orders & analytics (no pricing changes)',
    badge: 'VENDOR_MANAGER',
    pill: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  {
    label: 'Warehouse Manager (EWR-01)',
    email: 'warehouse@apexelectronics.io',
    scope: 'Assigned warehouse inventory & shipping',
    badge: 'WAREHOUSE_MANAGER',
    pill: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  },
  {
    label: 'Nordic Home Owner',
    email: 'owner@nordichome.io',
    scope: 'Isolated tenant: Nordic Home & Living',
    badge: 'VENDOR_OWNER',
    pill: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  {
    label: 'Customer Storefront Buyer',
    email: 'customer@shopper.io',
    scope: 'Browse catalogs, cart, checkout & tracking',
    badge: 'CUSTOMER',
    pill: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
];

export function LoginView() {
  const dispatch = useDispatch<AppDispatch>();
  const { loading, error } = useSelector((state: RootState) => state.auth);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [showPassword, setShowPassword] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<AuthForm>({
    defaultValues: {
      email: 'owner@apexelectronics.io',
      password: 'Password123!',
    },
  });

  const onSubmit = async (data: AuthForm) => {
    dispatch(clearAuthError());
    setRegError(null);
    if (mode === 'login') {
      dispatch(
        loginUser({
          email: data.email,
          password: data.password,
          ...(data.mfaCode ? { mfaCode: data.mfaCode } : {}),
        })
      );
      return;
    }

    try {
      const res = await apiRequest<{
        accessToken: string;
        refreshToken: string;
        user: AuthUser;
      }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          name: data.name || 'New Shopper',
          email: data.email,
          password: data.password,
          role: 'CUSTOMER',
        }),
      });
      setAuthTokens(res.accessToken, res.refreshToken);
      localStorage.setItem('cc_user', JSON.stringify(res.user));
      dispatch(setUser(res.user));
    } catch (err) {
      setRegError((err as Error).message);
    }
  };

  const quickLogin = (email: string) => {
    setMode('login');
    setValue('email', email);
    setValue('password', 'Password123!');
    dispatch(clearAuthError());
    dispatch(loginUser({ email, password: 'Password123!' }));
  };

  return (
    <div className="min-h-screen bg-slate-950 relative overflow-hidden flex items-center justify-center p-4 sm:p-6 lg:p-10">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,_rgba(99,102,241,0.16),_transparent_50%),radial-gradient(ellipse_at_bottom_right,_rgba(16,185,129,0.10),_transparent_50%)]" />

      <div className="relative max-w-5xl w-full grid lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-6 bg-slate-900/90 backdrop-blur border border-slate-800 rounded-2xl p-6 sm:p-8 shadow-2xl flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-3">
                <div className="h-11 w-11 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center text-white shadow-lg shadow-indigo-500/25">
                  <Store className="h-5 w-5" />
                </div>
                <div>
                  <h1 className="text-xl font-bold tracking-tight text-white">CommerceCore</h1>
                  <p className="text-xs text-slate-400">
                    Multi-Vendor E-Commerce &amp; Inventory Platform
                  </p>
                </div>
              </div>
              <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-full bg-indigo-500/10 text-indigo-300 border border-indigo-500/20">
                <Sparkles className="h-3 w-3" />
                v1.0 Enterprise
              </span>
            </div>

            <div className="flex gap-1.5 mb-5 bg-slate-950 p-1 rounded-xl border border-slate-800">
              <button
                type="button"
                onClick={() => setMode('login')}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition ${
                  mode === 'login'
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Sign in to Console
              </button>
              <button
                type="button"
                onClick={() => setMode('register')}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition ${
                  mode === 'register'
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Register Customer
              </button>
            </div>

            {(error || regError) && (
              <div className="mb-4 rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-300">
                {error || regError}
              </div>
            )}

            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Full Name
                  </label>
                  <input
                    {...register('name', { required: mode === 'register' })}
                    placeholder="Samira Patel"
                    className="w-full rounded-xl bg-slate-950 border border-slate-700/80 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Work Email
                </label>
                <input
                  type="email"
                  {...register('email', { required: 'Email is required' })}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700/80 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500"
                />
                {errors.email && (
                  <p className="text-xs text-rose-400 mt-1">{errors.email.message}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    {...register('password', { required: 'Password is required' })}
                    className="w-full rounded-xl bg-slate-950 border border-slate-700/80 pl-3.5 pr-10 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-2.5 text-slate-400 hover:text-white"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {errors.password && (
                  <p className="text-xs text-rose-400 mt-1">{errors.password.message}</p>
                )}
              </div>

              {mode === 'login' && (error?.toLowerCase().includes('mfa') || undefined) && (
                <div>
                  <label className="block text-xs font-medium text-amber-300 mb-1.5">
                    MFA Verification Code (TOTP)
                  </label>
                  <input
                    {...register('mfaCode')}
                    placeholder="123456"
                    className="w-full rounded-xl bg-slate-950 border border-amber-500/50 px-3.5 py-2.5 text-sm text-white font-mono focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-600/20 transition"
              >
                {mode === 'login' ? (
                  <Lock className="h-4 w-4" />
                ) : (
                  <UserPlus className="h-4 w-4" />
                )}
                {loading
                  ? 'Authenticating...'
                  : mode === 'login'
                    ? 'Sign In'
                    : 'Create Customer Account'}
              </button>
            </form>
          </div>

          <div className="mt-6 pt-5 border-t border-slate-800/80 grid grid-cols-2 gap-2 text-[11px] text-slate-400">
            <div className="rounded-lg bg-slate-950/60 border border-slate-800/70 px-3 py-2">
              <span className="text-emerald-400 font-semibold">AES-256-GCM</span> PII at Rest
            </div>
            <div className="rounded-lg bg-slate-950/60 border border-slate-800/70 px-3 py-2">
              <span className="text-indigo-400 font-semibold">Rotating JWT</span> + CSRF
            </div>
          </div>
        </div>

        <div className="lg:col-span-6 bg-slate-900/60 backdrop-blur border border-slate-800 rounded-2xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider">
                <ShieldCheck className="h-4 w-4" />
                Quick Demo Personas
              </div>
              <span className="text-[11px] font-mono text-slate-400">
                Password: Password123!
              </span>
            </div>
            <p className="text-xs text-slate-400 mb-4">
              Select any persona to inspect multi-tenant isolation, RBAC enforcement, and live workflows:
            </p>
            <div className="space-y-2">
              {DEMO_PERSONAS.map((persona) => (
                <button
                  key={persona.email}
                  type="button"
                  onClick={() => quickLogin(persona.email)}
                  className="w-full text-left rounded-xl bg-slate-950/80 hover:bg-slate-800/70 border border-slate-800 hover:border-indigo-500/40 p-3 transition group flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-white group-hover:text-indigo-300 truncate">
                        {persona.label}
                      </span>
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded-full border shrink-0 ${persona.pill}`}
                      >
                        {persona.badge}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5 truncate">
                      {persona.email} · <span className="text-slate-500">{persona.scope}</span>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 text-slate-600 group-hover:text-indigo-400 shrink-0 transition-transform group-hover:translate-x-0.5" />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
