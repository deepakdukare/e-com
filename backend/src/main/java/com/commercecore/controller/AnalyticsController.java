package com.commercecore.controller;

import com.commercecore.security.AuthPrincipal;
import com.commercecore.service.AnalyticsService;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping({"/api/v1/analytics", "/api/v2/analytics"})
public class AnalyticsController {

    private final AnalyticsService analyticsService;

    public AnalyticsController(AnalyticsService analyticsService) {
        this.analyticsService = analyticsService;
    }

    @GetMapping("/dashboard/sales")
    public Map<String, Object> salesDashboard(@AuthenticationPrincipal AuthPrincipal user,
                                              @RequestParam(required = false) String vendorId,
                                              @RequestParam(required = false) String from,
                                              @RequestParam(required = false) String to) {
        return analyticsService.getSalesDashboard(user, vendorId, from, to);
    }

    @GetMapping("/inventory/health")
    public Map<String, Object> inventoryHealth(@AuthenticationPrincipal AuthPrincipal user,
                                               @RequestParam(required = false) String vendorId) {
        return analyticsService.getInventoryHealth(user, vendorId);
    }

    @GetMapping("/inventory/turnover")
    public Map<String, Object> inventoryTurnover(@AuthenticationPrincipal AuthPrincipal user,
                                                 @RequestParam(required = false) String vendorId) {
        return analyticsService.getInventoryTurnover(user, vendorId);
    }

    @GetMapping("/orders/performance")
    public Map<String, Object> orderPerformance(@AuthenticationPrincipal AuthPrincipal user,
                                                @RequestParam(required = false) String vendorId) {
        return analyticsService.getOrderPerformance(user, vendorId);
    }

    @GetMapping("/products/top-sellers")
    public Map<String, Object> topSellers(@AuthenticationPrincipal AuthPrincipal user,
                                          @RequestParam(required = false) String vendorId) {
        return analyticsService.getTopSellers(user, vendorId);
    }

    @GetMapping("/products/analytics")
    public Map<String, Object> productAnalytics(@AuthenticationPrincipal AuthPrincipal user,
                                                @RequestParam(required = false) String vendorId) {
        return analyticsService.getProductAnalytics(user, vendorId);
    }

    @GetMapping("/customers/insights")
    public Map<String, Object> customerInsights(@AuthenticationPrincipal AuthPrincipal user,
                                                @RequestParam(required = false) String vendorId) {
        return analyticsService.getCustomerInsights(user, vendorId);
    }

    @GetMapping("/financial/reports")
    public Map<String, Object> financialReports(@AuthenticationPrincipal AuthPrincipal user,
                                                @RequestParam(required = false) String vendorId) {
        return analyticsService.getFinancialReports(user, vendorId);
    }

    @GetMapping("/custom-report")
    public Map<String, Object> customReport(@AuthenticationPrincipal AuthPrincipal user,
                                            @RequestParam(required = false) String vendorId,
                                            @RequestParam(required = false) String from,
                                            @RequestParam(required = false) String to) {
        return analyticsService.getCustomReport(user, vendorId, from, to);
    }

    @GetMapping("/export/{reportId}")
    public ResponseEntity<byte[]> exportReport(@AuthenticationPrincipal AuthPrincipal user,
                                               @PathVariable String reportId,
                                               @RequestParam(required = false) String vendorId,
                                               @RequestParam(defaultValue = "csv") String format) {
        if ("xlsx".equalsIgnoreCase(format) || "excel".equalsIgnoreCase(format)) {
            byte[] xlsx = analyticsService.exportXlsxReport(user, reportId, vendorId);
            return ResponseEntity.ok()
                    .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"analytics-" + reportId + ".xlsx\"")
                    .contentType(MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
                    .body(xlsx);
        }
        String csv = analyticsService.exportCsvReport(user, reportId, vendorId);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"analytics-" + reportId + ".csv\"")
                .contentType(MediaType.parseMediaType("text/csv"))
                .body(csv.getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }

    @PostMapping("/etl/run")
    public Map<String, Object> refreshEtl(@AuthenticationPrincipal AuthPrincipal user) {
        return analyticsService.triggerEtlRefresh(user);
    }
}
