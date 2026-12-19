package com.commercecore.infrastructure;

import com.commercecore.domain.Enums.InventoryState;
import com.commercecore.domain.Enums.OrderStatus;
import com.commercecore.domain.Order;
import com.commercecore.repository.InventoryLevelRepository;
import com.commercecore.repository.OrderRepository;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.stereotype.Component;

import java.lang.management.ManagementFactory;
import java.math.BigDecimal;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.DoubleAdder;

@Component
public class MetricsRegistry {

    private final MeterRegistry meterRegistry;
    private final OrderRepository orderRepository;
    private final InventoryLevelRepository inventoryLevelRepository;
    private final long startedAtMs = System.currentTimeMillis();
    private final AtomicLong totalRequests = new AtomicLong(0);
    private final AtomicLong errorRequests = new AtomicLong(0);
    private final ConcurrentHashMap<String, AtomicLong> routeCounts = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, AtomicLong> routeErrorCounts = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, List<Double>> routeLatencies = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, DoubleAdder> routeLatencySum = new ConcurrentHashMap<>();
    private final List<Double> recentLatencies = Collections.synchronizedList(new ArrayList<>());

    public MetricsRegistry(MeterRegistry meterRegistry,
                           OrderRepository orderRepository,
                           InventoryLevelRepository inventoryLevelRepository) {
        this.meterRegistry = meterRegistry;
        this.orderRepository = orderRepository;
        this.inventoryLevelRepository = inventoryLevelRepository;
    }

    public void recordHttpRequest(String method, String path, int status, double durationMs) {
        totalRequests.incrementAndGet();
        if (status >= 400) {
            errorRequests.incrementAndGet();
        }
        String normalizedPath = normalize(path);
        String statusKey = method + " " + normalizedPath + " " + status;
        String routeKey = method + " " + normalizedPath;
        routeCounts.computeIfAbsent(statusKey, k -> new AtomicLong(0)).incrementAndGet();
        if (status >= 400) {
            routeErrorCounts.computeIfAbsent(routeKey, k -> new AtomicLong(0)).incrementAndGet();
        }
        List<Double> rLat = routeLatencies.computeIfAbsent(routeKey, k -> Collections.synchronizedList(new ArrayList<>()));
        synchronized (rLat) {
            rLat.add(durationMs);
            if (rLat.size() > 200) rLat.remove(0);
        }
        routeLatencySum.computeIfAbsent(normalizedPath, k -> new DoubleAdder()).add(durationMs);
        synchronized (recentLatencies) {
            recentLatencies.add(durationMs);
            if (recentLatencies.size() > 1000) {
                recentLatencies.remove(0);
            }
        }
        meterRegistry.counter("http_requests_total", "method", method, "path", normalizedPath, "status", String.valueOf(status)).increment();
    }

    private String normalize(String path) {
        if (path == null) return "/";
        return path.replaceAll("/(vend|prod|sku|wh|ord|cat|ship|usr)_[a-zA-Z0-9_-]+", "/:id")
                   .replaceAll("/[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}", "/:uuid");
    }

