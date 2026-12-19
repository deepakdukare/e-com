package com.commercecore.service;

import com.commercecore.domain.*;
import com.commercecore.domain.Enums.OrderStatus;
import com.commercecore.domain.Enums.ProductStatus;
import com.commercecore.events.DomainEventBus;
import com.commercecore.exception.ApiException;
import com.commercecore.infrastructure.CacheService;
import com.commercecore.infrastructure.ObjectStorageService;
import com.commercecore.repository.*;
import com.commercecore.security.AesGcmEncryption;
import com.commercecore.security.AuthPrincipal;
import com.commercecore.security.RbacGuard;
import com.commercecore.security.SecurityFilters;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.*;

@Service
public class OrderService {

    private static final Map<OrderStatus, Set<OrderStatus>> ORDER_TRANSITIONS = Map.of(
            OrderStatus.PENDING, Set.of(OrderStatus.CONFIRMED, OrderStatus.CANCELLED, OrderStatus.FAILED),
            OrderStatus.CONFIRMED, Set.of(OrderStatus.PROCESSING, OrderStatus.CANCELLED, OrderStatus.FAILED),
            OrderStatus.PROCESSING, Set.of(OrderStatus.READY_TO_SHIP, OrderStatus.FAILED),
            OrderStatus.READY_TO_SHIP, Set.of(OrderStatus.SHIPPED, OrderStatus.CANCELLED),
            OrderStatus.SHIPPED, Set.of(OrderStatus.DELIVERED, OrderStatus.FAILED),
            OrderStatus.DELIVERED, Set.of(OrderStatus.RETURNED),
            OrderStatus.FAILED, Set.of(OrderStatus.PENDING, OrderStatus.CONFIRMED),
            OrderStatus.CANCELLED, Set.of(),
            OrderStatus.RETURNED, Set.of()
    );

    private final OrderRepository orderRepo;
    private final ShipmentRepository shipmentRepo;
    private final SkuRepository skuRepo;
    private final ProductRepository productRepo;
    private final VendorRepository vendorRepo;
    private final InventoryService inventoryService;
    private final PaymentGatewayService paymentGateway;
    private final AesGcmEncryption encryption;
    private final RbacGuard rbacGuard;
    private final CacheService cacheService;
    private final DomainEventBus eventBus;
    private final ObjectMapper objectMapper;
    private final ObjectStorageService objectStorage;

    public OrderService(OrderRepository orderRepo,
                        ShipmentRepository shipmentRepo,
                        SkuRepository skuRepo,
                        ProductRepository productRepo,
                        VendorRepository vendorRepo,
                        InventoryService inventoryService,
                        PaymentGatewayService paymentGateway,
                        AesGcmEncryption encryption,
                        RbacGuard rbacGuard,
                        CacheService cacheService,
                        DomainEventBus eventBus,
                        ObjectMapper objectMapper,
                        ObjectStorageService objectStorage) {
        this.orderRepo = orderRepo;
        this.shipmentRepo = shipmentRepo;
        this.skuRepo = skuRepo;
        this.productRepo = productRepo;
        this.vendorRepo = vendorRepo;
        this.inventoryService = inventoryService;
        this.paymentGateway = paymentGateway;
        this.encryption = encryption;
        this.rbacGuard = rbacGuard;
        this.cacheService = cacheService;
        this.eventBus = eventBus;
        this.objectMapper = objectMapper;
        this.objectStorage = objectStorage;
    }

