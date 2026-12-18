package com.commercecore.infrastructure;

import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.stereotype.Component;

import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.DoubleAdder;

@Component
public class MetricsRegistry {

    private final MeterRegistry meterRegistry;
    private final AtomicLong totalRequests = new AtomicLong(0);
    private final AtomicLong errorRequests = new AtomicLong(0);
    private final ConcurrentHashMap<String, AtomicLong> routeCounts = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, DoubleAdder> routeLatencySum = new ConcurrentHashMap<>();
    private final List<Double> recentLatencies = Collections.synchronizedList(new ArrayList<>());

    public MetricsRegistry(MeterRegistry meterRegistry) {
        this.meterRegistry = meterRegistry;
    }

    public void recordHttpRequest(String method, String path, int status, double durationMs) {
        totalRequests.incrementAndGet();
        if (status >= 400) {
            errorRequests.incrementAndGet();
        }
        String normalizedPath = normalize(path);
        String key = method + " " + normalizedPath + " " + status;
        routeCounts.computeIfAbsent(key, k -> new AtomicLong(0)).incrementAndGet();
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

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("totalRequests", total);
        res.put("errorRequests", errors);
        res.put("errorRatePercent", errRate);
        res.put("latencyMs", Map.of(
                "p50", round2(p50),
                "p95", round2(p95),
                "p99", round2(p99)
        ));
        res.put("topRoutes", routeCounts.entrySet().stream()
                .sorted((a, b) -> Long.compare(b.getValue().get(), a.getValue().get()))
                .limit(10)
                .map(e -> Map.of("route", e.getKey(), "count", e.getValue().get()))
                .toList());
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
        sb.append("# HELP commerce_http_latency_p95_ms 95th percentile latency in ms\n");
        sb.append("# TYPE commerce_http_latency_p95_ms gauge\n");
        sb.append("commerce_http_latency_p95_ms ").append(lat.get("p95")).append("\n");
        sb.append("commerce_http_errors_total ").append(errorRequests.get()).append("\n");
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
