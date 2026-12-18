package com.commercecore.repository;

import com.commercecore.domain.JwtSigningKey;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface JwtSigningKeyRepository extends JpaRepository<JwtSigningKey, String> {
    List<JwtSigningKey> findAllByOrderByCreatedAtAsc();
    Optional<JwtSigningKey> findFirstByActiveTrueOrderByCreatedAtDesc();
}
