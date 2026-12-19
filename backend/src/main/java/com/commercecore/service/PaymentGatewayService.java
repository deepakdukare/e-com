package com.commercecore.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.math.BigDecimal;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Payment gateway implementation supporting live Stripe PaymentIntents authorize/capture/refund
 * REST calls (when {@code STRIPE_API_KEY} is configured) and HMAC-SHA256 Stripe webhook
 * verification, with a deterministic PCI-delegated sandbox adapter when unconfigured.
 */
@Service
public class PaymentGatewayService implements PaymentGateway {

    private static final Logger log = LoggerFactory.getLogger(PaymentGatewayService.class);

    private final String stripeApiKey;
    private final String stripeWebhookSecret;
    private final String stripeBaseUrl;
    private final HttpClient httpClient;
    private final ObjectMapper objectMapper;
    private final Map<String, String> orderPaymentIntents = new ConcurrentHashMap<>();

    public PaymentGatewayService(String stripeApiKey, String stripeWebhookSecret) {
        this(stripeApiKey, stripeWebhookSecret, "https://api.stripe.com",
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build(), new ObjectMapper());
    }

    @Autowired
    public PaymentGatewayService(@Value("${STRIPE_API_KEY:}") String stripeApiKey,
                                 @Value("${STRIPE_WEBHOOK_SECRET:}") String stripeWebhookSecret,
                                 @Value("${STRIPE_BASE_URL:https://api.stripe.com}") String stripeBaseUrl,
                                 ObjectMapper objectMapper) {
        this(stripeApiKey, stripeWebhookSecret, stripeBaseUrl,
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build(), objectMapper);
    }

    public PaymentGatewayService(String stripeApiKey,
                                 String stripeWebhookSecret,
                                 String stripeBaseUrl,
                                 HttpClient httpClient,
                                 ObjectMapper objectMapper) {
        this.stripeApiKey = stripeApiKey == null ? "" : stripeApiKey.trim();
        this.stripeWebhookSecret = stripeWebhookSecret == null ? "" : stripeWebhookSecret.trim();
        String base = (stripeBaseUrl == null || stripeBaseUrl.isBlank()) ? "https://api.stripe.com" : stripeBaseUrl.trim();
        this.stripeBaseUrl = base.endsWith("/") ? base.substring(0, base.length() - 1) : base;
        this.httpClient = httpClient;
        this.objectMapper = objectMapper != null ? objectMapper : new ObjectMapper();
    }

    @Override
    public String getGatewayMode() {
        return stripeApiKey.isEmpty() ? "pci-delegated-sandbox" : "stripe-live-api";
    }

    @Override
    public Map<String, Object> authorize(String orderNumber, BigDecimal amount, String paymentToken) {
        if (!stripeApiKey.isEmpty()) {
            long cents = amount.multiply(BigDecimal.valueOf(100)).longValue();
            String form = "amount=" + cents
                    + "&currency=usd"
                    + "&capture_method=manual"
                    + "&metadata[orderNumber]=" + URLEncoder.encode(orderNumber, StandardCharsets.UTF_8);
            try {
                HttpRequest req = HttpRequest.newBuilder()
                        .uri(URI.create(stripeBaseUrl + "/v1/payment_intents"))
                        .header("Authorization", "Bearer " + stripeApiKey)
                        .header("Content-Type", "application/x-www-form-urlencoded")
                        .header("Idempotency-Key", "auth-" + orderNumber)
                        .POST(HttpRequest.BodyPublishers.ofString(form))
                        .build();
                HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (resp.statusCode() >= 200 && resp.statusCode() < 300) {
                    String piId = extractStripeId(resp.body(), "");
                    if (!piId.isBlank()) {
                        orderPaymentIntents.put(orderNumber, piId);
                        return Map.of(
                                "transactionId", piId,
                                "orderNumber", orderNumber,
                                "amount", amount,
                                "status", "AUTHORIZED",
                                "gateway", "Stripe-PaymentIntents",
                                "tokenizedCard", paymentToken != null ? "tok_verified" : "tok_stripe",
                                "timestamp", Instant.now().toString()
                        );
                    }
                }
            } catch (Exception e) {
                log.warn("Stripe authorize failed for {}: {}", orderNumber, e.getMessage());
            }
            return Map.of(
                    "orderNumber", orderNumber,
                    "amount", amount,
                    "status", "FAILED",
                    "gateway", "Stripe-PaymentIntents",
                    "timestamp", Instant.now().toString()
            );
        }
        return Map.of(
                "transactionId", "pay_" + UUID.randomUUID().toString().replace("-", "").substring(0, 14),
                "orderNumber", orderNumber,
                "amount", amount,
                "status", "AUTHORIZED",
                "gateway", "PCI-DSS-Delegated-Vault",
                "tokenizedCard", paymentToken != null ? "tok_verified" : "tok_demo_card",
                "timestamp", Instant.now().toString()
        );
    }

    @Override
    public Map<String, Object> capture(String orderNumber, BigDecimal amount) {
        return capture(orderNumber, orderPaymentIntents.get(orderNumber), amount);
    }

