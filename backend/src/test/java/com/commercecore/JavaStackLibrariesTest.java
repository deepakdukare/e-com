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

        PaymentGatewayService gateway = new PaymentGatewayService("sk_test_live_123", "", httpClient, new ObjectMapper());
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

        PaymentGatewayService sandbox = new PaymentGatewayService("", "", httpClient, new ObjectMapper());
        assertEquals("pci-delegated-sandbox", sandbox.getGatewayMode());
        assertEquals("SETTLED", sandbox.capture("ORD-SANDBOX", null, new java.math.BigDecimal("10.00")).get("status"));
    }
}
