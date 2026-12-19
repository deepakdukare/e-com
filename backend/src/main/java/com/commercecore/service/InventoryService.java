package com.commercecore.service;

import com.commercecore.domain.Enums.InventoryState;
import com.commercecore.domain.Enums.MovementType;
import com.commercecore.domain.InventoryLevel;
import com.commercecore.domain.Product;
import com.commercecore.domain.Sku;
import com.commercecore.domain.StockMovement;
import com.commercecore.domain.Warehouse;
import com.commercecore.events.DomainEventBus;
import com.commercecore.exception.ApiException;
import com.commercecore.infrastructure.CacheService;
import com.commercecore.repository.InventoryLevelRepository;
import com.commercecore.repository.ProductRepository;
import com.commercecore.repository.SkuRepository;
import com.commercecore.repository.StockMovementRepository;
import com.commercecore.repository.WarehouseRepository;
import com.commercecore.security.AuthPrincipal;
import com.commercecore.security.RbacGuard;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;

@Service
public class InventoryService {

    private final InventoryLevelRepository inventoryRepo;
    private final StockMovementRepository movementRepo;
    private final SkuRepository skuRepo;
    private final ProductRepository productRepo;
    private final WarehouseRepository warehouseRepo;
    private final RbacGuard rbacGuard;
    private final DomainEventBus eventBus;
    private final CacheService cacheService;

    public InventoryService(InventoryLevelRepository inventoryRepo,
                            StockMovementRepository movementRepo,
                            SkuRepository skuRepo,
                            ProductRepository productRepo,
                            WarehouseRepository warehouseRepo,
                            RbacGuard rbacGuard,
                            DomainEventBus eventBus) {
        this(inventoryRepo, movementRepo, skuRepo, productRepo, warehouseRepo, rbacGuard, eventBus, null);
    }

    @Autowired
    public InventoryService(InventoryLevelRepository inventoryRepo,
                            StockMovementRepository movementRepo,
                            SkuRepository skuRepo,
                            ProductRepository productRepo,
                            WarehouseRepository warehouseRepo,
                            RbacGuard rbacGuard,
                            DomainEventBus eventBus,
                            CacheService cacheService) {
        this.inventoryRepo = inventoryRepo;
        this.movementRepo = movementRepo;
        this.skuRepo = skuRepo;
        this.productRepo = productRepo;
        this.warehouseRepo = warehouseRepo;
        this.rbacGuard = rbacGuard;
        this.eventBus = eventBus;
        this.cacheService = cacheService;
    }

    private void invalidateAnalyticsCache() {
        if (cacheService != null) {
            cacheService.invalidatePrefix("analytics:");
        }
    }

    public List<Map<String, Object>> listLevels(AuthPrincipal user, String vendorId, String warehouseId, String stateStr) {
        rbacGuard.requirePermission(user, RbacGuard.INVENTORY_READ);
        String effectiveVendor = user.isAdmin() ? vendorId : user.vendorId();
        InventoryState state = null;
        if (stateStr != null && !stateStr.isBlank()) {
            try {
                state = InventoryState.valueOf(stateStr.trim().toUpperCase());
            } catch (IllegalArgumentException e) {
                throw ApiException.badRequest("VALIDATION_ERROR", "Invalid inventory state: " + stateStr);
            }
        }
        List<InventoryLevel> levels = inventoryRepo.filterLevels(effectiveVendor, blankToNull(warehouseId), state);
        return enrichLevels(levels);
    }

    public List<Map<String, Object>> getSkuLevels(AuthPrincipal user, String skuId) {
        rbacGuard.requirePermission(user, RbacGuard.INVENTORY_READ);
        Sku sku = skuRepo.findById(skuId).orElseThrow(() -> ApiException.notFound("SKU not found"));
        rbacGuard.enforceVendorScope(user, sku.getVendorId(), true);
        return enrichLevels(inventoryRepo.findBySkuId(skuId));
    }

