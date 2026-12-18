package com.commercecore.domain;

import com.commercecore.domain.Enums.MovementType;
import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "stock_movements", indexes = {
    @Index(name = "idx_movements_sku_created", columnList = "sku_id,created_at"),
    @Index(name = "idx_movements_warehouse", columnList = "warehouse_id"),
    @Index(name = "idx_movements_tenant_vendor", columnList = "tenant_id,vendor_id,created_at")
})
public class StockMovement {
    @Id
    private String id;

    @Column(name = "tenant_id", nullable = false)
    private String tenantId;

    @Column(name = "vendor_id", nullable = false)
    private String vendorId;

    @Column(name = "sku_id", nullable = false)
    private String skuId;

    @Column(name = "warehouse_id", nullable = false)
    private String warehouseId;

    @Column(name = "target_warehouse_id")
    private String targetWarehouseId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MovementType type;

    @Column(nullable = false)
    private int quantity;

    @Column(name = "previous_qty", nullable = false)
    private int previousQty;

    @Column(name = "new_qty", nullable = false)
    private int newQty;

    @Column(nullable = false)
    private String reason = "";

    @Column(name = "reference_id")
    private String referenceId;

    @Column(name = "initiated_by", nullable = false)
    private String initiatedBy;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt = Instant.now();

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public String getTenantId() { return tenantId; }
    public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getVendorId() { return vendorId; }
    public void setVendorId(String vendorId) { this.vendorId = vendorId; }
    public String getSkuId() { return skuId; }
    public void setSkuId(String skuId) { this.skuId = skuId; }
    public String getWarehouseId() { return warehouseId; }
    public void setWarehouseId(String warehouseId) { this.warehouseId = warehouseId; }
    public String getTargetWarehouseId() { return targetWarehouseId; }
    public void setTargetWarehouseId(String targetWarehouseId) { this.targetWarehouseId = targetWarehouseId; }
    public MovementType getType() { return type; }
    public void setType(MovementType type) { this.type = type; }
    public int getQuantity() { return quantity; }
    public void setQuantity(int quantity) { this.quantity = quantity; }
    public int getPreviousQty() { return previousQty; }
    public void setPreviousQty(int previousQty) { this.previousQty = previousQty; }
    public int getNewQty() { return newQty; }
    public void setNewQty(int newQty) { this.newQty = newQty; }
    public String getReason() { return reason; }
    public void setReason(String reason) { this.reason = reason; }
    public String getReferenceId() { return referenceId; }
    public void setReferenceId(String referenceId) { this.referenceId = referenceId; }
    public String getInitiatedBy() { return initiatedBy; }
    public void setInitiatedBy(String initiatedBy) { this.initiatedBy = initiatedBy; }
    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
}
