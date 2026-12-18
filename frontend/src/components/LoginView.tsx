import { useForm } from 'react-hook-form';
import { Lock, ShieldCheck, Store } from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import { AppDispatch, RootState } from '../store';
import { clearAuthError, loginUser } from '../store/authSlice';

interface LoginForm {
  email: string;
  password: string;
}

const DEMO_PERSONAS = [
  {
    label: 'Platform CTO / Admin',
    email: 'admin@platform.io',
    scope: 'All vendors, RBAC, Audit',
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
];

export function LoginView() {
  const dispatch = useDispatch<AppDispatch>();
  const { loading, error } = useSelector((state: RootState) => state.auth);
  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<LoginForm>({
    defaultValues: {
      email: 'owner@apexelectronics.io',
      password: 'Password123!',
    },
  });

  const onSubmit = (data: LoginForm) => {
    dispatch(clearAuthError());
    dispatch(loginUser(data));
  };

  const quickLogin = (email: string) => {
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

          <h2 className="text-lg font-semibold text-white mb-1">Sign in to Console</h2>
          <p className="text-sm text-slate-400 mb-6">
            JWT authentication with refresh-token rotation &amp; multi-tenant RBAC.
          </p>

          {error && (
            <div className="mb-4 rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-300">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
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
              <Lock className="h-4 w-4" />
              {loading ? 'Authenticating...' : 'Sign In'}
            </button>
          </form>
        </div>

        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-6">
          <div className="flex items-center gap-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider mb-3">
            <ShieldCheck className="h-4 w-4" />
            Quick Demo Accounts (Password: Password123!)
          </div>
          <p className="text-xs text-slate-400 mb-4">
            Test role-based access control and multi-tenant isolation in one click:
          </p>
          <div className="space-y-2.5">
            {DEMO_PERSONAS.map((persona) => (
              <button
                key={persona.email}
                type="button"
                onClick={() => quickLogin(persona.email)}
                className="w-full text-left rounded-xl bg-slate-950/80 hover:bg-slate-800/80 border border-slate-800 hover:border-indigo-500/40 p-3.5 transition group"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-white group-hover:text-indigo-300">
                    {persona.label}
                  </span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/20">
                    {persona.badge}
                  </span>
                </div>
                <div className="text-xs text-slate-400 mt-1">{persona.email}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">{persona.scope}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
