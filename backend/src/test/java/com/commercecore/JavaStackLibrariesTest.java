package com.commercecore;

import com.commercecore.config.AmqpMessagingConfig;
import com.commercecore.config.AppProperties;
import com.commercecore.domain.NotificationOutbox;
import com.commercecore.events.DomainEventBus;
import com.commercecore.events.OrderEventAsyncSubscriber;
import com.commercecore.infrastructure.CacheService;
import com.commercecore.infrastructure.ObjectStorageService;
import com.commercecore.infrastructure.RedisCacheClient;
import com.commercecore.repository.AuditLogRepository;
import com.commercecore.repository.NotificationOutboxRepository;
import com.commercecore.security.SecurityStartupValidator;
import com.commercecore.service.PaymentGatewayService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentCaptor;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.redis.connection.RedisConnection;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectResponse;

import java.nio.file.Path;
import java.time.Duration;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * Unit tests verifying integration with official Java libraries:
 * Spring Data Redis ({@link StringRedisTemplate}), Spring AMQP ({@link RabbitTemplate}),
 * and AWS SDK for Java v2 ({@link S3Client}).
 */
class JavaStackLibrariesTest {

    @SuppressWarnings("unchecked")
    @Test
    void springDataRedisCacheAndRateLimitDelegationWorks() {
        AppProperties props = new AppProperties();
        props.setRedisHost("redis.internal");
        props.setRedisPort(6379);

        StringRedisTemplate template = mock(StringRedisTemplate.class);
        ValueOperations<String, String> valueOps = mock(ValueOperations.class);
        when(template.opsForValue()).thenReturn(valueOps);
        when(template.execute(any(RedisCallback.class))).thenAnswer(inv -> {
            RedisConnection conn = mock(RedisConnection.class);
            when(conn.ping()).thenReturn("PONG");
            return ((RedisCallback<?>) inv.getArgument(0)).doInRedis(conn);
        });
        when(valueOps.get("cc:vendors:all")).thenReturn(null);
        when(valueOps.increment("cc:rl:user:u1:100")).thenReturn(1L);

        ObjectProvider<StringRedisTemplate> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(template);

        RedisCacheClient redisClient = new RedisCacheClient(props, provider);
        redisClient.probe();
        assertTrue(redisClient.isActive());

        CacheService cacheService = new CacheService(redisClient, new ObjectMapper());
        assertEquals("spring-data-redis-7", cacheService.getMode());

        AtomicInteger calls = new AtomicInteger();
        Map<String, Object> computed = cacheService.getOrCompute("vendors:all", 60_000L, () -> {
            calls.incrementAndGet();
            return Map.of("count", 2);
        });
        assertEquals(2, computed.get("count"));
        assertEquals(1, calls.get());
        verify(valueOps).set(eq("cc:vendors:all"), contains("\"count\":2"), eq(Duration.ofSeconds(60)));

        Optional<Integer> hitCount = redisClient.incrementWindow("cc:rl:user:u1:100", 60);
        assertEquals(Optional.of(1), hitCount);
        verify(template).expire("cc:rl:user:u1:100", Duration.ofSeconds(60));
    }

    @SuppressWarnings("unchecked")
    @Test
    void springAmqpPublishesAndConsumesOrderEvents() {
        AppProperties props = new AppProperties();
        props.setAmqpEnabled(true);

        AuditLogRepository auditRepo = mock(AuditLogRepository.class);
        NotificationOutboxRepository outboxRepo = mock(NotificationOutboxRepository.class);
        RabbitTemplate rabbitTemplate = mock(RabbitTemplate.class);
        ObjectProvider<RabbitTemplate> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(rabbitTemplate);

        DomainEventBus bus = new DomainEventBus(auditRepo, new ObjectMapper(), provider, props);
        assertEquals("spring-amqp-rabbitmq", bus.getBrokerMode());

        DomainEventBus.DomainEvent emitted = bus.publishSimple(
                "order.delivered",
                "vend_apex",
                "vend_apex",
                Map.of("orderNumber", "ORD-AMQP-1", "customerId", "usr_cust", "loyaltyPointsAwarded", 25)
        );
        verify(rabbitTemplate).convertAndSend(AmqpMessagingConfig.EVENTS_EXCHANGE, "order.delivered", emitted);

        OrderEventAsyncSubscriber subscriber = new OrderEventAsyncSubscriber(bus, outboxRepo, new ObjectMapper(), props);
        subscriber.registerSubscribers();
        subscriber.onAmqpOrderEvent(emitted);
        verify(outboxRepo, times(2)).save(any(NotificationOutbox.class));
    }