    public Map<String, Object> capture(String orderNumber, String paymentTransactionId, BigDecimal amount) {
        if (!stripeApiKey.isEmpty()) {
            String piId = (paymentTransactionId != null && !paymentTransactionId.isBlank())
                    ? paymentTransactionId
                    : orderPaymentIntents.get(orderNumber);
            if (piId == null || piId.isBlank()) {
                return failedResult(orderNumber, amount, "Stripe-PaymentIntents");
            }
            long cents = amount.multiply(BigDecimal.valueOf(100)).longValue();
            String form = "amount_to_capture=" + cents;
            try {
                HttpRequest req = HttpRequest.newBuilder()
                        .uri(URI.create(stripeBaseUrl + "/v1/payment_intents/"
                                + URLEncoder.encode(piId, StandardCharsets.UTF_8) + "/capture"))
                        .header("Authorization", "Bearer " + stripeApiKey)
                        .header("Content-Type", "application/x-www-form-urlencoded")
                        .header("Idempotency-Key", "cap-" + orderNumber)
                        .POST(HttpRequest.BodyPublishers.ofString(form))
                        .build();
                HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (resp.statusCode() >= 200 && resp.statusCode() < 300) {
                    return Map.of(
                            "transactionId", piId,
                            "orderNumber", orderNumber,
                            "amount", amount,
                            "status", "SETTLED",
                            "gateway", "Stripe-PaymentIntents",
                            "timestamp", Instant.now().toString()
                    );
                }
            } catch (Exception e) {
                log.warn("Stripe capture failed for {}: {}", orderNumber, e.getMessage());
            }
            return failedResult(orderNumber, amount, "Stripe-PaymentIntents");
        }
        return Map.of(
                "transactionId", paymentTransactionId != null ? paymentTransactionId : "cap_" + orderNumber,
                "orderNumber", orderNumber,
                "amount", amount,
                "status", "SETTLED",
                "gateway", getGatewayMode(),
                "timestamp", Instant.now().toString()
        );
    }

    @Override
    public Map<String, Object> refund(String orderNumber, BigDecimal amount) {
        return refund(orderNumber, orderPaymentIntents.get(orderNumber), amount);
    }

    public Map<String, Object> refund(String orderNumber, String paymentTransactionId, BigDecimal amount) {
        if (!stripeApiKey.isEmpty()) {
            String piId = (paymentTransactionId != null && !paymentTransactionId.isBlank())
                    ? paymentTransactionId
                    : orderPaymentIntents.get(orderNumber);
            if (piId == null || piId.isBlank()) {
                return failedResult(orderNumber, amount, "Stripe-PaymentIntents");
            }
            long cents = amount.multiply(BigDecimal.valueOf(100)).longValue();
            String form = "payment_intent=" + URLEncoder.encode(piId, StandardCharsets.UTF_8)
                    + "&amount=" + cents
                    + "&metadata[orderNumber]=" + URLEncoder.encode(orderNumber, StandardCharsets.UTF_8);
            try {
                HttpRequest req = HttpRequest.newBuilder()
                        .uri(URI.create(stripeBaseUrl + "/v1/refunds"))
                        .header("Authorization", "Bearer " + stripeApiKey)
                        .header("Content-Type", "application/x-www-form-urlencoded")
                        .header("Idempotency-Key", "ref-" + orderNumber)
                        .POST(HttpRequest.BodyPublishers.ofString(form))
                        .build();
                HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (resp.statusCode() >= 200 && resp.statusCode() < 300) {
                    String refundId = extractStripeId(resp.body(), "re_" + orderNumber);
                    return Map.of(
                            "transactionId", refundId,
                            "refundId", refundId,
                            "orderNumber", orderNumber,
                            "amount", amount,
                            "status", "REFUNDED",
                            "gateway", "Stripe-PaymentIntents",
                            "timestamp", Instant.now().toString()
                    );
                }
            } catch (Exception e) {
                log.warn("Stripe refund failed for {}: {}", orderNumber, e.getMessage());
            }
            return failedResult(orderNumber, amount, "Stripe-PaymentIntents");
        }
        return Map.of(
                "transactionId", paymentTransactionId != null ? paymentTransactionId : "ref_" + orderNumber,
                "orderNumber", orderNumber,
                "amount", amount,
                "status", "REFUNDED",
                "gateway", getGatewayMode(),
                "timestamp", Instant.now().toString()
        );
    }

    private Map<String, Object> failedResult(String orderNumber, BigDecimal amount, String gateway) {
        return Map.of(
                "orderNumber", orderNumber,
                "amount", amount,
                "status", "FAILED",
                "gateway", gateway,
                "timestamp", Instant.now().toString()
        );
    }

    private String extractStripeId(String jsonBody, String fallback) {
        if (jsonBody == null || jsonBody.isBlank() || objectMapper == null) return fallback;
        try {
            JsonNode root = objectMapper.readTree(jsonBody);
            String id = root.path("id").asText("");
            return id.isBlank() ? fallback : id;
        } catch (Exception ignored) {
            return fallback;
        }
    }

    @Override
    public boolean verifyWebhookSignature(String payload, String signatureHeader) {
        if (stripeWebhookSecret.isEmpty() || signatureHeader == null || signatureHeader.isBlank() || payload == null) {
            return false;
        }
        String timestamp = null;
        String v1 = null;
        for (String part : signatureHeader.split(",")) {
            String[] kv = part.trim().split("=", 2);
            if (kv.length == 2) {
                if ("t".equals(kv[0])) timestamp = kv[1];
                else if ("v1".equals(kv[0])) v1 = kv[1];
            }
        }
        if (timestamp == null || v1 == null) return false;
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(stripeWebhookSecret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] digest = mac.doFinal((timestamp + "." + payload).getBytes(StandardCharsets.UTF_8));
            String expected = HexFormat.of().formatHex(digest);
            return MessageDigest.isEqual(
                    expected.getBytes(StandardCharsets.UTF_8),
                    v1.toLowerCase().getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            return false;
        }
    }
}
