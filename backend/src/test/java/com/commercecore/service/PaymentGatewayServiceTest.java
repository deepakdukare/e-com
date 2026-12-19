package com.commercecore.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.io.IOException;
import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class PaymentGatewayServiceTest {

    @Test
    void sandboxModeHandlesAuthorizeCaptureRefundAndRejectsWebhookWithoutSecret() {
        PaymentGateway gateway = new PaymentGatewayService("", "");
        assertEquals("pci-delegated-sandbox", gateway.getGatewayMode());

        Map<String, Object> auth = gateway.authorize("ORD-1", new BigDecimal("49.99"), "tok_test");
        assertEquals("AUTHORIZED", auth.get("status"));
        assertEquals("PCI-DSS-Delegated-Vault", auth.get("gateway"));

        Map<String, Object> cap = gateway.capture("ORD-1", new BigDecimal("49.99"));
        assertEquals("SETTLED", cap.get("status"));

        Map<String, Object> ref = gateway.refund("ORD-1", new BigDecimal("49.99"));
        assertEquals("REFUNDED", ref.get("status"));

        assertFalse(gateway.verifyWebhookSignature("{}", "t=1,v1=abc"));
    }

    @Test
    void stripeLiveModeCallsAuthorizeCaptureAndRefundEndpoints() throws IOException {
        List<String> calls = new ArrayList<>();
        HttpServer server = HttpServer.create(new InetSocketAddress(0), 0);
        server.createContext("/", exchange -> {
            String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            String authHeader = exchange.getRequestHeaders().getFirst("Authorization");
            calls.add(exchange.getRequestMethod() + " " + exchange.getRequestURI().getPath()
                    + " auth=" + authHeader + " body=" + body);

            String respJson;
            int status = 200;
            String path = exchange.getRequestURI().getPath();
            if (path.equals("/v1/payment_intents")) {
                respJson = "{\"id\":\"pi_test_123\"}";
            } else if (path.equals("/v1/payment_intents/pi_test_123/capture")) {
                respJson = "{\"id\":\"pi_test_123\",\"status\":\"succeeded\"}";
            } else if (path.equals("/v1/refunds")) {
                respJson = "{\"id\":\"re_test_456\",\"status\":\"succeeded\"}";
            } else {
                status = 500;
                respJson = "{\"error\":\"unexpected\"}";
            }
            byte[] bytes = respJson.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(status, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        server.start();
        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();
            PaymentGatewayService gateway = new PaymentGatewayService(
                    "sk_test_key", "whsec_test_secret", baseUrl, HttpClient.newHttpClient(), new ObjectMapper());
            assertEquals("stripe-live-api", gateway.getGatewayMode());

            Map<String, Object> auth = gateway.authorize("ORD-LIVE-1", new BigDecimal("25.50"), "tok_card");
            assertEquals("AUTHORIZED", auth.get("status"));
            assertEquals("pi_test_123", auth.get("transactionId"));
            assertEquals("Stripe-PaymentIntents", auth.get("gateway"));

            Map<String, Object> cap = gateway.capture("ORD-LIVE-1", new BigDecimal("25.50"));
            assertEquals("SETTLED", cap.get("status"));
            assertEquals("pi_test_123", cap.get("transactionId"));

            Map<String, Object> ref = gateway.refund("ORD-LIVE-1", new BigDecimal("25.50"));
            assertEquals("REFUNDED", ref.get("status"));
            assertEquals("re_test_456", ref.get("transactionId"));

            assertEquals(3, calls.size());
            assertTrue(calls.get(0).contains("POST /v1/payment_intents") && calls.get(0).contains("amount=2550"));
            assertTrue(calls.get(1).contains("POST /v1/payment_intents/pi_test_123/capture") && calls.get(1).contains("amount_to_capture=2550"));
            assertTrue(calls.get(2).contains("POST /v1/refunds") && calls.get(2).contains("payment_intent=pi_test_123"));

            // Unknown orderNumber cannot fake a settled capture or refund in live mode
            assertEquals("FAILED", gateway.capture("ORD-MISSING", BigDecimal.TEN).get("status"));
            assertEquals("FAILED", gateway.refund("ORD-MISSING", BigDecimal.TEN).get("status"));
        } finally {
            server.stop(0);
        }
    }

    @Test
    void stripeLiveModeReportsFailedOnHttpError() throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress(0), 0);
        server.createContext("/", exchange -> {
            byte[] bytes = "{\"error\":\"declined\"}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(402, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        server.start();
        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();
            PaymentGatewayService gateway = new PaymentGatewayService(
                    "sk_test_key", "whsec_test_secret", baseUrl, HttpClient.newHttpClient(), new ObjectMapper());

            Map<String, Object> auth = gateway.authorize("ORD-DECLINED", new BigDecimal("10.00"), null);
            assertEquals("FAILED", auth.get("status"));
        } finally {
            server.stop(0);
        }
    }

    @Test
    void webhookHmacSha256SignatureVerificationWorks() throws Exception {
        String secret = "whsec_verify_123";
        String payload = "{\"type\":\"payment_intent.succeeded\"}";
        String timestamp = "1700000000";
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        String sig = HexFormat.of().formatHex(mac.doFinal((timestamp + "." + payload).getBytes(StandardCharsets.UTF_8)));

        PaymentGateway gateway = new PaymentGatewayService("", secret);
        assertTrue(gateway.verifyWebhookSignature(payload, "t=" + timestamp + ",v1=" + sig));
        assertFalse(gateway.verifyWebhookSignature(payload, "t=" + timestamp + ",v1=deadbeef"));
        assertFalse(gateway.verifyWebhookSignature(payload, "malformed"));
    }
}