    public List<Map<String, Object>> getAlerts(AuthPrincipal user, String vendorId) {
        rbacGuard.requirePermission(user, RbacGuard.INVENTORY_READ);
        String effectiveVendor = user.isAdmin() ? blankToNull(vendorId) : user.vendorId();
        Instant expiryCutoff = Instant.now().plus(30, ChronoUnit.DAYS);
        List<InventoryLevel> alerts = inventoryRepo.findAlerts(effectiveVendor, expiryCutoff);
        List<Map<String, Object>> enriched = enrichLevels(alerts);
        Instant now = Instant.now();
        for (int i = 0; i < alerts.size(); i++) {
            InventoryLevel il = alerts.get(i);
            String alertType = "LOW_STOCK";
            if (il.getState() == InventoryState.OUT_OF_STOCK) {
                alertType = "OUT_OF_STOCK";
            } else if (il.getExpiryDate() != null && !il.getExpiryDate().isAfter(expiryCutoff) && il.getQuantity() > 0) {
                alertType = il.getExpiryDate().isBefore(now) ? "EXPIRED" : "EXPIRING_SOON";
            }
            enriched.get(i).put("alertType", alertType);
        }
        return enriched;
    }

    public List<StockMovement> getMovements(AuthPrincipal user, String skuId, String warehouseId, String typeStr, int limit) {
        rbacGuard.requirePermission(user, RbacGuard.INVENTORY_READ);
        Sku sku = skuRepo.findById(skuId).orElseThrow(() -> ApiException.notFound("SKU not found"));
        rbacGuard.enforceVendorScope(user, sku.getVendorId(), true);
        MovementType type = null;
        if (typeStr != null && !typeStr.isBlank()) {
            type = MovementType.valueOf(typeStr.trim().toUpperCase());
        }
        return movementRepo.findMovements(skuId, blankToNull(warehouseId), type, PageRequest.of(0, Math.max(1, Math.min(limit, 200))));
    }

    @Transactional
    public Map<String, Object> adjustStock(AuthPrincipal user, String skuId, Map<String, Object> body,
                                           String requestId, String ipAddress) {
        rbacGuard.requirePermission(user, RbacGuard.INVENTORY_WRITE);
        Sku sku = skuRepo.findById(skuId).orElseThrow(() -> ApiException.notFound("SKU not found"));
        rbacGuard.enforceVendorScope(user, sku.getVendorId(), false);

        String warehouseId = body.get("warehouseId") != null ? String.valueOf(body.get("warehouseId")) : null;
        if (warehouseId == null || warehouseId.isBlank()) {
            throw ApiException.badRequest("VALIDATION_ERROR", "warehouseId is required");
        }
        rbacGuard.enforceWarehouseScope(user, warehouseId);
        Warehouse wh = warehouseRepo.findById(warehouseId)
                .filter(w -> sku.getVendorId().equals(w.getVendorId()))
                .orElseThrow(() -> ApiException.notFound("Warehouse not found for vendor"));

        int delta = body.get("delta") instanceof Number n ? n.intValue() : 0;
        boolean markDiscontinued = Boolean.TRUE.equals(body.get("markDiscontinued"));
        Integer reorderPoint = body.get("reorderPoint") instanceof Number n ? n.intValue() : null;
        String reason = body.get("reason") != null ? String.valueOf(body.get("reason")) : "Manual adjustment";
        Instant expiryDate = null;
        if (body.get("expiryDate") != null && !String.valueOf(body.get("expiryDate")).isBlank()) {
            expiryDate = Instant.parse(String.valueOf(body.get("expiryDate")));
        }

        InventoryLevel level = inventoryRepo.findBySkuIdAndWarehouseIdForUpdate(skuId, warehouseId)
                .orElseGet(() -> createEmptyLevel(sku, wh));

        if (level.getState() == InventoryState.DISCONTINUED && !markDiscontinued) {
            throw ApiException.badRequest("ITEM_DISCONTINUED", "Cannot adjust inventory for a DISCONTINUED item");
        }

        int prevQty = level.getQuantity();
        int nextQty = prevQty + delta;
        if (nextQty < level.getReservedQuantity()) {
            throw ApiException.badRequest("INVALID_QUANTITY",
                    "Quantity (" + nextQty + ") cannot be below reserved quantity (" + level.getReservedQuantity() + ")");
        }

        level.setQuantity(nextQty);
        if (reorderPoint != null && reorderPoint >= 0) {
            level.setReorderPoint(reorderPoint);
        }
        if (expiryDate != null) {
            level.setExpiryDate(expiryDate);
        }
        if (markDiscontinued) {
            level.setState(InventoryState.DISCONTINUED);
        } else {
            level.setState(computeState(level));
        }
        level.setUpdatedAt(Instant.now());
        inventoryRepo.save(level);

        MovementType type = delta >= 0 ? MovementType.INBOUND : MovementType.OUTBOUND;
        if (body.get("type") != null) {
            try {
                type = MovementType.valueOf(String.valueOf(body.get("type")).trim().toUpperCase());
            } catch (IllegalArgumentException ignored) {
            }
        }
        StockMovement movement = recordMovement(sku, warehouseId, null, type, Math.abs(delta), prevQty, nextQty, reason, null, user.email());

        eventBus.publish("inventory.adjusted", sku.getTenantId(), sku.getVendorId(),
                Map.of("skuId", skuId, "warehouseId", warehouseId, "delta", delta, "newQty", nextQty, "state", level.getState().name()),
                user.sub(), user.email(), requestId, ipAddress);
        invalidateAnalyticsCache();

        return Map.of("level", enrichSingle(level), "movement", movement);
    }

