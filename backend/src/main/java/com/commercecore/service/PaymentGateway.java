package com.commercecore.service;

import java.math.BigDecimal;
import java.util.Map;

/**
 * Payment gateway abstraction for authorization, capture, refund, and webhook verification.
 * Live Stripe execution requires external {@code STRIPE_API_KEY} and {@code STRIPE_WEBHOOK_SECRET}.
 */
public interface PaymentGateway {

    String getGatewayMode();

    Map<String, Object> authorize(String orderNumber, BigDecimal amount, String paymentToken);

    Map<String, Object> capture(String orderNumber, BigDecimal amount);

    Map<String, Object> refund(String orderNumber, BigDecimal amount);

    boolean verifyWebhookSignature(String payload, String signatureHeader);
}
