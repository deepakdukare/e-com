package com.commercecore.repository;

import com.commercecore.domain.Enums.OrderStatus;
import com.commercecore.domain.Order;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface OrderRepository extends JpaRepository<Order, String> {
    Optional<Order> findByIdAndVendorId(String id, String vendorId);
    Optional<Order> findByOrderNumber(String orderNumber);
    List<Order> findByVendorId(String vendorId);

    @Query("SELECT o FROM Order o WHERE o.vendorId = :vendorId " +
           "AND (:status IS NULL OR o.status = :status) " +
           "AND (:customerId IS NULL OR o.customerId = :customerId) " +
           "ORDER BY o.createdAt DESC")
    List<Order> findOrders(@Param("vendorId") String vendorId,
                           @Param("status") OrderStatus status,
                           @Param("customerId") String customerId,
                           Pageable pageable);

    @Query("SELECT o FROM Order o WHERE o.status IN ('DELIVERED', 'CANCELLED', 'RETURNED') AND o.updatedAt < :cutoff")
    List<Order> findArchivableOrders(@Param("cutoff") Instant cutoff);

    @Query("SELECT COUNT(oi) FROM OrderItem oi WHERE oi.skuId IN (SELECT s.id FROM Sku s WHERE s.productId = :productId)")
    long countOrderItemsByProductId(@Param("productId") String productId);
}
