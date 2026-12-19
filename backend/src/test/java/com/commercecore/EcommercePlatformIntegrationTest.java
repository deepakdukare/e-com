package com.commercecore;

import com.commercecore.domain.Order;
import com.commercecore.domain.OrderItem;
import com.commercecore.domain.Product;
import com.commercecore.repository.ArchivedRecordRepository;
import com.commercecore.repository.AuditLogRepository;
import com.commercecore.repository.OrderRepository;
import com.commercecore.repository.ProductRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.handler.TextWebSocketHandler;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.hamcrest.Matchers.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
@ActiveProfiles("test")
class EcommercePlatformIntegrationTest {

    @LocalServerPort
    private int port;

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private OrderRepository orderRepository;

    @Autowired
    private ProductRepository productRepository;

    @Autowired
    private AuditLogRepository auditLogRepository;

    @Autowired
    private ArchivedRecordRepository archivedRecordRepository;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    private record AuthTokens(String accessToken, String refreshToken, String csrfToken) {}

    private AuthTokens login(String email, String password) throws Exception {
        String body = objectMapper.writeValueAsString(Map.of("email", email, "password", password));
        MvcResult res = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accessToken").isNotEmpty())
                .andReturn();
        JsonNode json = objectMapper.readTree(res.getResponse().getContentAsString());
        return new AuthTokens(
                json.get("accessToken").asText(),
                json.get("refreshToken").asText(),
                json.get("csrfToken").asText()
        );
    }

    @Test
    void healthAndMetricsExposeTelemetry() throws Exception {
        mockMvc.perform(get("/api/v1/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ok"))
                .andExpect(jsonPath("$.service").value("commerce-core-java-api"))
                .andExpect(jsonPath("$.activeJwtKid").isNotEmpty());

        mockMvc.perform(get("/metrics"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("commerce_http_requests_total")));
    }

    @Test
    void authRefreshRotationAndReuseDetection() throws Exception {
        AuthTokens tokens = login("owner@apexelectronics.io", "Password123!");

        // Valid rotation
        MvcResult rotatedRes = mockMvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("refreshToken", tokens.refreshToken()))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accessToken").isNotEmpty())
                .andReturn();
        String nextRefresh = objectMapper.readTree(rotatedRes.getResponse().getContentAsString()).get("refreshToken").asText();
        assertNotEquals(tokens.refreshToken(), nextRefresh);

