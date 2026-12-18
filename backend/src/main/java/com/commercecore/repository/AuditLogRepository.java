package com.commercecore.repository;

import com.commercecore.domain.AuditLog;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.time.Instant;
import java.util.List;

public interface AuditLogRepository extends JpaRepository<AuditLog, String> {
    @Query("SELECT a FROM AuditLog a WHERE " +
           "(:vendorId IS NULL OR a.vendorId = :vendorId) AND " +
           "(:entityType IS NULL OR a.entityType = :entityType) " +
           "ORDER BY a.createdAt DESC")
    List<AuditLog> filterLogs(@Param("vendorId") String vendorId,
                              @Param("entityType") String entityType,
                              Pageable pageable);

    List<AuditLog> findByCreatedAtBefore(Instant cutoff);
}
