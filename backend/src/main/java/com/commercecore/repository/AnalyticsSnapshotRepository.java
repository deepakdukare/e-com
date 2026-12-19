package com.commercecore.repository;

import com.commercecore.domain.AnalyticsSnapshot;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface AnalyticsSnapshotRepository extends JpaRepository<AnalyticsSnapshot, String> {
    Optional<AnalyticsSnapshot> findByVendorIdAndSnapshotDate(String vendorId, String snapshotDate);
    List<AnalyticsSnapshot> findByVendorIdOrderBySnapshotDateAsc(String vendorId);
    List<AnalyticsSnapshot> findAllByOrderBySnapshotDateAsc();
}