        // Reuse old revoked refresh token -> 401 and revokes family
        mockMvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("refreshToken", tokens.refreshToken()))))
                .andExpect(status().isUnauthorized());

        // Subsequent use of child token also fails
        mockMvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("refreshToken", nextRefresh))))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void rbacTenantIsolationAndJwtRotation() throws Exception {
        AuthTokens apexOwner = login("owner@apexelectronics.io", "Password123!");
        AuthTokens apexManager = login("manager@apexelectronics.io", "Password123!");
        AuthTokens warehouseMgr = login("warehouse@apexelectronics.io", "Password123!");
        AuthTokens admin = login("admin@platform.io", "Password123!");

        // Cross-tenant access denied
        mockMvc.perform(get("/api/v1/vendors/vend_nordic/products")
                        .header("Authorization", "Bearer " + apexOwner.accessToken()))
                .andExpect(status().isForbidden());

        // Vendor Manager cannot change SKU pricing
        mockMvc.perform(put("/api/v1/vendors/vend_apex/skus/sku_apex_01a/price")
                        .header("Authorization", "Bearer " + apexManager.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"price\": 275.00, \"reason\": \"Unauthorized attempt\"}"))
                .andExpect(status().isForbidden());

        // Vendor Owner can update SKU price & records PriceHistory
        mockMvc.perform(put("/api/v1/vendors/vend_apex/skus/sku_apex_01a/price")
                        .header("Authorization", "Bearer " + apexOwner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"price\": 289.00, \"reason\": \"Seasonal discount\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sku.price").value(289.00));

        // Warehouse Manager restricted to assigned warehouse wh_apex_east
        mockMvc.perform(post("/api/v1/inventory/sku_apex_01a/adjust")
                        .header("Authorization", "Bearer " + warehouseMgr.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"warehouseId\":\"wh_apex_west\",\"delta\":5,\"reason\":\"Wrong warehouse\"}"))
                .andExpect(status().isForbidden());

        // Admin rotates JWT key & old/new tokens still verify
        mockMvc.perform(post("/api/v1/auth/rotate-key")
                        .header("Authorization", "Bearer " + admin.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.activeKid").isNotEmpty());

        mockMvc.perform(get("/api/v1/auth/me")
                        .header("Authorization", "Bearer " + admin.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.role").value("ADMIN"));

        // GDPR personal data export
        mockMvc.perform(get("/api/v1/auth/export-my-data")
                        .header("Authorization", "Bearer " + apexOwner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.gdprSubject.email").value("owner@apexelectronics.io"));
    }

    @Test
    void catalogPaginationSearchVariantsAndCsvImportExport() throws Exception {
        AuthTokens owner = login("owner@apexelectronics.io", "Password123!");

        // Cursor pagination limit=2
        MvcResult page1 = mockMvc.perform(get("/api/v1/vendors/vend_apex/products?limit=2")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data", hasSize(2)))
                .andExpect(jsonPath("$.hasMore").value(true))
                .andReturn();

        String nextCursor = objectMapper.readTree(page1.getResponse().getContentAsString()).get("nextCursor").asText();
        mockMvc.perform(get("/api/v1/vendors/vend_apex/products?limit=2&cursor=" + nextCursor)
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data", hasSize(greaterThanOrEqualTo(1))));

        // Full-text search
        mockMvc.perform(get("/api/v1/vendors/vend_apex/products/search?q=AeroPro")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.count").value(greaterThanOrEqualTo(1)));

        // Create product + HATEOAS + status transition + SKU variant + XSS sanitization
        MvcResult created = mockMvc.perform(post("/api/v1/vendors/vend_apex/products")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Studio DAC <script>alert(1)</script>\",\"sku\":\"APX-DAC-900\",\"price\":450.00,\"status\":\"draft\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$._links.self.href").isNotEmpty())
                .andExpect(jsonPath("$.name").value(not(containsString("<script>"))))
                .andReturn();
        String prodId = objectMapper.readTree(created.getResponse().getContentAsString()).get("id").asText();

        mockMvc.perform(put("/api/v1/vendors/vend_apex/products/" + prodId)
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"ACTIVE\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2))
                .andExpect(jsonPath("$.status").value("ACTIVE"));

        // CSV Import & Export
        mockMvc.perform(post("/api/v1/vendors/vend_apex/products/import")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"csv\":\"name,sku,price,status\\nBulk Cable,APX-CBL-101,19.99,ACTIVE\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.importedCount").value(1));

        mockMvc.perform(get("/api/v1/vendors/vend_apex/products/export")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("APX-CBL-101")));
    }

    @Test
    void inventoryStatesTransfersAlertsAndOrderPipelineWithAesEncryption() throws Exception {
        AuthTokens owner = login("owner@apexelectronics.io", "Password123!");
        AuthTokens customer = login("customer@shopper.io", "Password123!");

        // Alerts include LOW_STOCK, OUT_OF_STOCK, and EXPIRING_SOON
        mockMvc.perform(get("/api/v1/inventory/alerts")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data", hasSize(greaterThanOrEqualTo(3))));

        // Inter-warehouse transfer
        mockMvc.perform(post("/api/v1/inventory/sku_apex_01a/transfer")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fromWarehouseId\":\"wh_apex_east\",\"toWarehouseId\":\"wh_apex_west\",\"quantity\":5,\"reason\":\"Rebalance\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.movement.type").value("TRANSFER"));

        // Customer places order -> stock reserved + shippingAddress encrypted at rest + decrypted in DTO
        MvcResult orderRes = mockMvc.perform(post("/api/v1/vendors/vend_apex/orders")
                        .header("Authorization", "Bearer " + customer.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"customerName\":\"Jordan Taylor\",\"customerEmail\":\"customer@shopper.io\",\"shippingAddress\":{\"street\":\"100 Pine St\",\"city\":\"Austin\"},\"items\":[{\"skuId\":\"sku_apex_02a\",\"quantity\":2}]}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.shippingAddressEncrypted").value(true))
                .andExpect(jsonPath("$.shippingAddress.city").value("Austin"))
                .andReturn();
        String orderId = objectMapper.readTree(orderRes.getResponse().getContentAsString()).get("id").asText();

        Order persisted = orderRepository.findById(orderId).orElseThrow();
        assertTrue(persisted.getShippingAddress().startsWith("enc:v1:"), "Shipping address must be AES-GCM encrypted in DB");

        // Order lifecycle -> CONFIRMED -> PROCESSING -> READY_TO_SHIP -> Shipment -> DELIVERED
        mockMvc.perform(put("/api/v1/vendors/vend_apex/orders/" + orderId + "/status")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"CONFIRMED\"}"))
                .andExpect(status().isOk());

        mockMvc.perform(put("/api/v1/vendors/vend_apex/orders/" + orderId + "/status")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"PROCESSING\"}"))
                .andExpect(status().isOk());

        mockMvc.perform(put("/api/v1/vendors/vend_apex/orders/" + orderId + "/status")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"READY_TO_SHIP\"}"))
                .andExpect(status().isOk());

        MvcResult shipRes = mockMvc.perform(post("/api/v1/vendors/vend_apex/orders/" + orderId + "/shipment")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"carrier\":\"UPS Express\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.order.status").value("SHIPPED"))
                .andReturn();
        String shipId = objectMapper.readTree(shipRes.getResponse().getContentAsString()).get("shipment").get("id").asText();

        // Unauthenticated label access rejected -> 401
        mockMvc.perform(get("/api/v1/shipments/" + shipId + "/label.pdf"))
                .andExpect(status().isUnauthorized());

        // Cross-tenant label access rejected -> 403
        AuthTokens nordicOwner = login("owner@nordichome.io", "Password123!");
        mockMvc.perform(get("/api/v1/shipments/" + shipId + "/label.pdf")
                        .header("Authorization", "Bearer " + nordicOwner.accessToken()))
                .andExpect(status().isForbidden());

        // Owning customer and owning vendor can fetch label -> 200
        mockMvc.perform(get("/api/v1/shipments/" + shipId + "/label.pdf")
                        .header("Authorization", "Bearer " + customer.accessToken()))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("UPS Express")));

        mockMvc.perform(get("/api/v1/shipments/" + shipId + "/label.pdf")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("UPS Express")));

        mockMvc.perform(put("/api/v1/vendors/vend_apex/orders/" + orderId + "/status")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"DELIVERED\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.paymentStatus").value("SETTLED"));
    }

    @Test
    void biDashboardsArchivalAndRealtimeWebSocketEvents() throws Exception {
        AuthTokens admin = login("admin@platform.io", "Password123!");
        AuthTokens owner = login("owner@apexelectronics.io", "Password123!");

        // BI Modules
        for (String endpoint : List.of(
                "/api/v1/analytics/dashboard/sales",
                "/api/v1/analytics/inventory/health",
                "/api/v1/analytics/orders/performance",
                "/api/v1/analytics/products/top-sellers",
                "/api/v1/analytics/customers/insights",
                "/api/v1/analytics/financial/reports",
                "/api/v1/analytics/custom-report")) {
            mockMvc.perform(get(endpoint).header("Authorization", "Bearer " + owner.accessToken()))
                    .andExpect(status().isOk());
        }

        // Archival Worker test
        Product oldDraft = new Product();
        oldDraft.setId("prod_arch_test");
        oldDraft.setTenantId("tenant_apex");
        oldDraft.setVendorId("vend_apex");
        oldDraft.setName("Legacy Archived Item");
        oldDraft.setSku("APX-OLD-999");
        oldDraft.setBasePrice(new java.math.BigDecimal("10.00"));
        oldDraft.setStatus(com.commercecore.domain.Enums.ProductStatus.ARCHIVED);
        oldDraft.setUpdatedAt(Instant.now().minus(800, ChronoUnit.DAYS));
        productRepository.save(oldDraft);

        mockMvc.perform(post("/api/v1/archive/run")
                        .header("Authorization", "Bearer " + admin.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.archivedProducts").value(greaterThanOrEqualTo(1)));

        // Real-time WebSocket domain event delivery
        BlockingQueue<String> messages = new LinkedBlockingQueue<>();
        StandardWebSocketClient wsClient = new StandardWebSocketClient();
        WebSocketSession session = wsClient.execute(new TextWebSocketHandler() {
            @Override
            protected void handleTextMessage(WebSocketSession s, TextMessage message) {
                messages.offer(message.getPayload());
            }
        }, "ws://localhost:" + port + "/ws?token=" + owner.accessToken()).get(5, TimeUnit.SECONDS);

        try {
            String connectedMsg = messages.poll(5, TimeUnit.SECONDS);
            assertNotNull(connectedMsg);
            assertTrue(connectedMsg.contains("ws.connected"));

            // Trigger event
            mockMvc.perform(post("/api/v1/vendors/vend_apex/warehouses")
                            .header("Authorization", "Bearer " + owner.accessToken())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"name\":\"Live WS Hub\",\"code\":\"WS-01\",\"location\":\"Boston, MA\"}"))
                    .andExpect(status().isCreated());

            String eventMsg = messages.poll(5, TimeUnit.SECONDS);
            assertNotNull(eventMsg);
            assertTrue(eventMsg.contains("warehouse.created"));
        } finally {
            session.close();
        }
    }

    @Test
    void section3DomainSchemaIndexesAndArchivalPoliciesVerified() throws Exception {
        AuthTokens admin = login("admin@platform.io", "Password123!");

        // 1. Verify Section 3.2 & 3.3 DDL indexes exist in live schema
        List<String> indexNames = jdbcTemplate.queryForList(
                "SELECT LOWER(INDEX_NAME) FROM INFORMATION_SCHEMA.INDEXES WHERE LOWER(TABLE_SCHEMA) = 'public'",
                String.class);
        for (String expectedIdx : List.of(
                "idx_products_tenant_status_created",
                "idx_products_vendor_id",
                "idx_products_sku",
                "idx_skus_product",
                "idx_skus_vendor",
                "idx_inv_sku_id",
                "idx_inv_warehouse_id",
                "idx_inv_vendor_id",
                "idx_inv_quantity",
                "idx_orders_tenant_status",
                "idx_orders_vendor_id",
                "idx_order_items_order",
                "idx_order_items_sku",
                "idx_audit_entity",
                "idx_audit_created_at"
        )) {
            assertTrue(indexNames.contains(expectedIdx), "Missing expected index: " + expectedIdx + " in " + indexNames);
        }
        List<String> indexedCols = jdbcTemplate.queryForList(
                "SELECT LOWER(TABLE_NAME) || '.' || LOWER(COLUMN_NAME) FROM INFORMATION_SCHEMA.INDEX_COLUMNS WHERE LOWER(TABLE_SCHEMA) = 'public'",
                String.class);
        assertTrue(indexedCols.contains("vendors.uuid"), "Missing unique index on vendors.uuid");
        assertTrue(indexedCols.contains("orders.order_number"), "Missing unique index on orders.order_number");

        // 2. Verify Section 3.2 Archive Policies: orders + order_items (3y) & audit_logs (7y)
        Order oldOrder = new Order();
        oldOrder.setId("ord_arch_3y");
        oldOrder.setTenantId("tenant_apex");
        oldOrder.setVendorId("vend_apex");
        oldOrder.setOrderNumber("ORD-ARCH-3Y-001");
        oldOrder.setCustomerName("Legacy Customer");
        oldOrder.setCustomerEmail("legacy@example.com");
        oldOrder.setStatus(com.commercecore.domain.Enums.OrderStatus.DELIVERED);
        oldOrder.setTotalAmount(new java.math.BigDecimal("199.00"));
        oldOrder.setPaymentStatus("SETTLED");
        oldOrder.setUpdatedAt(Instant.now().minus(1200, ChronoUnit.DAYS));

        OrderItem oldItem = new OrderItem();
        oldItem.setId("oi_arch_3y");
        oldItem.setOrder(oldOrder);
        oldItem.setSkuId("sku_apex_01a");
        oldItem.setProductName("AeroPro ANC Headphones");
        oldItem.setSkuCode("APX-AUD-100-BLK");
        oldItem.setQuantity(1);
        oldItem.setUnitPrice(new java.math.BigDecimal("199.00"));
        oldItem.setTotalPrice(new java.math.BigDecimal("199.00"));
        oldOrder.setItems(List.of(oldItem));
        orderRepository.save(oldOrder);

        com.commercecore.domain.AuditLog oldAudit = new com.commercecore.domain.AuditLog();
        oldAudit.setId("aud_arch_7y");
        oldAudit.setTenantId("tenant_apex");
        oldAudit.setVendorId("vend_apex");
        oldAudit.setEntityType("order");
        oldAudit.setEntityId("ord_arch_3y");
        oldAudit.setAction("order.delivered");
        oldAudit.setCreatedAt(Instant.now().minus(2600, ChronoUnit.DAYS));
        auditLogRepository.save(oldAudit);

        mockMvc.perform(post("/api/v1/archive/run")
                        .header("Authorization", "Bearer " + admin.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.archivedOrders").value(greaterThanOrEqualTo(1)))
                .andExpect(jsonPath("$.archivedOrderItems").value(greaterThanOrEqualTo(1)))
                .andExpect(jsonPath("$.archivedAuditLogs").value(greaterThanOrEqualTo(1)))
                .andExpect(jsonPath("$.policies.vendors").value("Never"))
                .andExpect(jsonPath("$.policies.products").value("After 2 years inactive"))
                .andExpect(jsonPath("$.policies.inventory_levels").value("None"))
                .andExpect(jsonPath("$.policies.orders").value("After 3 years completed"))
                .andExpect(jsonPath("$.policies.order_items").value("After 3 years"))
                .andExpect(jsonPath("$.policies.audit_logs").value("After 7 years"));

        assertTrue(archivedRecordRepository.count() >= 3);
    }

    @Test
    void sections4And5FunctionalModulesVersioningAndFrontendDtosVerified() throws Exception {
        AuthTokens admin = login("admin@platform.io", "Password123!");
        AuthTokens owner = login("owner@apexelectronics.io", "Password123!");

        // 1. Section 5.1 URL Versioning (/api/v1 & /api/v2) + Frontend AuthUser contract + explicit permissions
        mockMvc.perform(get("/api/v2/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.versions", hasItems("v1", "v2")));

        mockMvc.perform(get("/api/v1/auth/me")
                        .header("Authorization", "Bearer " + admin.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.id").value("usr_admin"))
                .andExpect(jsonPath("$.user.tenantId").value("platform"))
                .andExpect(jsonPath("$.user.permissions", hasItems("analytics:read", "orders:manage", "products:price_write", "shipments:create")));

        // 2. Section 4.1.4 Date-only cursor format compatibility (eyJpZCI6IDEwMDUsICJjcmVhdGVkX2F0IjogIjIwMjQtMDEtMTUifQ==)
        mockMvc.perform(get("/api/v2/vendors/vend_apex/products?limit=20&cursor=eyJpZCI6IDEwMDUsICJjcmVhdGVkX2F0IjogIjIwMjQtMDEtMTUifQ==")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").isArray());

        // 3. Section 4.4 BI Dashboard DTO alignment for AnalyticsDashboard.tsx
        mockMvc.perform(get("/api/v1/analytics/inventory/health?vendorId=vend_apex")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalOnHand").isNumber())
                .andExpect(jsonPath("$.turnoverItems[0].skuCode").isNotEmpty());

        mockMvc.perform(get("/api/v1/analytics/orders/performance?vendorId=vend_apex")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.cancellationRate").isNumber())
                .andExpect(jsonPath("$.failureCount").isNumber());

        mockMvc.perform(get("/api/v1/analytics/products/analytics?vendorId=vend_apex")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.topSellers[0].grossMargin").isNumber());

        mockMvc.perform(get("/api/v1/analytics/customers/insights?vendorId=vend_apex")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.estimatedCac").isNumber())
                .andExpect(jsonPath("$.topCustomers[0].orders").isNumber());

        mockMvc.perform(get("/api/v1/analytics/financial/reports?vendorId=vend_apex")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.grossMarginPct").isNumber())
                .andExpect(jsonPath("$.projected30DayRevenue").isNumber());

        // 4. Section 4.4.4 CSV Export & Section 4.3/5.1 Order HATEOAS + MetricsSummary routes
        mockMvc.perform(get("/api/v1/analytics/export/sales?vendorId=vend_apex")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("orderNumber")));

        mockMvc.perform(get("/api/v1/vendors/vend_apex/orders")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0]._links.self.href").isNotEmpty());

        mockMvc.perform(get("/api/v1/metrics/summary")
                        .header("Authorization", "Bearer " + admin.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.uptimeSeconds").isNumber())
                .andExpect(jsonPath("$.systemMetrics.cpus").isNumber())
                .andExpect(jsonPath("$.businessCounters.totalOrders").isNumber())
                .andExpect(jsonPath("$.businessCounters.lowStockAlerts").isNumber())
                .andExpect(jsonPath("$.routes").isArray());

        mockMvc.perform(get("/metrics"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("commerce_business_orders_total")))
                .andExpect(content().string(containsString("commerce_business_revenue_total")))
                .andExpect(content().string(containsString("commerce_system_memory_mb")));

        mockMvc.perform(get("/api/v1/audit-logs?limit=5")
                        .header("Authorization", "Bearer " + admin.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].changes").isMap());
    }

    @Test
    void section5SecurityControlsAndRequestExampleVerified() throws Exception {
        // 1. Login Set-Cookie attributes (HttpOnly, SameSite=Lax, Max-Age=604800) & JWT payload claims + 15m TTL
        MvcResult loginRes = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"owner@apexelectronics.io\",\"password\":\"Password123!\"}"))
                .andExpect(status().isOk())
                .andExpect(header().stringValues("Set-Cookie", hasItem(allOf(
                        containsString("refreshToken="),
                        containsString("HttpOnly"),
                        containsString("SameSite=Lax"),
                        containsString("Max-Age=604800")
                ))))
                .andExpect(header().stringValues("Set-Cookie", hasItem(allOf(
                        containsString("XSRF-TOKEN="),
                        containsString("SameSite=Lax")
                ))))
                .andReturn();

        JsonNode loginJson = objectMapper.readTree(loginRes.getResponse().getContentAsString());
        String accessToken = loginJson.get("accessToken").asText();
        String refreshToken = loginJson.get("refreshToken").asText();
        String csrfToken = loginJson.get("csrfToken").asText();

        String[] jwtParts = accessToken.split("\\.");
        assertEquals(3, jwtParts.length);
        JsonNode jwtHeader = objectMapper.readTree(java.util.Base64.getUrlDecoder().decode(jwtParts[0]));
        JsonNode jwtPayload = objectMapper.readTree(java.util.Base64.getUrlDecoder().decode(jwtParts[1]));
        assertEquals("HS256", jwtHeader.get("alg").asText());
        assertNotNull(jwtHeader.get("kid").asText());
        assertEquals("usr_apex_owner", jwtPayload.get("sub").asText());
        assertEquals("vend_apex", jwtPayload.get("vendor_id").asText());
        assertTrue(jwtPayload.has("roles"));
        assertTrue(jwtPayload.has("permissions"));
        assertEquals(900L, jwtPayload.get("exp").asLong() - jwtPayload.get("iat").asLong());

        // 2. Section 5.4 Exact Request/Response Format + OWASP & RateLimit headers (1000 auth limit)
        mockMvc.perform(post("/api/v1/vendors/vend_apex/products")
                        .header("Authorization", "Bearer " + accessToken)
                        .header("Origin", "http://localhost:5173")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Product Name\",\"description\":\"Product description\",\"price\":29.99,\"sku\":\"PROD-001\",\"status\":\"draft\"}"))
                .andExpect(status().isCreated())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("X-Frame-Options", "DENY"))
                .andExpect(header().string("Content-Security-Policy", "default-src 'self'"))
                .andExpect(header().string("X-RateLimit-Limit", "1000"))
                .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:5173"))
                .andExpect(jsonPath("$.id").isNotEmpty())
                .andExpect(jsonPath("$.vendorId").value("vend_apex"))
                .andExpect(jsonPath("$.name").value("Product Name"))
                .andExpect(jsonPath("$.status").value("DRAFT"))
                .andExpect(jsonPath("$.createdAt").isNotEmpty())
                .andExpect(jsonPath("$._links.self.href").isNotEmpty())
                .andExpect(jsonPath("$._links.items.href").isNotEmpty());

        // 3. CORS blocks disallowed origin
        mockMvc.perform(options("/api/v1/vendors/vend_apex/products")
                        .header("Origin", "http://evil.example")
                        .header("Access-Control-Request-Method", "GET"))
                .andExpect(header().doesNotExist("Access-Control-Allow-Origin"));

        // 4. Double-submit CSRF enforcement when cookies are present
        Cookie rfCookie = new Cookie("refreshToken", refreshToken);
        Cookie xsrfCookie = new Cookie("XSRF-TOKEN", csrfToken);
        mockMvc.perform(post("/api/v1/vendors/vend_apex/products")
                        .header("Authorization", "Bearer " + accessToken)
                        .cookie(rfCookie, xsrfCookie)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"CSRF Fail\",\"sku\":\"CSRF-01\",\"price\":10}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error.code").value("CSRF_TOKEN_INVALID"));

        // 5. Unauthenticated rate limiting (100 req/min -> 101st returns 429)
        for (int i = 0; i < 100; i++) {
            mockMvc.perform(get("/api/v1/vendors")
                            .with(req -> { req.setRemoteAddr("10.99.99.99"); return req; }))
                    .andExpect(header().string("X-RateLimit-Limit", "100"));
        }
        mockMvc.perform(get("/api/v1/vendors")
                        .with(req -> { req.setRemoteAddr("10.99.99.99"); return req; }))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.error.code").value("RATE_LIMIT_EXCEEDED"));
    }

    @Autowired
    private com.commercecore.events.DomainEventBus domainEventBus;

    @Autowired
    private com.commercecore.repository.RefreshTokenRepository refreshTokenRepository;

    @Autowired
    private com.commercecore.repository.UserRepository userRepository;

    @Autowired
    private com.commercecore.config.AppProperties appProperties;

    @Test
    void section7PatternsErrorHierarchyAndCompensationVerified() throws Exception {
        AuthTokens customer = login("customer@shopper.io", "Password123!");
        AuthTokens owner = login("owner@apexelectronics.io", "Password123!");

        // 1. Verify named Error Hierarchy (AppError, ValidationError, NotFoundError, UnauthorizedError)
        assertInstanceOf(com.commercecore.exception.AppError.class, com.commercecore.exception.ApiException.badRequest("VALIDATION_ERROR", "bad"));
        assertInstanceOf(com.commercecore.exception.ValidationError.class, com.commercecore.exception.ApiException.badRequest("VALIDATION_ERROR", "bad"));
        assertInstanceOf(com.commercecore.exception.NotFoundError.class, com.commercecore.exception.ApiException.notFound("missing"));
        assertInstanceOf(com.commercecore.exception.UnauthorizedError.class, com.commercecore.exception.ApiException.unauthorized("denied"));

        // 2. Client-safe error message on malformed JSON (does not leak Java class names) & requestId context
        mockMvc.perform(post("/api/v1/vendors/vend_apex/products")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Request-Id", "req-sec7-trace-001")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{invalid-json"))
                .andExpect(status().isBadRequest())
                .andExpect(header().string("X-Request-Id", "req-sec7-trace-001"))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.error.message").value("Malformed JSON request payload"))
                .andExpect(jsonPath("$.error.requestId").value("req-sec7-trace-001"));

        // 3. Async event handler & Compensation rollback event when item #2 fails out-of-stock (sku_apex_03a is OUT_OF_STOCK)
        BlockingQueue<String> asyncEvents = new LinkedBlockingQueue<>();
        domainEventBus.subscribeAsync(evt -> asyncEvents.offer(evt.name()));

        mockMvc.perform(post("/api/v1/vendors/vend_apex/orders")
                        .header("Authorization", "Bearer " + customer.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"customerName\":\"Rollback Tester\",\"customerEmail\":\"customer@shopper.io\",\"items\":[{\"skuId\":\"sku_apex_01a\",\"quantity\":1},{\"skuId\":\"sku_apex_03a\",\"quantity\":1}]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("INSUFFICIENT_STOCK"));

        String compensationEvt = null;
        for (int i = 0; i < 5; i++) {
            String next = asyncEvents.poll(2, TimeUnit.SECONDS);
            if ("order.compensation_rollback".equals(next)) {
                compensationEvt = next;
                break;
            }
        }
        assertEquals("order.compensation_rollback", compensationEvt);
    }

    @Test
    void section9MfaIdleTimeoutAndGdprErasureVerified() throws Exception {
        // Register temporary user for MFA + Idle Timeout + GDPR Erasure tests
        MvcResult regRes = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Sec9 Tester\",\"email\":\"sec9@test.io\",\"password\":\"Password123!\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        JsonNode regJson = objectMapper.readTree(regRes.getResponse().getContentAsString());
        String accessToken = regJson.get("accessToken").asText();
        String refreshToken = regJson.get("refreshToken").asText();
        String userId = regJson.get("user").get("id").asText();

        // 1. Enable RFC 6238 TOTP MFA
        MvcResult mfaRes = mockMvc.perform(post("/api/v1/auth/mfa/enable")
                        .header("Authorization", "Bearer " + accessToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mfaEnabled").value(true))
                .andExpect(jsonPath("$.secret").isNotEmpty())
                .andReturn();
        String secret = objectMapper.readTree(mfaRes.getResponse().getContentAsString()).get("secret").asText();

        // Login without mfaCode rejected -> MFA_REQUIRED
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"sec9@test.io\",\"password\":\"Password123!\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error.code").value("MFA_REQUIRED"));

        // Login with valid TOTP code succeeds
        String totp = com.commercecore.security.MfaTotpHelper.currentCode(secret);
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"sec9@test.io\",\"password\":\"Password123!\",\"mfaCode\":\"" + totp + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accessToken").isNotEmpty());

        // 2. 30-min Idle Timeout enforcement on refresh token
        var activeTokens = refreshTokenRepository.findByUserIdAndRevokedAtIsNull(userId);
        assertFalse(activeTokens.isEmpty());
        for (var rt : activeTokens) {
            rt.setLastActiveAt(Instant.now().minus(35, ChronoUnit.MINUTES));
            refreshTokenRepository.save(rt);
        }
        mockMvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"refreshToken\":\"" + refreshToken + "\"}"))
                .andExpect(status().isUnauthorized());

        // 3. GDPR Right to Erasure / Anonymization
        mockMvc.perform(delete("/api/v1/auth/me")
                        .header("Authorization", "Bearer " + accessToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.erased").value(true))
                .andExpect(jsonPath("$.status").value("ANONYMIZED"));

        var anonymized = userRepository.findById(userId).orElseThrow();
        assertFalse(anonymized.isActive());
        assertTrue(anonymized.getEmail().endsWith("@anonymized.gdpr"));
    }

    @Autowired
    private com.commercecore.repository.JwtSigningKeyRepository jwtSigningKeyRepository;

    @Autowired
    private com.commercecore.security.JwtKeyRing jwtKeyRing;

    @Test
    void securityRemediationRegistrationEventsDraftsAndStaffProvisioning() throws Exception {
        AuthTokens admin = login("admin@platform.io", "Password123!");
        AuthTokens apexOwner = login("owner@apexelectronics.io", "Password123!");
        AuthTokens customer = login("customer@shopper.io", "Password123!");

        // 1. Public self-registration cannot escalate role or bind to a vendor
        for (String role : List.of("VENDOR_OWNER", "VENDOR_MANAGER", "WAREHOUSE_MANAGER", "ADMIN")) {
            mockMvc.perform(post("/api/v1/auth/register")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"name\":\"Attacker\",\"email\":\"atk_" + role.toLowerCase() + "@evil.io\",\"password\":\"Password123!\",\"role\":\"" + role + "\",\"vendorId\":\"vend_apex\"}"))
                    .andExpect(status().isForbidden());
        }
        mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Attacker2\",\"email\":\"atk_bind@evil.io\",\"password\":\"Password123!\",\"role\":\"CUSTOMER\",\"vendorId\":\"vend_apex\"}"))
                .andExpect(status().isForbidden());

        // 2. Sanctioned staff provisioning on /vendors/{id}/users
        mockMvc.perform(post("/api/v1/vendors/vend_apex/users")
                        .header("Authorization", "Bearer " + apexOwner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"New Staff\",\"email\":\"staff_apex@apexelectronics.io\",\"password\":\"Password123!\",\"role\":\"VENDOR_MANAGER\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.role").value("VENDOR_MANAGER"))
                .andExpect(jsonPath("$.vendorId").value("vend_apex"));

        mockMvc.perform(post("/api/v1/vendors/vend_apex/users")
                        .header("Authorization", "Bearer " + apexOwner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Escalated Owner\",\"email\":\"esc_owner@apexelectronics.io\",\"password\":\"Password123!\",\"role\":\"VENDOR_OWNER\"}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/vendors/vend_nordic/users")
                        .header("Authorization", "Bearer " + apexOwner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Cross Staff\",\"email\":\"cross@nordichome.io\",\"password\":\"Password123!\",\"role\":\"VENDOR_MANAGER\"}"))
                .andExpect(status().isForbidden());

        // 3. CUSTOMER blocked from /api/v1/events; vendor sees only own vendor events (never platform vendorId=null events)
        mockMvc.perform(get("/api/v1/events")
                        .header("Authorization", "Bearer " + customer.accessToken()))
                .andExpect(status().isForbidden());

        MvcResult vendorEventsRes = mockMvc.perform(get("/api/v1/events?limit=50")
                        .header("Authorization", "Bearer " + apexOwner.accessToken()))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode vendorEvents = objectMapper.readTree(vendorEventsRes.getResponse().getContentAsString()).get("data");
        for (JsonNode evt : vendorEvents) {
            assertEquals("vend_apex", evt.get("vendorId").asText());
        }

        // 4. CUSTOMER cannot list, search, detail-read, or order DRAFT products (prod_apex_04)
        MvcResult custList = mockMvc.perform(get("/api/v1/vendors/vend_apex/products?limit=50")
                        .header("Authorization", "Bearer " + customer.accessToken()))
                .andExpect(status().isOk())
                .andReturn();
        for (JsonNode p : objectMapper.readTree(custList.getResponse().getContentAsString()).get("data")) {
            assertEquals("ACTIVE", p.get("status").asText());
            assertNotEquals("prod_apex_04", p.get("id").asText());
        }

        mockMvc.perform(get("/api/v1/vendors/vend_apex/products?status=DRAFT")
                        .header("Authorization", "Bearer " + customer.accessToken()))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/v1/vendors/vend_apex/products/search?q=VoltCell")
                        .header("Authorization", "Bearer " + customer.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.count").value(0));

        mockMvc.perform(get("/api/v1/vendors/vend_apex/products/prod_apex_04")
                        .header("Authorization", "Bearer " + customer.accessToken()))
                .andExpect(status().isNotFound());

        mockMvc.perform(post("/api/v1/vendors/vend_apex/orders")
                        .header("Authorization", "Bearer " + customer.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"customerName\":\"Buyer\",\"customerEmail\":\"customer@shopper.io\",\"items\":[{\"skuId\":\"sku_apex_04a\",\"quantity\":1}]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("PRODUCT_UNAVAILABLE"));

        // 5. Cross-tenant category linking rejected
        mockMvc.perform(post("/api/v1/vendors/vend_apex/products")
                        .header("Authorization", "Bearer " + apexOwner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Cross Cat Prod\",\"sku\":\"APX-XCAT-1\",\"price\":10.00,\"categoryIds\":[\"cat_home\"]}"))
                .andExpect(status().isForbidden());

        // 6. Order shipment creation enforces READY_TO_SHIP transition
        MvcResult ordRes = mockMvc.perform(post("/api/v1/vendors/vend_apex/orders")
                        .header("Authorization", "Bearer " + customer.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"customerName\":\"Ship Guard\",\"customerEmail\":\"customer@shopper.io\",\"items\":[{\"skuId\":\"sku_apex_01a\",\"quantity\":1}]}"))
                .andExpect(status().isCreated())
                .andReturn();
        String ordId = objectMapper.readTree(ordRes.getResponse().getContentAsString()).get("id").asText();

        mockMvc.perform(post("/api/v1/vendors/vend_apex/orders/" + ordId + "/shipment")
                        .header("Authorization", "Bearer " + apexOwner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"carrier\":\"FedEx\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("INVALID_STATUS_TRANSITION"));

        // 7. WebSocket isolates CUSTOMER from admin/platform & vendor-internal broadcasts
        BlockingQueue<String> custWsMsgs = new LinkedBlockingQueue<>();
        StandardWebSocketClient wsClient = new StandardWebSocketClient();
        WebSocketSession custSession = wsClient.execute(new TextWebSocketHandler() {
            @Override
            protected void handleTextMessage(WebSocketSession s, TextMessage message) {
                custWsMsgs.offer(message.getPayload());
            }
        }, "ws://localhost:" + port + "/ws?token=" + customer.accessToken()).get(5, TimeUnit.SECONDS);

        try {
            assertNotNull(custWsMsgs.poll(5, TimeUnit.SECONDS)); // ws.connected
            // Trigger admin platform event (vendorId == null) and vendor warehouse event
            login("admin@platform.io", "Password123!");
            mockMvc.perform(post("/api/v1/vendors/vend_apex/warehouses")
                            .header("Authorization", "Bearer " + apexOwner.accessToken())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"name\":\"Hidden Wh\",\"code\":\"HDN-99\",\"location\":\"NJ\"}"))
                    .andExpect(status().isCreated());
            // Customer must NOT receive auth.login or warehouse.created
            assertNull(custWsMsgs.poll(400, TimeUnit.MILLISECONDS));
        } finally {
            custSession.close();
        }
    }

    @Test
    void persistedJwtKeyRingProdGuardAndRlsBinding() throws Exception {
        // 1. Persisted JWT key rotation survives reload
        String rotatedKid = jwtKeyRing.rotateKey();
        assertTrue(jwtSigningKeyRepository.findById(rotatedKid).isPresent());
        var storedKey = jwtSigningKeyRepository.findById(rotatedKid).orElseThrow();
        assertTrue(storedKey.getEncryptedSecret().startsWith("enc:v1:"));

        AuthTokens admin = login("admin@platform.io", "Password123!");
        jwtKeyRing.initializeKeys();
        mockMvc.perform(get("/api/v1/auth/me")
                        .header("Authorization", "Bearer " + admin.accessToken()))
                .andExpect(status().isOk());

        // 2. Prod startup validator rejects default or short secrets and seedDemoData=true
        var devProps = new com.commercecore.config.AppProperties();
        devProps.setJwtSecret("commerce-core-dev-jwt-secret-key-2026-minimum-32-chars");
        devProps.setJwtPreviousSecret("commerce-core-prev-jwt-secret-key-2025-minimum-32-chars");
        devProps.setAesKey("commerce-core-aes-256-encryption-key-2026");
        devProps.setSeedDemoData(false);
        assertThrows(IllegalStateException.class,
                () -> com.commercecore.security.SecurityStartupValidator.validateRuntimeSecurity(devProps, true));

        var prodProps = new com.commercecore.config.AppProperties();
        prodProps.setJwtSecret("unique-production-jwt-access-secret-key-at-least-32-bytes");
        prodProps.setJwtPreviousSecret("unique-production-jwt-prev-secret-key-at-least-32-bytes");
        prodProps.setAesKey("unique-production-aes-encryption-key-at-least-32-bytes");
        prodProps.setSeedDemoData(true);
        assertThrows(IllegalStateException.class,
                () -> com.commercecore.security.SecurityStartupValidator.validateRuntimeSecurity(prodProps, true));

        prodProps.setSeedDemoData(false);
        assertDoesNotThrow(() -> com.commercecore.security.SecurityStartupValidator.validateRuntimeSecurity(prodProps, true));
    }

    @Test
    void rfc4180CsvHateoasXlsxExportEtlDynamicBiAndAsyncOutboxVerified() throws Exception {
        AuthTokens admin = login("admin@platform.io", "Password123!");
        AuthTokens owner = login("owner@apexelectronics.io", "Password123!");
        AuthTokens customer = login("customer@shopper.io", "Password123!");

        // 1. HATEOAS _links present on vendors, warehouses, categories, and inventory levels
        mockMvc.perform(get("/api/v1/vendors/vend_apex")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$._links.products.href").value("/api/v1/vendors/vend_apex/products"));

        mockMvc.perform(get("/api/v1/vendors/vend_apex/warehouses")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0]._links.inventory.href").isNotEmpty());

        mockMvc.perform(get("/api/v1/categories")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0]._links.self.href").value("/api/v1/categories"));

        mockMvc.perform(get("/api/v1/inventory/sku_apex_01a/levels")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0]._links.movements.href").isNotEmpty());

        // 2. RFC-4180 CSV import with quoted comma & multi-token search
        mockMvc.perform(post("/api/v1/vendors/vend_apex/products/import")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"csv\":\"name,description,sku,price,status\\n\\\"Braided USB-C Cable, 6ft\\\",\\\"100W, braided\\\",APX-QCM-100,24.99,ACTIVE\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.importedCount").value(1))
                .andExpect(jsonPath("$.created[0].name").value("Braided USB-C Cable, 6ft"));

        mockMvc.perform(get("/api/v1/vendors/vend_apex/products/search")
                        .param("q", "AeroPro headphones")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.engine").isNotEmpty())
                .andExpect(jsonPath("$.count").value(greaterThanOrEqualTo(1)));

        // 3. Real dynamic BI calculations + ETL snapshot pass + Binary .xlsx workbook export
        mockMvc.perform(post("/api/v1/analytics/etl/run")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.snapshotsUpdated").value(greaterThanOrEqualTo(1)));

        mockMvc.perform(get("/api/v1/analytics/dashboard/sales")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.etlSnapshotsCount").value(greaterThanOrEqualTo(1)))
                .andExpect(jsonPath("$.kpis.conversionRate").value(not(3.4)));

        mockMvc.perform(get("/api/v1/analytics/inventory/health")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.shrinkageUnits").value(greaterThanOrEqualTo(1)))
                .andExpect(jsonPath("$.shrinkageRate").value(not(0.4)));

        mockMvc.perform(get("/api/v1/analytics/orders/performance")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.avgDeliveryHours").value(24.0));

        mockMvc.perform(get("/api/v1/analytics/customers/insights")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.estimatedCac").value(not(28.5)));

        MvcResult xlsxRes = mockMvc.perform(get("/api/v1/analytics/export/sales?format=xlsx")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", containsString("spreadsheetml.sheet")))
                .andReturn();
        byte[] xlsxBytes = xlsxRes.getResponse().getContentAsByteArray();
        assertTrue(xlsxBytes.length > 100);
        assertEquals('P', (char) xlsxBytes[0]);
        assertEquals('K', (char) xlsxBytes[1]);

        // 4. Async post-delivery subscriber populates NotificationOutbox
        MvcResult ordRes = mockMvc.perform(post("/api/v1/vendors/vend_apex/orders")
                        .header("Authorization", "Bearer " + customer.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"customerName\":\"Outbox Tester\",\"customerEmail\":\"customer@shopper.io\",\"items\":[{\"skuId\":\"sku_apex_01a\",\"quantity\":1}]}"))
                .andExpect(status().isCreated())
                .andReturn();
        String ordId = objectMapper.readTree(ordRes.getResponse().getContentAsString()).get("id").asText();

        for (String nextStatus : List.of("CONFIRMED", "PROCESSING", "READY_TO_SHIP", "SHIPPED", "DELIVERED")) {
            mockMvc.perform(put("/api/v1/vendors/vend_apex/orders/" + ordId + "/status")
                            .header("Authorization", "Bearer " + owner.accessToken())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"status\":\"" + nextStatus + "\"}"))
                    .andExpect(status().isOk());
        }

        // Wait briefly for CompletableFuture async subscriber to commit notification_outbox rows
        boolean foundLoyaltyAndReview = false;
        for (int i = 0; i < 15; i++) {
            MvcResult outboxRes = mockMvc.perform(get("/api/v1/notifications/outbox")
                            .header("Authorization", "Bearer " + owner.accessToken()))
                    .andExpect(status().isOk())
                    .andReturn();
            String body = outboxRes.getResponse().getContentAsString();
            if (body.contains("REVIEW_REQUEST") && body.contains("LOYALTY_POINTS_AWARD")) {
                foundLoyaltyAndReview = true;
                break;
            }
            Thread.sleep(100);
        }
        assertTrue(foundLoyaltyAndReview, "Async subscriber must persist REVIEW_REQUEST and LOYALTY_POINTS_AWARD to notification_outbox");

        // 5. Payment webhook enforces Stripe-Signature & Prometheus metrics expose disk/throughput
        mockMvc.perform(post("/api/v1/payments/webhook")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"type\":\"payment_intent.succeeded\"}"))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(get("/metrics"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("commerce_system_disk_usable_mb")))
                .andExpect(content().string(containsString("commerce_system_throughput_rps")));
    }

    @Autowired
    private com.commercecore.repository.InventoryLevelRepository inventoryLevelRepository;

    @Test
    void concurrentInventoryReservePreventsOversellingAndTransferRbacEnforced() throws Exception {
        AuthTokens owner = login("owner@apexelectronics.io", "Password123!");
        AuthTokens warehouseMgr = login("warehouse@apexelectronics.io", "Password123!");

        // 1. WAREHOUSE_MANAGER assigned to wh_apex_east cannot transfer into unassigned wh_apex_west -> 403
        mockMvc.perform(post("/api/v1/inventory/sku_apex_01a/transfer")
                        .header("Authorization", "Bearer " + warehouseMgr.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fromWarehouseId\":\"wh_apex_east\",\"toWarehouseId\":\"wh_apex_west\",\"quantity\":1,\"reason\":\"Unauthorized dest\"}"))
                .andExpect(status().isForbidden());

        // 2. Concurrent reserve probe against real Tomcat port (10 threads reserving 5 each against 18 qty)
        var initial = inventoryLevelRepository.findBySkuIdAndWarehouseId("sku_apex_04a", "wh_apex_east").orElseThrow();
        int initialAvail = initial.getQuantity() - initial.getReservedQuantity();
        int expectedSuccesses = initialAvail / 5;

        var http = java.net.http.HttpClient.newHttpClient();
        var executor = java.util.concurrent.Executors.newFixedThreadPool(10);
        var startGate = new java.util.concurrent.CountDownLatch(1);
        List<java.util.concurrent.Future<Integer>> futures = new java.util.ArrayList<>();

        for (int i = 0; i < 10; i++) {
            final int idx = i;
            futures.add(executor.submit(() -> {
                startGate.await(5, TimeUnit.SECONDS);
                var req = java.net.http.HttpRequest.newBuilder()
                        .uri(java.net.URI.create("http://localhost:" + port + "/api/v1/inventory/sku_apex_04a/reserve"))
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("Content-Type", "application/json")
                        .POST(java.net.http.HttpRequest.BodyPublishers.ofString(
                                "{\"warehouseId\":\"wh_apex_east\",\"quantity\":5,\"referenceId\":\"conc-" + idx + "\"}"))
                        .build();
                return http.send(req, java.net.http.HttpResponse.BodyHandlers.discarding()).statusCode();
            }));
        }

        startGate.countDown();
        int okCount = 0;
        int badReqCount = 0;
        for (var f : futures) {
            int code = f.get(15, TimeUnit.SECONDS);
            if (code == 200) okCount++;
            else if (code == 400) badReqCount++;
            else fail("Unexpected concurrent HTTP status: " + code);
        }
        executor.shutdown();

        var after = inventoryLevelRepository.findBySkuIdAndWarehouseId("sku_apex_04a", "wh_apex_east").orElseThrow();
        assertEquals(expectedSuccesses, okCount, "Exactly floor(available/5) concurrent reserves should succeed");
        assertEquals(10 - expectedSuccesses, badReqCount, "Excess concurrent reserves must fail with 400 INSUFFICIENT_STOCK");
        assertTrue(after.getReservedQuantity() <= after.getQuantity(), "Reserved quantity must never exceed physical stock");
        assertEquals(initial.getReservedQuantity() + (expectedSuccesses * 5), after.getReservedQuantity());
    }

    @Test
    void beanValidationDtosRejectInvalidPayloadsWithFieldDetails() throws Exception {
        // 1. Login DTO rejects invalid email
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"not-an-email\",\"password\":\"Password123!\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.error.details[0].field").value("email"));

        AuthTokens owner = login("owner@apexelectronics.io", "Password123!");
        AuthTokens customer = login("customer@shopper.io", "Password123!");

        // 2. Product DTO enforces non-negative price and price presence
        mockMvc.perform(post("/api/v1/vendors/vend_apex/products")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Bad Product\",\"sku\":\"BAD-01\",\"price\":-1.50}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.error.details").isArray());

        // 3. Order DTO enforces non-empty items and nested positive quantity
        mockMvc.perform(post("/api/v1/vendors/vend_apex/orders")
                        .header("Authorization", "Bearer " + customer.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"customerName\":\"Buyer\",\"customerEmail\":\"customer@shopper.io\",\"items\":[{\"skuId\":\"sku_apex_01a\",\"quantity\":0}]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.error.details[0].field").value("items[0].quantity"));

        // 4. Inventory reserve DTO enforces warehouseId & positive quantity
        mockMvc.perform(post("/api/v1/inventory/sku_apex_01a/reserve")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"warehouseId\":\"\",\"quantity\":0}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.error.details").isArray());

        // 5. Vendor & Category DTOs enforce required fields and email format
        mockMvc.perform(post("/api/v1/categories")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"\",\"slug\":\"\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.error.details").isArray());

        AuthTokens admin = login("admin@platform.io", "Password123!");
        mockMvc.perform(post("/api/v1/vendors")
                        .header("Authorization", "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Bad Vendor\",\"slug\":\"bad-vendor\",\"email\":\"invalid-email\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.error.details[0].field").value("email"));
    }

    @Test
    void profileDrivenMfaPolicyCookieSecureAndRefreshReuseVerified() throws Exception {
        boolean origCookieSecure = appProperties.isCookieSecure();
        String origMfaRoles = appProperties.getMfaEnforcedRoles();
        try {
            // 1. cookieSecure=true emits Secure HttpOnly cookies
            appProperties.setCookieSecure(true);
            MvcResult loginRes = mockMvc.perform(post("/api/v1/auth/login")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"email\":\"customer@shopper.io\",\"password\":\"Password123!\"}"))
                    .andExpect(status().isOk())
                    .andReturn();
            List<String> setCookies = loginRes.getResponse().getHeaders(org.springframework.http.HttpHeaders.SET_COOKIE);
            assertTrue(setCookies.stream().anyMatch(c -> c.contains("refreshToken=") && c.contains("HttpOnly") && c.contains("Secure")));

            // 2. Refresh token reuse detection revokes entire token family
            String rt0 = objectMapper.readTree(loginRes.getResponse().getContentAsString()).get("refreshToken").asText();
            MvcResult rotated = mockMvc.perform(post("/api/v1/auth/refresh")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"refreshToken\":\"" + rt0 + "\"}"))
                    .andExpect(status().isOk())
                    .andReturn();
            String rt1 = objectMapper.readTree(rotated.getResponse().getContentAsString()).get("refreshToken").asText();
            mockMvc.perform(post("/api/v1/auth/refresh")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"refreshToken\":\"" + rt0 + "\"}"))
                    .andExpect(status().isUnauthorized());
            mockMvc.perform(post("/api/v1/auth/refresh")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"refreshToken\":\"" + rt1 + "\"}"))
                    .andExpect(status().isUnauthorized());

            // 3. mfaEnforcedRoles blocks non-MFA ADMIN & VENDOR_OWNER logins cleanly while allowing CUSTOMER
            appProperties.setMfaEnforcedRoles("ADMIN,VENDOR_OWNER");
            mockMvc.perform(post("/api/v1/auth/login")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"email\":\"admin@platform.io\",\"password\":\"Password123!\"}"))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.error.code").value("MFA_ENROLLMENT_REQUIRED"));
            mockMvc.perform(post("/api/v1/auth/login")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"email\":\"owner@apexelectronics.io\",\"password\":\"Password123!\"}"))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.error.code").value("MFA_ENROLLMENT_REQUIRED"));
            mockMvc.perform(post("/api/v1/auth/login")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"email\":\"customer@shopper.io\",\"password\":\"Password123!\"}"))
                    .andExpect(status().isOk());

            // 4. Enrolled MFA VENDOR_OWNER must supply valid TOTP code under enforced profile policy
            appProperties.setMfaEnforcedRoles("");
            AuthTokens nordicTokens = login("owner@nordichome.io", "Password123!");
            MvcResult mfaSetup = mockMvc.perform(post("/api/v1/auth/mfa/enable")
                            .header("Authorization", "Bearer " + nordicTokens.accessToken()))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.mfaEnabled").value(true))
                    .andReturn();
            String secret = objectMapper.readTree(mfaSetup.getResponse().getContentAsString()).get("secret").asText();

            appProperties.setMfaEnforcedRoles("ADMIN,VENDOR_OWNER");
            mockMvc.perform(post("/api/v1/auth/login")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"email\":\"owner@nordichome.io\",\"password\":\"Password123!\"}"))
                    .andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.error.code").value("MFA_REQUIRED"));
            mockMvc.perform(post("/api/v1/auth/login")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"email\":\"owner@nordichome.io\",\"password\":\"Password123!\",\"mfaCode\":\"000000\"}"))
                    .andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.error.code").value("MFA_INVALID"));
            String validCode = com.commercecore.security.MfaTotpHelper.currentCode(secret);
            mockMvc.perform(post("/api/v1/auth/login")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"email\":\"owner@nordichome.io\",\"password\":\"Password123!\",\"mfaCode\":\"" + validCode + "\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.accessToken").isNotEmpty());
        } finally {
            appProperties.setCookieSecure(origCookieSecure);
            appProperties.setMfaEnforcedRoles(origMfaRoles);
            userRepository.findByEmailIgnoreCase("owner@nordichome.io").ifPresent(u -> {
                u.setMfaEnabled(false);
                u.setMfaSecret(null);
                userRepository.save(u);
            });
        }
    }

    @Test
    void strictOrderStateMachineTransitionsAndFulfillmentRestockVerified() throws Exception {
        AuthTokens owner = login("owner@apexelectronics.io", "Password123!");
        AuthTokens customer = login("customer@shopper.io", "Password123!");

        var beforeLevel = inventoryLevelRepository.findBySkuIdAndWarehouseId("sku_apex_02a", "wh_apex_east").orElseThrow();
        int startingQty = beforeLevel.getQuantity();

        // 1. Create order -> PENDING (reserves 2 units)
        MvcResult ordRes = mockMvc.perform(post("/api/v1/vendors/vend_apex/orders")
                        .header("Authorization", "Bearer " + customer.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"customerName\":\"FSM Tester\",\"customerEmail\":\"customer@shopper.io\",\"items\":[{\"skuId\":\"sku_apex_02a\",\"warehouseId\":\"wh_apex_east\",\"quantity\":2}]}"))
                .andExpect(status().isCreated())
                .andReturn();
        String ordId = objectMapper.readTree(ordRes.getResponse().getContentAsString()).get("id").asText();

        // 2. Reject unknown status string & skipped transition PENDING -> PROCESSING
        mockMvc.perform(put("/api/v1/vendors/vend_apex/orders/" + ordId + "/status")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"NOT_A_REAL_STATE\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));

        mockMvc.perform(put("/api/v1/vendors/vend_apex/orders/" + ordId + "/status")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"PROCESSING\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("INVALID_STATUS_TRANSITION"));

        // 3. PENDING -> FAILED (releases hold) -> CONFIRMED (re-reserves hold) -> PROCESSING -> READY_TO_SHIP -> CANCELLED (restocks + refunds!)
        mockMvc.perform(put("/api/v1/vendors/vend_apex/orders/" + ordId + "/status")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"FAILED\"}"))
                .andExpect(status().isOk());
        mockMvc.perform(put("/api/v1/vendors/vend_apex/orders/" + ordId + "/status")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"CONFIRMED\"}"))
                .andExpect(status().isOk());
        mockMvc.perform(put("/api/v1/vendors/vend_apex/orders/" + ordId + "/status")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"PROCESSING\"}"))
                .andExpect(status().isOk());
        mockMvc.perform(put("/api/v1/vendors/vend_apex/orders/" + ordId + "/status")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"READY_TO_SHIP\"}"))
                .andExpect(status().isOk());
        mockMvc.perform(put("/api/v1/vendors/vend_apex/orders/" + ordId + "/status")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"CANCELLED\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.paymentStatus").value("REFUNDED"));

        var afterCancelLevel = inventoryLevelRepository.findBySkuIdAndWarehouseId("sku_apex_02a", "wh_apex_east").orElseThrow();
        assertEquals(startingQty, afterCancelLevel.getQuantity(), "READY_TO_SHIP -> CANCELLED must restock fulfilled quantity");

        // 4. Terminal CANCELLED cannot transition to PENDING or CONFIRMED
        mockMvc.perform(put("/api/v1/vendors/vend_apex/orders/" + ordId + "/status")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"CONFIRMED\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("INVALID_STATUS_TRANSITION"));
    }

    @Autowired
    private com.commercecore.repository.ShipmentRepository shipmentRepository;

    @Autowired
    private com.commercecore.infrastructure.CacheService cacheService;

    @Test
    void cacheInvalidationBatchSizingAndEntityIndexesVerified() throws Exception {
        AuthTokens owner = login("owner@apexelectronics.io", "Password123!");

        // 1. Verify @BatchSize on EAGER collections & schema @Index annotations
        var itemsField = Order.class.getDeclaredField("items");
        var shipmentsField = Order.class.getDeclaredField("shipments");
        var catsField = Product.class.getDeclaredField("categories");
        assertEquals(50, itemsField.getAnnotation(org.hibernate.annotations.BatchSize.class).size());
        assertEquals(50, shipmentsField.getAnnotation(org.hibernate.annotations.BatchSize.class).size());
        assertEquals(50, catsField.getAnnotation(org.hibernate.annotations.BatchSize.class).size());
        assertTrue(Product.class.getAnnotation(jakarta.persistence.Table.class).indexes().length >= 4);
        assertTrue(Order.class.getAnnotation(jakarta.persistence.Table.class).indexes().length >= 4);
        assertTrue(com.commercecore.domain.InventoryLevel.class.getAnnotation(jakarta.persistence.Table.class).indexes().length >= 4);

        List<String> idxNames = jdbcTemplate.queryForList(
                "SELECT LOWER(INDEX_NAME) FROM INFORMATION_SCHEMA.INDEXES WHERE LOWER(TABLE_SCHEMA) = 'public'",
                String.class);
        assertTrue(idxNames.contains("idx_orders_customer_id"), "orders.customer_id index must exist");
        assertTrue(idxNames.contains("idx_shipments_tenant"), "shipments.tenant_id index must exist");

        // 2. Vendor-scoped shipment query avoids full-table findAll() scan
        var apexShipments = shipmentRepository.findByOrderVendorId("vend_apex");
        assertFalse(apexShipments.isEmpty());
        assertTrue(apexShipments.stream().allMatch(s -> "tenant_apex".equals(s.getTenantId())));

        // 3. Prime products & analytics caches, mutate via SKU price + stock adjust, and confirm immediate invalidation
        mockMvc.perform(get("/api/v1/vendors/vend_apex/products?limit=20")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/analytics/dashboard/sales?vendorId=vend_apex")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk());
        cacheService.getOrCompute("analytics:probe", 60_000L, () -> "stale");

        mockMvc.perform(put("/api/v1/vendors/vend_apex/skus/sku_apex_01a/price")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"price\": 295.00, \"reason\": \"Invalidate analytics cache\"}"))
                .andExpect(status().isOk());
        assertEquals("fresh", cacheService.getOrCompute("analytics:probe", 60_000L, () -> "fresh"),
                "Product/SKU updates must invalidate analytics: cache prefix");

        MvcResult healthBeforeRes = mockMvc.perform(get("/api/v1/analytics/inventory/health?vendorId=vend_apex")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andReturn();
        int unitsBefore = objectMapper.readTree(healthBeforeRes.getResponse().getContentAsString()).get("totalUnits").asInt();

        mockMvc.perform(post("/api/v1/inventory/sku_apex_01a/adjust")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"warehouseId\":\"wh_apex_east\",\"delta\":7,\"reason\":\"Cache invalidation probe\"}"))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/v1/analytics/inventory/health?vendorId=vend_apex")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalUnits").value(unitsBefore + 7));
    }

    @Test
    void vendorManagementProductEdgeCasesAndWebhookReconciliationVerified() throws Exception {
        AuthTokens admin = login("admin@platform.io", "Password123!");
        AuthTokens owner = login("owner@apexelectronics.io", "Password123!");
        AuthTokens customer = login("customer@shopper.io", "Password123!");

        // 1. Admin creates vendor, checks GET vendor & duplicate slug 409
        MvcResult vendRes = mockMvc.perform(post("/api/v1/vendors")
                        .header("Authorization", "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Solstice Audio\",\"slug\":\"solstice-audio\",\"email\":\"ops@solstice.io\",\"settings\":{\"tier\":\"pro\"}}"))
                .andExpect(status().isCreated())
                .andReturn();
        String newVendId = objectMapper.readTree(vendRes.getResponse().getContentAsString()).get("id").asText();
        mockMvc.perform(get("/api/v1/vendors/" + newVendId)
                        .header("Authorization", "Bearer " + admin.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.slug").value("solstice-audio"));
        mockMvc.perform(post("/api/v1/vendors")
                        .header("Authorization", "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Dup\",\"slug\":\"solstice-audio\",\"email\":\"dup@solstice.io\"}"))
                .andExpect(status().isConflict());

        // 2. Category hierarchy, duplicate slug, and warehouse duplicate code
        mockMvc.perform(get("/api/v1/categories")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tree").isArray());
        mockMvc.perform(post("/api/v1/categories")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Studio Cables\",\"slug\":\"studio-cables\",\"parentId\":\"cat_elec\",\"description\":\"XLR & USB\"}"))
                .andExpect(status().isCreated());
        mockMvc.perform(post("/api/v1/categories")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Dup Cat\",\"slug\":\"studio-cables\"}"))
                .andExpect(status().isConflict());
        mockMvc.perform(post("/api/v1/vendors/vend_apex/warehouses")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Dup Wh\",\"code\":\"EWR-01\"}"))
                .andExpect(status().isConflict());

        // 3. Auth /me update, audit logs, metrics summary, ETL trigger & CSV export
        mockMvc.perform(put("/api/v1/auth/me")
                        .header("Authorization", "Bearer " + customer.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Jordan Updated\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.name").value("Jordan Updated"));
        mockMvc.perform(get("/api/v1/audit-logs?vendorId=vend_apex&limit=10")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").isArray());
        mockMvc.perform(get("/api/v1/metrics/summary")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalRequests").isNumber());
        mockMvc.perform(post("/api/v1/analytics/etl/run")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/vendors/vend_apex/products/export")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("id,name,sku,basePrice,status")));

        // 4. SKU duplicate, price history, and invalid product status transition
        mockMvc.perform(post("/api/v1/vendors/vend_apex/products/prod_apex_01/skus")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"skuCode\":\"APX-AUD-100-BLK\",\"price\":199.00}"))
                .andExpect(status().isConflict());
        mockMvc.perform(get("/api/v1/vendors/vend_apex/skus/sku_apex_01a/price-history")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").isArray());
        mockMvc.perform(put("/api/v1/vendors/vend_apex/products/prod_apex_01")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"DRAFT\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("INVALID_STATUS_TRANSITION"));

        // 5. Additional REST edge cases: order analytics, single order, inventory filters/reverse transfer, logout, delete product, malformed cursor
        mockMvc.perform(get("/api/v1/vendors/vend_apex/orders/analytics")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalOrders").isNumber());
        mockMvc.perform(get("/api/v1/vendors/vend_apex/orders/ord_seed_1")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value("ord_seed_1"));
        mockMvc.perform(get("/api/v1/inventory?vendorId=vend_apex&state=IN_STOCK")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").isArray());
        mockMvc.perform(get("/api/v1/inventory?vendorId=vend_apex&state=BAD_STATE")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get("/api/v1/inventory/movements/sku_apex_01a?warehouseId=wh_apex_east&type=INBOUND&limit=10")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").isArray());
        mockMvc.perform(post("/api/v1/inventory/sku_apex_01a/transfer")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fromWarehouseId\":\"wh_apex_west\",\"toWarehouseId\":\"wh_apex_east\",\"quantity\":1,\"reason\":\"Reverse lock order\"}"))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/v1/inventory/sku_apex_01a/transfer")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fromWarehouseId\":\"wh_apex_east\",\"toWarehouseId\":\"wh_apex_east\",\"quantity\":1}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get("/api/v1/vendors/vend_apex/products?cursor=not-base64!!!")
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post("/api/v1/auth/logout")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"refreshToken\":\"" + customer.refreshToken() + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true));
        mockMvc.perform(post("/api/v1/vendors/vend_apex/products")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"To Delete\",\"sku\":\"APX-DEL-999\",\"price\":12.00,\"status\":\"DRAFT\"}"))
                .andExpect(status().isCreated())
                .andDo(res -> {
                    String delId = objectMapper.readTree(res.getResponse().getContentAsString()).get("id").asText();
                    mockMvc.perform(delete("/api/v1/vendors/vend_apex/products/" + delId)
                                    .header("Authorization", "Bearer " + owner.accessToken()))
                            .andExpect(status().isOk())
                            .andExpect(jsonPath("$.deleted").value(true));
                    mockMvc.perform(get("/api/v1/vendors/vend_apex/products/" + delId)
                                    .header("Authorization", "Bearer " + owner.accessToken()))
                            .andExpect(status().isNotFound());
                });
    }
}
