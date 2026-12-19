package com.commercecore.domain;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;

@Entity
@Table(name = "analytics_daily_snapshots", uniqueConstraints = {
    @UniqueConstraint(name = "uk_etl_vendor_date", columnNames = {"vendor_id", "snapshot_date"})
}, indexes = {
    @Index(name = "idx_etl_tenant_date", columnList = "tenant_id, snapshot_date")
})
public class AnalyticsSnapshot {

    @Id
    private String id;

    @Column(name = "tenant_id", nullable = false)
    private String tenantId;

    @Column(name = "vendor_id", nullable = false)
    private String vendorId;

    @Column(name = "snapshot_date", nullable = false, length = 16)
    private String snapshotDate;

    @Column(name = "total_orders", nullable = false)
    private int totalOrders;

    @Column(name = "fulfilled_orders", nullable = false)
    private int fulfilledOrders;

    @Column(name = "gross_revenue", nullable = false, precision = 12, scale = 2)
    private BigDecimal grossRevenue = BigDecimal.ZERO;

    @Column(name = "cogs", nullable = false, precision = 12, scale = 2)
    private BigDecimal cogs = BigDecimal.ZERO;

    @Column(name = "units_on_hand", nullable = false)
    private int unitsOnHand;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt = Instant.now();

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public String getTenantId() { return tenantId; }
    public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getVendorId() { return vendorId; }
    public void setVendorId(String vendorId) { this.vendorId = vendorId; }
    public String getSnapshotDate() { return snapshotDate; }
    public void setSnapshotDate(String snapshotDate) { this.snapshotDate = snapshotDate; }
    public int getTotalOrders() { return totalOrders; }
    public void setTotalOrders(int totalOrders) { this.totalOrders = totalOrders; }
    public int getFulfilledOrders() { return fulfilledOrders; }
    public void setFulfilledOrders(int fulfilledOrders) { this.fulfilledOrders = fulfilledOrders; }
    public BigDecimal getGrossRevenue() { return grossRevenue; }
    public void setGrossRevenue(BigDecimal grossRevenue) { this.grossRevenue = grossRevenue; }
    public BigDecimal getCogs() { return cogs; }
    public void setCogs(BigDecimal cogs) { this.cogs = cogs; }
    public int getUnitsOnHand() { return unitsOnHand; }
    public void setUnitsOnHand(int unitsOnHand) { this.unitsOnHand = unitsOnHand; }
    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