    @Transactional
    public Map<String, Object> reserveStock(AuthPrincipal user, String skuId, String warehouseId, int quantity,
                                            String referenceId, String requestId, String ipAddress) {
        rbacGuard.requirePermission(user, RbacGuard.INVENTORY_WRITE);
        return internalReserve(skuId, warehouseId, quantity, referenceId, user.email(), user.sub(), requestId, ipAddress, true, user);
    }

    @Transactional
    public Map<String, Object> internalReserve(String skuId, String warehouseId, int quantity, String referenceId,
                                               String actorEmail, String actorId, String requestId, String ipAddress,
                                               boolean enforceScope, AuthPrincipal user) {
        if (quantity <= 0) {
            throw ApiException.badRequest("VALIDATION_ERROR", "Reserve quantity must be positive");
        }
        Sku sku = skuRepo.findById(skuId).orElseThrow(() -> ApiException.notFound("SKU not found"));
        if (enforceScope && user != null) {
            rbacGuard.enforceVendorScope(user, sku.getVendorId(), false);
            rbacGuard.enforceWarehouseScope(user, warehouseId);
        }
        InventoryLevel level = inventoryRepo.findBySkuIdAndWarehouseIdForUpdate(skuId, warehouseId)
                .orElseThrow(() -> ApiException.badRequest("INSUFFICIENT_STOCK", "No stock found in warehouse " + warehouseId));

        if (level.getState() == InventoryState.DISCONTINUED) {
            throw ApiException.badRequest("ITEM_DISCONTINUED", "Cannot reserve DISCONTINUED inventory");
        }
        int available = level.getQuantity() - level.getReservedQuantity();
        if (available < quantity) {
            throw ApiException.badRequest("INSUFFICIENT_STOCK",
                    "Insufficient available stock for SKU " + sku.getSkuCode() + " (available=" + available + ", requested=" + quantity + ")");
        }

        int prevReserved = level.getReservedQuantity();
        level.setReservedQuantity(prevReserved + quantity);
        level.setState(computeState(level));
        level.setUpdatedAt(Instant.now());
        inventoryRepo.save(level);

        StockMovement mv = recordMovement(sku, warehouseId, null, MovementType.RESERVED, quantity,
                available, available - quantity, "Reserved for order", referenceId, actorEmail);

        eventBus.publish("inventory.reserved", sku.getTenantId(), sku.getVendorId(),
                Map.of("skuId", skuId, "warehouseId", warehouseId, "quantity", quantity, "referenceId", referenceId != null ? referenceId : ""),
                actorId, actorEmail, requestId, ipAddress);
        invalidateAnalyticsCache();

        return Map.of("level", enrichSingle(level), "movement", mv);
    }

    @Transactional
    public void releaseReservation(String skuId, String warehouseId, int quantity, String referenceId, String actorEmail) {
        InventoryLevel level = inventoryRepo.findBySkuIdAndWarehouseIdForUpdate(skuId, warehouseId).orElse(null);
        if (level == null || quantity <= 0) return;
        int releaseQty = Math.min(quantity, level.getReservedQuantity());
        int prevAvail = level.getQuantity() - level.getReservedQuantity();
        level.setReservedQuantity(level.getReservedQuantity() - releaseQty);
        if (level.getState() != InventoryState.DISCONTINUED) {
            level.setState(computeState(level));
        }
        level.setUpdatedAt(Instant.now());
        inventoryRepo.save(level);

        Sku sku = skuRepo.findById(skuId).orElse(null);
        if (sku != null) {
            recordMovement(sku, warehouseId, null, MovementType.RELEASE, releaseQty,
                    prevAvail, prevAvail + releaseQty, "Released reservation", referenceId, actorEmail);
        }
    }

