import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../errors/AppError';
import { eventBus } from '../events/eventBus';
import { cache } from '../infrastructure/cache';
import { auditLogRepository } from '../repositories/auditLogRepository';
import { productRepository } from '../repositories/productRepository';
import { vendorRepository } from '../repositories/vendorRepository';
import { AuthPayload, Product, ProductStatus } from '../types/domain';

const ALLOWED_PRODUCT_TRANSITIONS: Record<ProductStatus, ProductStatus[]> = {
  DRAFT: ['ACTIVE', 'ARCHIVED'],
  ACTIVE: ['ARCHIVED', 'DRAFT'],
  ARCHIVED: ['DRAFT'],
};

function withHateoasLinks(product: Product) {
  return {
    ...product,
    _links: {
      self: { href: `/api/v1/vendors/${product.vendorId}/products/${product.id}` },
      items: { href: `/api/v1/vendors/${product.vendorId}/products/${product.id}/skus` },
      skus: { href: `/api/v1/vendors/${product.vendorId}/products/${product.id}/skus` },
      vendor: { href: `/api/v1/vendors/${product.vendorId}` },
    },
  };
}

export class ProductService {
  private assertVendorExists(vendorId: string) {
    const vendor = vendorRepository.findById(vendorId);
    if (!vendor) {
      throw new NotFoundError(`Vendor ${vendorId} not found`);
    }
    return vendor;
  }

  public async listProducts(
    vendorId: string,
    options: { limit?: number; cursor?: string; status?: ProductStatus }
  ) {
    this.assertVendorExists(vendorId);
    const cacheKey = `products:${vendorId}:${options.limit || 20}:${options.cursor || 'start'}:${options.status || 'all'}`;
    const cached = await cache.get<ReturnType<ProductRepositoryList>>(cacheKey);
    if (cached) {
      return cached;
    }

    const result = productRepository.listByVendorCursor(vendorId, options);
    const response = {
      data: result.data.map(withHateoasLinks),
      hasMore: result.hasMore,
      nextCursor: result.nextCursor,
    };

    await cache.set(cacheKey, response, 3600);
    return response;
  }

  public searchProducts(
    vendorId: string,
    query: string,
    options: { limit?: number; status?: ProductStatus }
  ) {
    this.assertVendorExists(vendorId);
    if (!query || !query.trim()) {
      throw new ValidationError('Search query parameter "q" is required');
    }
    const items = productRepository.search(vendorId, query, options);
    return {
      query,
      count: items.length,
      data: items.map(withHateoasLinks),
    };
  }

  public getProduct(vendorId: string, productId: string) {
    this.assertVendorExists(vendorId);
    const product = productRepository.findById(vendorId, productId);
    if (!product) {
      throw new NotFoundError(`Product ${productId} not found`);
    }
    return withHateoasLinks(product);
  }

  public async createProduct(
    vendorId: string,
    input: {
      name: string;
      description?: string;
      basePrice: number;
      sku: string;
      status?: ProductStatus;
      attributes?: Record<string, unknown>;
      categoryIds?: string[];
      costPrice?: number;
      variantAttributes?: Record<string, string>;
    },
    actor: AuthPayload,
    requestId?: string
  ) {
    const vendor = this.assertVendorExists(vendorId);
    const existing = productRepository.findBySku(vendorId, input.sku);
    if (existing) {
      throw new ConflictError(`SKU ${input.sku} already exists for vendor ${vendorId}`);
    }

    const product = productRepository.create({
      tenantId: vendor.tenantId,
      vendorId,
      ...input,
    });

    await cache.delByPrefix(`products:${vendorId}:`);

    auditLogRepository.create({
      tenantId: vendor.tenantId,
      vendorId,
      userId: actor.sub,
      userEmail: actor.email,
      entityType: 'Product',
      entityId: product.id,
      action: 'PRODUCT_CREATED',
      changes: { name: product.name, sku: product.sku, status: product.status },
      requestId,
    });

    eventBus.emit('product.created', vendor.tenantId, { productId: product.id, sku: product.sku }, vendorId);

    return withHateoasLinks(product);
  }

  public async updateProduct(
    vendorId: string,
    productId: string,
    input: {
      name?: string;
      description?: string;
      basePrice?: number;
      status?: ProductStatus;
      attributes?: Record<string, unknown>;
      categoryIds?: string[];
    },
    actor: AuthPayload,
    requestId?: string
  ) {
    const vendor = this.assertVendorExists(vendorId);
    const existing = productRepository.findById(vendorId, productId);
    if (!existing) {
      throw new NotFoundError(`Product ${productId} not found`);
    }

    if (input.status && input.status !== existing.status) {
      const allowed = ALLOWED_PRODUCT_TRANSITIONS[existing.status] || [];
      if (!allowed.includes(input.status)) {
        throw new ValidationError(
          `Invalid product status transition from ${existing.status} to ${input.status}`
        );
      }
    }

    const updated = productRepository.update(vendorId, productId, input)!;
    await cache.delByPrefix(`products:${vendorId}:`);

    auditLogRepository.create({
      tenantId: vendor.tenantId,
      vendorId,
      userId: actor.sub,
      userEmail: actor.email,
      entityType: 'Product',
      entityId: productId,
      action: 'PRODUCT_UPDATED',
      changes: input,
      requestId,
    });

    eventBus.emit('product.updated', vendor.tenantId, { productId, version: updated.version }, vendorId);

    return withHateoasLinks(updated);
  }

