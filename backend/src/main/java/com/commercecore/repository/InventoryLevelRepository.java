package com.commercecore.repository;

import com.commercecore.domain.Enums.InventoryState;
import com.commercecore.domain.InventoryLevel;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface InventoryLevelRepository extends JpaRepository<InventoryLevel, String> {
    Optional<InventoryLevel> findBySkuIdAndWarehouseId(String skuId, String warehouseId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT il FROM InventoryLevel il WHERE il.skuId = :skuId AND il.warehouseId = :warehouseId")
    Optional<InventoryLevel> findBySkuIdAndWarehouseIdForUpdate(@Param("skuId") String skuId,
                                                                  @Param("warehouseId") String warehouseId);

    List<InventoryLevel> findBySkuId(String skuId);
    List<InventoryLevel> findByVendorIdOrderByUpdatedAtDesc(String vendorId);

    @Query("SELECT il FROM InventoryLevel il WHERE " +
           "(:vendorId IS NULL OR il.vendorId = :vendorId) AND " +
           "(:warehouseId IS NULL OR il.warehouseId = :warehouseId) AND " +
           "(:state IS NULL OR il.state = :state) " +
           "ORDER BY il.updatedAt DESC")
    List<InventoryLevel> filterLevels(@Param("vendorId") String vendorId,
                                      @Param("warehouseId") String warehouseId,
                                      @Param("state") InventoryState state);

    @Query("SELECT il FROM InventoryLevel il WHERE " +
           "(:vendorId IS NULL OR il.vendorId = :vendorId) AND " +
           "(il.state IN ('LOW_STOCK', 'OUT_OF_STOCK') OR (il.expiryDate IS NOT NULL AND il.expiryDate <= :expiryCutoff AND il.quantity > 0)) " +
           "ORDER BY il.quantity ASC")
    List<InventoryLevel> findAlerts(@Param("vendorId") String vendorId,
                                    @Param("expiryCutoff") Instant expiryCutoff);
}
