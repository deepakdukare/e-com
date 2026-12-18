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
import { Download, DollarSign, PackageCheck, ShoppingBag, TrendingUp } from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import { apiRequest } from '../api/client';
import { AppDispatch, RootState } from '../store';
import { showToast } from '../store/platformSlice';
import {
  InventoryTurnoverItem,
  SalesDashboardData,
  TopSeller,
} from '../types/api';

export function AnalyticsDashboard() {
  const dispatch = useDispatch<AppDispatch>();
  const { selectedVendorId } = useSelector((state: RootState) => state.platform);
  const [sales, setSales] = useState<SalesDashboardData | null>(null);
  const [topSellers, setTopSellers] = useState<TopSeller[]>([]);
  const [turnover, setTurnover] = useState<InventoryTurnoverItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const q = selectedVendorId ? `?vendorId=${selectedVendorId}` : '';

    Promise.all([
      apiRequest<SalesDashboardData>(`/analytics/dashboard/sales${q}`),
      apiRequest<{ data: TopSeller[] }>(`/analytics/products/top-sellers${q}`),
      apiRequest<{ data: InventoryTurnoverItem[] }>(`/analytics/inventory/turnover${q}`),
    ])
      .then(([salesRes, topRes, turnRes]) => {
        if (!active) return;
        setSales(salesRes);
        setTopSellers(topRes.data);
        setTurnover(turnRes.data);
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
  }, [selectedVendorId, dispatch]);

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

  if (loading || !sales) {
    return (
      <div className="text-slate-400 text-sm py-12 text-center">
        Loading real-time analytics pipeline...
      </div>
    );
  }

  const kpis = [
    {
      label: 'Total Revenue',
      value: `$${sales.kpis.totalRevenue.toLocaleString()}`,
      icon: DollarSign,
      color: 'text-emerald-400',
    },
    {
      label: 'Total Orders',
      value: sales.kpis.totalOrders.toString(),
      icon: ShoppingBag,
      color: 'text-indigo-400',
    },
    {
      label: 'Average Order Value',
      value: `$${sales.kpis.averageOrderValue.toFixed(2)}`,
      icon: TrendingUp,
      color: 'text-amber-400',
    },
    {
      label: 'Fulfillment Rate',
      value: `${sales.kpis.fulfillmentRate}%`,
      icon: PackageCheck,
      color: 'text-cyan-400',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Executive Analytics Dashboard</h1>
          <p className="text-sm text-slate-400">
            Real-time sales KPIs, top-performing SKUs, and inventory turnover metrics.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => handleExportCsv('sales-top-sellers')}
            className="flex items-center gap-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3.5 py-2 text-xs font-medium text-white"
          >
            <Download className="h-3.5 w-3.5" />
            Export Sales CSV
          </button>
          <button
            onClick={() => handleExportCsv('inventory-turnover')}
            className="flex items-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3.5 py-2 text-xs font-medium text-white"
          >
            <Download className="h-3.5 w-3.5" />
            Export Turnover CSV
          </button>
        </div>
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="rounded-xl bg-slate-900 border border-slate-800 p-5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-400">{kpi.label}</span>
                <Icon className={`h-4 w-4 ${kpi.color}`} />
              </div>
              <div className="text-2xl font-bold text-white mt-2">{kpi.value}</div>
            </div>
          );
        })}
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="rounded-xl bg-slate-900 border border-slate-800 p-5">
          <h3 className="text-sm font-semibold text-white mb-4">Revenue Trend</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={sales.series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="date" stroke="#64748b" fontSize={11} />
                <YAxis stroke="#64748b" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: 8,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="revenue"
                  stroke="#6366f1"
                  fill="#6366f1"
                  fillOpacity={0.2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl bg-slate-900 border border-slate-800 p-5">
          <h3 className="text-sm font-semibold text-white mb-4">Top Sellers by Revenue</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topSellers.slice(0, 6)}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="skuCode" stroke="#64748b" fontSize={11} />
                <YAxis stroke="#64748b" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: 8,
                  }}
                />
                <Bar dataKey="revenue" fill="#10b981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="grossMargin" fill="#6366f1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Inventory Turnover &amp; Margin Health</h3>
          <span className="text-xs text-slate-400">{turnover.length} active SKUs</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-950/60 text-xs uppercase text-slate-400">
              <tr>
                <th className="px-5 py-3">SKU</th>
                <th className="px-5 py-3">Product</th>
                <th className="px-5 py-3 text-right">On Hand</th>
                <th className="px-5 py-3 text-right">Reserved</th>
                <th className="px-5 py-3 text-right">Units Sold</th>
                <th className="px-5 py-3 text-right">Turnover Ratio</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {turnover.map((item) => (
                <tr key={item.skuId} className="hover:bg-slate-800/40">
                  <td className="px-5 py-3 font-mono text-xs text-indigo-300">
                    {item.skuCode}
                  </td>
                  <td className="px-5 py-3 text-slate-200">{item.productName}</td>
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
  );
}
