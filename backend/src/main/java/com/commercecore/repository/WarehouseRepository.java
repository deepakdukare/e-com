package com.commercecore.repository;

import com.commercecore.domain.Warehouse;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface WarehouseRepository extends JpaRepository<Warehouse, String> {
    List<Warehouse> findByVendorIdOrderByCreatedAtAsc(String vendorId);
    Optional<Warehouse> findByVendorIdAndCode(String vendorId, String code);
}
