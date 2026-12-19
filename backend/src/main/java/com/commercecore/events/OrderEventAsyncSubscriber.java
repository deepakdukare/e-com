package com.commercecore.events;

import com.commercecore.config.AmqpMessagingConfig;
import com.commercecore.config.AppProperties;
import com.commercecore.domain.NotificationOutbox;
import com.commercecore.repository.NotificationOutboxRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Production async event subscriber handling post-delivery loyalty points, review requests,
 * shipment notifications, and failed-order remediation triggers via DomainEventBus.subscribeAsync.
 */
@Component
public class OrderEventAsyncSubscriber {

    private static final Logger log = LoggerFactory.getLogger(OrderEventAsyncSubscriber.class);

    private final DomainEventBus eventBus;
    private final NotificationOutboxRepository outboxRepo;
    private final ObjectMapper objectMapper;
    private final AppProperties appProperties;

    public OrderEventAsyncSubscriber(DomainEventBus eventBus,
                                     NotificationOutboxRepository outboxRepo,
                                     ObjectMapper objectMapper) {
        this(eventBus, outboxRepo, objectMapper, null);
    }

    @Autowired
    public OrderEventAsyncSubscriber(DomainEventBus eventBus,
                                     NotificationOutboxRepository outboxRepo,
                                     ObjectMapper objectMapper,
                                     AppProperties appProperties) {
        this.eventBus = eventBus;
        this.outboxRepo = outboxRepo;
        this.objectMapper = objectMapper;
        this.appProperties = appProperties;
    }

    @PostConstruct
    public void registerSubscribers() {
        if (appProperties == null || !appProperties.isAmqpEnabled()) {
            eventBus.subscribeAsync(this::handleEvent);
        }
    }

    @RabbitListener(queues = AmqpMessagingConfig.ORDER_EVENTS_QUEUE, autoStartup = "${app.amqp-enabled:false}")
    public void onAmqpOrderEvent(DomainEventBus.DomainEvent event) {
        handleEvent(event);
    }

    private void handleEvent(DomainEventBus.DomainEvent event) {
        if (event == null || event.name() == null) return;
        try {
            switch (event.name()) {
                case "order.delivered" -> {
                    recordOutbox(event, "REVIEW_REQUEST",
                            Map.of("orderNumber", str(event.payload().get("orderNumber")), "template", "post-delivery-review"));
                    recordOutbox(event, "LOYALTY_POINTS_AWARD",
                            Map.of("orderNumber", str(event.payload().get("orderNumber")),
                                    "points", event.payload().getOrDefault("loyaltyPointsAwarded", 0)));
                }
                case "order.shipped" -> recordOutbox(event, "SHIPMENT_TRACKING_NOTIFICATION",
                        Map.of("orderNumber", str(event.payload().get("orderNumber")),
                                "carrier", str(event.payload().get("carrier")),
                                "trackingNumber", str(event.payload().get("trackingNumber"))));
                case "order.failed" -> recordOutbox(event, "ORDER_REMEDIATION_ALERT",
                        Map.of("orderNumber", str(event.payload().get("orderNumber")),
                                "action", "Manual review / retry queued"));
                default -> {
                }
            }
        } catch (Exception e) {
            log.warn("Async event handler failed for {}: {}", event.name(), e.getMessage());
        }
    }

    private void recordOutbox(DomainEventBus.DomainEvent event, String actionType, Map<String, Object> detail) throws Exception {
        NotificationOutbox item = new NotificationOutbox();
        item.setId("ntf_" + UUID.randomUUID().toString().replace("-", "").substring(0, 14));
        item.setTenantId(event.tenantId());
        item.setVendorId(event.vendorId());
        item.setEventId(event.id());
        item.setEventName(event.name());
        item.setActionType(actionType);
        Object cust = event.payload().get("customerId");
        item.setRecipientId(cust != null ? String.valueOf(cust) : null);
        Map<String, Object> body = new LinkedHashMap<>(detail);
        body.put("occurredAt", event.occurredAt());
        item.setPayload(objectMapper.writeValueAsString(body));
        item.setStatus("DISPATCHED");
        outboxRepo.save(item);
    }

    private String str(Object o) {
        return o == null ? "" : String.valueOf(o);
    }
}
