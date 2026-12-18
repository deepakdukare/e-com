package com.commercecore.repository;

import com.commercecore.domain.Enums.ProductStatus;
import com.commercecore.domain.Product;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface ProductRepository extends JpaRepository<Product, String> {
    Optional<Product> findByIdAndVendorIdAndDeletedAtIsNull(String id, String vendorId);
    Optional<Product> findByVendorIdAndSkuAndDeletedAtIsNull(String vendorId, String sku);

    @Query("SELECT p FROM Product p WHERE p.vendorId = :vendorId AND p.deletedAt IS NULL " +
           "AND (:status IS NULL OR p.status = :status) " +
           "ORDER BY p.createdAt DESC, p.id DESC")
    List<Product> findFirstPage(@Param("vendorId") String vendorId,
                                @Param("status") ProductStatus status,
                                Pageable pageable);

    @Query("SELECT p FROM Product p WHERE p.vendorId = :vendorId AND p.deletedAt IS NULL " +
           "AND (:status IS NULL OR p.status = :status) " +
           "AND (p.createdAt < :cursorCreatedAt OR (p.createdAt = :cursorCreatedAt AND p.id < :cursorId)) " +
           "ORDER BY p.createdAt DESC, p.id DESC")
    List<Product> findAfterCursor(@Param("vendorId") String vendorId,
                                  @Param("status") ProductStatus status,
                                  @Param("cursorCreatedAt") Instant cursorCreatedAt,
                                  @Param("cursorId") String cursorId,
                                  Pageable pageable);

    @Query("SELECT DISTINCT p FROM Product p LEFT JOIN Sku s ON s.productId = p.id " +
           "WHERE p.vendorId = :vendorId AND p.deletedAt IS NULL " +
           "AND (:status IS NULL OR p.status = :status) " +
           "AND (LOWER(p.name) LIKE :q OR LOWER(p.description) LIKE :q OR LOWER(p.sku) LIKE :q OR LOWER(s.skuCode) LIKE :q) " +
           "ORDER BY p.createdAt DESC")
    List<Product> searchProducts(@Param("vendorId") String vendorId,
                                 @Param("status") ProductStatus status,
                                 @Param("q") String q,
                                 Pageable pageable);

    @Query("SELECT p FROM Product p WHERE (p.status = 'ARCHIVED' OR p.deletedAt IS NOT NULL) AND p.updatedAt < :cutoff")
    List<Product> findArchivableProducts(@Param("cutoff") Instant cutoff);
}