    @Transactional
    public void fulfillReservation(String skuId, String warehouseId, int quantity, String referenceId, String actorEmail) {
        InventoryLevel level = inventoryRepo.findBySkuIdAndWarehouseIdForUpdate(skuId, warehouseId).orElse(null);
        if (level == null || quantity <= 0) return;
        int prevQty = level.getQuantity();
        int deductReserved = Math.min(quantity, level.getReservedQuantity());
        level.setReservedQuantity(level.getReservedQuantity() - deductReserved);
        level.setQuantity(Math.max(0, level.getQuantity() - quantity));
        if (level.getState() != InventoryState.DISCONTINUED) {
            level.setState(computeState(level));
        }
        level.setUpdatedAt(Instant.now());
        inventoryRepo.save(level);

        Sku sku = skuRepo.findById(skuId).orElse(null);
        if (sku != null) {
            recordMovement(sku, warehouseId, null, MovementType.OUTBOUND, quantity,
                    prevQty, level.getQuantity(), "Order fulfillment", referenceId, actorEmail);
        }
    }

    @Transactional
    public void restockFulfilledStock(String skuId, String warehouseId, int quantity,
                                      String referenceId, String reason, String actorEmail) {
        if (quantity <= 0 || warehouseId == null || warehouseId.isBlank()) return;
        InventoryLevel level = inventoryRepo.findBySkuIdAndWarehouseIdForUpdate(skuId, warehouseId).orElse(null);
        if (level == null) return;
        int prevQty = level.getQuantity();
        level.setQuantity(prevQty + quantity);
        if (level.getState() != InventoryState.DISCONTINUED) {
            level.setState(computeState(level));
        }
        level.setUpdatedAt(Instant.now());
        inventoryRepo.save(level);

        Sku sku = skuRepo.findById(skuId).orElse(null);
        if (sku != null) {
            recordMovement(sku, warehouseId, null, MovementType.INBOUND, quantity,
                    prevQty, level.getQuantity(), reason != null ? reason : "Order restock", referenceId, actorEmail);
        }
    }

