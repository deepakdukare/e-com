package com.commercecore.service;

import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;

@Service
public class PaymentGatewayService {

    public Map<String, Object> authorize(String orderNumber, BigDecimal amount, String paymentToken) {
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

    public Map<String, Object> capture(String orderNumber, BigDecimal amount) {
        return Map.of(
                "orderNumber", orderNumber,
                "amount", amount,
                "status", "SETTLED",
                "timestamp", Instant.now().toString()
        );
    }

    public Map<String, Object> refund(String orderNumber, BigDecimal amount) {
        return Map.of(
                "orderNumber", orderNumber,
                "amount", amount,
                "status", "REFUNDED",
                "timestamp", Instant.now().toString()
        );
    }
}
