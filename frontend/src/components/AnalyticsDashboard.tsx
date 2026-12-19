import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Calendar,
  DollarSign,
  Download,
  FileText,
  PackageCheck,
  ShoppingBag,
  TrendingUp,
} from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import { apiRequest } from '../api/client';
import { AppDispatch, RootState } from '../store';
import { showToast } from '../store/platformSlice';
import { InventoryTurnoverItem, SalesDashboardData, TopSeller } from '../types/api';

type BiTab =
  | 'sales'
  | 'inventory'
  | 'orders'
  | 'products'
  | 'customers'
  | 'financial';

interface InventoryHealthData {
  totalOnHand: number;
  totalReserved: number;
  lowStockSkus: number;
  outOfStockSkus: number;
  averageTurnover: number;
  shrinkageRate: number;
  turnoverItems: InventoryTurnoverItem[];
}

interface OrderPerfData {
  totalOrders: number;
  fulfillmentRate: number;
  returnRate: number;
  cancellationRate: number;
  failureCount: number;
  avgDeliveryHours: number;
}

interface ProductAnalyticsData {
  topSellers: TopSeller[];
  deadStock: Array<{
    skuId: string;
    skuCode: string;
    productName: string;
    onHand: number;
  }>;
}

interface CustomerInsightsData {
  uniqueCustomers: number;
  repeatCustomers: number;
  retentionRate: number;
  averageLtv: number;
  estimatedCac: number;
  topCustomers: Array<{
    email: string;
    name: string;
    orders: number;
    ltv: number;
  }>;
}

interface FinancialData {
  grossRevenue: number;
  cogs: number;
  grossProfit: number;
  grossMarginPct: number;
  projected30DayRevenue: number;
  projected30DayProfit: number;
}

const BI_TABS: Array<{ id: BiTab; label: string; freshness: string }> = [
  { id: 'sales', label: 'Sales Overview', freshness: 'Real-time' },
  { id: 'inventory', label: 'Inventory Health', freshness: '15 min' },
  { id: 'orders', label: 'Order Performance', freshness: 'Real-time' },
  { id: 'products', label: 'Product Analytics', freshness: 'Hourly' },
  { id: 'customers', label: 'Customer Insights', freshness: 'Daily' },
  { id: 'financial', label: 'Financial Reports', freshness: 'Daily' },
];

