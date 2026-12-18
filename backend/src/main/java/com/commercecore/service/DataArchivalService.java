package com.commercecore.service;

import com.commercecore.domain.ArchivedRecord;
import com.commercecore.domain.AuditLog;
import com.commercecore.domain.Order;
import com.commercecore.domain.OrderItem;
import com.commercecore.domain.Product;
import com.commercecore.events.DomainEventBus;
import com.commercecore.repository.ArchivedRecordRepository;
import com.commercecore.repository.AuditLogRepository;
import com.commercecore.repository.OrderRepository;
import com.commercecore.repository.ProductRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class DataArchivalService {

    private final ProductRepository productRepo;
    private final OrderRepository orderRepo;
    private final AuditLogRepository auditRepo;
    private final ArchivedRecordRepository archiveRepo;
    private final DomainEventBus eventBus;
    private final ObjectMapper objectMapper;

    public DataArchivalService(ProductRepository productRepo,
                               OrderRepository orderRepo,
                               AuditLogRepository auditRepo,
                               ArchivedRecordRepository archiveRepo,
                               DomainEventBus eventBus,
                               ObjectMapper objectMapper) {
        this.productRepo = productRepo;
        this.orderRepo = orderRepo;
        this.auditRepo = auditRepo;
        this.archiveRepo = archiveRepo;
        this.eventBus = eventBus;
        this.objectMapper = objectMapper;
    }

    @Transactional
    public Map<String, Object> runArchivalPass() {
        Instant now = Instant.now();
        Instant productCutoff = now.minus(730, ChronoUnit.DAYS);   // 2 years inactive products
        Instant orderCutoff = now.minus(1095, ChronoUnit.DAYS);    // 3 years completed orders
        Instant auditCutoff = now.minus(2555, ChronoUnit.DAYS);    // 7 years audit logs

        List<Product> archivableProducts = productRepo.findArchivableProducts(productCutoff);
        int archivedProductsCount = 0;
        for (Product p : archivableProducts) {
            if (orderRepo.countOrderItemsByProductId(p.getId()) > 0) continue;
            saveArchive("products", p.getId(), p.getTenantId(), Map.of("id", p.getId(), "name", p.getName(), "sku", p.getSku()));
            productRepo.delete(p);
            archivedProductsCount++;
        }

        List<Order> archivableOrders = orderRepo.findArchivableOrders(orderCutoff);
        int archivedOrdersCount = 0;
        int archivedOrderItemsCount = 0;
        for (Order o : archivableOrders) {
            for (OrderItem oi : o.getItems()) {
                saveArchive("order_items", oi.getId(), o.getTenantId(), Map.of(
                        "id", oi.getId(), "orderId", o.getId(), "skuId", oi.getSkuId(),
                        "quantity", oi.getQuantity(), "totalPrice", oi.getTotalPrice()));
                archivedOrderItemsCount++;
            }
            saveArchive("orders", o.getId(), o.getTenantId(), Map.of("id", o.getId(), "orderNumber", o.getOrderNumber(), "totalAmount", o.getTotalAmount()));
            orderRepo.delete(o);
            archivedOrdersCount++;
        }

        List<AuditLog> archivableAudits = auditRepo.findByCreatedAtBefore(auditCutoff);
        int archivedAuditsCount = 0;
        for (AuditLog a : archivableAudits) {
            saveArchive("audit_logs", a.getId(), a.getTenantId(), Map.of("id", a.getId(), "action", a.getAction()));
            auditRepo.delete(a);
            archivedAuditsCount++;
        }

        Map<String, Object> summary = Map.of(
                "executedAt", now.toString(),
                "archivedProducts", archivedProductsCount,
                "archivedOrders", archivedOrdersCount,
                "archivedOrderItems", archivedOrderItemsCount,
                "archivedAuditLogs", archivedAuditsCount,
                "policies", Map.of(
                        "vendors", "Never",
                        "products", "After 2 years inactive",
                        "inventory_levels", "None",
                        "orders", "After 3 years completed",
                        "order_items", "After 3 years",
                        "audit_logs", "After 7 years"
                )
        );
        eventBus.publishSimple("system.archival_completed", "platform", null, summary);
        return summary;
    }

    private void saveArchive(String table, String id, String tenantId, Object payload) {
        ArchivedRecord rec = new ArchivedRecord();
        rec.setId("arch_" + UUID.randomUUID().toString().replace("-", "").substring(0, 14));
        rec.setSourceTable(table);
        rec.setSourceId(id);
        rec.setTenantId(tenantId != null ? tenantId : "platform");
        try {
            rec.setPayload(objectMapper.writeValueAsString(payload));
        } catch (Exception e) {
            rec.setPayload("{}");
        }
        archiveRepo.save(rec);
    }
}