    @Test
    void awsSdkS3UploadsTenantObjectAndSetsBucketKey(@TempDir Path tempDir) {
        S3Client s3Client = mock(S3Client.class);
        when(s3Client.putObject(any(PutObjectRequest.class), any(RequestBody.class)))
                .thenReturn(PutObjectResponse.builder().eTag("etag-123").build());

        ObjectStorageService storage = new ObjectStorageService(tempDir.toString(), "commercecore-prod-artifacts", s3Client);
        assertEquals("aws-sdk-s3:commercecore-prod-artifacts", storage.getBackendMode());

        String uri = storage.putTextObject("vend_apex", "labels/ORD-1.txt", "SHIP-LABEL-DATA");
        assertEquals("s3://commercecore-prod-artifacts/vend_apex/labels/ORD-1.txt", uri);

        ArgumentCaptor<PutObjectRequest> reqCaptor = ArgumentCaptor.forClass(PutObjectRequest.class);
        verify(s3Client).putObject(reqCaptor.capture(), any(RequestBody.class));
        assertEquals("commercecore-prod-artifacts", reqCaptor.getValue().bucket());
        assertEquals("vend_apex/labels/ORD-1.txt", reqCaptor.getValue().key());
    }

    @Test
    void prodProfileValidationFailsFastOnMissingDefaultOrWildcardConfig() {
        AppProperties base = new AppProperties();
        base.setJwtSecret("prod-strong-jwt-access-secret-999999999999999");
        base.setJwtPreviousSecret("prod-strong-jwt-prev-secret-88888888888888888");
        base.setAesKey("prod-strong-aes-256-encryption-key-77777777");
        base.setCorsOrigins("https://shop.commercecore.io");
        base.setSeedDemoData(false);
        assertDoesNotThrow(() -> SecurityStartupValidator.validateRuntimeSecurity(base, true));

        AppProperties shortSecret = new AppProperties();
        shortSecret.setJwtSecret("too-short");
        shortSecret.setJwtPreviousSecret(base.getJwtPreviousSecret());
        shortSecret.setAesKey(base.getAesKey());
        shortSecret.setCorsOrigins(base.getCorsOrigins());
        assertThrows(IllegalStateException.class, () -> SecurityStartupValidator.validateRuntimeSecurity(shortSecret, true));

        AppProperties defaultSecret = new AppProperties();
        defaultSecret.setJwtSecret("commerce-core-dev-jwt-secret-key-2026-minimum-32-chars");
        defaultSecret.setJwtPreviousSecret(base.getJwtPreviousSecret());
        defaultSecret.setAesKey(base.getAesKey());
        defaultSecret.setCorsOrigins(base.getCorsOrigins());
        assertThrows(IllegalStateException.class, () -> SecurityStartupValidator.validateRuntimeSecurity(defaultSecret, true));

        AppProperties wildcardCors = new AppProperties();
        wildcardCors.setJwtSecret(base.getJwtSecret());
        wildcardCors.setJwtPreviousSecret(base.getJwtPreviousSecret());
        wildcardCors.setAesKey(base.getAesKey());
        wildcardCors.setCorsOrigins("*");
        assertThrows(IllegalStateException.class, () -> SecurityStartupValidator.validateRuntimeSecurity(wildcardCors, true));

        AppProperties seededProd = new AppProperties();
        seededProd.setJwtSecret(base.getJwtSecret());
        seededProd.setJwtPreviousSecret(base.getJwtPreviousSecret());
        seededProd.setAesKey(base.getAesKey());
        seededProd.setCorsOrigins(base.getCorsOrigins());
        seededProd.setSeedDemoData(true);
        assertThrows(IllegalStateException.class, () -> SecurityStartupValidator.validateRuntimeSecurity(seededProd, true));
    }