    @Transactional
    public Map<String, Object> createOrder(AuthPrincipal user, String vendorId, Map<String, Object> body,
                                           String requestId, String ipAddress) {
        rbacGuard.requirePermission(user, RbacGuard.ORDERS_CREATE);
        if (!user.isCustomer()) {
            rbacGuard.enforceVendorScope(user, vendorId, false);
        }
        Vendor vendor = vendorRepo.findById(vendorId)
                .orElseThrow(() -> ApiException.notFound("Vendor not found"));

        String customerName = body.get("customerName") != null ? String.valueOf(body.get("customerName")) : user.name();
        String customerEmail = body.get("customerEmail") != null ? String.valueOf(body.get("customerEmail")) : user.email();
        if (!(body.get("items") instanceof List<?> rawItems) || rawItems.isEmpty()) {
            throw ApiException.badRequest("VALIDATION_ERROR", "Order must contain at least one item");
        }

        String orderNumber = "ORD-" + (System.currentTimeMillis() % 1000000) + "-" +
                UUID.randomUUID().toString().substring(0, 4).toUpperCase();

        List<ReservedRef> reserved = new ArrayList<>();
        List<OrderItem> items = new ArrayList<>();
        BigDecimal total = BigDecimal.ZERO;

        Order order = new Order();
        order.setId("ord_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
        order.setTenantId(vendor.getTenantId());
        order.setVendorId(vendor.getId());
        order.setCustomerId(user.isCustomer() ? user.sub() : null);
        order.setOrderNumber(orderNumber);
        order.setCustomerName(SecurityFilters.sanitizeHtml(customerName));
        order.setCustomerEmail(customerEmail);
        order.setStatus(OrderStatus.PENDING);

        try {
            for (Object itemObj : rawItems) {
                @SuppressWarnings("unchecked")
                Map<String, Object> itemMap = (Map<String, Object>) itemObj;
                String skuId = String.valueOf(itemMap.get("skuId"));
                int qty = itemMap.get("quantity") instanceof Number n ? n.intValue() : 0;
                if (qty <= 0) {
                    throw ApiException.badRequest("VALIDATION_ERROR", "Item quantity must be positive");
                }
                Sku sku = skuRepo.findById(skuId)
                        .filter(s -> vendorId.equals(s.getVendorId()))
                        .orElseThrow(() -> ApiException.notFound("SKU not found for vendor: " + skuId));
                Product product = productRepo.findById(sku.getProductId())
                        .orElseThrow(() -> ApiException.notFound("Product not found for SKU: " + skuId));
                if (product.getDeletedAt() != null || product.getStatus() != ProductStatus.ACTIVE) {
                    throw ApiException.badRequest("PRODUCT_UNAVAILABLE",
                            "Cannot order draft, archived, or deleted product: " + product.getName());
                }

                String whId = itemMap.get("warehouseId") != null ? String.valueOf(itemMap.get("warehouseId")) : null;
                if (whId == null || whId.isBlank()) {
                    whId = inventoryService.findWarehouseWithStock(sku.getId(), qty);
                }
                if (whId == null) {
                    throw ApiException.badRequest("INSUFFICIENT_STOCK", "Insufficient stock for SKU " + sku.getSkuCode());
                }

                inventoryService.internalReserve(sku.getId(), whId, qty, order.getId(),
                        user.email(), user.sub(), requestId, ipAddress, false, null);
                reserved.add(new ReservedRef(sku.getId(), whId, qty));

                OrderItem oi = new OrderItem();
                oi.setId("oi_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
                oi.setOrder(order);
                oi.setSkuId(sku.getId());
                oi.setProductName(product.getName());
                oi.setSkuCode(sku.getSkuCode());
                oi.setQuantity(qty);
                oi.setUnitPrice(sku.getPrice());
                BigDecimal lineTotal = sku.getPrice().multiply(BigDecimal.valueOf(qty));
                oi.setTotalPrice(lineTotal);
                items.add(oi);
                total = total.add(lineTotal);
            }
        } catch (RuntimeException ex) {
            for (ReservedRef ref : reserved) {
                inventoryService.releaseReservation(ref.skuId(), ref.whId(), ref.qty(), order.getId(), user.email());
            }
            if (!reserved.isEmpty()) {
                eventBus.publish("order.compensation_rollback", vendor.getTenantId(), vendor.getId(),
                        Map.of("orderId", order.getId(), "releasedItems", reserved.size(),
                                "reason", ex.getMessage() != null ? ex.getMessage() : "Order creation failed"),
                        user.sub(), user.email(), requestId, ipAddress);
            }
            throw ex;
        }

        order.setTotalAmount(total);
        Map<String, Object> payment = paymentGateway.authorize(orderNumber, total,
                body.get("paymentToken") != null ? String.valueOf(body.get("paymentToken")) : null);
        order.setPaymentStatus(String.valueOf(payment.get("status")));
        order.setPaymentTransactionId(payment.get("transactionId") != null ? String.valueOf(payment.get("transactionId")) : null);

        String rawShipping = writeJsonSafe(body.get("shippingAddress"), "{}");
        order.setShippingAddress(encryption.encrypt(rawShipping));
        order.setNotes(body.get("notes") != null ? SecurityFilters.sanitizeHtml(String.valueOf(body.get("notes"))) : null);
        order.setItems(items);
        orderRepo.save(order);

        cacheService.invalidatePrefix("analytics:");
        eventBus.publish("order.created", vendor.getTenantId(), vendor.getId(),
                Map.of("id", order.getId(), "orderNumber", orderNumber, "totalAmount", total,
                        "status", order.getStatus().name(), "customerId", order.getCustomerId()),
                user.sub(), user.email(), requestId, ipAddress);

        return toOrderDto(order);
    }

    public List<Map<String, Object>> listOrders(AuthPrincipal user, String vendorId, String statusStr, int limit) {
        rbacGuard.requirePermission(user, RbacGuard.ORDERS_READ);
        if (!user.isCustomer()) {
            rbacGuard.enforceVendorScope(user, vendorId, false);
        }
        OrderStatus status = statusStr != null && !statusStr.isBlank() ? parseOrderStatus(statusStr) : null;
        String customerFilter = user.isCustomer() ? user.sub() : null;
        List<Order> orders = orderRepo.findOrders(vendorId, status, customerFilter, PageRequest.of(0, Math.max(1, Math.min(limit, 200))));
        return orders.stream().map(this::toOrderDto).toList();
    }

    public Map<String, Object> getOrder(AuthPrincipal user, String vendorId, String orderId) {
        rbacGuard.requirePermission(user, RbacGuard.ORDERS_READ);
        if (!user.isCustomer()) {
            rbacGuard.enforceVendorScope(user, vendorId, false);
        }
        Order order = orderRepo.findByIdAndVendorId(orderId, vendorId)
                .orElseThrow(() -> ApiException.notFound("Order not found"));
        if (user.isCustomer() && !user.sub().equals(order.getCustomerId())) {
            throw ApiException.notFound("Order not found");
        }
        return toOrderDto(order);
    }

    @Transactional
    public Map<String, Object> updateOrderStatus(AuthPrincipal user, String vendorId, String orderId,
                                                 String nextStatusStr, String requestId, String ipAddress) {
        rbacGuard.requirePermission(user, RbacGuard.ORDERS_WRITE);
        rbacGuard.enforceVendorScope(user, vendorId, false);
        Order order = orderRepo.findByIdAndVendorId(orderId, vendorId)
                .orElseThrow(() -> ApiException.notFound("Order not found"));

        OrderStatus nextStatus = parseOrderStatus(nextStatusStr);
        OrderStatus prevStatus = order.getStatus();
        Set<OrderStatus> allowed = ORDER_TRANSITIONS.getOrDefault(prevStatus, Set.of());
        if (!allowed.contains(nextStatus)) {
            throw ApiException.badRequest("INVALID_STATUS_TRANSITION",
                    "Cannot transition order from " + prevStatus + " to " + nextStatus);
        }

        if (nextStatus == OrderStatus.CONFIRMED && prevStatus == OrderStatus.FAILED) {
            for (OrderItem item : order.getItems()) {
                String wh = inventoryService.findWarehouseWithStock(item.getSkuId(), item.getQuantity());
                if (wh == null) {
                    throw ApiException.badRequest("INSUFFICIENT_STOCK",
                            "Insufficient stock to retry SKU " + item.getSkuCode());
                }
                inventoryService.internalReserve(item.getSkuId(), wh, item.getQuantity(), order.getId(),
                        user.email(), user.sub(), requestId, ipAddress, false, null);
            }
        } else if (nextStatus == OrderStatus.PROCESSING) {
            for (OrderItem item : order.getItems()) {
                String wh = findReservedWarehouse(item.getSkuId(), item.getQuantity());
                if (wh != null) {
                    inventoryService.fulfillReservation(item.getSkuId(), wh, item.getQuantity(), order.getId(), user.email());
                }
            }
        } else if (nextStatus == OrderStatus.CANCELLED || nextStatus == OrderStatus.FAILED || nextStatus == OrderStatus.RETURNED) {
            if (prevStatus == OrderStatus.PENDING || prevStatus == OrderStatus.CONFIRMED) {
                for (OrderItem item : order.getItems()) {
                    String wh = findReservedWarehouse(item.getSkuId(), item.getQuantity());
                    if (wh != null) {
                        inventoryService.releaseReservation(item.getSkuId(), wh, item.getQuantity(), order.getId(), user.email());
                    }
                }
            } else if (prevStatus == OrderStatus.READY_TO_SHIP || prevStatus == OrderStatus.SHIPPED || prevStatus == OrderStatus.DELIVERED) {
                for (OrderItem item : order.getItems()) {
                    String wh = inventoryService.findWarehouseWithStock(item.getSkuId(), 0);
                    if (wh == null) {
                        wh = inventoryService.getSkuLevels(user, item.getSkuId()).stream()
                                .map(m -> String.valueOf(m.get("warehouseId")))
                                .findFirst().orElse(null);
                    }
                    if (wh != null) {
                        String restockReason = nextStatus == OrderStatus.RETURNED ? "Customer return restock" : "Cancelled fulfillment restock";
                        inventoryService.restockFulfilledStock(item.getSkuId(), wh, item.getQuantity(), order.getId(), restockReason, user.email());
                    }
                }
            }
            if (nextStatus == OrderStatus.CANCELLED || nextStatus == OrderStatus.RETURNED) {
                paymentGateway.refund(order.getOrderNumber(), order.getPaymentTransactionId(), order.getTotalAmount());
                order.setPaymentStatus("REFUNDED");
            }
        } else if (nextStatus == OrderStatus.DELIVERED) {
            paymentGateway.capture(order.getOrderNumber(), order.getPaymentTransactionId(), order.getTotalAmount());
            order.setPaymentStatus("SETTLED");
            for (Shipment sh : order.getShipments()) {
                sh.setStatus("DELIVERED");
                sh.setDeliveredAt(Instant.now());
            }
        }

        order.setStatus(nextStatus);
        order.setUpdatedAt(Instant.now());
        orderRepo.save(order);

        cacheService.invalidatePrefix("analytics:");
        Map<String, Object> evtPayload = new LinkedHashMap<>();
        evtPayload.put("id", order.getId());
        evtPayload.put("orderNumber", order.getOrderNumber());
        evtPayload.put("from", prevStatus.name());
        evtPayload.put("to", nextStatus.name());
        if (order.getCustomerId() != null) {
            evtPayload.put("customerId", order.getCustomerId());
        }
        if (nextStatus == OrderStatus.DELIVERED) {
            evtPayload.put("reviewRequestTriggered", true);
            evtPayload.put("loyaltyPointsAwarded", order.getTotalAmount().intValue());
        }
        eventBus.publish("order." + nextStatus.name().toLowerCase(), order.getTenantId(), vendorId,
                evtPayload, user.sub(), user.email(), requestId, ipAddress);

        return toOrderDto(order);
    }

    @Transactional
    public Map<String, Object> cancelPendingOrder(AuthPrincipal user, String vendorId, String orderId,
                                                  String requestId, String ipAddress) {
        rbacGuard.requireAuthenticated(user);
        Order order = orderRepo.findByIdAndVendorId(orderId, vendorId)
                .orElseThrow(() -> ApiException.notFound("Order not found"));
        if (user.isCustomer() && !user.sub().equals(order.getCustomerId())) {
            throw ApiException.forbidden("Cannot cancel another customer's order");
        }
        if (!user.isCustomer() && !user.isAdmin() && !vendorId.equals(user.vendorId())) {
            throw ApiException.forbidden("Cross-tenant access denied");
        }
        if (order.getStatus() != OrderStatus.PENDING) {
            throw ApiException.badRequest("INVALID_STATUS_TRANSITION", "Self-cancellation is only allowed on PENDING orders");
        }
        for (OrderItem item : order.getItems()) {
            String wh = findReservedWarehouse(item.getSkuId(), item.getQuantity());
            if (wh != null) {
                inventoryService.releaseReservation(item.getSkuId(), wh, item.getQuantity(), order.getId(), user.email());
            }
        }
        paymentGateway.refund(order.getOrderNumber(), order.getPaymentTransactionId(), order.getTotalAmount());
        order.setStatus(OrderStatus.CANCELLED);
        order.setPaymentStatus("REFUNDED");
        order.setUpdatedAt(Instant.now());
        orderRepo.save(order);

        cacheService.invalidatePrefix("analytics:");
        eventBus.publish("order.cancelled", order.getTenantId(), vendorId,
                Map.of("id", order.getId(), "orderNumber", order.getOrderNumber(),
                        "customerId", order.getCustomerId() != null ? order.getCustomerId() : ""),
                user.sub(), user.email(), requestId, ipAddress);

        return toOrderDto(order);
    }

    @Transactional
    public Map<String, Object> createShipment(AuthPrincipal user, String vendorId, String orderId,
                                              String carrier, String trackingNumber,
                                              String requestId, String ipAddress) {
        rbacGuard.requirePermission(user, RbacGuard.SHIPMENTS_WRITE);
        rbacGuard.enforceVendorScope(user, vendorId, false);
        Order order = orderRepo.findByIdAndVendorId(orderId, vendorId)
                .orElseThrow(() -> ApiException.notFound("Order not found"));
        if (carrier == null || carrier.isBlank()) {
            throw ApiException.badRequest("VALIDATION_ERROR", "carrier is required");
        }
        Set<OrderStatus> allowed = ORDER_TRANSITIONS.getOrDefault(order.getStatus(), Set.of());
        if (!allowed.contains(OrderStatus.SHIPPED)) {
            throw ApiException.badRequest("INVALID_STATUS_TRANSITION",
                    "Cannot create shipment when order status is " + order.getStatus() + "; transition to READY_TO_SHIP first");
        }

        Shipment shipment = new Shipment();
        shipment.setId("ship_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
        shipment.setTenantId(order.getTenantId());
        shipment.setOrder(order);
        shipment.setCarrier(carrier.trim());
        shipment.setTrackingNumber(trackingNumber != null && !trackingNumber.isBlank()
                ? trackingNumber.trim()
                : "TRK-" + UUID.randomUUID().toString().replace("-", "").substring(0, 10).toUpperCase());
        shipment.setLabelUrl("/api/v1/shipments/" + shipment.getId() + "/label.pdf");
        shipment.setStatus("SHIPPED");
        shipment.setShippedAt(Instant.now());
        shipmentRepo.save(shipment);
        objectStorage.putTextObject(order.getTenantId(), "shipments/" + shipment.getId() + "/label.txt", formatLabel(shipment));

        order.setStatus(OrderStatus.SHIPPED);
        order.setUpdatedAt(Instant.now());
        order.getShipments().add(shipment);
        orderRepo.save(order);

        cacheService.invalidatePrefix("analytics:");
        eventBus.publish("order.shipped", order.getTenantId(), vendorId,
                Map.of("id", order.getId(), "orderNumber", order.getOrderNumber(),
                        "carrier", shipment.getCarrier(), "trackingNumber", shipment.getTrackingNumber(),
                        "customerId", order.getCustomerId() != null ? order.getCustomerId() : ""),
                user.sub(), user.email(), requestId, ipAddress);

        return Map.of("shipment", toShipmentDto(shipment), "order", toOrderDto(order));
    }

    @Transactional(readOnly = true)
    public String renderShippingLabel(AuthPrincipal user, String shipmentId) {
        rbacGuard.requirePermission(user, RbacGuard.ORDERS_READ);
        Shipment s = shipmentRepo.findById(shipmentId)
                .orElseThrow(() -> ApiException.notFound("Shipment not found"));
        Order order = s.getOrder();
        if (order == null) {
            throw ApiException.notFound("Order not found for shipment");
        }
        rbacGuard.enforceVendorScope(user, order.getVendorId(), true);
        if (user.isCustomer() && !user.sub().equals(order.getCustomerId())) {
            throw ApiException.forbidden("Cannot access another customer's shipping label");
        }
        String label = formatLabel(s);
        objectStorage.putTextObject(order.getTenantId(), "shipments/" + s.getId() + "/label.txt", label);
        return label;
    }

    private String formatLabel(Shipment s) {
        return """
                ================================================
                COMMERCECORE ENTERPRISE SHIPPING LABEL
                ================================================
                Shipment ID   : %s
                Carrier       : %s
                Tracking #    : %s
                Status        : %s
                Shipped At    : %s
                ================================================
                """.formatted(s.getId(), s.getCarrier(), s.getTrackingNumber(), s.getStatus(), s.getShippedAt());
    }

    public Map<String, Object> getOrderAnalytics(AuthPrincipal user, String vendorId) {
        rbacGuard.requirePermission(user, RbacGuard.ORDERS_READ);
        rbacGuard.enforceVendorScope(user, vendorId, false);
        List<Order> orders = orderRepo.findByVendorId(vendorId);
        BigDecimal totalRevenue = orders.stream()
                .filter(o -> o.getStatus() != OrderStatus.CANCELLED && o.getStatus() != OrderStatus.FAILED)
                .map(Order::getTotalAmount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        long nonCancelled = orders.stream()
                .filter(o -> o.getStatus() != OrderStatus.CANCELLED && o.getStatus() != OrderStatus.FAILED).count();
        BigDecimal aov = nonCancelled > 0
                ? totalRevenue.divide(BigDecimal.valueOf(nonCancelled), 2, RoundingMode.HALF_UP)
                : BigDecimal.ZERO;
        long fulfilled = orders.stream()
                .filter(o -> o.getStatus() == OrderStatus.SHIPPED || o.getStatus() == OrderStatus.DELIVERED).count();
        double fulfillmentRate = !orders.isEmpty()
                ? Math.round((fulfilled * 10000.0) / orders.size()) / 100.0
                : 0.0;

        Map<String, Long> byStatus = new LinkedHashMap<>();
        for (Order o : orders) {
            byStatus.merge(o.getStatus().name(), 1L, Long::sum);
        }

        return Map.of(
                "totalOrders", orders.size(),
                "totalRevenue", totalRevenue,
                "averageOrderValue", aov,
                "fulfillmentRate", fulfillmentRate,
                "byStatus", byStatus
        );
    }

    public Map<String, Object> toOrderDto(Order o) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", o.getId());
        m.put("tenantId", o.getTenantId());
        m.put("vendorId", o.getVendorId());
        m.put("customerId", o.getCustomerId());
        m.put("orderNumber", o.getOrderNumber());
        m.put("customerName", o.getCustomerName());
        m.put("customerEmail", o.getCustomerEmail());
        m.put("status", o.getStatus().name());
        m.put("totalAmount", o.getTotalAmount());
        m.put("paymentStatus", o.getPaymentStatus());
        m.put("shippingAddressEncrypted", encryption.isEncrypted(o.getShippingAddress()));
        m.put("shippingAddress", readJsonSafe(encryption.decrypt(o.getShippingAddress()), Map.of()));
        m.put("notes", o.getNotes());
        m.put("createdAt", o.getCreatedAt().toString());
        m.put("updatedAt", o.getUpdatedAt().toString());
        m.put("items", o.getItems().stream().map(this::toOrderItemDto).toList());
        m.put("shipments", o.getShipments().stream().map(this::toShipmentDto).toList());
        m.put("_links", Map.of(
                "self", Map.of("href", "/api/v1/vendors/" + o.getVendorId() + "/orders/" + o.getId()),
                "vendor", Map.of("href", "/api/v1/vendors/" + o.getVendorId()),
                "status", Map.of("href", "/api/v1/vendors/" + o.getVendorId() + "/orders/" + o.getId() + "/status"),
                "shipment", Map.of("href", "/api/v1/vendors/" + o.getVendorId() + "/orders/" + o.getId() + "/shipment")
        ));
        return m;
    }

    private Map<String, Object> toOrderItemDto(OrderItem oi) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", oi.getId());
        m.put("orderId", oi.getOrderId());
        m.put("skuId", oi.getSkuId());
        m.put("productName", oi.getProductName());
        m.put("skuCode", oi.getSkuCode());
        m.put("quantity", oi.getQuantity());
        m.put("unitPrice", oi.getUnitPrice());
        m.put("totalPrice", oi.getTotalPrice());
        return m;
    }

    private Map<String, Object> toShipmentDto(Shipment s) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", s.getId());
        m.put("orderId", s.getOrderId());
        m.put("carrier", s.getCarrier());
        m.put("trackingNumber", s.getTrackingNumber());
        m.put("labelUrl", s.getLabelUrl());
        m.put("status", s.getStatus());
        m.put("shippedAt", s.getShippedAt() != null ? s.getShippedAt().toString() : null);
        m.put("deliveredAt", s.getDeliveredAt() != null ? s.getDeliveredAt().toString() : null);
        return m;
    }

    private String findReservedWarehouse(String skuId, int quantity) {
        return inventoryService.findWarehouseWithReservedStock(skuId, quantity);
    }

    private OrderStatus parseOrderStatus(String s) {
        try {
            return OrderStatus.valueOf(s.trim().toUpperCase());
        } catch (IllegalArgumentException e) {
            throw ApiException.badRequest("VALIDATION_ERROR", "Invalid order status: " + s);
        }
    }

    private String writeJsonSafe(Object val, String fallback) {
        if (val == null) return fallback;
        if (val instanceof String s) return s;
        try {
            return objectMapper.writeValueAsString(val);
        } catch (Exception e) {
            return fallback;
        }
    }

    private Object readJsonSafe(String json, Object fallback) {
        if (json == null || json.isBlank()) return fallback;
        try {
            return objectMapper.readValue(json, Object.class);
        } catch (Exception e) {
            return Map.of("raw", json);
        }
    }

    private record ReservedRef(String skuId, String whId, int qty) {}
}
