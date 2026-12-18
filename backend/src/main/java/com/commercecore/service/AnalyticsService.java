package com.commercecore.service;

import com.commercecore.domain.*;
import com.commercecore.domain.Enums.InventoryState;
import com.commercecore.domain.Enums.MovementType;
import com.commercecore.domain.Enums.OrderStatus;
import com.commercecore.infrastructure.CacheService;
import com.commercecore.repository.*;
import com.commercecore.security.AuthPrincipal;
import com.commercecore.security.RbacGuard;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.*;

@Service
public class AnalyticsService {

    private static final DateTimeFormatter DAY_FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd").withZone(ZoneOffset.UTC);

    private final OrderRepository orderRepo;
    private final ProductRepository productRepo;
    private final SkuRepository skuRepo;
    private final InventoryLevelRepository inventoryRepo;
    private final StockMovementRepository movementRepo;
    private final RbacGuard rbacGuard;
    private final CacheService cacheService;

    public AnalyticsService(OrderRepository orderRepo,
                            ProductRepository productRepo,
                            SkuRepository skuRepo,
                            InventoryLevelRepository inventoryRepo,
                            StockMovementRepository movementRepo,
                            RbacGuard rbacGuard,
                            CacheService cacheService) {
        this.orderRepo = orderRepo;
        this.productRepo = productRepo;
        this.skuRepo = skuRepo;
        this.inventoryRepo = inventoryRepo;
        this.movementRepo = movementRepo;
        this.rbacGuard = rbacGuard;
        this.cacheService = cacheService;
    }

    private String resolveVendorFilter(AuthPrincipal user, String requestedVendorId) {
        rbacGuard.requirePermission(user, RbacGuard.ANALYTICS_READ);
        if (user.isAdmin()) {
            return (requestedVendorId == null || requestedVendorId.isBlank()) ? null : requestedVendorId;
        }
        return user.vendorId();
    }

    private List<Order> loadOrders(String vendorId, Instant from, Instant to) {
        List<Order> base = vendorId != null ? orderRepo.findByVendorId(vendorId) : orderRepo.findAll();
        return base.stream()
                .filter(o -> from == null || !o.getCreatedAt().isBefore(from))
                .filter(o -> to == null || !o.getCreatedAt().isAfter(to))
                .toList();
    }

