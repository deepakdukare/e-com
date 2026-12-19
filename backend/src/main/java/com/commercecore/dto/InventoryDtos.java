package com.commercecore.dto;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.util.LinkedHashMap;
import java.util.Map;

public final class InventoryDtos {

    private InventoryDtos() {}

    public record AdjustInventoryRequest(
            @NotBlank(message = "warehouseId is required")
            String warehouseId,

            Integer delta,

            @Min(value = 0, message = "reorderPoint must be non-negative")
            Integer reorderPoint,

            Boolean markDiscontinued,
            String expiryDate,
            String type,

            @Size(max = 250, message = "reason must be at most 250 characters")
            String reason
    ) {
        public Map<String, Object> toServiceMap() {
            Map<String, Object> map = new LinkedHashMap<>();
            map.put("warehouseId", warehouseId);
            map.put("delta", delta != null ? delta : 0);
            if (reorderPoint != null) map.put("reorderPoint", reorderPoint);
            if (markDiscontinued != null) map.put("markDiscontinued", markDiscontinued);
            if (expiryDate != null) map.put("expiryDate", expiryDate);
            if (type != null) map.put("type", type);
            if (reason != null) map.put("reason", reason);
            return map;
        }
    }

    public record ReserveInventoryRequest(
            @NotBlank(message = "warehouseId is required")
            String warehouseId,

            @NotNull(message = "quantity is required")
            @Min(value = 1, message = "quantity must be at least 1")
            Integer quantity,

            String referenceId
    ) {}

    public record TransferInventoryRequest(
            @NotBlank(message = "fromWarehouseId is required")
            String fromWarehouseId,

            @NotBlank(message = "toWarehouseId is required")
            String toWarehouseId,

            @NotNull(message = "quantity is required")
            @Min(value = 1, message = "quantity must be at least 1")
            Integer quantity,

            @Size(max = 250, message = "reason must be at most 250 characters")
            String reason
    ) {}
}
