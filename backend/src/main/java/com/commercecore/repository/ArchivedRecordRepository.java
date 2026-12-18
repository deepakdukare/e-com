package com.commercecore.repository;

import com.commercecore.domain.ArchivedRecord;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ArchivedRecordRepository extends JpaRepository<ArchivedRecord, String> {
}
