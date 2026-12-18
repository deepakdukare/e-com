package com.commercecore.repository;

import com.commercecore.domain.PriceHistory;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface PriceHistoryRepository extends JpaRepository<PriceHistory, String> {
    List<PriceHistory> findBySkuIdOrderByCreatedAtDesc(String skuId);
}
