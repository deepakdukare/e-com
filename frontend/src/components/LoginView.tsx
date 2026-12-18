import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Lock, ShieldCheck, Store, UserPlus } from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import { apiRequest, setAuthTokens } from '../api/client';
import { AppDispatch, RootState } from '../store';
import { clearAuthError, loginUser, setUser } from '../store/authSlice';
import { AuthUser } from '../types/api';

interface AuthForm {
  name?: string;
  email: string;
  password: string;
}

const DEMO_PERSONAS = [
  {
    label: 'Platform CTO / Admin',
    email: 'admin@platform.io',
    scope: 'All vendors, RBAC, Key Rotation, Audit',
    badge: 'ADMIN',
  },
  {
    label: 'Apex Vendor Owner',
    email: 'owner@apexelectronics.io',
    scope: 'Full catalog, pricing, inventory & orders',
    badge: 'VENDOR_OWNER',
  },
  {
    label: 'Apex Vendor Manager',
    email: 'manager@apexelectronics.io',
    scope: 'Orders & analytics (no pricing changes)',
    badge: 'VENDOR_MANAGER',
  },
  {
    label: 'Warehouse Manager (EWR-01)',
    email: 'warehouse@apexelectronics.io',
    scope: 'Assigned warehouse inventory & shipping',
    badge: 'WAREHOUSE_MANAGER',
  },
  {
    label: 'Nordic Home Owner',
    email: 'owner@nordichome.io',
    scope: 'Isolated tenant: Nordic Home & Living',
    badge: 'VENDOR_OWNER',
  },
  {
    label: 'Customer Storefront Buyer',
    email: 'customer@shopper.io',
    scope: 'Browse catalogs, cart, checkout & tracking',
    badge: 'CUSTOMER',
  },
];

export function LoginView() {
  const dispatch = useDispatch<AppDispatch>();
  const { loading, error } = useSelector((state: RootState) => state.auth);
  const [mode, setMode] = useState<'login' | 'register'>('login');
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
      dispatch(loginUser({ email: data.email, password: data.password }));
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
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6">
      <div className="max-w-5xl w-full grid md:grid-cols-2 gap-8 items-start">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 shadow-2xl">
          <div className="flex items-center gap-3 mb-6">
            <div className="h-11 w-11 rounded-xl bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
              <Store className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">CommerceCore</h1>
              <p className="text-xs text-slate-400">
                Multi-Vendor E-Commerce &amp; Inventory Platform
              </p>
            </div>
          </div>

          <div className="flex gap-2 mb-5 bg-slate-950 p-1 rounded-lg border border-slate-800">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`flex-1 py-1.5 rounded-md text-xs font-medium transition ${
                mode === 'login' ? 'bg-indigo-600 text-white' : 'text-slate-400'
              }`}
            >
              Sign in to Console
            </button>
            <button
              type="button"
              onClick={() => setMode('register')}
              className={`flex-1 py-1.5 rounded-md text-xs font-medium transition ${
                mode === 'register' ? 'bg-indigo-600 text-white' : 'text-slate-400'
              }`}
            >
              Register Customer
            </button>
          </div>

          <p className="text-sm text-slate-400 mb-6">
            Rotating HMAC-SHA256 JWTs, refresh-token reuse detection &amp; CSRF protection.
          </p>

          {(error || regError) && (
            <div className="mb-4 rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-300">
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
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500"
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
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500"
              />
              {errors.email && (
                <p className="text-xs text-rose-400 mt-1">{errors.email.message}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Password
              </label>
              <input
                type="password"
                {...register('password', { required: 'Password is required' })}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500"
              />
              {errors.password && (
                <p className="text-xs text-rose-400 mt-1">{errors.password.message}</p>
              )}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-4 py-2.5 text-sm font-semibold text-white transition"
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

        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6">
          <div className="flex items-center gap-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider mb-3">
            <ShieldCheck className="h-4 w-4" />
            Quick Demo Accounts (Password: Password123!)
          </div>
          <p className="text-xs text-slate-400 mb-4">
            Test role-based access control, multi-tenant isolation, and storefront checkout in one click:
          </p>
          <div className="space-y-2">
            {DEMO_PERSONAS.map((persona) => (
              <button
                key={persona.email}
                type="button"
                onClick={() => quickLogin(persona.email)}
                className="w-full text-left rounded-xl bg-slate-950/80 hover:bg-slate-800/80 border border-slate-800 hover:border-indigo-500/40 p-3 transition group"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-white group-hover:text-indigo-300">
                    {persona.label}
                  </span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/20">
                    {persona.badge}
                  </span>
                </div>
                <div className="text-xs text-slate-400 mt-0.5">{persona.email}</div>
                <div className="text-[11px] text-slate-500">{persona.scope}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