    public Map<String, Object> getSummary() {
        List<Double> snapshot;
        synchronized (recentLatencies) {
            snapshot = new ArrayList<>(recentLatencies);
        }
        Collections.sort(snapshot);
        double p50 = percentile(snapshot, 0.50);
        double p95 = percentile(snapshot, 0.95);
        double p99 = percentile(snapshot, 0.99);
        long total = totalRequests.get();
        long errors = errorRequests.get();
        double errRate = total > 0 ? Math.round((errors * 10000.0) / total) / 100.0 : 0.0;

        long uptimeSec = Math.max(1L, (System.currentTimeMillis() - startedAtMs) / 1000L);
        long memMb = Math.round((Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory()) / (1024.0 * 1024.0));
        double loadAvg = ManagementFactory.getOperatingSystemMXBean().getSystemLoadAverage();
        java.io.File rootDisk = new java.io.File(".");
        long diskTotalMb = Math.round(rootDisk.getTotalSpace() / (1024.0 * 1024.0));
        long diskUsableMb = Math.round(rootDisk.getUsableSpace() / (1024.0 * 1024.0));
        double throughputRps = round2((double) total / Math.max(1L, uptimeSec));

        List<Order> allOrders = orderRepository.findAll();
        long validOrders = allOrders.stream()
                .filter(o -> o.getStatus() != OrderStatus.CANCELLED && o.getStatus() != OrderStatus.FAILED)
                .count();
        BigDecimal totalRevenue = allOrders.stream()
                .filter(o -> o.getStatus() != OrderStatus.CANCELLED && o.getStatus() != OrderStatus.FAILED)
                .map(Order::getTotalAmount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        long lowStockAlerts = inventoryLevelRepository.findAll().stream()
                .filter(l -> l.getState() == InventoryState.LOW_STOCK || l.getState() == InventoryState.OUT_OF_STOCK)
                .count();
        double ordersPerMin = round2(allOrders.size() / Math.max(1.0, uptimeSec / 60.0));

        List<Map<String, Object>> routes = routeLatencies.entrySet().stream()
                .map(e -> {
                    List<Double> rSnap;
                    synchronized (e.getValue()) {
                        rSnap = new ArrayList<>(e.getValue());
                    }
                    Collections.sort(rSnap);
                    long rCount = routeCounts.entrySet().stream()
                            .filter(rc -> rc.getKey().startsWith(e.getKey() + " "))
                            .mapToLong(rc -> rc.getValue().get())
                            .sum();
                    long rErr = routeErrorCounts.getOrDefault(e.getKey(), new AtomicLong(0)).get();
                    Map<String, Object> rm = new LinkedHashMap<>();
                    rm.put("route", e.getKey());
                    rm.put("count", rCount);
                    rm.put("errors", rErr);
                    rm.put("p50Ms", round2(percentile(rSnap, 0.50)));
                    rm.put("p95Ms", round2(percentile(rSnap, 0.95)));
                    rm.put("p99Ms", round2(percentile(rSnap, 0.99)));
                    return rm;
                })
                .sorted((a, b) -> Long.compare((Long) b.get("count"), (Long) a.get("count")))
                .limit(15)
                .toList();

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("totalRequests", total);
        res.put("errorRequests", errors);
        res.put("errorRatePercent", errRate);
        res.put("uptimeSeconds", uptimeSec);
        res.put("memoryMb", memMb);
        res.put("systemMetrics", Map.of(
                "memoryMb", memMb,
                "cpus", Runtime.getRuntime().availableProcessors(),
                "systemLoadAverage", loadAvg,
                "diskTotalMb", diskTotalMb,
                "diskUsableMb", diskUsableMb,
                "networkThroughputRps", throughputRps
        ));
        res.put("businessCounters", Map.of(
                "totalRequests", total,
                "errorRequests", errors,
                "totalOrders", validOrders,
                "totalRevenue", totalRevenue.doubleValue(),
                "lowStockAlerts", lowStockAlerts,
                "ordersPerMinute", ordersPerMin
        ));
        res.put("latencyMs", Map.of(
                "p50", round2(p50),
                "p95", round2(p95),
                "p99", round2(p99)
        ));
        res.put("routes", routes);
        res.put("topRoutes", routes);
        return res;
    }

    public String renderPrometheusText() {
        StringBuilder sb = new StringBuilder();
        sb.append("# HELP commerce_http_requests_total Total HTTP API requests\n");
        sb.append("# TYPE commerce_http_requests_total counter\n");
        routeCounts.forEach((k, v) -> {
            String[] parts = k.split(" ", 3);
            String method = parts.length > 0 ? parts[0] : "GET";
            String route = parts.length > 1 ? parts[1] : "/";
            String status = parts.length > 2 ? parts[2] : "200";
            sb.append("commerce_http_requests_total{method=\"").append(method)
              .append("\",route=\"").append(route)
              .append("\",status=\"").append(status).append("\"} ").append(v.get()).append("\n");
        });
        Map<String, Object> summary = getSummary();
        @SuppressWarnings("unchecked")
        Map<String, Object> lat = (Map<String, Object>) summary.get("latencyMs");
        @SuppressWarnings("unchecked")
        Map<String, Object> biz = (Map<String, Object>) summary.get("businessCounters");
        @SuppressWarnings("unchecked")
        Map<String, Object> sys = (Map<String, Object>) summary.get("systemMetrics");
        sb.append("# HELP commerce_http_latency_p95_ms 95th percentile latency in ms\n");
        sb.append("# TYPE commerce_http_latency_p95_ms gauge\n");
        sb.append("commerce_http_latency_p95_ms ").append(lat.get("p95")).append("\n");
        sb.append("commerce_http_errors_total ").append(errorRequests.get()).append("\n");
        sb.append("commerce_system_memory_mb ").append(summary.get("memoryMb")).append("\n");
        sb.append("commerce_system_disk_usable_mb ").append(sys.get("diskUsableMb")).append("\n");
        sb.append("commerce_system_disk_total_mb ").append(sys.get("diskTotalMb")).append("\n");
        sb.append("commerce_system_throughput_rps ").append(sys.get("networkThroughputRps")).append("\n");
        sb.append("commerce_business_orders_total ").append(biz.get("totalOrders")).append("\n");
        sb.append("commerce_business_revenue_total ").append(biz.get("totalRevenue")).append("\n");
        sb.append("commerce_business_low_stock_alerts ").append(biz.get("lowStockAlerts")).append("\n");
        return sb.toString();
    }

    private double percentile(List<Double> sorted, double p) {
        if (sorted.isEmpty()) return 0.0;
        int idx = (int) Math.min(sorted.size() - 1, Math.floor(p * sorted.size()));
        return sorted.get(idx);
    }

    private double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }
}
