import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import {
  Download,
  Edit3,
  Eye,
  FolderPlus,
  FolderTree,
  History,
  Layers,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import { apiRequest } from '../api/client';
import { AppDispatch, RootState } from '../store';
import { showToast } from '../store/platformSlice';
import { Category, PriceHistoryItem, Product } from '../types/api';

interface ProductForm {
  name: string;
  sku: string;
  basePrice: number;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  description: string;
  categoryId?: string;
}

export function CatalogModule() {
  const dispatch = useDispatch<AppDispatch>();
  const { user } = useSelector((state: RootState) => state.auth);
  const { selectedVendorId } = useSelector((state: RootState) => state.platform);

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryTree, setCategoryTree] = useState<Category[]>([]);
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');

  const [showCreate, setShowCreate] = useState(false);
  const [showCreateCategory, setShowCreateCategory] = useState(false);
  const [catName, setCatName] = useState('');
  const [catSlug, setCatSlug] = useState('');
  const [catParentId, setCatParentId] = useState('');

  const [detailProduct, setDetailProduct] = useState<Product | null>(null);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  const [variantTarget, setVariantTarget] = useState<Product | null>(null);
  const [variantSkuCode, setVariantSkuCode] = useState('');
  const [variantAttrKey, setVariantAttrKey] = useState('color');
  const [variantAttrVal, setVariantAttrVal] = useState('Midnight');
  const [variantPrice, setVariantPrice] = useState(199.99);

  const [priceTarget, setPriceTarget] = useState<{
    skuId: string;
    skuCode: string;
    price: number;
  } | null>(null);
  const [newPriceValue, setNewPriceValue] = useState(0);
  const [priceReason, setPriceReason] = useState('Market price update');

  const [priceHistory, setPriceHistory] = useState<{
    skuCode: string;
    items: PriceHistoryItem[];
  } | null>(null);

  const [showImport, setShowImport] = useState(false);
  const [csvText, setCsvText] = useState(
    'name,sku,basePrice,status,description\nPro USB-C Hub,APX-HUB-01,79.99,ACTIVE,8-in-1 Aluminum Hub'
  );

  const canWrite = user?.permissions.includes('products:write');
  const canEditPrice = user?.permissions.includes('products:price_write');
  const canCreateCategory = user?.role === 'ADMIN' || user?.role === 'VENDOR_OWNER';

  const { register, handleSubmit, reset } = useForm<ProductForm>({
    defaultValues: { status: 'DRAFT', basePrice: 99.99 },
  });

  const loadCategories = useCallback(async () => {
    try {
      const res = await apiRequest<{ data: Category[]; tree: Category[] }>('/categories');
      setCategories(res.data || []);
      setCategoryTree(res.tree || []);
    } catch {
      // ignore
    }
  }, []);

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
    loadCategories();
  }, [loadCategories]);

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
        body: JSON.stringify({
          name: values.name,
          sku: values.sku,
          basePrice: values.basePrice,
          status: values.status,
          description: values.description,
          categoryIds: values.categoryId ? [values.categoryId] : [],
        }),
      });
      dispatch(showToast({ type: 'success', message: 'Product created' }));
      setShowCreate(false);
      reset();
      loadProducts();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/categories', {
        method: 'POST',
        body: JSON.stringify({
          name: catName,
          slug: catSlug || catName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          parentId: catParentId || null,
        }),
      });
      dispatch(showToast({ type: 'success', message: 'Category created' }));
      setShowCreateCategory(false);
      setCatName('');
      setCatSlug('');
      setCatParentId('');
      loadCategories();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleUpdateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    try {
      await apiRequest(`/vendors/${selectedVendorId}/products/${editingProduct.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editingProduct.name,
          description: editingProduct.description,
          basePrice: Number(editingProduct.basePrice),
          status: editingProduct.status,
          categoryIds: editingProduct.categoryIds || [],
        }),
      });
      dispatch(showToast({ type: 'success', message: 'Product updated (version incremented)' }));
      setEditingProduct(null);
      loadProducts();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const handleAddVariant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!variantTarget) return;
    try {
      await apiRequest(`/vendors/${selectedVendorId}/products/${variantTarget.id}/skus`, {
        method: 'POST',
        body: JSON.stringify({
          skuCode: variantSkuCode,
          variantAttributes: { [variantAttrKey]: variantAttrVal },
          price: Number(variantPrice),
        }),
      });
      dispatch(showToast({ type: 'success', message: 'SKU variant added' }));
      setVariantTarget(null);
      setVariantSkuCode('');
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

  const submitPriceUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!priceTarget) return;
    try {
      await apiRequest(`/vendors/${selectedVendorId}/skus/${priceTarget.skuId}/price`, {
        method: 'PUT',
        body: JSON.stringify({ price: Number(newPriceValue), reason: priceReason }),
      });
      dispatch(
        showToast({ type: 'success', message: 'SKU price updated & logged in PriceHistory' })
      );
      setPriceTarget(null);
      loadProducts();
    } catch (err) {
      dispatch(showToast({ type: 'error', message: (err as Error).message }));
    }
  };

  const viewPriceHistory = async (skuId: string, skuCode: string) => {
    try {
      const res = await apiRequest<{ data: PriceHistoryItem[] }>(
        `/vendors/${selectedVendorId}/skus/${skuId}/price-history`
      );
      setPriceHistory({ skuCode, items: res.data });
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

  const handleCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setCsvText(String(reader.result || ''));
    reader.readAsText(file);
  };

  const displayedProducts = selectedCategoryFilter
    ? products.filter((p) => (p.categoryIds || []).includes(selectedCategoryFilter))
    : products;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Product Catalog Management
          </h1>
          <p className="text-sm text-slate-400">
            Cursor-paginated catalog, category taxonomy, multi-SKU variants, version control &amp; CSV bulk ops.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={handleExport}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs font-medium text-white transition"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          {canCreateCategory && (
            <button
              onClick={() => setShowCreateCategory(true)}
              className="flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs font-medium text-white transition"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              New Category
            </button>
          )}
          {canWrite && (
            <>
              <button
                onClick={() => setShowImport(true)}
                className="flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs font-medium text-white transition"
              >
                <Upload className="h-3.5 w-3.5" />
                Bulk CSV Import
              </button>
              <button
                onClick={() => setShowCreate(true)}
                className="flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-white transition"
              >
                <Plus className="h-4 w-4" />
                New Product
              </button>
            </>
          )}
        </div>
      </div>

      {categoryTree.length > 0 && (
        <div className="rounded-xl bg-slate-900/70 border border-slate-800 px-4 py-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="flex items-center gap-1.5 text-slate-400 font-semibold mr-1">
            <FolderTree className="h-3.5 w-3.5 text-indigo-400" />
            Taxonomy:
          </span>
          <button
            onClick={() => setSelectedCategoryFilter('')}
            className={`px-2.5 py-1 rounded-md border transition ${
              !selectedCategoryFilter
                ? 'bg-indigo-600/20 border-indigo-500/40 text-indigo-200'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            All Categories
          </button>
          {categoryTree.map((cat) => (
            <button
              key={cat.id}
              onClick={() =>
                setSelectedCategoryFilter((prev) => (prev === cat.id ? '' : cat.id))
              }
              className={`px-2.5 py-1 rounded-md border transition ${
                selectedCategoryFilter === cat.id
                  ? 'bg-indigo-600/20 border-indigo-500/40 text-indigo-200'
                  : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
              }`}
            >
              {cat.name}
              {cat.children && cat.children.length > 0 && (
                <span className="text-indigo-300 ml-1">
                  ({cat.children.map((c) => c.name).join(', ')})
                </span>
              )}
            </button>
          ))}
        </div>
      )}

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
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-2.5 text-xs text-amber-300">
          RBAC Policy: Your role ({user?.role}) has read-only pricing access and cannot modify SKU prices.
        </div>
      )}

      <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-950/60 text-xs uppercase text-slate-400">
              <tr>
                <th className="px-5 py-3">Product &amp; SKU Variants</th>
                <th className="px-5 py-3">Primary SKU</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Base Price</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {displayedProducts.map((p) => (
                <tr key={p.id} className="hover:bg-slate-800/30 transition">
                  <td className="px-5 py-3.5">
                    <div className="font-medium text-white">
                      {p.name}{' '}
                      <span className="text-[10px] text-slate-500">v{p.version}</span>
                    </div>
                    <div className="text-xs text-slate-400 line-clamp-1">{p.description}</div>
                    {p.skus && p.skus.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-1.5">
                        {p.skus.map((s) => (
                          <div
                            key={s.id}
                            className="inline-flex items-center rounded bg-slate-950 border border-slate-700"
                          >
                            <button
                              type="button"
                              disabled={!canEditPrice}
                              onClick={() => {
                                setPriceTarget({
                                  skuId: s.id,
                                  skuCode: s.skuCode,
                                  price: s.price,
                                });
                                setNewPriceValue(s.price);
                              }}
                              title={
                                canEditPrice
                                  ? 'Click to adjust SKU price'
                                  : 'Price modification restricted'
                              }
                              className="text-[11px] font-mono px-2 py-0.5 text-slate-300 hover:text-indigo-300 disabled:opacity-60 tabular-nums"
                            >
                              {s.skuCode}: ${s.price.toFixed(2)}
                            </button>
                            <button
                              type="button"
                              onClick={() => viewPriceHistory(s.id, s.skuCode)}
                              title="View Price History"
                              className="px-1.5 py-0.5 border-l border-slate-800 text-slate-400 hover:text-white"
                            >
                              <History className="h-3 w-3" />
                            </button>
                          </div>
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
                  <td className="px-5 py-3.5 text-right font-semibold text-white tabular-nums">
                    ${p.basePrice.toFixed(2)}
                  </td>
                  <td className="px-5 py-3.5 text-right space-x-1.5 whitespace-nowrap">
                    <button
                      onClick={() => setDetailProduct(p)}
                      title="Inspect Product & HATEOAS Links"
                      className="inline-flex items-center text-slate-400 hover:text-white p-1"
                    >
                      <Eye className="h-4 w-4" />
                    </button>
                    {canWrite && (
                      <>
                        <button
                          onClick={() => setEditingProduct(p)}
                          title="Edit Product"
                          className="inline-flex items-center text-slate-300 hover:text-white p-1"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => {
                            setVariantTarget(p);
                            setVariantSkuCode(`${p.sku}-V2`);
                            setVariantPrice(p.basePrice);
                          }}
                          title="Add SKU Variant"
                          className="inline-flex items-center text-indigo-300 hover:text-indigo-200 p-1"
                        >
                          <Layers className="h-4 w-4" />
                        </button>
                      </>
                    )}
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

      {detailProduct && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-lg w-full space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                {detailProduct.name} (v{detailProduct.version})
              </h3>
              <button
                onClick={() => setDetailProduct(null)}
                className="text-slate-400 hover:text-white"
              >
                Close
              </button>
            </div>
            <p className="text-slate-300">{detailProduct.description}</p>
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3 space-y-1">
              <div className="text-slate-400 font-semibold">HATEOAS Hypermedia Links</div>
              <pre className="font-mono text-[11px] text-indigo-300 overflow-x-auto">
                {JSON.stringify(detailProduct._links || {}, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}

      {priceTarget && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <form
            onSubmit={submitPriceUpdate}
            className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-sm w-full space-y-4"
          >
            <h3 className="text-lg font-bold text-white">
              Update SKU Price: {priceTarget.skuCode}
            </h3>
            <div>
              <label className="block text-xs text-slate-300 mb-1">New Unit Price ($)</label>
              <input
                type="number"
                step="0.01"
                min={0}
                required
                value={newPriceValue}
                onChange={(e) => setNewPriceValue(Number(e.target.value))}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Audit Reason</label>
              <input
                value={priceReason}
                onChange={(e) => setPriceReason(e.target.value)}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPriceTarget(null)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
              >
                Save Price
              </button>
            </div>
          </form>
        </div>
      )}

      {showCreateCategory && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleCreateCategory}
            className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-sm w-full space-y-4"
          >
            <h3 className="text-lg font-bold text-white">Create Taxonomy Category</h3>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Category Name</label>
              <input
                required
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="Wireless Accessories"
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">URL Slug</label>
              <input
                value={catSlug}
                onChange={(e) => setCatSlug(e.target.value)}
                placeholder="wireless-accessories"
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Parent Category</label>
              <select
                value={catParentId}
                onChange={(e) => setCatParentId(e.target.value)}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              >
                <option value="">None (Root Category)</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateCategory(false)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
              >
                Create Category
              </button>
            </div>
          </form>
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleSubmit(onCreateProduct)}
            className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-md w-full space-y-4"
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
            <div className="grid grid-cols-2 gap-3">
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
                <label className="block text-xs text-slate-300 mb-1">Category</label>
                <select
                  {...register('categoryId')}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                >
                  <option value="">Uncategorized</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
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

      {editingProduct && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleUpdateProduct}
            className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-md w-full space-y-4"
          >
            <h3 className="text-lg font-bold text-white">
              Edit Product (v{editingProduct.version})
            </h3>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Name</label>
              <input
                value={editingProduct.name}
                onChange={(e) =>
                  setEditingProduct({ ...editingProduct, name: e.target.value })
                }
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Base Price ($)</label>
                <input
                  type="number"
                  step="0.01"
                  value={editingProduct.basePrice}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      basePrice: Number(e.target.value),
                    })
                  }
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Status</label>
                <select
                  value={editingProduct.status}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      status: e.target.value as Product['status'],
                    })
                  }
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                >
                  <option value="DRAFT">DRAFT</option>
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="ARCHIVED">ARCHIVED</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Description</label>
              <textarea
                rows={3}
                value={editingProduct.description}
                onChange={(e) =>
                  setEditingProduct({ ...editingProduct, description: e.target.value })
                }
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {variantTarget && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleAddVariant}
            className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-sm w-full space-y-4"
          >
            <h3 className="text-lg font-bold text-white">
              Add SKU Variant: {variantTarget.name}
            </h3>
            <div>
              <label className="block text-xs text-slate-300 mb-1">SKU Code</label>
              <input
                required
                value={variantSkuCode}
                onChange={(e) => setVariantSkuCode(e.target.value)}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Attribute</label>
                <input
                  value={variantAttrKey}
                  onChange={(e) => setVariantAttrKey(e.target.value)}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Value</label>
                <input
                  value={variantAttrVal}
                  onChange={(e) => setVariantAttrVal(e.target.value)}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Variant Price ($)</label>
              <input
                type="number"
                step="0.01"
                value={variantPrice}
                onChange={(e) => setVariantPrice(Number(e.target.value))}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVariantTarget(null)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
              >
                Create SKU
              </button>
            </div>
          </form>
        </div>
      )}

      {priceHistory && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-md w-full space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                Price History: {priceHistory.skuCode}
              </h3>
              <button
                onClick={() => setPriceHistory(null)}
                className="text-xs text-slate-400 hover:text-white"
              >
                Close
              </button>
            </div>
            {priceHistory.items.length === 0 ? (
              <p className="text-xs text-slate-400">No price changes recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-800 max-h-64 overflow-y-auto">
                {priceHistory.items.map((h) => (
                  <div key={h.id} className="py-2 text-xs flex justify-between">
                    <div>
                      <div className="text-white tabular-nums">
                        ${h.oldPrice.toFixed(2)} → ${h.newPrice.toFixed(2)}
                      </div>
                      <div className="text-slate-400">
                        {h.changedBy} · {h.reason}
                      </div>
                    </div>
                    <span className="text-slate-500">
                      {new Date(h.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {showImport && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-lg w-full space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-white">Bulk CSV Catalog Import</h3>
              <label className="text-xs px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-indigo-300 cursor-pointer">
                Upload .csv
                <input type="file" accept=".csv" onChange={handleCsvFile} className="hidden" />
              </label>
            </div>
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
