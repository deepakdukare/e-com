import { useCallback, useEffect, useState } from 'react';
import { Activity, Download, KeyRound, RefreshCw } from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import { apiRequest } from '../api/client';
import { AppDispatch, RootState } from '../store';
import { showToast } from '../store/platformSlice';
import { AuditLog, DomainEvent } from '../types/api';

interface MetricsSummary {
  uptimeSeconds: number;
  memoryMb: number;
  businessCounters: Record<string, number>;
  routes: Array<{
    route: string;
    count: number;
    errors: number;
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
  }>;
}

export function AuditModule() {
  const dispatch = useDispatch<AppDispatch>();
  const { user } = useSelector((state: RootState) => state.auth);
  const { selectedVendorId } = useSelector((state: RootState) => state.platform);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [events, setEvents] = useState<DomainEvent[]>([]);
  const [metricsData, setMetricsData] = useState<MetricsSummary | null>(null);
  const [entityFilter, setEntityFilter] = useState('');

  const loadData = useCallback(async () => {
    const params = new URLSearchParams();
    if (selectedVendorId) params.set('vendorId', selectedVendorId);
    if (entityFilter) params.set('entityType', entityFilter);
    const q = params.toString() ? `?${params.toString()}` : '';

    const [auditRes, evtRes, metricsRes] = await Promise.all([
      apiRequest<{ data: AuditLog[] }>(`/audit-logs${q}`),
      apiRequest<{ data: DomainEvent[] }>('/events'),
      apiRequest<MetricsSummary>('/metrics/summary').catch(() => null),
    ]);
    setLogs(auditRes.data);
    setEvents(evtRes.data);
    setMetricsData(metricsRes);
  }, [selectedVendorId, entityFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleRotateKey = async () => {
    try {
      const res = await apiRequest<{ activeKid: string }>('/auth/rotate-key', {
        method: 'POST',
      });
      dispatch(
        showToast({
          type: 'success',
          message: `JWT signing key rotated to ${res.activeKid}`,
        })
      );
      loadData();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleGdprExport = async () => {
    try {
      const data = await apiRequest<Record<string, unknown>>('/auth/export-my-data');
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gdpr-subject-export.json`;
      a.click();
      URL.revokeObjectURL(url);
      dispatch(showToast({ type: 'success', message: 'GDPR data export downloaded' }));
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Compliance Audit, Telemetry &amp; Events
          </h1>
          <p className="text-sm text-slate-400">
            Immutable audit trail, domain event bus, API latency percentiles &amp; JWT key rotation.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value)}
            className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 text-xs text-white"
          >
            <option value="">All Entities</option>
            <option value="Product">Product</option>
            <option value="SKU">SKU</option>
            <option value="InventoryLevel">InventoryLevel</option>
            <option value="Order">Order</option>
            <option value="Shipment">Shipment</option>
            <option value="User">User</option>
            <option value="Security">Security</option>
          </select>
          <button
            onClick={handleGdprExport}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs text-white"
          >
            <Download className="h-3.5 w-3.5" />
            GDPR Export
          </button>
          {user?.role === 'ADMIN' && (
            <button
              onClick={handleRotateKey}
              className="flex items-center gap-1.5 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/30 px-3 py-2 text-xs text-amber-300"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Rotate JWT Key
            </button>
          )}
          <button
            onClick={loadData}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {metricsData && (
        <div className="rounded-xl bg-slate-900 border border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Activity className="h-4 w-4 text-emerald-400" />
              API Latency &amp; Prometheus Telemetry
            </div>
            <div className="text-xs text-slate-400 font-mono tabular-nums">
              Uptime: {metricsData.uptimeSeconds}s · RSS: {metricsData.memoryMb} MB
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="text-slate-400 uppercase bg-slate-950/60">
                <tr>
                  <th className="px-3 py-2">Route</th>
                  <th className="px-3 py-2 text-right">Requests</th>
                  <th className="px-3 py-2 text-right">Errors</th>
                  <th className="px-3 py-2 text-right">p50</th>
                  <th className="px-3 py-2 text-right">p95</th>
                  <th className="px-3 py-2 text-right">p99</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {metricsData.routes.slice(0, 8).map((r) => (
                  <tr key={r.route}>
                    <td className="px-3 py-2 font-mono text-indigo-300">{r.route}</td>
                    <td className="px-3 py-2 text-right">{r.count}</td>
                    <td className="px-3 py-2 text-right text-rose-300">{r.errors}</td>
                    <td className="px-3 py-2 text-right">{r.p50Ms}ms</td>
                    <td className="px-3 py-2 text-right">{r.p95Ms}ms</td>
                    <td className="px-3 py-2 text-right">{r.p99Ms}ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800 text-sm font-semibold text-white">
            Audit Trail ({logs.length})
          </div>
          <div className="max-h-[440px] overflow-y-auto divide-y divide-slate-800">
            {logs.map((log) => (
              <div key={log.id} className="px-5 py-3 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold text-indigo-300">
                    {log.action}
                  </span>
                  <span className="text-slate-500">
                    {new Date(log.createdAt).toLocaleString()}
                  </span>
                </div>
                <div className="text-slate-300">
                  {log.entityType} ({log.entityId}) · Actor: {log.userEmail || 'system'}
                </div>
                <pre className="text-[11px] font-mono text-slate-400 bg-slate-950 rounded p-2 overflow-x-auto">
                  {JSON.stringify(log.changes)}
                </pre>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800 text-sm font-semibold text-white">
            Domain Event Stream ({events.length})
          </div>
          <div className="max-h-[440px] overflow-y-auto divide-y divide-slate-800">
            {events.length === 0 ? (
              <div className="p-5 text-xs text-slate-500">
                Perform catalog, inventory, or order actions to emit domain events.
              </div>
            ) : (
              events.map((evt) => (
                <div key={evt.id} className="px-4 py-3 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-emerald-400">{evt.name}</span>
                    <span className="text-[10px] text-slate-500">
                      {new Date(evt.occurredAt).toLocaleTimeString()}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-400 break-all">
                    {JSON.stringify(evt.payload)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
