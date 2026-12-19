package com.commercecore.repository;

import com.commercecore.domain.Shipment;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface ShipmentRepository extends JpaRepository<Shipment, String> {
    List<Shipment> findByOrderVendorId(String vendorId);
}