export function AnalyticsDashboard() {
  const dispatch = useDispatch<AppDispatch>();
  const { selectedVendorId } = useSelector((state: RootState) => state.platform);
  const [biTab, setBiTab] = useState<BiTab>('sales');
  const [rangeDays, setRangeDays] = useState<'all' | '30' | '7'>('all');
  const [sales, setSales] = useState<SalesDashboardData | null>(null);
  const [invHealth, setInvHealth] = useState<InventoryHealthData | null>(null);
  const [orderPerf, setOrderPerf] = useState<OrderPerfData | null>(null);
  const [prodAnalytics, setProdAnalytics] = useState<ProductAnalyticsData | null>(null);
  const [custInsights, setCustInsights] = useState<CustomerInsightsData | null>(null);
  const [financials, setFinancials] = useState<FinancialData | null>(null);
  const [customReport, setCustomReport] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const params = new URLSearchParams();
    if (selectedVendorId) params.set('vendorId', selectedVendorId);
    const q = params.toString() ? `?${params.toString()}` : '';

    const salesParams = new URLSearchParams(params);
    if (rangeDays !== 'all') {
      const from = new Date(
        Date.now() - Number(rangeDays) * 24 * 60 * 60 * 1000
      ).toISOString();
      salesParams.set('from', from);
    }
    const salesQ = salesParams.toString() ? `?${salesParams.toString()}` : '';

    Promise.all([
      apiRequest<SalesDashboardData>(`/analytics/dashboard/sales${salesQ}`),
      apiRequest<InventoryHealthData>(`/analytics/inventory/health${q}`),
      apiRequest<OrderPerfData>(`/analytics/orders/performance${q}`),
      apiRequest<ProductAnalyticsData>(`/analytics/products/analytics${q}`),
      apiRequest<CustomerInsightsData>(`/analytics/customers/insights${q}`),
      apiRequest<FinancialData>(`/analytics/financial/reports${q}`),
    ])
      .then(([s, ih, op, pa, ci, fin]) => {
        if (!active) return;
        setSales(s);
        setInvHealth(ih);
        setOrderPerf(op);
        setProdAnalytics(pa);
        setCustInsights(ci);
        setFinancials(fin);
      })
      .catch((err: Error) => {
        dispatch(showToast({ type: 'error', message: err.message }));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedVendorId, rangeDays, dispatch]);

  const handleExportCsv = async (reportId: string) => {
    try {
      const csv = await apiRequest<string>(
        `/analytics/export/${reportId}?vendorId=${selectedVendorId}`
      );
      const blob = new Blob([csv], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${reportId}-${selectedVendorId}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      dispatch(showToast({ type: 'success', message: 'CSV report exported' }));
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleExportXlsx = async (reportId: string) => {
    try {
      const blob = await apiRequest<Blob>(
        `/analytics/export/${reportId}?vendorId=${selectedVendorId}&format=xlsx`
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${reportId}-${selectedVendorId}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      dispatch(showToast({ type: 'success', message: 'Excel (.xlsx) report exported' }));
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const generateCustomReport = async () => {
    try {
      const rep = await apiRequest<Record<string, unknown>>(
        `/analytics/custom-report?vendorId=${selectedVendorId}&type=executive`
      );
      setCustomReport(rep);
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  if (loading || !sales || !invHealth || !orderPerf || !prodAnalytics || !custInsights || !financials) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-8 w-72 bg-slate-800 rounded-lg" />
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-slate-900 border border-slate-800" />
          ))}
        </div>
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="h-72 rounded-xl bg-slate-900 border border-slate-800" />
          <div className="h-72 rounded-xl bg-slate-900 border border-slate-800" />
        </div>
      </div>
    );
  }

  const financialChartData = [
    { metric: 'Gross Revenue', amount: financials.grossRevenue },
    { metric: 'COGS', amount: financials.cogs },
    { metric: 'Gross Profit', amount: financials.grossProfit },
    { metric: '30d Forecast', amount: financials.projected30DayRevenue },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Executive BI &amp; Reporting Suite
          </h1>
          <p className="text-sm text-slate-400">
            All 6 operational &amp; financial dashboards powered by the ETL analytics pipeline.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-xs text-slate-300">
            <Calendar className="h-3.5 w-3.5 text-indigo-400" />
            <select
              value={rangeDays}
              onChange={(e) => setRangeDays(e.target.value as 'all' | '30' | '7')}
              className="bg-transparent text-xs text-white focus:outline-none"
            >
              <option value="all" className="bg-slate-900">All Time</option>
              <option value="30" className="bg-slate-900">Last 30 Days</option>
              <option value="7" className="bg-slate-900">Last 7 Days</option>
            </select>
          </div>
          <button
            onClick={generateCustomReport}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs font-medium text-white transition"
          >
            <FileText className="h-3.5 w-3.5" />
            Custom Report
          </button>
          <button
            onClick={() => handleExportCsv('sales-top-sellers')}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs font-medium text-white transition"
          >
            <Download className="h-3.5 w-3.5" />
            Sales CSV
          </button>
          <button
            onClick={() => handleExportCsv('financial-summary')}
            className="flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-2 text-xs font-medium text-white transition"
          >
            <Download className="h-3.5 w-3.5" />
            Financial CSV
          </button>
          <button
            onClick={() => handleExportXlsx('sales-top-sellers')}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-2 text-xs font-medium text-white transition"
          >
            <Download className="h-3.5 w-3.5" />
            Export Excel (.xlsx)
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        {BI_TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setBiTab(t.id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-medium transition flex items-center gap-2 ${
              biTab === t.id
                ? 'bg-indigo-600 text-white shadow shadow-indigo-600/20'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <span>{t.label}</span>
            <span className="text-[10px] opacity-75">({t.freshness})</span>
          </button>
        ))}
      </div>

      {biTab === 'sales' && (
        <div className="space-y-6">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard label="Total Revenue" value={`$${sales.kpis.totalRevenue.toLocaleString()}`} icon={DollarSign} color="text-emerald-400" />
            <KpiCard label="Total Orders" value={String(sales.kpis.totalOrders)} icon={ShoppingBag} color="text-indigo-400" />
            <KpiCard label="Average Order Value" value={`$${sales.kpis.averageOrderValue.toFixed(2)}`} icon={TrendingUp} color="text-amber-400" />
            <KpiCard label="Conversion Rate" value={`${sales.kpis.conversionRate}%`} icon={PackageCheck} color="text-cyan-400" />
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="rounded-xl bg-slate-900 border border-slate-800 p-5">
              <h3 className="text-sm font-semibold text-white mb-4">Daily Revenue Trend</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={sales.series}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="date" stroke="#64748b" fontSize={11} />
                    <YAxis stroke="#64748b" fontSize={11} />
                    <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: 8 }} />
                    <Area type="monotone" dataKey="revenue" stroke="#6366f1" fill="#6366f1" fillOpacity={0.22} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="rounded-xl bg-slate-900 border border-slate-800 p-5">
              <h3 className="text-sm font-semibold text-white mb-4">Orders by Status</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={sales.statusBreakdown}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="status" stroke="#64748b" fontSize={10} />
                    <YAxis stroke="#64748b" fontSize={11} />
                    <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: 8 }} />
                    <Bar dataKey="count" fill="#22d3ee" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      )}

      {biTab === 'inventory' && (
        <div className="space-y-6">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard label="Total On-Hand Units" value={String(invHealth.totalOnHand)} icon={PackageCheck} color="text-emerald-400" />
            <KpiCard label="Reserved Units" value={String(invHealth.totalReserved)} icon={ShoppingBag} color="text-indigo-400" />
            <KpiCard label="Avg Stock Turnover" value={`${invHealth.averageTurnover}x`} icon={TrendingUp} color="text-cyan-400" />
            <KpiCard label="Shrinkage Rate" value={`${invHealth.shrinkageRate}%`} icon={DollarSign} color="text-amber-400" />
          </div>
          <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800 text-sm font-semibold text-white flex items-center justify-between">
              <span>SKU Rotation &amp; Turnover Table</span>
              <span className="text-xs text-slate-400 tabular-nums">
                Low: {invHealth.lowStockSkus} · Out: {invHealth.outOfStockSkus}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-950/60 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-5 py-3">SKU</th>
                    <th className="px-5 py-3">Product</th>
                    <th className="px-5 py-3 text-right">On Hand</th>
                    <th className="px-5 py-3 text-right">Reserved</th>
                    <th className="px-5 py-3 text-right">Sold</th>
                    <th className="px-5 py-3 text-right">Turnover</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 tabular-nums">
                  {invHealth.turnoverItems.map((item) => (
                    <tr key={item.skuId} className="hover:bg-slate-800/30">
                      <td className="px-5 py-3 font-mono text-xs text-indigo-300">{item.skuCode}</td>
                      <td className="px-5 py-3">{item.productName}</td>
                      <td className="px-5 py-3 text-right">{item.onHand}</td>
                      <td className="px-5 py-3 text-right text-amber-300">{item.reserved}</td>
                      <td className="px-5 py-3 text-right text-emerald-300">{item.soldQty}</td>
                      <td className="px-5 py-3 text-right font-semibold">{item.turnoverRatio}x</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {biTab === 'orders' && (
        <div className="space-y-6">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard label="Fulfillment Rate" value={`${orderPerf.fulfillmentRate}%`} icon={PackageCheck} color="text-emerald-400" />
            <KpiCard label="Avg Delivery Time" value={`${orderPerf.avgDeliveryHours} hrs`} icon={TrendingUp} color="text-cyan-400" />
            <KpiCard label="Return Rate" value={`${orderPerf.returnRate}%`} icon={ShoppingBag} color="text-amber-400" />
            <KpiCard label="Cancellation Rate" value={`${orderPerf.cancellationRate}%`} icon={DollarSign} color="text-rose-400" />
          </div>
          <div className="rounded-xl bg-slate-900 border border-slate-800 p-5">
            <h3 className="text-sm font-semibold text-white mb-4">Fulfillment Pipeline Distribution</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={sales.statusBreakdown}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="status" stroke="#64748b" fontSize={11} />
                  <YAxis stroke="#64748b" fontSize={11} />
                  <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: 8 }} />
                  <Bar dataKey="count" fill="#6366f1" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {biTab === 'products' && (
        <div className="space-y-6">
          <div className="rounded-xl bg-slate-900 border border-slate-800 p-5">
            <h3 className="text-sm font-semibold text-white mb-4">Top Sellers: Revenue vs Gross Margin</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={prodAnalytics.topSellers.slice(0, 6)}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="skuCode" stroke="#64748b" fontSize={11} />
                  <YAxis stroke="#64748b" fontSize={11} />
                  <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: 8 }} />
                  <Bar dataKey="revenue" fill="#10b981" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="grossMargin" fill="#6366f1" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800 text-sm font-semibold text-white">
              Dead Stock Monitor ({prodAnalytics.deadStock.length} SKUs with 0 units sold)
            </div>
            <div className="divide-y divide-slate-800">
              {prodAnalytics.deadStock.length === 0 ? (
                <div className="p-5 text-xs text-slate-400">No dead stock detected.</div>
              ) : (
                prodAnalytics.deadStock.map((d) => (
                  <div key={d.skuId} className="px-5 py-3 text-xs flex justify-between">
                    <span>
                      <span className="font-mono text-amber-300 mr-2">{d.skuCode}</span>
                      {d.productName}
                    </span>
                    <span className="text-slate-400 tabular-nums">{d.onHand} units idle</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {biTab === 'customers' && (
        <div className="space-y-6">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard label="Unique Customers" value={String(custInsights.uniqueCustomers)} icon={ShoppingBag} color="text-indigo-400" />
            <KpiCard label="Retention Rate" value={`${custInsights.retentionRate}%`} icon={TrendingUp} color="text-emerald-400" />
            <KpiCard label="Average LTV" value={`$${custInsights.averageLtv.toFixed(2)}`} icon={DollarSign} color="text-cyan-400" />
            <KpiCard label="Estimated CAC" value={`$${custInsights.estimatedCac.toFixed(2)}`} icon={PackageCheck} color="text-amber-400" />
          </div>
          <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800 text-sm font-semibold text-white">
              Top Customer Cohort by Lifetime Value
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-950/60 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-5 py-3">Customer</th>
                    <th className="px-5 py-3">Email</th>
                    <th className="px-5 py-3 text-right">Orders</th>
                    <th className="px-5 py-3 text-right">LTV</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 tabular-nums">
                  {custInsights.topCustomers.map((c) => (
                    <tr key={c.email} className="hover:bg-slate-800/30">
                      <td className="px-5 py-3 text-white">{c.name}</td>
                      <td className="px-5 py-3 text-xs text-slate-400">{c.email}</td>
                      <td className="px-5 py-3 text-right">{c.orders}</td>
                      <td className="px-5 py-3 text-right font-semibold text-emerald-300">
                        ${c.ltv.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {biTab === 'financial' && (
        <div className="space-y-6">
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <KpiCard label="Gross Revenue" value={`$${financials.grossRevenue.toLocaleString()}`} icon={DollarSign} color="text-emerald-400" />
            <KpiCard label="COGS" value={`$${financials.cogs.toLocaleString()}`} icon={ShoppingBag} color="text-rose-400" />
            <KpiCard label="Gross Profit" value={`$${financials.grossProfit.toLocaleString()}`} icon={TrendingUp} color="text-indigo-400" />
            <KpiCard label="Gross Margin %" value={`${financials.grossMarginPct}%`} icon={PackageCheck} color="text-cyan-400" />
            <KpiCard label="30-Day Revenue Forecast" value={`$${financials.projected30DayRevenue.toLocaleString()}`} icon={TrendingUp} color="text-emerald-300" />
            <KpiCard label="30-Day Profit Forecast" value={`$${financials.projected30DayProfit.toLocaleString()}`} icon={DollarSign} color="text-indigo-300" />
          </div>
          <div className="rounded-xl bg-slate-900 border border-slate-800 p-5">
            <h3 className="text-sm font-semibold text-white mb-4">
              P&amp;L Breakdown &amp; 30-Day Revenue Forecast
            </h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={financialChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="metric" stroke="#64748b" fontSize={11} />
                  <YAxis stroke="#64748b" fontSize={11} />
                  <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: 8 }} />
                  <Bar dataKey="amount" fill="#10b981" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {customReport && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-2xl w-full space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-white">Executive Custom Report</h3>
              <button
                onClick={() => setCustomReport(null)}
                className="text-xs text-slate-400 hover:text-white"
              >
                Close
              </button>
            </div>
            <pre className="max-h-96 overflow-auto rounded-xl bg-slate-950 p-4 text-xs font-mono text-slate-300 border border-slate-800">
              {JSON.stringify(customReport, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  icon: Icon,
  color,
}: {
  label: string;
  value: string;
  icon: typeof DollarSign;
  color: string;
}) {
  return (
    <div className="rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 transition p-5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-slate-400">{label}</span>
        <div className="h-8 w-8 rounded-lg bg-slate-950 border border-slate-800 flex items-center justify-center">
          <Icon className={`h-4 w-4 ${color}`} />
        </div>
      </div>
      <div className="text-2xl font-bold text-white mt-2 tabular-nums">{value}</div>
    </div>
  );
}