    @Transactional
    public Map<String, Object> transferStock(AuthPrincipal user, String skuId, String fromWarehouseId,
                                             String toWarehouseId, int quantity, String reason,
                                             String requestId, String ipAddress) {
        rbacGuard.requirePermission(user, RbacGuard.INVENTORY_WRITE);
        if (fromWarehouseId == null || toWarehouseId == null || fromWarehouseId.equals(toWarehouseId)) {
            throw ApiException.badRequest("VALIDATION_ERROR", "Distinct source and destination warehouses are required");
        }
        if (quantity <= 0) {
            throw ApiException.badRequest("VALIDATION_ERROR", "Transfer quantity must be positive");
        }
        Sku sku = skuRepo.findById(skuId).orElseThrow(() -> ApiException.notFound("SKU not found"));
        rbacGuard.enforceVendorScope(user, sku.getVendorId(), false);
        rbacGuard.enforceWarehouseScope(user, fromWarehouseId);
        rbacGuard.enforceWarehouseScope(user, toWarehouseId);

        Warehouse destWh = warehouseRepo.findById(toWarehouseId)
                .filter(w -> sku.getVendorId().equals(w.getVendorId()))
                .orElseThrow(() -> ApiException.notFound("Destination warehouse not found"));

        // Acquire row locks in deterministic warehouse ID order to prevent AB-BA deadlocks
        InventoryLevel src;
        InventoryLevel dest;
        if (fromWarehouseId.compareTo(toWarehouseId) < 0) {
            src = inventoryRepo.findBySkuIdAndWarehouseIdForUpdate(skuId, fromWarehouseId)
                    .orElseThrow(() -> ApiException.notFound("Source warehouse stock not found"));
            dest = inventoryRepo.findBySkuIdAndWarehouseIdForUpdate(skuId, toWarehouseId)
                    .orElseGet(() -> createEmptyLevel(sku, destWh));
        } else {
            dest = inventoryRepo.findBySkuIdAndWarehouseIdForUpdate(skuId, toWarehouseId)
                    .orElseGet(() -> createEmptyLevel(sku, destWh));
            src = inventoryRepo.findBySkuIdAndWarehouseIdForUpdate(skuId, fromWarehouseId)
                    .orElseThrow(() -> ApiException.notFound("Source warehouse stock not found"));
        }

        if (src.getState() == InventoryState.DISCONTINUED) {
            throw ApiException.badRequest("ITEM_DISCONTINUED", "Cannot transfer DISCONTINUED stock");
        }
        int available = src.getQuantity() - src.getReservedQuantity();
        if (available < quantity) {
            throw ApiException.badRequest("INSUFFICIENT_STOCK", "Insufficient available stock for transfer");
        }

        int srcPrev = src.getQuantity();
        src.setQuantity(srcPrev - quantity);
        src.setState(computeState(src));
        src.setUpdatedAt(Instant.now());
        inventoryRepo.save(src);

        dest.setQuantity(dest.getQuantity() + quantity);
        if (dest.getState() != InventoryState.DISCONTINUED) {
            dest.setState(computeState(dest));
        }
        dest.setUpdatedAt(Instant.now());
        inventoryRepo.save(dest);

        StockMovement mv = recordMovement(sku, fromWarehouseId, toWarehouseId, MovementType.TRANSFER, quantity,
                srcPrev, src.getQuantity(), reason != null ? reason : "Inter-warehouse transfer", null, user.email());

        eventBus.publish("inventory.transferred", sku.getTenantId(), sku.getVendorId(),
                Map.of("skuId", skuId, "fromWarehouseId", fromWarehouseId, "toWarehouseId", toWarehouseId, "quantity", quantity),
                user.sub(), user.email(), requestId, ipAddress);
        invalidateAnalyticsCache();

        return Map.of("source", enrichSingle(src), "destination", enrichSingle(dest), "movement", mv);
    }

    public String findWarehouseWithStock(String skuId, int quantity) {
        List<InventoryLevel> levels = inventoryRepo.findBySkuId(skuId);
        return levels.stream()
                .filter(l -> l.getState() != InventoryState.DISCONTINUED && (l.getQuantity() - l.getReservedQuantity()) >= quantity)
                .sorted((a, b) -> Integer.compare(b.getQuantity() - b.getReservedQuantity(), a.getQuantity() - a.getReservedQuantity()))
                .map(InventoryLevel::getWarehouseId)
                .findFirst()
                .orElse(null);
    }

    public String findWarehouseWithReservedStock(String skuId, int quantity) {
        List<InventoryLevel> levels = inventoryRepo.findBySkuId(skuId);
        return levels.stream()
                .filter(l -> l.getReservedQuantity() >= quantity)
                .sorted((a, b) -> Integer.compare(b.getReservedQuantity(), a.getReservedQuantity()))
                .map(InventoryLevel::getWarehouseId)
                .findFirst()
                .orElseGet(() -> levels.stream()
                        .filter(l -> l.getReservedQuantity() > 0)
                        .sorted((a, b) -> Integer.compare(b.getReservedQuantity(), a.getReservedQuantity()))
                        .map(InventoryLevel::getWarehouseId)
                        .findFirst()
                        .orElse(null));
    }

    private InventoryState computeState(InventoryLevel level) {
        int available = level.getQuantity() - level.getReservedQuantity();
        if (available <= 0) {
            return level.getReservedQuantity() > 0 && level.getQuantity() > 0
                    ? InventoryState.RESERVED
                    : InventoryState.OUT_OF_STOCK;
        }
        if (available <= level.getReorderPoint()) {
            return InventoryState.LOW_STOCK;
        }
        return InventoryState.IN_STOCK;
    }

