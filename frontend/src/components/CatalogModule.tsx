import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Download, Plus, Search, Trash2, Upload } from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import { apiRequest } from '../api/client';
import { AppDispatch, RootState } from '../store';
import { showToast } from '../store/platformSlice';
import { Product } from '../types/api';

interface ProductForm {
  name: string;
  sku: string;
  basePrice: number;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  description: string;
}

export function CatalogModule() {
  const dispatch = useDispatch<AppDispatch>();
  const { user } = useSelector((state: RootState) => state.auth);
  const { selectedVendorId } = useSelector((state: RootState) => state.platform);

  const [products, setProducts] = useState<Product[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [csvText, setCsvText] = useState(
    'name,sku,basePrice,status,description\nPro USB-C Hub,APX-HUB-01,79.99,ACTIVE,8-in-1 Aluminum Hub'
  );

  const canWrite = user?.permissions.includes('products:write');
  const canEditPrice = user?.permissions.includes('products:price_write');

  const { register, handleSubmit, reset } = useForm<ProductForm>({
    defaultValues: { status: 'DRAFT', basePrice: 99.99 },
  });

  const loadProducts = useCallback(
    async (cursor?: string, append = false) => {
      if (!selectedVendorId) return;
      try {
        const params = new URLSearchParams({ limit: '5' });
        if (cursor) params.set('cursor', cursor);
        if (statusFilter) params.set('status', statusFilter);

        const res = await apiRequest<{
          data: Product[];
          hasMore: boolean;
          nextCursor: string | null;
        }>(`/vendors/${selectedVendorId}/products?${params.toString()}`);

        setProducts((prev) => (append ? [...prev, ...res.data] : res.data));
        setHasMore(res.hasMore);
        setNextCursor(res.nextCursor);
      } catch (err) {
        dispatch(showToast({ type: 'error', message: (err as Error).message }));
      }
    },
    [selectedVendorId, statusFilter, dispatch]
  );

  useEffect(() => {
    if (!searchQuery.trim()) {
      loadProducts();
    }
  }, [loadProducts, searchQuery]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) {
      loadProducts();
      return;
    }
    try {
      const res = await apiRequest<{ data: Product[] }>(
        `/vendors/${selectedVendorId}/products/search?q=${encodeURIComponent(searchQuery)}`
      );
      setProducts(res.data);
      setHasMore(false);
      setNextCursor(null);
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const onCreateProduct = async (values: ProductForm) => {
    try {
      await apiRequest(`/vendors/${selectedVendorId}/products`, {
        method: 'POST',
        body: JSON.stringify(values),
      });
      dispatch(showToast({ type: 'success', message: 'Product created' }));
      setShowCreate(false);
      reset();
      loadProducts();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleStatusChange = async (productId: string, status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED') => {
    try {
      await apiRequest(`/vendors/${selectedVendorId}/products/${productId}`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      dispatch(showToast({ type: 'success', message: `Product marked ${status}` }));
      loadProducts();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handlePriceUpdate = async (skuId: string, currentPrice: number) => {
    const input = window.prompt('Enter new SKU unit price ($):', String(currentPrice));
    if (!input) return;
    const price = Number(input);
    if (Number.isNaN(price) || price < 0) return;

    try {
      await apiRequest(`/vendors/${selectedVendorId}/skus/${skuId}/price`, {
        method: 'PUT',
        body: JSON.stringify({ price, reason: 'Console adjustment' }),
      });
      dispatch(showToast({ type: 'success', message: 'SKU price updated' }));
      loadProducts();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleDelete = async (productId: string) => {
    try {
      await apiRequest(`/vendors/${selectedVendorId}/products/${productId}`, {
        method: 'DELETE',
      });
      dispatch(showToast({ type: 'success', message: 'Product archived & soft-deleted' }));
      loadProducts();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleExport = async () => {
    try {
      const csv = await apiRequest<string>(`/vendors/${selectedVendorId}/products/export`);
      const blob = new Blob([csv], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `catalog-${selectedVendorId}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleImport = async () => {
    try {
      const res = await apiRequest<{ importedCount: number; errorCount: number }>(
        `/vendors/${selectedVendorId}/products/import`,
        {
          method: 'POST',
          body: JSON.stringify({ csv: csvText }),
        }
      );
      dispatch(
        showToast({
          type: 'success',
          message: `Imported ${res.importedCount} product(s) (${res.errorCount} errors)`,
        })
      );
      setShowImport(false);
      loadProducts();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Product Catalog Management</h1>
          <p className="text-sm text-slate-400">
            Cursor-paginated catalog, multi-SKU variants, status workflows &amp; CSV bulk ops.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={handleExport}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs font-medium text-white"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          {canWrite && (
            <>
              <button
                onClick={() => setShowImport(true)}
                className="flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs font-medium text-white"
              >
                <Upload className="h-3.5 w-3.5" />
                Bulk CSV Import
              </button>
              <button
                onClick={() => setShowCreate(true)}
                className="flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-white"
              >
                <Plus className="h-4 w-4" />
                New Product
              </button>
            </>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-3 items-center">
        <form onSubmit={handleSearch} className="flex-1 min-w-[260px] flex gap-2">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-slate-500 absolute left-3 top-2.5" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Full-text search by product name, description, or SKU..."
              className="w-full rounded-lg bg-slate-900 border border-slate-800 pl-9 pr-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-slate-800 hover:bg-slate-700 px-4 py-2 text-xs font-medium text-white"
          >
            Search
          </button>
        </form>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 text-sm text-white"
        >
          <option value="">All Statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="DRAFT">Draft</option>
          <option value="ARCHIVED">Archived</option>
        </select>
      </div>

      {!canEditPrice && (
        <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-4 py-2.5 text-xs text-amber-300">
          RBAC Policy: Your role ({user?.role}) has read-only pricing access and cannot modify SKU prices.
        </div>
      )}

      <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-950/60 text-xs uppercase text-slate-400">
              <tr>
                <th className="px-5 py-3">Product &amp; SKUs</th>
                <th className="px-5 py-3">Primary SKU</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Base Price</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {products.map((p) => (
                <tr key={p.id} className="hover:bg-slate-800/30">
                  <td className="px-5 py-3.5">
                    <div className="font-medium text-white">
                      {p.name}{' '}
                      <span className="text-[10px] text-slate-500">v{p.version}</span>
                    </div>
                    <div className="text-xs text-slate-400 line-clamp-1">{p.description}</div>
                    {p.skus && p.skus.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-1.5">
                        {p.skus.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            disabled={!canEditPrice}
                            onClick={() => handlePriceUpdate(s.id, s.price)}
                            title={
                              canEditPrice
                                ? 'Click to adjust SKU price'
                                : 'Price modification restricted'
                            }
                            className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-950 border border-slate-700 text-slate-300 hover:border-indigo-500 disabled:opacity-60"
                          >
                            {s.skuCode}: ${s.price.toFixed(2)}
                          </button>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-5 py-3.5 font-mono text-xs text-indigo-300">{p.sku}</td>
                  <td className="px-5 py-3.5">
                    <span
                      className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                        p.status === 'ACTIVE'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : p.status === 'DRAFT'
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-slate-700 text-slate-300'
                      }`}
                    >
                      {p.status}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-right font-semibold text-white">
                    ${p.basePrice.toFixed(2)}
                  </td>
                  <td className="px-5 py-3.5 text-right space-x-2">
                    {canWrite && p.status === 'DRAFT' && (
                      <button
                        onClick={() => handleStatusChange(p.id, 'ACTIVE')}
                        className="text-xs px-2.5 py-1 rounded bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30"
                      >
                        Activate
                      </button>
                    )}
                    {canWrite && p.status === 'ACTIVE' && (
                      <button
                        onClick={() => handleStatusChange(p.id, 'ARCHIVED')}
                        className="text-xs px-2.5 py-1 rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                      >
                        Archive
                      </button>
                    )}
                    {canWrite && (
                      <button
                        onClick={() => handleDelete(p.id)}
                        className="inline-flex items-center text-rose-400 hover:text-rose-300 p-1"
                        title="Soft Delete"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {hasMore && nextCursor && (
          <div className="p-4 border-t border-slate-800 text-center">
            <button
              onClick={() => loadProducts(nextCursor, true)}
              className="rounded-lg bg-slate-800 hover:bg-slate-700 px-4 py-2 text-xs font-medium text-white"
            >
              Load Next Page (Cursor Pagination)
            </button>
          </div>
        )}
      </div>

      {showCreate && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleSubmit(onCreateProduct)}
            className="bg-slate-900 border border-slate-700 rounded-xl p-6 max-w-md w-full space-y-4"
          >
            <h3 className="text-lg font-bold text-white">Create New Product</h3>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Product Name</label>
              <input
                {...register('name', { required: true })}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Primary SKU</label>
                <input
                  {...register('sku', { required: true })}
                  placeholder="APX-NEW-01"
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Base Price ($)</label>
                <input
                  type="number"
                  step="0.01"
                  {...register('basePrice', { required: true, valueAsNumber: true })}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Status</label>
              <select
                {...register('status')}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              >
                <option value="DRAFT">DRAFT</option>
                <option value="ACTIVE">ACTIVE</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Description</label>
              <textarea
                rows={3}
                {...register('description')}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
              >
                Create Product
              </button>
            </div>
          </form>
        </div>
      )}

      {showImport && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-700 rounded-xl p-6 max-w-lg w-full space-y-4">
            <h3 className="text-lg font-bold text-white">Bulk CSV Catalog Import</h3>
            <textarea
              rows={6}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              className="w-full font-mono text-xs rounded-lg bg-slate-950 border border-slate-700 p-3 text-slate-200"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowImport(false)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300"
              >
                Cancel
              </button>
              <button
                onClick={handleImport}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
              >
                Run CSV Import
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
