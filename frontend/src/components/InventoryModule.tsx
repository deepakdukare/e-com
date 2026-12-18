import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BookmarkCheck,
  Building,
  History,
  PlusCircle,
} from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import { apiRequest } from '../api/client';
import { AppDispatch, RootState } from '../store';
import { fetchWarehouses, showToast } from '../store/platformSlice';
import { InventoryLevel, StockMovement } from '../types/api';

const STATE_BADGE: Record<InventoryLevel['state'], string> = {
  IN_STOCK: 'bg-emerald-500/15 text-emerald-300',
  LOW_STOCK: 'bg-amber-500/15 text-amber-300',
  OUT_OF_STOCK: 'bg-rose-500/15 text-rose-300',
  RESERVED: 'bg-indigo-500/15 text-indigo-300',
  DISCONTINUED: 'bg-slate-700 text-slate-300',
};

export function InventoryModule() {
  const dispatch = useDispatch<AppDispatch>();
  const { user } = useSelector((state: RootState) => state.auth);
  const { selectedVendorId, warehouses } = useSelector(
    (state: RootState) => state.platform
  );

  const [levels, setLevels] = useState<InventoryLevel[]>([]);
  const [alerts, setAlerts] = useState<InventoryLevel[]>([]);
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [movements, setMovements] = useState<StockMovement[] | null>(null);
  const [movementTypeFilter, setMovementTypeFilter] = useState('');
  const [activeSkuId, setActiveSkuId] = useState('');
  const [activeSkuCode, setActiveSkuCode] = useState('');

  const [showNewWh, setShowNewWh] = useState(false);
  const [whName, setWhName] = useState('');
  const [whCode, setWhCode] = useState('');
  const [whLocation, setWhLocation] = useState('');

  const [adjustTarget, setAdjustTarget] = useState<InventoryLevel | null>(null);
  const [adjustDelta, setAdjustDelta] = useState(10);
  const [adjustReason, setAdjustReason] = useState('Restock receipt');
  const [adjustReorderPoint, setAdjustReorderPoint] = useState(10);
  const [adjustExpiryDate, setAdjustExpiryDate] = useState('');
  const [markDiscontinued, setMarkDiscontinued] = useState(false);

  const [reserveTarget, setReserveTarget] = useState<InventoryLevel | null>(null);
  const [reserveQty, setReserveQty] = useState(2);

  const [transferTarget, setTransferTarget] = useState<InventoryLevel | null>(null);
  const [toWarehouseId, setToWarehouseId] = useState('');
  const [transferQty, setTransferQty] = useState(5);

  const canWrite = user?.permissions.includes('inventory:write');

  const loadInventory = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (selectedVendorId) params.set('vendorId', selectedVendorId);
      if (warehouseFilter) params.set('warehouseId', warehouseFilter);

      const [invRes, alertRes] = await Promise.all([
        apiRequest<{ data: InventoryLevel[] }>(`/inventory?${params.toString()}`),
        apiRequest<{ data: InventoryLevel[] }>(
          `/inventory/alerts?vendorId=${selectedVendorId}`
        ),
      ]);
      setLevels(invRes.data);
      setAlerts(alertRes.data);
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  }, [selectedVendorId, warehouseFilter, dispatch]);

  useEffect(() => {
    loadInventory();
  }, [loadInventory]);

  const handleCreateWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest(`/vendors/${selectedVendorId}/warehouses`, {
        method: 'POST',
        body: JSON.stringify({ name: whName, code: whCode, location: whLocation }),
      });
      dispatch(showToast({ type: 'success', message: 'Warehouse added' }));
      setShowNewWh(false);
      setWhName('');
      setWhCode('');
      setWhLocation('');
      dispatch(fetchWarehouses(selectedVendorId));
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    try {
      await apiRequest(`/inventory/${adjustTarget.skuId}/adjust`, {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: adjustTarget.warehouseId,
          delta: Number(adjustDelta),
          reason: adjustReason,
          reorderPoint: Number(adjustReorderPoint),
          markDiscontinued,
          expiryDate: adjustExpiryDate ? new Date(adjustExpiryDate).toISOString() : undefined,
        }),
      });
      dispatch(showToast({ type: 'success', message: 'Inventory level updated' }));
      setAdjustTarget(null);
      setMarkDiscontinued(false);
      setAdjustExpiryDate('');
      loadInventory();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleReserve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reserveTarget) return;
    try {
      await apiRequest(`/inventory/${reserveTarget.skuId}/reserve`, {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: reserveTarget.warehouseId,
          quantity: Number(reserveQty),
        }),
      });
      dispatch(showToast({ type: 'success', message: 'Stock reserved' }));
      setReserveTarget(null);
      loadInventory();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTarget || !toWarehouseId) return;
    try {
      await apiRequest(`/inventory/${transferTarget.skuId}/transfer`, {
        method: 'POST',
        body: JSON.stringify({
          fromWarehouseId: transferTarget.warehouseId,
          toWarehouseId,
          quantity: Number(transferQty),
          reason: 'Console inter-warehouse transfer',
        }),
      });
      dispatch(
        showToast({ type: 'success', message: 'Inter-warehouse transfer completed' })
      );
      setTransferTarget(null);
      loadInventory();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const loadMovements = async (skuId: string, typeFilter = movementTypeFilter) => {
    try {
      const q = typeFilter ? `?type=${typeFilter}` : '';
      const res = await apiRequest<{ data: StockMovement[] }>(
        `/inventory/movements/${skuId}${q}`
      );
      setMovements(res.data);
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const openMovements = async (level: InventoryLevel) => {
    setActiveSkuId(level.skuId);
    setActiveSkuCode(level.skuCode || level.skuId);
    setMovementTypeFilter('');
    await loadMovements(level.skuId, '');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Real-Time Inventory Tracking
          </h1>
          <p className="text-sm text-slate-400">
            Multi-warehouse stock allocation, reservations, expiry/reorder alerts, transfers &amp; audit logs.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <select
            value={warehouseFilter}
            onChange={(e) => setWarehouseFilter(e.target.value)}
            className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 text-xs text-white"
          >
            <option value="">All Warehouses</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} — {w.name}
              </option>
            ))}
          </select>

          {canWrite && (
            <button
              onClick={() => setShowNewWh(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs font-medium text-white transition"
            >
              <Building className="h-3.5 w-3.5" />
              Add Warehouse
            </button>
          )}
        </div>
      </div>

      {alerts.length > 0 && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-4 flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-200 space-y-1">
            <div className="font-semibold">
              {alerts.length} Stock &amp; Expiry Alert(s)
            </div>
            <div className="flex flex-wrap gap-2">
              {alerts.map((a) => (
                <span
                  key={a.id}
                  className="px-2 py-0.5 rounded bg-slate-950/60 border border-amber-500/30 font-mono"
                >
                  {a.skuCode} @ {a.warehouseCode}: {a.quantity} units ({a.alertType || a.state})
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-950/60 text-xs uppercase text-slate-400">
              <tr>
                <th className="px-5 py-3">SKU &amp; Product</th>
                <th className="px-5 py-3">Warehouse</th>
                <th className="px-5 py-3 text-right">On Hand</th>
                <th className="px-5 py-3 text-right">Reserved</th>
                <th className="px-5 py-3 text-right">Available</th>
                <th className="px-5 py-3">State &amp; Threshold</th>
                <th className="px-5 py-3 text-right">Operations</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800 tabular-nums">
              {levels.map((lvl) => {
                const available = lvl.quantity - lvl.reservedQuantity;
                const pct = Math.min(
                  100,
                  Math.round((available / Math.max(1, lvl.reorderPoint * 2)) * 100)
                );
                return (
                  <tr key={lvl.id} className="hover:bg-slate-800/30 transition">
                    <td className="px-5 py-3.5">
                      <div className="font-mono text-xs text-indigo-300">
                        {lvl.skuCode}
                      </div>
                      <div className="text-slate-200 text-xs">{lvl.productName}</div>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-300">
                      <span className="font-mono text-slate-400">{lvl.warehouseCode}</span>{' '}
                      {lvl.warehouseName}
                    </td>
                    <td className="px-5 py-3.5 text-right font-semibold">{lvl.quantity}</td>
                    <td className="px-5 py-3.5 text-right text-amber-300">
                      {lvl.reservedQuantity}
                    </td>
                    <td className="px-5 py-3.5 text-right font-semibold text-emerald-300">
                      {available}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex flex-col gap-1">
                        <span
                          className={`w-fit text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${STATE_BADGE[lvl.state]}`}
                        >
                          {lvl.state}
                        </span>
                        <div className="w-24 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className={`h-full ${
                              available <= 0
                                ? 'bg-rose-500'
                                : available <= lvl.reorderPoint
                                  ? 'bg-amber-400'
                                  : 'bg-emerald-400'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-right space-x-1.5 whitespace-nowrap">
                      {canWrite && (
                        <>
                          <button
                            onClick={() => {
                              setAdjustTarget(lvl);
                              setAdjustReorderPoint(lvl.reorderPoint);
                              setAdjustExpiryDate(
                                lvl.expiryDate ? lvl.expiryDate.slice(0, 10) : ''
                              );
                            }}
                            className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                          >
                            <PlusCircle className="h-3.5 w-3.5" />
                            Adjust
                          </button>
                          <button
                            onClick={() => setReserveTarget(lvl)}
                            className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded bg-amber-600/20 hover:bg-amber-600/30 text-amber-300"
                          >
                            <BookmarkCheck className="h-3.5 w-3.5" />
                            Reserve
                          </button>
                          {warehouses.length > 1 && (
                            <button
                              onClick={() => {
                                setTransferTarget(lvl);
                                const alt = warehouses.find(
                                  (w) => w.id !== lvl.warehouseId
                                );
                                setToWarehouseId(alt?.id || '');
                              }}
                              className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300"
                            >
                              <ArrowLeftRight className="h-3.5 w-3.5" />
                              Transfer
                            </button>
                          )}
                        </>
                      )}
                      <button
                        onClick={() => openMovements(lvl)}
                        className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded border border-slate-700 hover:bg-slate-800 text-slate-300"
                      >
                        <History className="h-3.5 w-3.5" />
                        Log
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {showNewWh && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleCreateWarehouse}
            className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-sm w-full space-y-4"
          >
            <h3 className="text-lg font-bold text-white">Add Vendor Warehouse</h3>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Warehouse Name</label>
              <input
                required
                value={whName}
                onChange={(e) => setWhName(e.target.value)}
                placeholder="Midwest Logistics Hub"
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Code</label>
              <input
                required
                value={whCode}
                onChange={(e) => setWhCode(e.target.value)}
                placeholder="ORD-03"
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Location</label>
              <input
                required
                value={whLocation}
                onChange={(e) => setWhLocation(e.target.value)}
                placeholder="Chicago, IL"
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewWh(false)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
              >
                Create Warehouse
              </button>
            </div>
          </form>
        </div>
      )}

      {adjustTarget && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleAdjust}
            className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-sm w-full space-y-4"
          >
            <h3 className="text-lg font-bold text-white">
              Adjust Stock: {adjustTarget.skuCode}
            </h3>
            <p className="text-xs text-slate-400">
              Warehouse: {adjustTarget.warehouseName} (Current: {adjustTarget.quantity})
            </p>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Quantity Delta (+ inbound / - outbound)
              </label>
              <input
                type="number"
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(Number(e.target.value))}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Reorder Point</label>
                <input
                  type="number"
                  min={0}
                  value={adjustReorderPoint}
                  onChange={(e) => setAdjustReorderPoint(Number(e.target.value))}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Batch Expiry</label>
                <input
                  type="date"
                  value={adjustExpiryDate}
                  onChange={(e) => setAdjustExpiryDate(e.target.value)}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Reason</label>
              <input
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={markDiscontinued}
                onChange={(e) => setMarkDiscontinued(e.target.checked)}
              />
              Mark SKU as Discontinued (terminal state)
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
              >
                Apply Adjustment
              </button>
            </div>
          </form>
        </div>
      )}

      {reserveTarget && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleReserve}
            className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-sm w-full space-y-4"
          >
            <h3 className="text-lg font-bold text-white">
              Reserve Stock: {reserveTarget.skuCode}
            </h3>
            <p className="text-xs text-slate-400">
              Available: {reserveTarget.quantity - reserveTarget.reservedQuantity} units
            </p>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Quantity to Reserve</label>
              <input
                type="number"
                min={1}
                value={reserveQty}
                onChange={(e) => setReserveQty(Number(e.target.value))}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReserveTarget(null)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-600 text-white"
              >
                Reserve Units
              </button>
            </div>
          </form>
        </div>
      )}

      {transferTarget && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleTransfer}
            className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-sm w-full space-y-4"
          >
            <h3 className="text-lg font-bold text-white">
              Transfer SKU: {transferTarget.skuCode}
            </h3>
            <p className="text-xs text-slate-400">
              From: {transferTarget.warehouseName} (Available:{' '}
              {transferTarget.quantity - transferTarget.reservedQuantity})
            </p>
            <div>
              <label className="block text-xs text-slate-300 mb-1">
                Destination Warehouse
              </label>
              <select
                value={toWarehouseId}
                onChange={(e) => setToWarehouseId(e.target.value)}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              >
                {warehouses
                  .filter((w) => w.id !== transferTarget.warehouseId)
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Quantity</label>
              <input
                type="number"
                min={1}
                value={transferQty}
                onChange={(e) => setTransferQty(Number(e.target.value))}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTransferTarget(null)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
              >
                Execute Transfer
              </button>
            </div>
          </form>
        </div>
      )}

      {movements && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-2xl w-full space-y-4">
            <div className="flex items-center justify-between gap-4">
              <h3 className="text-lg font-bold text-white">
                Stock Movement Audit: {activeSkuCode}
              </h3>
              <div className="flex items-center gap-2">
                <select
                  value={movementTypeFilter}
                  onChange={(e) => {
                    const nextType = e.target.value;
                    setMovementTypeFilter(nextType);
                    loadMovements(activeSkuId, nextType);
                  }}
                  className="rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1 text-xs text-white"
                >
                  <option value="">All Types</option>
                  <option value="INBOUND">INBOUND</option>
                  <option value="OUTBOUND">OUTBOUND</option>
                  <option value="TRANSFER">TRANSFER</option>
                  <option value="RESERVED">RESERVED</option>
                  <option value="RELEASE">RELEASE</option>
                </select>
                <button
                  onClick={() => setMovements(null)}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  Close
                </button>
              </div>
            </div>
            <div className="max-h-80 overflow-y-auto divide-y divide-slate-800">
              {movements.map((m) => (
                <div key={m.id} className="py-2.5 text-xs flex justify-between gap-4">
                  <div>
                    <span className="font-mono px-1.5 py-0.5 rounded bg-slate-800 text-indigo-300 mr-2">
                      {m.type}
                    </span>
                    <span className="text-slate-200">{m.reason}</span>
                    <div className="text-slate-500 mt-0.5">
                      By {m.initiatedBy} · {new Date(m.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="text-right font-mono shrink-0 tabular-nums">
                    <div className="text-white">Qty: {m.quantity}</div>
                    <div className="text-slate-400">
                      {m.previousQty} → {m.newQty}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
