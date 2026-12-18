import { Router } from 'express';
import { PERMISSIONS } from '../../config/permissions';
import { authenticate, requirePermission } from '../../middleware/auth';
import { analyticsService } from '../../services/analyticsService';

const router = Router();

router.use(authenticate, requirePermission(PERMISSIONS.ANALYTICS_READ));

router.get('/dashboard/sales', async (req, res, next) => {
  try {
    const vendorId = req.query.vendorId ? String(req.query.vendorId) : undefined;
    const from = req.query.from ? String(req.query.from) : undefined;
    const to = req.query.to ? String(req.query.to) : undefined;
    const data = await analyticsService.getSalesDashboard(
      vendorId,
      { from, to },
      req.user!
    );
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.get('/products/top-sellers', async (req, res, next) => {
  try {
    const vendorId = req.query.vendorId ? String(req.query.vendorId) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : 10;
    const data = await analyticsService.getTopSellers(vendorId, limit, req.user!);
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

router.get('/products/analytics', async (req, res, next) => {
  try {
    const vendorId = req.query.vendorId ? String(req.query.vendorId) : undefined;
    res.json(await analyticsService.getProductAnalytics(vendorId, req.user!));
  } catch (err) {
    next(err);
  }
});

router.get('/inventory/turnover', async (req, res, next) => {
  try {
    const vendorId = req.query.vendorId ? String(req.query.vendorId) : undefined;
    const data = await analyticsService.getInventoryTurnover(vendorId, req.user!);
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

router.get('/inventory/health', async (req, res, next) => {
  try {
    const vendorId = req.query.vendorId ? String(req.query.vendorId) : undefined;
    res.json(await analyticsService.getInventoryHealth(vendorId, req.user!));
  } catch (err) {
    next(err);
  }
});

router.get('/orders/performance', async (req, res, next) => {
  try {
    const vendorId = req.query.vendorId ? String(req.query.vendorId) : undefined;
    res.json(await analyticsService.getOrderPerformance(vendorId, req.user!));
  } catch (err) {
    next(err);
  }
});

router.get('/customers/insights', async (req, res, next) => {
  try {
    const vendorId = req.query.vendorId ? String(req.query.vendorId) : undefined;
    res.json(await analyticsService.getCustomerInsights(vendorId, req.user!));
  } catch (err) {
    next(err);
  }
});

router.get('/financial/reports', async (req, res, next) => {
  try {
    const vendorId = req.query.vendorId ? String(req.query.vendorId) : undefined;
    res.json(await analyticsService.getFinancialReports(vendorId, req.user!));
  } catch (err) {
    next(err);
  }
});

router.get('/custom-report', async (req, res, next) => {
  try {
    const vendorId = req.query.vendorId ? String(req.query.vendorId) : undefined;
    const reportType = req.query.type ? String(req.query.type) : 'executive';
    const report = await analyticsService.getCustomReport(
      vendorId,
      reportType,
      req.user!
    );
    res.json(report);
  } catch (err) {
    next(err);
  }
});

router.get(
  '/export/:reportId',
  requirePermission(PERMISSIONS.ANALYTICS_EXPORT),
  async (req, res, next) => {
    try {
      const vendorId = req.query.vendorId ? String(req.query.vendorId) : undefined;
      const csv = await analyticsService.exportReportCsv(
        String(req.params.reportId),
        vendorId,
        req.user!
      );
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${String(req.params.reportId)}.csv"`
      );
      res.send(csv);
    } catch (err) {
      next(err);
    }
  }
);

export default router;
