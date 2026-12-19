package com.commercecore.dto;

import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class ProductDtos {

    private ProductDtos() {}

    public record CreateProductRequest(
            @NotBlank(message = "Product name is required")
            @Size(max = 200, message = "Product name must be at most 200 characters")
            String name,

            @NotBlank(message = "SKU code is required")
            @Size(max = 80, message = "SKU code must be at most 80 characters")
            String sku,

            @DecimalMin(value = "0.0", inclusive = true, message = "basePrice must be non-negative")
            BigDecimal basePrice,

            @DecimalMin(value = "0.0", inclusive = true, message = "price must be non-negative")
            BigDecimal price,

            @DecimalMin(value = "0.0", inclusive = true, message = "costPrice must be non-negative")
            BigDecimal costPrice,

            String description,
            String status,
            Object attributes,
            Object variantAttributes,
            List<String> categoryIds
    ) {
        @AssertTrue(message = "basePrice or price is required")
        public boolean isPriceProvided() {
            return basePrice != null || price != null;
        }

        public Map<String, Object> toServiceMap() {
            Map<String, Object> map = new LinkedHashMap<>();
            map.put("name", name);
            map.put("sku", sku);
            if (basePrice != null) map.put("basePrice", basePrice);
            if (price != null) map.put("price", price);
            if (costPrice != null) map.put("costPrice", costPrice);
            if (description != null) map.put("description", description);
            if (status != null) map.put("status", status);
            if (attributes != null) map.put("attributes", attributes);
            if (variantAttributes != null) map.put("variantAttributes", variantAttributes);
            if (categoryIds != null) map.put("categoryIds", categoryIds);
            return map;
        }
    }

    public record UpdateProductRequest(
            @Size(max = 200, message = "Product name must be at most 200 characters")
            String name,

            String description,

            @DecimalMin(value = "0.0", inclusive = true, message = "basePrice must be non-negative")
            BigDecimal basePrice,

            @DecimalMin(value = "0.0", inclusive = true, message = "price must be non-negative")
            BigDecimal price,

            String status,
            Object attributes,
            List<String> categoryIds
    ) {
        public Map<String, Object> toServiceMap() {
            Map<String, Object> map = new LinkedHashMap<>();
            if (name != null) map.put("name", name);
            if (description != null) map.put("description", description);
            if (basePrice != null) map.put("basePrice", basePrice);
            if (price != null) map.put("price", price);
            if (status != null) map.put("status", status);
            if (attributes != null) map.put("attributes", attributes);
            if (categoryIds != null) map.put("categoryIds", categoryIds);
            return map;
        }
    }

    public record AddSkuRequest(
            @NotBlank(message = "skuCode is required")
            @Size(max = 80, message = "skuCode must be at most 80 characters")
            String skuCode,

            @NotNull(message = "price is required")
            @DecimalMin(value = "0.0", inclusive = true, message = "price must be non-negative")
            BigDecimal price,

            @DecimalMin(value = "0.0", inclusive = true, message = "costPrice must be non-negative")
            BigDecimal costPrice,

            Object variantAttributes
    ) {
        public Map<String, Object> toServiceMap() {
            Map<String, Object> map = new LinkedHashMap<>();
            map.put("skuCode", skuCode);
            map.put("price", price);
            if (costPrice != null) map.put("costPrice", costPrice);
            if (variantAttributes != null) map.put("variantAttributes", variantAttributes);
            return map;
        }
    }

    public record UpdateSkuPriceRequest(
            @NotNull(message = "price is required")
            @DecimalMin(value = "0.01", inclusive = true, message = "price must be greater than 0")
            BigDecimal price,

            @Size(max = 250, message = "reason must be at most 250 characters")
            String reason
    ) {}

    public record ImportCsvRequest(
            @NotBlank(message = "CSV content is required")
            String csv
    ) {}
}
