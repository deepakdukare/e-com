package com.commercecore.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class OrderDtos {

    private OrderDtos() {}

    public record OrderItemRequest(
            @NotBlank(message = "skuId is required")
            String skuId,

            @NotNull(message = "quantity is required")
            @Min(value = 1, message = "quantity must be at least 1")
            Integer quantity,

            String warehouseId
    ) {
        public Map<String, Object> toServiceMap() {
            Map<String, Object> map = new LinkedHashMap<>();
            map.put("skuId", skuId);
            map.put("quantity", quantity);
            if (warehouseId != null) map.put("warehouseId", warehouseId);
            return map;
        }
    }

    public record CreateOrderRequest(
            @Size(max = 120, message = "customerName must be at most 120 characters")
            String customerName,

            @Email(message = "customerEmail must be a valid email address")
            String customerEmail,

            String paymentToken,
            Object shippingAddress,

            @Size(max = 500, message = "notes must be at most 500 characters")
            String notes,

            @NotEmpty(message = "Order must contain at least one item")
            @Valid
            List<OrderItemRequest> items
    ) {
        public Map<String, Object> toServiceMap() {
            Map<String, Object> map = new LinkedHashMap<>();
            if (customerName != null) map.put("customerName", customerName);
            if (customerEmail != null) map.put("customerEmail", customerEmail);
            if (paymentToken != null) map.put("paymentToken", paymentToken);
            if (shippingAddress != null) map.put("shippingAddress", shippingAddress);
            if (notes != null) map.put("notes", notes);
            if (items != null) {
                map.put("items", items.stream().map(OrderItemRequest::toServiceMap).toList());
            }
            return map;
        }
    }

    public record UpdateOrderStatusRequest(
            @NotBlank(message = "status is required")
            String status
    ) {}

    public record CreateShipmentRequest(
            @NotBlank(message = "carrier is required")
            @Size(max = 100, message = "carrier must be at most 100 characters")
            String carrier,

            @Size(max = 100, message = "trackingNumber must be at most 100 characters")
            String trackingNumber
    ) {}
}