    private InventoryLevel createEmptyLevel(Sku sku, Warehouse wh) {
        InventoryLevel level = new InventoryLevel();
        level.setId("inv_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
        level.setTenantId(sku.getTenantId());
        level.setVendorId(sku.getVendorId());
        level.setSkuId(sku.getId());
        level.setWarehouseId(wh.getId());
        level.setQuantity(0);
        level.setReservedQuantity(0);
        level.setReorderPoint(10);
        level.setState(InventoryState.OUT_OF_STOCK);
        return level;
    }

    private StockMovement recordMovement(Sku sku, String whId, String targetWhId, MovementType type,
                                         int qty, int prevQty, int newQty, String reason, String refId, String initiator) {
        StockMovement m = new StockMovement();
        m.setId("mov_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
        m.setTenantId(sku.getTenantId());
        m.setVendorId(sku.getVendorId());
        m.setSkuId(sku.getId());
        m.setWarehouseId(whId);
        m.setTargetWarehouseId(targetWhId);
        m.setType(type);
        m.setQuantity(qty);
        m.setPreviousQty(prevQty);
        m.setNewQty(newQty);
        m.setReason(reason != null ? reason : "");
        m.setReferenceId(refId);
        m.setInitiatedBy(initiator != null ? initiator : "system");
        return movementRepo.save(m);
    }

    private List<Map<String, Object>> enrichLevels(List<InventoryLevel> levels) {
        if (levels.isEmpty()) return List.of();
        Map<String, Sku> skuMap = new HashMap<>();
        skuRepo.findAllById(levels.stream().map(InventoryLevel::getSkuId).distinct().toList())
                .forEach(s -> skuMap.put(s.getId(), s));

        Map<String, Product> prodMap = new HashMap<>();
        List<String> prodIds = skuMap.values().stream().map(Sku::getProductId).distinct().toList();
        productRepo.findAllById(prodIds).forEach(p -> prodMap.put(p.getId(), p));

        Map<String, Warehouse> whMap = new HashMap<>();
        warehouseRepo.findAllById(levels.stream().map(InventoryLevel::getWarehouseId).distinct().toList())
                .forEach(w -> whMap.put(w.getId(), w));

        List<Map<String, Object>> out = new ArrayList<>();
        for (InventoryLevel il : levels) {
            Sku sku = skuMap.get(il.getSkuId());
            Product prod = sku != null ? prodMap.get(sku.getProductId()) : null;
            Warehouse wh = whMap.get(il.getWarehouseId());
            out.add(toDto(il, sku, prod, wh));
        }
        return out;
    }

    private Map<String, Object> enrichSingle(InventoryLevel il) {
        Sku sku = skuRepo.findById(il.getSkuId()).orElse(null);
        Product prod = sku != null ? productRepo.findById(sku.getProductId()).orElse(null) : null;
        Warehouse wh = warehouseRepo.findById(il.getWarehouseId()).orElse(null);
        return toDto(il, sku, prod, wh);
    }

    private Map<String, Object> toDto(InventoryLevel il, Sku sku, Product prod, Warehouse wh) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", il.getId());
        m.put("tenantId", il.getTenantId());
        m.put("vendorId", il.getVendorId());
        m.put("skuId", il.getSkuId());
        m.put("warehouseId", il.getWarehouseId());
        m.put("quantity", il.getQuantity());
        m.put("reservedQuantity", il.getReservedQuantity());
        m.put("availableQuantity", Math.max(0, il.getQuantity() - il.getReservedQuantity()));
        m.put("reorderPoint", il.getReorderPoint());
        m.put("state", il.getState().name());
        m.put("expiryDate", il.getExpiryDate() != null ? il.getExpiryDate().toString() : null);
        m.put("updatedAt", il.getUpdatedAt().toString());
        m.put("skuCode", sku != null ? sku.getSkuCode() : il.getSkuId());
        m.put("productName", prod != null ? prod.getName() : "Unknown Product");
        m.put("warehouseName", wh != null ? wh.getName() : il.getWarehouseId());
        m.put("warehouseCode", wh != null ? wh.getCode() : "");
        m.put("_links", Map.of(
                "self", Map.of("href", "/api/v1/inventory/" + il.getSkuId() + "/levels"),
                "adjust", Map.of("href", "/api/v1/inventory/" + il.getSkuId() + "/adjust"),
                "reserve", Map.of("href", "/api/v1/inventory/" + il.getSkuId() + "/reserve"),
                "movements", Map.of("href", "/api/v1/inventory/movements/" + il.getSkuId())
        ));
        return m;
    }

    private String blankToNull(String s) {
        return (s == null || s.isBlank()) ? null : s;
    }
}
