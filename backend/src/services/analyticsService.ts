import { cache } from '../infrastructure/cache';
import { analyticsRepository } from '../repositories/analyticsRepository';
import { inventoryRepository } from '../repositories/inventoryRepository';
import { AuthPayload } from '../types/domain';

export class AnalyticsService {
  private resolveVendorScope(requestedVendorId: string | undefined, actor: AuthPayload) {
    if (actor.roles.includes('ADMIN')) {
      return requestedVendorId;
    }
    return actor.vendor_id || undefined;
  }

  public async getSalesDashboard(
    requestedVendorId: string | undefined,
    range: { from?: string; to?: string },
    actor: AuthPayload
  ) {
    const vendorId = this.resolveVendorScope(requestedVendorId, actor);
    const cacheKey = `analytics:sales:${vendorId || 'all'}:${range.from || ''}:${range.to || ''}`;
    const cached = await cache.get<ReturnType<typeof analyticsRepository.getSalesDashboard>>(
      cacheKey
    );
    if (cached) return cached;

    const data = analyticsRepository.getSalesDashboard(vendorId, range.from, range.to);
    await cache.set(cacheKey, data, 1800);
    return data;
  }

  public async getTopSellers(
    requestedVendorId: string | undefined,
    limit: number,
    actor: AuthPayload
  ) {
    const vendorId = this.resolveVendorScope(requestedVendorId, actor);
    const cacheKey = `analytics:top:${vendorId || 'all'}:${limit}`;
    const cached = await cache.get<ReturnType<typeof analyticsRepository.getTopSellers>>(
      cacheKey
    );
    if (cached) return cached;

    const data = analyticsRepository.getTopSellers(vendorId, limit);
    await cache.set(cacheKey, data, 1800);
    return data;
  }

  public async getInventoryTurnover(
    requestedVendorId: string | undefined,
    actor: AuthPayload
  ) {
    const vendorId = this.resolveVendorScope(requestedVendorId, actor);
    const cacheKey = `analytics:turnover:${vendorId || 'all'}`;
    const cached = await cache.get<
      ReturnType<typeof analyticsRepository.getInventoryTurnover>
    >(cacheKey);
    if (cached) return cached;

    const data = analyticsRepository.getInventoryTurnover(vendorId);
    await cache.set(cacheKey, data, 900);
    return data;
  }

  public async getCustomReport(
    requestedVendorId: string | undefined,
    reportType: string,
    actor: AuthPayload
  ) {
    const vendorId = this.resolveVendorScope(requestedVendorId, actor);
    const sales = analyticsRepository.getSalesDashboard(vendorId);
    const topSellers = analyticsRepository.getTopSellers(vendorId, 10);
    const turnover = analyticsRepository.getInventoryTurnover(vendorId);
    const alerts = inventoryRepository.getAlerts(vendorId);

    return {
      reportId: `rep_${reportType}_${Date.now()}`,
      reportType,
      generatedAt: new Date().toISOString(),
      vendorScope: vendorId || 'ALL_VENDORS',
      salesSummary: sales.kpis,
      topSellers,
      inventoryHealth: {
        skuCount: turnover.length,
        alertCount: alerts.length,
        items: turnover,
      },
    };
  }

  public async exportReportCsv(
    reportId: string,
    requestedVendorId: string | undefined,
    actor: AuthPayload
  ): Promise<string> {
    const vendorId = this.resolveVendorScope(requestedVendorId, actor);
    if (reportId.includes('inventory')) {
      const rows = analyticsRepository.getInventoryTurnover(vendorId);
      const header = 'skuId,skuCode,productName,onHand,reserved,soldQty,turnoverRatio';
      const lines = rows.map(
        (r) =>
          `${r.skuId},${r.skuCode},"${r.productName.replace(/"/g, '""')}",${r.onHand},${r.reserved},${r.soldQty},${r.turnoverRatio}`
      );
      return [header, ...lines].join('\n');
    }

    const topSellers = analyticsRepository.getTopSellers(vendorId, 50);
    const header = 'skuId,skuCode,productName,unitsSold,revenue,grossMargin';
    const lines = topSellers.map(
      (r) =>
        `${r.skuId},${r.skuCode},"${r.productName.replace(/"/g, '""')}",${r.unitsSold},${r.revenue},${r.grossMargin}`
    );
    return [header, ...lines].join('\n');
  }
}

export const analyticsService = new AnalyticsService();
