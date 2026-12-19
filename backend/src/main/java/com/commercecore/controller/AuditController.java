package com.commercecore.controller;

import com.commercecore.domain.AuditLog;
import com.commercecore.domain.Enums.UserRole;
import com.commercecore.domain.NotificationOutbox;
import com.commercecore.events.DomainEventBus;
import com.commercecore.infrastructure.CacheService;
import com.commercecore.infrastructure.MetricsRegistry;
import com.commercecore.infrastructure.ObjectStorageService;
import com.commercecore.infrastructure.WebSocketGateway;
import com.commercecore.repository.AuditLogRepository;
import com.commercecore.repository.NotificationOutboxRepository;
import com.commercecore.security.AuthPrincipal;
import com.commercecore.security.JwtKeyRing;
import com.commercecore.security.RbacGuard;
import com.commercecore.service.DataArchivalService;
import com.commercecore.service.PaymentGatewayService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
public class AuditController {

    private final AuditLogRepository auditLogRepo;
    private final NotificationOutboxRepository outboxRepo;
    private final DomainEventBus eventBus;
    private final CacheService cacheService;
    private final ObjectStorageService storageService;
    private final PaymentGatewayService paymentGateway;
    private final WebSocketGateway webSocketGateway;
    private final JwtKeyRing jwtKeyRing;
    private final MetricsRegistry metricsRegistry;
    private final DataArchivalService archivalService;
    private final RbacGuard rbacGuard;
    private final ObjectMapper objectMapper;

    public AuditController(AuditLogRepository auditLogRepo,
                           NotificationOutboxRepository outboxRepo,
                           DomainEventBus eventBus,
                           CacheService cacheService,
                           ObjectStorageService storageService,
                           PaymentGatewayService paymentGateway,
                           WebSocketGateway webSocketGateway,
                           JwtKeyRing jwtKeyRing,
                           MetricsRegistry metricsRegistry,
                           DataArchivalService archivalService,
                           RbacGuard rbacGuard,
                           ObjectMapper objectMapper) {
        this.auditLogRepo = auditLogRepo;
        this.outboxRepo = outboxRepo;
        this.eventBus = eventBus;
        this.cacheService = cacheService;
        this.storageService = storageService;
        this.paymentGateway = paymentGateway;
        this.webSocketGateway = webSocketGateway;
        this.jwtKeyRing = jwtKeyRing;
        this.metricsRegistry = metricsRegistry;
        this.archivalService = archivalService;
        this.rbacGuard = rbacGuard;
        this.objectMapper = objectMapper;
    }

    @GetMapping({"/api/v1/health", "/api/v2/health"})
    public Map<String, Object> health() {
        return Map.of(
                "status", "ok",
                "service", "commerce-core-java-api",
                "versions", List.of("v1", "v2"),
                "timestamp", Instant.now().toString(),
                "cacheMode", cacheService.getMode(),
                "eventBusMode", eventBus.getBrokerMode(),
                "storageMode", storageService.getBackendMode(),
                "paymentMode", paymentGateway.getGatewayMode(),
                "wsClients", webSocketGateway.getConnectedClientCount(),
                "activeJwtKid", jwtKeyRing.getActiveKid()
        );
    }

    @GetMapping({"/api/v1/audit-logs", "/api/v2/audit-logs"})
    public Map<String, Object> auditLogs(@AuthenticationPrincipal AuthPrincipal user,
                                         @RequestParam(required = false) String vendorId,
                                         @RequestParam(required = false) String entityType,
                                         @RequestParam(defaultValue = "100") int limit) {
        rbacGuard.requirePermission(user, RbacGuard.AUDIT_READ);
        String effectiveVendor = user.isAdmin()
                ? (vendorId == null || vendorId.isBlank() ? null : vendorId)
                : user.vendorId();
        String et = (entityType == null || entityType.isBlank()) ? null : entityType;
        List<Map<String, Object>> logs = auditLogRepo
                .filterLogs(effectiveVendor, et, PageRequest.of(0, Math.max(1, Math.min(limit, 200))))
                .stream()
                .map(this::toAuditDto)
                .toList();
        return Map.of("data", logs);
    }

    private Map<String, Object> toAuditDto(AuditLog a) {
        Object parsedChanges = Map.of();
        try {
            if (a.getChanges() != null && !a.getChanges().isBlank()) {
                parsedChanges = objectMapper.readValue(a.getChanges(), Object.class);
            }
        } catch (Exception ignored) {
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", a.getId());
        m.put("tenantId", a.getTenantId());
        m.put("vendorId", a.getVendorId());
        m.put("userId", a.getUserId());
        m.put("userEmail", a.getUserEmail());
        m.put("entityType", a.getEntityType());
        m.put("entityId", a.getEntityId());
        m.put("action", a.getAction());
        m.put("changes", parsedChanges);
        m.put("ipAddress", a.getIpAddress());
        m.put("requestId", a.getRequestId());
        m.put("createdAt", a.getCreatedAt().toString());
        return m;
    }

    @GetMapping({"/api/v1/events", "/api/v2/events"})
    public Map<String, Object> recentEvents(@AuthenticationPrincipal AuthPrincipal user,
                                            @RequestParam(required = false) String vendorId,
                                            @RequestParam(defaultValue = "50") int limit) {
        rbacGuard.requirePermission(user, RbacGuard.AUDIT_READ);
        if (user.isAdmin()) {
            String effectiveVendor = (vendorId == null || vendorId.isBlank()) ? null : vendorId;
            return Map.of("data", eventBus.getRecentEventsForAdmin(effectiveVendor, limit));
        }
        if (user.vendorId() == null || user.vendorId().isBlank()) {
            throw com.commercecore.exception.ApiException.forbidden("Vendor tenant scope required for event stream");
        }
        return Map.of("data", eventBus.getRecentEventsForVendor(user.vendorId(), limit));
    }

    @GetMapping({"/api/v1/notifications/outbox", "/api/v2/notifications/outbox"})
    public Map<String, Object> notificationsOutbox(@AuthenticationPrincipal AuthPrincipal user,
                                                   @RequestParam(defaultValue = "50") int limit) {
        rbacGuard.requirePermission(user, RbacGuard.AUDIT_READ);
        PageRequest page = PageRequest.of(0, Math.max(1, Math.min(limit, 200)));
        List<NotificationOutbox> items = user.isAdmin()
                ? outboxRepo.findAllByOrderByCreatedAtDesc(page)
                : outboxRepo.findByVendorIdOrderByCreatedAtDesc(user.vendorId(), page);
        return Map.of("data", items);
    }

    @PostMapping({"/api/v1/archive/run", "/api/v2/archive/run"})
    public Map<String, Object> runArchival(@AuthenticationPrincipal AuthPrincipal user) {
        rbacGuard.requireAnyRole(user, UserRole.ADMIN);
        return archivalService.runArchivalPass();
    }

    @GetMapping({"/api/v1/metrics/summary", "/api/v2/metrics/summary"})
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
