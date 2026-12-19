package com.commercecore.controller;

import com.commercecore.domain.Order;
import com.commercecore.events.DomainEventBus;
import com.commercecore.exception.ApiException;
import com.commercecore.exception.GlobalExceptionHandler;
import com.commercecore.repository.OrderRepository;
import com.commercecore.service.PaymentGatewayService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping({"/api/v1/payments", "/api/v2/payments"})
public class PaymentWebhookController {

    private final PaymentGatewayService paymentGateway;
    private final OrderRepository orderRepo;
    private final DomainEventBus eventBus;
    private final ObjectMapper objectMapper;

    public PaymentWebhookController(PaymentGatewayService paymentGateway,
                                    OrderRepository orderRepo,
                                    DomainEventBus eventBus,
                                    ObjectMapper objectMapper) {
        this.paymentGateway = paymentGateway;
        this.orderRepo = orderRepo;
        this.eventBus = eventBus;
        this.objectMapper = objectMapper;
    }

    @PostMapping("/webhook")
    public Map<String, Object> handleStripeWebhook(@RequestHeader(value = "Stripe-Signature", required = false) String sig,
                                                   @RequestBody String rawPayload,
                                                   HttpServletRequest request) {
        if (!paymentGateway.verifyWebhookSignature(rawPayload, sig)) {
            throw ApiException.unauthorized("Invalid payment webhook signature");
        }
        try {
            JsonNode root = objectMapper.readTree(rawPayload);
            String eventType = root.path("type").asText("");
            String orderNumber = root.path("data").path("object").path("metadata").path("orderNumber").asText("");
            if (!orderNumber.isBlank()) {
                orderRepo.findByOrderNumber(orderNumber).ifPresent(order -> reconcileOrder(order, eventType, request));
            }
            return Map.of("received", true, "type", eventType, "orderNumber", orderNumber);
        } catch (ApiException ex) {
            throw ex;
        } catch (Exception e) {
            throw ApiException.badRequest("VALIDATION_ERROR", "Malformed webhook payload");
        }
    }

    private void reconcileOrder(Order order, String eventType, HttpServletRequest request) {
        switch (eventType) {
            case "payment_intent.succeeded" -> order.setPaymentStatus("SETTLED");
            case "payment_intent.payment_failed" -> order.setPaymentStatus("FAILED");
            case "charge.refunded" -> order.setPaymentStatus("REFUNDED");
            default -> {
                return;
            }
        }
        orderRepo.save(order);
        eventBus.publish("payment." + eventType, order.getTenantId(), order.getVendorId(),
                Map.of("id", order.getId(), "orderNumber", order.getOrderNumber(), "paymentStatus", order.getPaymentStatus()),
                "payment-gateway", "webhook@stripe.com",
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
    }
}