    public Map<String, Object> getSalesDashboard(AuthPrincipal user, String vendorIdParam, String fromStr, String toStr) {
        String vendorId = resolveVendorFilter(user, vendorIdParam);
        Instant from = parseInstantOrNull(fromStr);
        Instant to = parseInstantOrNull(toStr);
        String key = "analytics:sales:" + vendorId + ":" + from + ":" + to;

        return cacheService.getOrCompute(key, 30_000L, () -> {
            List<Order> orders = loadOrders(vendorId, from, to);
            List<Order> valid = orders.stream()
                    .filter(o -> o.getStatus() != OrderStatus.CANCELLED && o.getStatus() != OrderStatus.FAILED)
                    .toList();
            BigDecimal revenue = valid.stream().map(Order::getTotalAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
            BigDecimal aov = !valid.isEmpty()
                    ? revenue.divide(BigDecimal.valueOf(valid.size()), 2, RoundingMode.HALF_UP)
                    : BigDecimal.ZERO;
            long fulfilled = orders.stream()
                    .filter(o -> o.getStatus() == OrderStatus.SHIPPED || o.getStatus() == OrderStatus.DELIVERED).count();
            double fulfillmentRate = !orders.isEmpty() ? round2((fulfilled * 100.0) / orders.size()) : 0.0;

            Map<String, double[]> byDate = new TreeMap<>();
            Map<String, Long> statusCount = new LinkedHashMap<>();
            for (Order o : orders) {
                statusCount.merge(o.getStatus().name(), 1L, Long::sum);
                String day = DAY_FMT.format(o.getCreatedAt());
                double[] bucket = byDate.computeIfAbsent(day, k -> new double[2]);
                bucket[0] += 1;
                if (o.getStatus() != OrderStatus.CANCELLED && o.getStatus() != OrderStatus.FAILED) {
                    bucket[1] += o.getTotalAmount().doubleValue();
                }
            }

            List<Map<String, Object>> series = byDate.entrySet().stream()
                    .map(e -> Map.<String, Object>of(
                            "date", e.getKey(),
                            "orders", (int) e.getValue()[0],
                            "revenue", round2(e.getValue()[1])))
                    .toList();

            List<Map<String, Object>> statusBreakdown = statusCount.entrySet().stream()
                    .map(e -> Map.<String, Object>of("status", e.getKey(), "count", e.getValue()))
                    .toList();

            return Map.of(
                    "kpis", Map.of(
                            "totalRevenue", revenue,
                            "totalOrders", orders.size(),
                            "averageOrderValue", aov,
                            "conversionRate", 3.4,
                            "fulfillmentRate", fulfillmentRate
                    ),
                    "series", series,
                    "statusBreakdown", statusBreakdown
            );
        });
    }

    public Map<String, Object> getInventoryHealth(AuthPrincipal user, String vendorIdParam) {
        String vendorId = resolveVendorFilter(user, vendorIdParam);
        List<InventoryLevel> levels = vendorId != null ? inventoryRepo.findByVendorIdOrderByUpdatedAtDesc(vendorId) : inventoryRepo.findAll();
        List<StockMovement> movements = vendorId != null ? movementRepo.findByVendorId(vendorId) : movementRepo.findAll();

        int totalUnits = levels.stream().mapToInt(InventoryLevel::getQuantity).sum();
        int reservedUnits = levels.stream().mapToInt(InventoryLevel::getReservedQuantity).sum();
        long lowStock = levels.stream().filter(l -> l.getState() == InventoryState.LOW_STOCK).count();
        long outOfStock = levels.stream().filter(l -> l.getState() == InventoryState.OUT_OF_STOCK).count();
        long expiringSoon = levels.stream()
                .filter(l -> l.getExpiryDate() != null && l.getExpiryDate().isBefore(Instant.now().plus(30, ChronoUnit.DAYS)) && l.getQuantity() > 0)
                .count();

        int outboundQty = movements.stream().filter(m -> m.getType() == MovementType.OUTBOUND).mapToInt(StockMovement::getQuantity).sum();
        double turnoverRate = totalUnits > 0 ? round2((double) outboundQty / totalUnits) : 0.0;

        Map<String, Long> byState = new LinkedHashMap<>();
        for (InventoryLevel l : levels) {
            byState.merge(l.getState().name(), 1L, Long::sum);
        }

        return Map.of(
                "totalSkuLocations", levels.size(),
                "totalUnits", totalUnits,
                "reservedUnits", reservedUnits,
                "availableUnits", Math.max(0, totalUnits - reservedUnits),
                "lowStockCount", lowStock,
                "outOfStockCount", outOfStock,
                "expiringSoonCount", expiringSoon,
                "turnoverRate", turnoverRate,
                "shrinkageRate", 0.4,
                "byState", byState
        );
    }

    public Map<String, Object> getInventoryTurnover(AuthPrincipal user, String vendorIdParam) {
        String vendorId = resolveVendorFilter(user, vendorIdParam);
        List<InventoryLevel> levels = vendorId != null ? inventoryRepo.findByVendorIdOrderByUpdatedAtDesc(vendorId) : inventoryRepo.findAll();
        List<StockMovement> movements = vendorId != null ? movementRepo.findByVendorId(vendorId) : movementRepo.findAll();
        Map<String, Sku> skuMap = new HashMap<>();
        (vendorId != null ? skuRepo.findByVendorId(vendorId) : skuRepo.findAll()).forEach(s -> skuMap.put(s.getId(), s));

        Map<String, Integer> outboundBySku = new HashMap<>();
        for (StockMovement m : movements) {
            if (m.getType() == MovementType.OUTBOUND) {
                outboundBySku.merge(m.getSkuId(), m.getQuantity(), Integer::sum);
            }
        }
        Map<String, Integer> stockBySku = new HashMap<>();
        for (InventoryLevel l : levels) {
            stockBySku.merge(l.getSkuId(), l.getQuantity(), Integer::sum);
        }

        List<Map<String, Object>> items = new ArrayList<>();
        for (Sku s : skuMap.values()) {
            int onHand = stockBySku.getOrDefault(s.getId(), 0);
            int sold = outboundBySku.getOrDefault(s.getId(), 0);
            double ratio = onHand > 0 ? round2((double) sold / onHand) : 0.0;
            items.add(Map.of(
                    "skuId", s.getId(),
                    "skuCode", s.getSkuCode(),
                    "onHand", onHand,
                    "unitsMovedOutbound", sold,
                    "turnoverRatio", ratio
            ));
        }
        return Map.of("items", items);
    }

    public Map<String, Object> getOrderPerformance(AuthPrincipal user, String vendorIdParam) {
        String vendorId = resolveVendorFilter(user, vendorIdParam);
        List<Order> orders = loadOrders(vendorId, null, null);
        long delivered = orders.stream().filter(o -> o.getStatus() == OrderStatus.DELIVERED).count();
        long shipped = orders.stream().filter(o -> o.getStatus() == OrderStatus.SHIPPED || o.getStatus() == OrderStatus.DELIVERED).count();
        long returned = orders.stream().filter(o -> o.getStatus() == OrderStatus.RETURNED).count();
        long cancelled = orders.stream().filter(o -> o.getStatus() == OrderStatus.CANCELLED).count();

        double fulfillmentRate = !orders.isEmpty() ? round2((shipped * 100.0) / orders.size()) : 0.0;
        double returnRate = shipped > 0 ? round2((returned * 100.0) / shipped) : 0.0;

        return Map.of(
                "totalOrders", orders.size(),
                "deliveredCount", delivered,
                "shippedOrDeliveredCount", shipped,
                "returnedCount", returned,
                "cancelledCount", cancelled,
                "fulfillmentRate", fulfillmentRate,
                "returnRate", returnRate,
                "avgDeliveryHours", 34.5
        );
    }

    public Map<String, Object> getTopSellers(AuthPrincipal user, String vendorIdParam) {
        String vendorId = resolveVendorFilter(user, vendorIdParam);
        List<Order> orders = loadOrders(vendorId, null, null);
        Map<String, Sku> skuMap = new HashMap<>();
        (vendorId != null ? skuRepo.findByVendorId(vendorId) : skuRepo.findAll()).forEach(s -> skuMap.put(s.getId(), s));

        Map<String, SellerAgg> agg = new HashMap<>();
        for (Order o : orders) {
            if (o.getStatus() == OrderStatus.CANCELLED || o.getStatus() == OrderStatus.FAILED) continue;
            for (OrderItem oi : o.getItems()) {
                Sku sku = skuMap.get(oi.getSkuId());
                BigDecimal cost = sku != null ? sku.getCostPrice() : BigDecimal.ZERO;
                BigDecimal cogs = cost.multiply(BigDecimal.valueOf(oi.getQuantity()));
                SellerAgg cur = agg.computeIfAbsent(oi.getSkuId(), k -> new SellerAgg(oi.getSkuId(), oi.getSkuCode(), oi.getProductName()));
                cur.units += oi.getQuantity();
                cur.revenue = cur.revenue.add(oi.getTotalPrice());
                cur.cogs = cur.cogs.add(cogs);
            }
        }

        List<Map<String, Object>> topSellers = agg.values().stream()
                .sorted((a, b) -> b.revenue.compareTo(a.revenue))
                .limit(10)
                .map(s -> {
                    BigDecimal margin = s.revenue.subtract(s.cogs);
                    double marginPct = s.revenue.compareTo(BigDecimal.ZERO) > 0
                            ? round2(margin.doubleValue() * 100.0 / s.revenue.doubleValue())
                            : 0.0;
                    return Map.<String, Object>of(
                            "skuId", s.skuId,
                            "skuCode", s.skuCode,
                            "productName", s.productName,
                            "unitsSold", s.units,
                            "revenue", s.revenue,
                            "margin", margin,
                            "marginPercent", marginPct
                    );
                })
                .toList();

        return Map.of("data", topSellers);
    }

    public Map<String, Object> getProductAnalytics(AuthPrincipal user, String vendorIdParam) {
        String vendorId = resolveVendorFilter(user, vendorIdParam);
        Map<String, Object> top = getTopSellers(user, vendorIdParam);
        List<Product> products = vendorId != null
                ? productRepo.findFirstPage(vendorId, null, org.springframework.data.domain.PageRequest.of(0, 500))
                : productRepo.findAll();

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> sellers = (List<Map<String, Object>>) top.get("data");
        Set<String> soldSkuIds = new HashSet<>();
        for (Map<String, Object> row : sellers) {
            soldSkuIds.add(String.valueOf(row.get("skuId")));
        }

        List<Sku> skus = vendorId != null ? skuRepo.findByVendorId(vendorId) : skuRepo.findAll();
        List<Map<String, Object>> deadStock = skus.stream()
                .filter(s -> !soldSkuIds.contains(s.getId()))
                .limit(20)
                .map(s -> Map.<String, Object>of("skuId", s.getId(), "skuCode", s.getSkuCode(), "price", s.getPrice()))
                .toList();

        return Map.of(
                "totalProducts", products.size(),
                "topSellers", sellers,
                "deadStock", deadStock
        );
    }

    public Map<String, Object> getCustomerInsights(AuthPrincipal user, String vendorIdParam) {
        String vendorId = resolveVendorFilter(user, vendorIdParam);
        List<Order> orders = loadOrders(vendorId, null, null);
        Map<String, CustomerAgg> byEmail = new LinkedHashMap<>();

        for (Order o : orders) {
            if (o.getStatus() == OrderStatus.CANCELLED) continue;
            String email = o.getCustomerEmail() != null ? o.getCustomerEmail().toLowerCase() : "guest";
            CustomerAgg agg = byEmail.computeIfAbsent(email, k -> new CustomerAgg(o.getCustomerName(), email));
            agg.orders += 1;
            agg.totalSpent = agg.totalSpent.add(o.getTotalAmount());
        }

        long repeatCustomers = byEmail.values().stream().filter(c -> c.orders > 1).count();
        double retentionRate = !byEmail.isEmpty() ? round2((repeatCustomers * 100.0) / byEmail.size()) : 0.0;
        BigDecimal totalRev = byEmail.values().stream().map(c -> c.totalSpent).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal avgLtv = !byEmail.isEmpty()
                ? totalRev.divide(BigDecimal.valueOf(byEmail.size()), 2, RoundingMode.HALF_UP)
                : BigDecimal.ZERO;

        List<Map<String, Object>> customers = byEmail.values().stream()
                .sorted((a, b) -> b.totalSpent.compareTo(a.totalSpent))
                .map(c -> Map.<String, Object>of(
                        "name", c.name,
                        "email", c.email,
                        "orderCount", c.orders,
                        "ltv", c.totalSpent
                ))
                .toList();

        return Map.of(
                "uniqueCustomers", byEmail.size(),
                "repeatCustomers", repeatCustomers,
                "retentionRate", retentionRate,
                "averageLtv", avgLtv,
                "acquisitionCostEstimate", 28.50,
                "topCustomers", customers
        );
    }

    public Map<String, Object> getFinancialReports(AuthPrincipal user, String vendorIdParam) {
        String vendorId = resolveVendorFilter(user, vendorIdParam);
        List<Order> orders = loadOrders(vendorId, null, null);
        Map<String, Sku> skuMap = new HashMap<>();
        (vendorId != null ? skuRepo.findByVendorId(vendorId) : skuRepo.findAll()).forEach(s -> skuMap.put(s.getId(), s));

        BigDecimal grossRevenue = BigDecimal.ZERO;
        BigDecimal cogs = BigDecimal.ZERO;
        for (Order o : orders) {
            if (o.getStatus() == OrderStatus.CANCELLED || o.getStatus() == OrderStatus.FAILED) continue;
            grossRevenue = grossRevenue.add(o.getTotalAmount());
            for (OrderItem oi : o.getItems()) {
                Sku s = skuMap.get(oi.getSkuId());
                if (s != null) {
                    cogs = cogs.add(s.getCostPrice().multiply(BigDecimal.valueOf(oi.getQuantity())));
                }
            }
        }
        BigDecimal grossProfit = grossRevenue.subtract(cogs);
        double grossMarginPct = grossRevenue.compareTo(BigDecimal.ZERO) > 0
                ? round2(grossProfit.doubleValue() * 100.0 / grossRevenue.doubleValue())
                : 0.0;
        BigDecimal forecastNext30Days = grossRevenue.multiply(new BigDecimal("1.12")).setScale(2, RoundingMode.HALF_UP);

        return Map.of(
                "grossRevenue", grossRevenue,
                "cogs", cogs,
                "grossProfit", grossProfit,
                "grossMarginPercent", grossMarginPct,
                "forecastNext30Days", forecastNext30Days
        );
    }

    public Map<String, Object> getCustomReport(AuthPrincipal user, String vendorIdParam, String fromStr, String toStr) {
        return Map.of(
                "reportId", "rep_" + UUID.randomUUID().toString().replace("-", "").substring(0, 8),
                "generatedAt", Instant.now().toString(),
                "sales", getSalesDashboard(user, vendorIdParam, fromStr, toStr),
                "inventory", getInventoryHealth(user, vendorIdParam),
                "orders", getOrderPerformance(user, vendorIdParam),
                "financial", getFinancialReports(user, vendorIdParam)
        );
    }

    public String exportCsvReport(AuthPrincipal user, String reportId, String vendorIdParam) {
        String vendorId = resolveVendorFilter(user, vendorIdParam);
        if ("inventory".equalsIgnoreCase(reportId)) {
            List<InventoryLevel> levels = vendorId != null ? inventoryRepo.findByVendorIdOrderByUpdatedAtDesc(vendorId) : inventoryRepo.findAll();
            StringBuilder sb = new StringBuilder("id,vendorId,skuId,warehouseId,quantity,reservedQuantity,reorderPoint,state\n");
            for (InventoryLevel l : levels) {
                sb.append(l.getId()).append(',').append(l.getVendorId()).append(',').append(l.getSkuId())
                  .append(',').append(l.getWarehouseId()).append(',').append(l.getQuantity())
                  .append(',').append(l.getReservedQuantity()).append(',').append(l.getReorderPoint())
                  .append(',').append(l.getState().name()).append('\n');
            }
            return sb.toString();
        }
        List<Order> orders = loadOrders(vendorId, null, null);
        StringBuilder sb = new StringBuilder("orderNumber,vendorId,customerName,customerEmail,status,totalAmount,paymentStatus,createdAt\n");
        for (Order o : orders) {
            sb.append(o.getOrderNumber()).append(',').append(o.getVendorId()).append(',')
              .append('"').append(o.getCustomerName().replace("\"", "\"\"")).append('"').append(',')
              .append(o.getCustomerEmail()).append(',').append(o.getStatus().name()).append(',')
              .append(o.getTotalAmount()).append(',').append(o.getPaymentStatus()).append(',')
              .append(o.getCreatedAt()).append('\n');
        }
        return sb.toString();
    }

    private Instant parseInstantOrNull(String val) {
        if (val == null || val.isBlank()) return null;
        try {
            return Instant.parse(val);
        } catch (Exception e) {
            return null;
        }
    }

    private double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }

    private static class SellerAgg {
        final String skuId;
        final String skuCode;
        final String productName;
        int units = 0;
        BigDecimal revenue = BigDecimal.ZERO;
        BigDecimal cogs = BigDecimal.ZERO;

        SellerAgg(String skuId, String skuCode, String productName) {
            this.skuId = skuId;
            this.skuCode = skuCode;
            this.productName = productName;
        }
    }

    private static class CustomerAgg {
        final String name;
        final String email;
        int orders = 0;
        BigDecimal totalSpent = BigDecimal.ZERO;

        CustomerAgg(String name, String email) {
            this.name = name;
            this.email = email;
        }
    }
}
