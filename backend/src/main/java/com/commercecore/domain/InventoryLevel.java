package com.commercecore.domain;

import com.commercecore.domain.Enums.InventoryState;
import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "inventory_levels", uniqueConstraints = {
    @UniqueConstraint(name = "uk_inv_sku_wh", columnNames = {"sku_id", "warehouse_id"})
}, indexes = {
    @Index(name = "idx_inv_tenant_wh_qty", columnList = "tenant_id,warehouse_id,quantity"),
    @Index(name = "idx_inv_sku_id", columnList = "sku_id"),
    @Index(name = "idx_inv_warehouse_id", columnList = "warehouse_id"),
    @Index(name = "idx_inv_vendor_id", columnList = "vendor_id"),
    @Index(name = "idx_inv_quantity", columnList = "quantity"),
    @Index(name = "idx_inv_vendor_state", columnList = "vendor_id,state"),
    @Index(name = "idx_inv_wh_qty", columnList = "warehouse_id,quantity")
})
public class InventoryLevel {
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

    @Column(nullable = false)
    private int quantity = 0;

    @Column(name = "reserved_quantity", nullable = false)
    private int reservedQuantity = 0;

    @Column(name = "reorder_point", nullable = false)
    private int reorderPoint = 10;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private InventoryState state = InventoryState.IN_STOCK;

    @Column(name = "expiry_date")
    private Instant expiryDate;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt = Instant.now();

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
    public int getQuantity() { return quantity; }
    public void setQuantity(int quantity) { this.quantity = quantity; }
    public int getReservedQuantity() { return reservedQuantity; }
    public void setReservedQuantity(int reservedQuantity) { this.reservedQuantity = reservedQuantity; }
    public int getReorderPoint() { return reorderPoint; }
    public void setReorderPoint(int reorderPoint) { this.reorderPoint = reorderPoint; }
    public InventoryState getState() { return state; }
    public void setState(InventoryState state) { this.state = state; }
    public Instant getExpiryDate() { return expiryDate; }
    public void setExpiryDate(Instant expiryDate) { this.expiryDate = expiryDate; }
    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
