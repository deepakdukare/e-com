package com.commercecore.repository;

import com.commercecore.domain.Enums.MovementType;
import com.commercecore.domain.StockMovement;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.util.List;

public interface StockMovementRepository extends JpaRepository<StockMovement, String> {
    @Query("SELECT m FROM StockMovement m WHERE m.skuId = :skuId " +
           "AND (:warehouseId IS NULL OR m.warehouseId = :warehouseId) " +
           "AND (:type IS NULL OR m.type = :type) " +
           "ORDER BY m.createdAt DESC")
    List<StockMovement> findMovements(@Param("skuId") String skuId,
                                      @Param("warehouseId") String warehouseId,
                                      @Param("type") MovementType type,
                                      Pageable pageable);

    List<StockMovement> findByVendorId(String vendorId);
}
