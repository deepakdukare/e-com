package com.commercecore.repository;

import com.commercecore.domain.NotificationOutbox;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface NotificationOutboxRepository extends JpaRepository<NotificationOutbox, String> {
    List<NotificationOutbox> findByVendorIdOrderByCreatedAtDesc(String vendorId, Pageable pageable);
    List<NotificationOutbox> findAllByOrderByCreatedAtDesc(Pageable pageable);
}
