package com.commercecore.repository;

import com.commercecore.domain.Category;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface CategoryRepository extends JpaRepository<Category, String> {
    List<Category> findByTenantIdOrderByNameAsc(String tenantId);
    List<Category> findAllByOrderByNameAsc();
    Optional<Category> findByTenantIdAndSlug(String tenantId, String slug);
}
