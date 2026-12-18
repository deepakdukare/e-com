package com.commercecore.controller;

import com.commercecore.domain.Enums.UserRole;
import com.commercecore.events.DomainEventBus;
import com.commercecore.infrastructure.CacheService;
import com.commercecore.infrastructure.MetricsRegistry;
import com.commercecore.infrastructure.WebSocketGateway;
import com.commercecore.repository.AuditLogRepository;
import com.commercecore.security.AuthPrincipal;
import com.commercecore.security.JwtKeyRing;
import com.commercecore.security.RbacGuard;
import com.commercecore.service.DataArchivalService;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.Map;

@RestController
public class AuditController {

    private final AuditLogRepository auditLogRepo;
    private final DomainEventBus eventBus;
    private final CacheService cacheService;
    private final WebSocketGateway webSocketGateway;
    private final JwtKeyRing jwtKeyRing;
    private final MetricsRegistry metricsRegistry;
    private final DataArchivalService archivalService;
    private final RbacGuard rbacGuard;

    public AuditController(AuditLogRepository auditLogRepo,
                           DomainEventBus eventBus,
                           CacheService cacheService,
                           WebSocketGateway webSocketGateway,
                           JwtKeyRing jwtKeyRing,
                           MetricsRegistry metricsRegistry,
                           DataArchivalService archivalService,
                           RbacGuard rbacGuard) {
        this.auditLogRepo = auditLogRepo;
        this.eventBus = eventBus;
        this.cacheService = cacheService;
        this.webSocketGateway = webSocketGateway;
        this.jwtKeyRing = jwtKeyRing;
        this.metricsRegistry = metricsRegistry;
        this.archivalService = archivalService;
        this.rbacGuard = rbacGuard;
    }

    @GetMapping("/api/v1/health")
    public Map<String, Object> health() {
        return Map.of(
                "status", "ok",
                "service", "commerce-core-java-api",
                "timestamp", Instant.now().toString(),
                "cacheMode", cacheService.getMode(),
                "wsClients", webSocketGateway.getConnectedClientCount(),
                "activeJwtKid", jwtKeyRing.getActiveKid()
        );
    }

    @GetMapping("/api/v1/audit-logs")
    public Map<String, Object> auditLogs(@AuthenticationPrincipal AuthPrincipal user,
                                         @RequestParam(required = false) String vendorId,
                                         @RequestParam(required = false) String entityType,
                                         @RequestParam(defaultValue = "100") int limit) {
        rbacGuard.requirePermission(user, RbacGuard.AUDIT_READ);
        String effectiveVendor = user.isAdmin()
                ? (vendorId == null || vendorId.isBlank() ? null : vendorId)
                : user.vendorId();
        String et = (entityType == null || entityType.isBlank()) ? null : entityType;
        return Map.of("data", auditLogRepo.filterLogs(effectiveVendor, et, PageRequest.of(0, Math.max(1, Math.min(limit, 200)))));
    }

    @GetMapping("/api/v1/events")
    public Map<String, Object> recentEvents(@AuthenticationPrincipal AuthPrincipal user,
                                            @RequestParam(required = false) String vendorId,
                                            @RequestParam(defaultValue = "50") int limit) {
        rbacGuard.requireAuthenticated(user);
        String effectiveVendor = user.isAdmin()
                ? (vendorId == null || vendorId.isBlank() ? null : vendorId)
                : user.vendorId();
        return Map.of("data", eventBus.getRecentEvents(effectiveVendor, limit));
    }

    @PostMapping("/api/v1/archive/run")
    public Map<String, Object> runArchival(@AuthenticationPrincipal AuthPrincipal user) {
        rbacGuard.requireAnyRole(user, UserRole.ADMIN);
        return archivalService.runArchivalPass();
    }

    @GetMapping("/api/v1/metrics/summary")
    public Map<String, Object> metricsSummary(@AuthenticationPrincipal AuthPrincipal user) {
        rbacGuard.requireAuthenticated(user);
        return metricsRegistry.getSummary();
    }

    @GetMapping(value = "/metrics", produces = "text/plain; version=0.0.4; charset=utf-8")
    public ResponseEntity<String> prometheusMetrics() {
        return ResponseEntity.ok()
                .header("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
                .body(metricsRegistry.renderPrometheusText());
    }
}
