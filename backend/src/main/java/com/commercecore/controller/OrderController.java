package com.commercecore.controller;

import com.commercecore.dto.OrderDtos.*;
import com.commercecore.exception.GlobalExceptionHandler;
import com.commercecore.security.AuthPrincipal;
import com.commercecore.service.OrderService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping({"/api/v1", "/api/v2"})
public class OrderController {

    private final OrderService orderService;

    public OrderController(OrderService orderService) {
        this.orderService = orderService;
    }

    @PostMapping("/vendors/{id}/orders")
    public ResponseEntity<Map<String, Object>> createOrder(@AuthenticationPrincipal AuthPrincipal user,
                                                           @PathVariable("id") String vendorId,
                                                           @Valid @RequestBody CreateOrderRequest body,
                                                           HttpServletRequest request) {
        Map<String, Object> created = orderService.createOrder(
                user, vendorId, body.toServiceMap(),
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @GetMapping("/vendors/{id}/orders")
    public Map<String, Object> listOrders(@AuthenticationPrincipal AuthPrincipal user,
                                          @PathVariable("id") String vendorId,
                                          @RequestParam(required = false) String status,
                                          @RequestParam(defaultValue = "50") int limit) {
        return Map.of("data", orderService.listOrders(user, vendorId, status, limit));
    }

    @GetMapping("/vendors/{id}/orders/analytics")
    public Map<String, Object> orderAnalytics(@AuthenticationPrincipal AuthPrincipal user,
                                              @PathVariable("id") String vendorId) {
        return orderService.getOrderAnalytics(user, vendorId);
    }

    @GetMapping("/vendors/{id}/orders/{orderId}")
    public Map<String, Object> getOrder(@AuthenticationPrincipal AuthPrincipal user,
                                        @PathVariable("id") String vendorId,
                                        @PathVariable String orderId) {
        return orderService.getOrder(user, vendorId, orderId);
    }

    @PutMapping("/vendors/{id}/orders/{orderId}/status")
    public Map<String, Object> updateStatus(@AuthenticationPrincipal AuthPrincipal user,
                                            @PathVariable("id") String vendorId,
                                            @PathVariable String orderId,
                                            @Valid @RequestBody UpdateOrderStatusRequest body,
                                            HttpServletRequest request) {
        return orderService.updateOrderStatus(
                user, vendorId, orderId, body.status(),
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
    }

    @PostMapping("/vendors/{id}/orders/{orderId}/cancel")
    public Map<String, Object> cancelOrder(@AuthenticationPrincipal AuthPrincipal user,
                                           @PathVariable("id") String vendorId,
                                           @PathVariable String orderId,
                                           HttpServletRequest request) {
        return orderService.cancelPendingOrder(
                user, vendorId, orderId,
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
    }

    @PostMapping("/vendors/{id}/orders/{orderId}/shipment")
    public ResponseEntity<Map<String, Object>> createShipment(@AuthenticationPrincipal AuthPrincipal user,
                                                              @PathVariable("id") String vendorId,
                                                              @PathVariable String orderId,
                                                              @Valid @RequestBody CreateShipmentRequest body,
                                                              HttpServletRequest request) {
        Map<String, Object> res = orderService.createShipment(
                user, vendorId, orderId, body.carrier(), body.trackingNumber(),
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
        return ResponseEntity.status(HttpStatus.CREATED).body(res);
    }

    @GetMapping(value = "/shipments/{shipmentId}/label.pdf", produces = MediaType.TEXT_PLAIN_VALUE)
    public ResponseEntity<String> shippingLabel(@AuthenticationPrincipal AuthPrincipal user,
                                                @PathVariable String shipmentId) {
        return ResponseEntity.ok()
                .contentType(MediaType.TEXT_PLAIN)
                .body(orderService.renderShippingLabel(user, shipmentId));
    }
}