    @SuppressWarnings("unchecked")
    @Test
    void stripePaymentGatewayCallsAuthorizeCaptureAndRefundEndpointsWithHttpClient() throws Exception {
        java.net.http.HttpClient httpClient = mock(java.net.http.HttpClient.class);
        java.net.http.HttpResponse<String> authResp = mock(java.net.http.HttpResponse.class);
        java.net.http.HttpResponse<String> capResp = mock(java.net.http.HttpResponse.class);
        java.net.http.HttpResponse<String> refResp = mock(java.net.http.HttpResponse.class);

        when(authResp.statusCode()).thenReturn(200);
        when(authResp.body()).thenReturn("{\"id\":\"pi_live_9001\"}");
        when(capResp.statusCode()).thenReturn(200);
        when(capResp.body()).thenReturn("{\"id\":\"pi_live_9001\",\"status\":\"succeeded\"}");
        when(refResp.statusCode()).thenReturn(200);
        when(refResp.body()).thenReturn("{\"id\":\"re_live_8001\"}");
        when(httpClient.send(any(java.net.http.HttpRequest.class), any(java.net.http.HttpResponse.BodyHandler.class)))
                .thenReturn(authResp, capResp, refResp);

        PaymentGatewayService gateway = new PaymentGatewayService(
                "sk_test_live_123", "", "https://api.stripe.com", httpClient, new ObjectMapper());
        assertEquals("stripe-live-api", gateway.getGatewayMode());

        Map<String, Object> auth = gateway.authorize("ORD-PAY-1", new java.math.BigDecimal("42.50"), "tok_visa");
        assertEquals("pi_live_9001", auth.get("transactionId"));
        assertEquals("Stripe-PaymentIntents", auth.get("gateway"));

        Map<String, Object> cap = gateway.capture("ORD-PAY-1", "pi_live_9001", new java.math.BigDecimal("42.50"));
        assertEquals("SETTLED", cap.get("status"));
        assertEquals("Stripe-PaymentIntents", cap.get("gateway"));

        Map<String, Object> ref = gateway.refund("ORD-PAY-1", "pi_live_9001", new java.math.BigDecimal("42.50"));
        assertEquals("REFUNDED", ref.get("status"));
        assertEquals("re_live_8001", ref.get("refundId"));

        ArgumentCaptor<java.net.http.HttpRequest> reqs = ArgumentCaptor.forClass(java.net.http.HttpRequest.class);
        verify(httpClient, times(3)).send(reqs.capture(), any());
        assertEquals("https://api.stripe.com/v1/payment_intents", reqs.getAllValues().get(0).uri().toString());
        assertEquals("https://api.stripe.com/v1/payment_intents/pi_live_9001/capture", reqs.getAllValues().get(1).uri().toString());
        assertEquals("https://api.stripe.com/v1/refunds", reqs.getAllValues().get(2).uri().toString());

        PaymentGatewayService sandbox = new PaymentGatewayService("", "", "https://api.stripe.com", httpClient, new ObjectMapper());
        assertEquals("pci-delegated-sandbox", sandbox.getGatewayMode());
        assertEquals("SETTLED", sandbox.capture("ORD-SANDBOX", null, new java.math.BigDecimal("10.00")).get("status"));
    }

