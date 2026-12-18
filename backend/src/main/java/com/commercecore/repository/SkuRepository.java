package com.commercecore.repository;

import com.commercecore.domain.Sku;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface SkuRepository extends JpaRepository<Sku, String> {
    List<Sku> findByProductIdOrderByCreatedAtAsc(String productId);
    List<Sku> findByProductIdInOrderByCreatedAtAsc(List<String> productIds);
    Optional<Sku> findByVendorIdAndSkuCode(String vendorId, String skuCode);
    List<Sku> findByVendorId(String vendorId);
}
