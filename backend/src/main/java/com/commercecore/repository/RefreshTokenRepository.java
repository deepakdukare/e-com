package com.commercecore.repository;

import com.commercecore.domain.RefreshToken;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface RefreshTokenRepository extends JpaRepository<RefreshToken, String> {
    Optional<RefreshToken> findByTokenHash(String tokenHash);
    List<RefreshToken> findByFamilyIdAndRevokedAtIsNull(String familyId);
    List<RefreshToken> findByUserIdAndRevokedAtIsNull(String userId);
}
