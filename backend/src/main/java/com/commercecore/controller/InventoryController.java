package com.commercecore.controller;

import com.commercecore.dto.InventoryDtos.*;
import com.commercecore.exception.GlobalExceptionHandler;
import com.commercecore.security.AuthPrincipal;
import com.commercecore.service.InventoryService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping({"/api/v1/inventory", "/api/v2/inventory"})
public class InventoryController {

    private final InventoryService inventoryService;

    public InventoryController(InventoryService inventoryService) {
        this.inventoryService = inventoryService;
    }

    @GetMapping
    public Map<String, Object> listLevels(@AuthenticationPrincipal AuthPrincipal user,
                                          @RequestParam(required = false) String vendorId,
                                          @RequestParam(required = false) String warehouseId,
                                          @RequestParam(required = false) String state) {
        return Map.of("data", inventoryService.listLevels(user, vendorId, warehouseId, state));
    }

    @GetMapping("/alerts")
    public Map<String, Object> alerts(@AuthenticationPrincipal AuthPrincipal user,
                                      @RequestParam(required = false) String vendorId) {
        return Map.of("data", inventoryService.getAlerts(user, vendorId));
    }

    @GetMapping("/movements/{skuId}")
    public Map<String, Object> movements(@AuthenticationPrincipal AuthPrincipal user,
                                         @PathVariable String skuId,
                                         @RequestParam(required = false) String warehouseId,
                                         @RequestParam(required = false) String type,
                                         @RequestParam(defaultValue = "50") int limit) {
        return Map.of("data", inventoryService.getMovements(user, skuId, warehouseId, type, limit));
    }

    @GetMapping("/{skuId}/levels")
    public Map<String, Object> skuLevels(@AuthenticationPrincipal AuthPrincipal user,
                                         @PathVariable String skuId) {
        return Map.of("data", inventoryService.getSkuLevels(user, skuId));
    }

    @PostMapping("/{skuId}/adjust")
    public Map<String, Object> adjust(@AuthenticationPrincipal AuthPrincipal user,
                                      @PathVariable String skuId,
                                      @Valid @RequestBody AdjustInventoryRequest body,
                                      HttpServletRequest request) {
        return inventoryService.adjustStock(
                user, skuId, body.toServiceMap(),
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
    }

    @PostMapping("/{skuId}/reserve")
    public Map<String, Object> reserve(@AuthenticationPrincipal AuthPrincipal user,
                                       @PathVariable String skuId,
                                       @Valid @RequestBody ReserveInventoryRequest body,
                                       HttpServletRequest request) {
        return inventoryService.reserveStock(
                user, skuId, body.warehouseId(), body.quantity(), body.referenceId(),
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
    }

    @PostMapping("/{skuId}/transfer")
    public Map<String, Object> transfer(@AuthenticationPrincipal AuthPrincipal user,
                                        @PathVariable String skuId,
                                        @Valid @RequestBody TransferInventoryRequest body,
                                        HttpServletRequest request) {
        return inventoryService.transferStock(
                user, skuId, body.fromWarehouseId(), body.toWarehouseId(), body.quantity(), body.reason(),
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
    }
}
