import { cache } from '../infrastructure/cache';
import {
  AnalyticsRepository,
  analyticsRepository,
} from '../repositories/analyticsRepository';
import {
  InventoryRepository,
  inventoryRepository,
} from '../repositories/inventoryRepository';
import { AuthPayload } from '../types/domain';

export class AnalyticsService {
  constructor(
    private readonly analyticsRepo: AnalyticsRepository = analyticsRepository,
    private readonly inventoryRepo: InventoryRepository = inventoryRepository
  ) {}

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
    const cached = await cache.get<ReturnType<AnalyticsRepository['getSalesDashboard']>>(
      cacheKey
    );
    if (cached) return cached;

    const data = this.analyticsRepo.getSalesDashboard(vendorId, range.from, range.to);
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
    const cached = await cache.get<ReturnType<AnalyticsRepository['getTopSellers']>>(
      cacheKey
    );
    if (cached) return cached;

    const data = this.analyticsRepo.getTopSellers(vendorId, limit);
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
      ReturnType<AnalyticsRepository['getInventoryTurnover']>
    >(cacheKey);
    if (cached) return cached;

    const data = this.analyticsRepo.getInventoryTurnover(vendorId);
    await cache.set(cacheKey, data, 900);
    return data;
  }

  public async getInventoryHealth(
    requestedVendorId: string | undefined,
    actor: AuthPayload
  ) {
    const vendorId = this.resolveVendorScope(requestedVendorId, actor);
    return this.analyticsRepo.getInventoryHealth(vendorId);
  }

  public async getOrderPerformance(
    requestedVendorId: string | undefined,
    actor: AuthPayload
  ) {
    const vendorId = this.resolveVendorScope(requestedVendorId, actor);
    return this.analyticsRepo.getOrderPerformance(vendorId);
  }

  public async getProductAnalytics(
    requestedVendorId: string | undefined,
    actor: AuthPayload
  ) {
    const vendorId = this.resolveVendorScope(requestedVendorId, actor);
    return this.analyticsRepo.getProductAnalytics(vendorId);
  }

  public async getCustomerInsights(
    requestedVendorId: string | undefined,
    actor: AuthPayload
  ) {
    const vendorId = this.resolveVendorScope(requestedVendorId, actor);
    return this.analyticsRepo.getCustomerInsights(vendorId);
  }

  public async getFinancialReports(
    requestedVendorId: string | undefined,
    actor: AuthPayload
  ) {
    const vendorId = this.resolveVendorScope(requestedVendorId, actor);
    return this.analyticsRepo.getFinancialReports(vendorId);
  }

  public async getCustomReport(
    requestedVendorId: string | undefined,
    reportType: string,
    actor: AuthPayload
  ) {
    const vendorId = this.resolveVendorScope(requestedVendorId, actor);
    const sales = this.analyticsRepo.getSalesDashboard(vendorId);
    const topSellers = this.analyticsRepo.getTopSellers(vendorId, 10);
    const turnover = this.analyticsRepo.getInventoryTurnover(vendorId);
    const alerts = this.inventoryRepo.getAlerts(vendorId);
    const financials = this.analyticsRepo.getFinancialReports(vendorId);
    const orderPerf = this.analyticsRepo.getOrderPerformance(vendorId);
    const customers = this.analyticsRepo.getCustomerInsights(vendorId);

    return {
      reportId: `rep_${reportType}_${Date.now()}`,
      reportType,
      generatedAt: new Date().toISOString(),
      vendorScope: vendorId || 'ALL_VENDORS',
      salesSummary: sales.kpis,
      financials,
      orderPerformance: orderPerf,
      customerInsights: customers,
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
      const rows = this.analyticsRepo.getInventoryTurnover(vendorId);
      const header = 'skuId,skuCode,productName,onHand,reserved,soldQty,turnoverRatio';
      const lines = rows.map(
        (r) =>
          `${r.skuId},${r.skuCode},"${r.productName.replace(/"/g, '""')}",${r.onHand},${r.reserved},${r.soldQty},${r.turnoverRatio}`
      );
      return [header, ...lines].join('\n');
    }

    if (reportId.includes('financial')) {
      const fin = this.analyticsRepo.getFinancialReports(vendorId);
      const header =
        'grossRevenue,cogs,grossProfit,grossMarginPct,projected30DayRevenue,projected30DayProfit';
      const line = `${fin.grossRevenue},${fin.cogs},${fin.grossProfit},${fin.grossMarginPct},${fin.projected30DayRevenue},${fin.projected30DayProfit}`;
      return [header, line].join('\n');
    }

    const topSellers = this.analyticsRepo.getTopSellers(vendorId, 50);
    const header = 'skuId,skuCode,productName,unitsSold,revenue,grossMargin';
    const lines = topSellers.map(
      (r) =>
        `${r.skuId},${r.skuCode},"${r.productName.replace(/"/g, '""')}",${r.unitsSold},${r.revenue},${r.grossMargin}`
    );
    return [header, ...lines].join('\n');
  }
}

export const analyticsService = new AnalyticsService();