    @SuppressWarnings("unchecked")
    @Test
    void rlsDataSourceProxyAndRedisPrefixDeleteCovered() throws Exception {
        // 1. Verify RlsDataSourceConfig Postgres proxy binds tenant & resets on close()
        javax.sql.DataSource rawDs = mock(javax.sql.DataSource.class);
        java.sql.Connection pgConn = mock(java.sql.Connection.class);
        java.sql.DatabaseMetaData meta = mock(java.sql.DatabaseMetaData.class);
        java.sql.PreparedStatement ps = mock(java.sql.PreparedStatement.class);
        when(rawDs.getConnection()).thenReturn(pgConn);
        when(pgConn.getMetaData()).thenReturn(meta);
        when(meta.getDatabaseProductName()).thenReturn("PostgreSQL");
        when(pgConn.prepareStatement(any())).thenReturn(ps);

        com.commercecore.config.RlsDataSourceConfig rlsConfig = new com.commercecore.config.RlsDataSourceConfig();
        rlsConfig.setEnvironment(new org.springframework.mock.env.MockEnvironment());
        javax.sql.DataSource wrapped = (javax.sql.DataSource) rlsConfig.postProcessAfterInitialization(rawDs, "dataSource");

        com.commercecore.security.TenantContext.setTenantId("tenant_apex");
        try {
            java.sql.Connection c = wrapped.getConnection();
            c.close();
        } finally {
            com.commercecore.security.TenantContext.clear();
        }
        verify(ps).setString(1, "tenant_apex");
        verify(ps).setString(1, "");
        verify(ps, atLeast(2)).execute();

        // 1b. Exercise PaymentWebhookController reconciliation paths cleanly
        com.commercecore.repository.OrderRepository mockOrderRepo = mock(com.commercecore.repository.OrderRepository.class);
        com.commercecore.domain.Order mockOrder = new com.commercecore.domain.Order();
        mockOrder.setId("ord_wh_1");
        mockOrder.setOrderNumber("ORD-WH-1");
        mockOrder.setTenantId("tenant_apex");
        mockOrder.setVendorId("vend_apex");
        when(mockOrderRepo.findByOrderNumber("ORD-WH-1")).thenReturn(Optional.of(mockOrder));
        com.commercecore.service.PaymentGateway mockPg = mock(com.commercecore.service.PaymentGateway.class);
        when(mockPg.verifyWebhookSignature(any(), eq("valid-sig"))).thenReturn(true);
        DomainEventBus webhookBus = new DomainEventBus(mock(AuditLogRepository.class), new ObjectMapper());
        com.commercecore.controller.PaymentWebhookController whCtrl = new com.commercecore.controller.PaymentWebhookController(
                mockPg, mockOrderRepo, webhookBus, new ObjectMapper());
        org.springframework.mock.web.MockHttpServletRequest httpReq = new org.springframework.mock.web.MockHttpServletRequest();
        httpReq.setAttribute("requestId", "req-wh-1");
        assertEquals(true, whCtrl.handleStripeWebhook("valid-sig",
                "{\"type\":\"payment_intent.succeeded\",\"data\":{\"object\":{\"metadata\":{\"orderNumber\":\"ORD-WH-1\"}}}}", httpReq).get("received"));
        assertEquals("SETTLED", mockOrder.getPaymentStatus());
        whCtrl.handleStripeWebhook("valid-sig",
                "{\"type\":\"payment_intent.payment_failed\",\"data\":{\"object\":{\"metadata\":{\"orderNumber\":\"ORD-WH-1\"}}}}", httpReq);
        assertEquals("FAILED", mockOrder.getPaymentStatus());
        whCtrl.handleStripeWebhook("valid-sig",
                "{\"type\":\"charge.refunded\",\"data\":{\"object\":{\"metadata\":{\"orderNumber\":\"ORD-WH-1\"}}}}", httpReq);
        assertEquals("REFUNDED", mockOrder.getPaymentStatus());
        whCtrl.handleStripeWebhook("valid-sig",
                "{\"type\":\"unknown.evt\",\"data\":{\"object\":{\"metadata\":{\"orderNumber\":\"ORD-WH-1\"}}}}", httpReq);
        assertThrows(com.commercecore.exception.ApiException.class,
                () -> whCtrl.handleStripeWebhook("valid-sig", "{bad-json", httpReq));

        // 2. Verify RedisCacheClient prefix scan deletion, cached hit read, and unreachable fallback
        AppProperties props = new AppProperties();
        props.setRedisHost("redis.internal");
        StringRedisTemplate template = mock(StringRedisTemplate.class);
        ValueOperations<String, String> ops = mock(ValueOperations.class);
        when(template.opsForValue()).thenReturn(ops);
        when(template.execute(any(RedisCallback.class))).thenAnswer(inv -> {
            RedisConnection conn = mock(RedisConnection.class);
            when(conn.ping()).thenReturn("PONG");
            return ((RedisCallback<?>) inv.getArgument(0)).doInRedis(conn);
        });
        when(ops.get("cc:hit")).thenReturn("{\"ok\":true}");
        org.springframework.data.redis.core.Cursor<String> cursor = mock(org.springframework.data.redis.core.Cursor.class);
        doAnswer(inv -> {
            ((java.util.function.Consumer<String>) inv.getArgument(0)).accept("cc:products:1");
            return null;
        }).when(cursor).forEachRemaining(any());
        when(template.scan(any(org.springframework.data.redis.core.ScanOptions.class))).thenReturn(cursor);

        ObjectProvider<StringRedisTemplate> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(template);
        RedisCacheClient redisClient = new RedisCacheClient(props, provider);
        redisClient.probe();
        assertEquals(Optional.of("{\"ok\":true}"), redisClient.get("cc:hit"));
        redisClient.deleteByPrefix("cc:products:");
        verify(template).delete(java.util.List.of("cc:products:1"));

        // 3. Unreachable Redis falls back safely without throwing
        when(template.execute(any(RedisCallback.class))).thenThrow(new RuntimeException("Connection refused"));
        redisClient.probe();
        assertFalse(redisClient.isActive());

        // 4. ObjectStorageService neutralizes traversal sequences safely within tenant namespace
        ObjectStorageService localStorage = new ObjectStorageService("./data/test-storage", "", null);
        assertEquals("local-tenant-bucket", localStorage.getBackendMode());
        assertEquals("file://vend_apex/_/_/escape.txt", localStorage.putTextObject("vend_apex", "/../../escape.txt", "bad"));
    }
}
