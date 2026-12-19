package com.commercecore.events;

import com.commercecore.config.AmqpMessagingConfig;
import com.commercecore.config.AppProperties;
import com.commercecore.domain.AuditLog;
import com.commercecore.repository.AuditLogRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Consumer;

@Component
public class DomainEventBus {

    public record DomainEvent(
            String id,
            String name,
            String tenantId,
            String vendorId,
            Map<String, Object> payload,
            String occurredAt
    ) {}

    private static final Logger log = LoggerFactory.getLogger(DomainEventBus.class);

    private final List<DomainEvent> history = new CopyOnWriteArrayList<>();
    private final List<Consumer<DomainEvent>> listeners = new CopyOnWriteArrayList<>();
    private final List<Consumer<DomainEvent>> asyncHandlers = new CopyOnWriteArrayList<>();
    private final AuditLogRepository auditLogRepository;
    private final ObjectMapper objectMapper;
    private final RabbitTemplate rabbitTemplate;
    private final AppProperties appProperties;

    public DomainEventBus(AuditLogRepository auditLogRepository, ObjectMapper objectMapper) {
        this(auditLogRepository, objectMapper, null, null);
    }

    @Autowired
    public DomainEventBus(AuditLogRepository auditLogRepository,
                          ObjectMapper objectMapper,
                          ObjectProvider<RabbitTemplate> rabbitTemplateProvider,
                          AppProperties appProperties) {
        this.auditLogRepository = auditLogRepository;
        this.objectMapper = objectMapper;
        this.rabbitTemplate = rabbitTemplateProvider != null ? rabbitTemplateProvider.getIfAvailable() : null;
        this.appProperties = appProperties;
    }

    public String getBrokerMode() {
        return (appProperties != null && appProperties.isAmqpEnabled() && rabbitTemplate != null)
                ? "spring-amqp-rabbitmq"
                : "in-jvm-async-bus";
    }

    public void subscribe(Consumer<DomainEvent> listener) {
        listeners.add(listener);
    }

    public void subscribeAsync(Consumer<DomainEvent> handler) {
        asyncHandlers.add(handler);
    }

    public DomainEvent publish(String name, String tenantId, String vendorId, Map<String, Object> payload,
                               String userId, String userEmail, String requestId, String ipAddress) {
        DomainEvent event = new DomainEvent(
                "evt_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12),
                name,
                tenantId != null ? tenantId : "platform",
                vendorId,
                payload != null ? payload : Map.of(),
                Instant.now().toString()
        );
        history.add(0, event);
        if (history.size() > 300) {
            history.remove(history.size() - 1);
        }

        // Persist immutable audit trail
        try {
            AuditLog audit = new AuditLog();
            audit.setId("aud_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16));
            audit.setTenantId(event.tenantId());
            audit.setVendorId(vendorId);
            audit.setUserId(userId);
            audit.setUserEmail(userEmail);
            audit.setEntityType(name.contains(".") ? name.substring(0, name.indexOf('.')) : "system");
            Object entityIdObj = event.payload().getOrDefault("id", event.payload().getOrDefault("orderId", event.id()));
            audit.setEntityId(String.valueOf(entityIdObj));
            audit.setAction(name);
            audit.setChanges(objectMapper.writeValueAsString(event.payload()));
            audit.setIpAddress(ipAddress);
            audit.setRequestId(requestId);
            auditLogRepository.save(audit);
        } catch (Exception ignored) {
        }

        for (Consumer<DomainEvent> listener : listeners) {
            try {
                listener.accept(event);
            } catch (Exception ignored) {
            }
        }
        for (Consumer<DomainEvent> asyncHandler : asyncHandlers) {
            CompletableFuture.runAsync(() -> {
                try {
                    asyncHandler.accept(event);
                } catch (Exception ignored) {
                }
            });
        }
        if (appProperties != null && appProperties.isAmqpEnabled() && rabbitTemplate != null) {
            try {
                rabbitTemplate.convertAndSend(AmqpMessagingConfig.EVENTS_EXCHANGE, event.name(), event);
            } catch (Exception e) {
                log.warn("Spring AMQP publish skipped for {}: {}", event.name(), e.getMessage());
            }
        }
        return event;
    }

    public DomainEvent publishSimple(String name, String tenantId, String vendorId, Map<String, Object> payload) {
        return publish(name, tenantId, vendorId, payload, null, null, null, null);
    }

    public List<DomainEvent> getRecentEvents(String vendorId, int limit) {
        return getRecentEventsForAdmin(vendorId, limit);
    }

    public List<DomainEvent> getRecentEventsForAdmin(String optionalVendorId, int limit) {
        return history.stream()
                .filter(e -> optionalVendorId == null || optionalVendorId.equals(e.vendorId()))
                .limit(Math.max(1, Math.min(limit, 200)))
                .toList();
    }

    public List<DomainEvent> getRecentEventsForVendor(String vendorId, int limit) {
        if (vendorId == null || vendorId.isBlank()) {
            return List.of();
        }
        return history.stream()
                .filter(e -> vendorId.equals(e.vendorId()))
                .limit(Math.max(1, Math.min(limit, 200)))
                .toList();
    }
}
