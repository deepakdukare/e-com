package com.commercecore.repository;

import com.commercecore.domain.Vendor;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.Optional;

public interface VendorRepository extends JpaRepository<Vendor, String> {
    Optional<Vendor> findBySlug(String slug);
}
