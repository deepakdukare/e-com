package com.commercecore.service;

import java.math.BigDecimal;
import java.util.Map;

/**
 * Payment gateway abstraction separating domain order settlement from external gateway HTTP calls
 * (live Stripe PaymentIntents REST implementation when {@code STRIPE_API_KEY} is set; local
 * PCI-delegated sandbox adapter otherwise).
 */
public interface PaymentGatewayClient {

    String getGatewayMode();

    Map<String, Object> authorize(String orderNumber, BigDecimal amount, String paymentToken);

    Map<String, Object> capture(String orderNumber, String paymentTransactionId, BigDecimal amount);

    Map<String, Object> refund(String orderNumber, String paymentTransactionId, BigDecimal amount);

    boolean verifyWebhookSignature(String payload, String signatureHeader);
}