  public async deleteProduct(
    vendorId: string,
    productId: string,
    actor: AuthPayload,
    requestId?: string
  ) {
    const vendor = this.assertVendorExists(vendorId);
    const deleted = productRepository.softDelete(vendorId, productId);
    if (!deleted) {
      throw new NotFoundError(`Product ${productId} not found`);
    }

    await cache.delByPrefix(`products:${vendorId}:`);

    auditLogRepository.create({
      tenantId: vendor.tenantId,
      vendorId,
      userId: actor.sub,
      userEmail: actor.email,
      entityType: 'Product',
      entityId: productId,
      action: 'PRODUCT_SOFT_DELETED',
      requestId,
    });

    eventBus.emit('product.deleted', vendor.tenantId, { productId }, vendorId);

    return { deleted: true, id: productId };
  }

  public async addSkuVariant(
    vendorId: string,
    productId: string,
    input: {
      skuCode: string;
      variantAttributes: Record<string, string>;
      price: number;
      costPrice?: number;
    },
    actor: AuthPayload
  ) {
    const vendor = this.assertVendorExists(vendorId);
    const product = productRepository.findById(vendorId, productId);
    if (!product) {
      throw new NotFoundError(`Product ${productId} not found`);
    }

    const duplicate = productRepository.findSkuByCode(vendorId, input.skuCode);
    if (duplicate) {
      throw new ConflictError(`SKU code ${input.skuCode} already exists`);
    }

    const sku = productRepository.addSku({
      tenantId: vendor.tenantId,
      vendorId,
      productId,
      ...input,
    });

    await cache.delByPrefix(`products:${vendorId}:`);

    auditLogRepository.create({
      tenantId: vendor.tenantId,
      vendorId,
      userId: actor.sub,
      userEmail: actor.email,
      entityType: 'SKU',
      entityId: sku.id,
      action: 'SKU_CREATED',
      changes: { skuCode: sku.skuCode, price: sku.price },
    });

    return sku;
  }

  public async updateSkuPrice(
    vendorId: string,
    skuId: string,
    newPrice: number,
    actor: AuthPayload,
    reason?: string
  ) {
    const sku = productRepository.findSkuById(skuId);
    if (!sku || sku.vendorId !== vendorId) {
      throw new NotFoundError(`SKU ${skuId} not found`);
    }

    const updated = productRepository.updateSkuPrice(skuId, newPrice, actor.email, reason)!;
    await cache.delByPrefix(`products:${vendorId}:`);

    auditLogRepository.create({
      tenantId: sku.tenantId,
      vendorId,
      userId: actor.sub,
      userEmail: actor.email,
      entityType: 'SKU',
      entityId: skuId,
      action: 'SKU_PRICE_UPDATED',
      changes: { oldPrice: sku.price, newPrice, reason },
    });

    return updated;
  }

  public async importCsv(vendorId: string, csvText: string, actor: AuthPayload) {
    const vendor = this.assertVendorExists(vendorId);
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length < 2) {
      throw new ValidationError('CSV must include header row and at least one product row');
    }

    const created: Product[] = [];
    const errors: Array<{ line: number; error: string }> = [];

    // Expected header: name,sku,basePrice,status,description
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      const [name, sku, priceStr, statusRaw, description] = cols;
      const basePrice = Number(priceStr);
      if (!name || !sku || Number.isNaN(basePrice)) {
        errors.push({ line: i + 1, error: 'Missing required name, sku, or numeric basePrice' });
        continue;
      }

      if (productRepository.findBySku(vendorId, sku)) {
        errors.push({ line: i + 1, error: `Duplicate SKU ${sku}` });
        continue;
      }

      const status = (['DRAFT', 'ACTIVE', 'ARCHIVED'].includes((statusRaw || '').toUpperCase())
        ? statusRaw.toUpperCase()
        : 'DRAFT') as ProductStatus;

      const product = productRepository.create({
        tenantId: vendor.tenantId,
        vendorId,
        name,
        sku,
        basePrice,
        status,
        description: description || '',
      });
      created.push(product);
    }

    await cache.delByPrefix(`products:${vendorId}:`);

    auditLogRepository.create({
      tenantId: vendor.tenantId,
      vendorId,
      userId: actor.sub,
      userEmail: actor.email,
      entityType: 'Product',
      entityId: vendorId,
      action: 'BULK_CSV_IMPORT',
      changes: { importedCount: created.length, errorCount: errors.length },
    });

    return { importedCount: created.length, errorCount: errors.length, errors, created };
  }

  public exportCsv(vendorId: string): string {
    this.assertVendorExists(vendorId);
    const { data } = productRepository.listByVendorCursor(vendorId, { limit: 100 });
    const header = 'id,name,sku,basePrice,status,version,createdAt';
    const rows = data.map((p) => {
      const safeName = `"${p.name.replace(/"/g, '""')}"`;
      return `${p.id},${safeName},${p.sku},${p.basePrice},${p.status},${p.version},${p.createdAt}`;
    });
    return [header, ...rows].join('\n');
  }
}

type ProductRepositoryList = () => {
  data: ReturnType<typeof withHateoasLinks>[];
  hasMore: boolean;
  nextCursor: string | null;
};

export const productService = new ProductService();
