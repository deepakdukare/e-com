package com.commercecore.service;

import com.commercecore.config.AppProperties;
import com.commercecore.domain.AuditLog;
import com.commercecore.domain.Enums.UserRole;
import com.commercecore.domain.RefreshToken;
import com.commercecore.domain.User;
import com.commercecore.domain.Vendor;
import com.commercecore.events.DomainEventBus;
import com.commercecore.exception.ApiException;
import com.commercecore.repository.AuditLogRepository;
import com.commercecore.repository.RefreshTokenRepository;
import com.commercecore.repository.UserRepository;
import com.commercecore.repository.VendorRepository;
import com.commercecore.security.AuthPrincipal;
import com.commercecore.security.JwtKeyRing;
import com.commercecore.security.MfaTotpHelper;
import com.commercecore.security.RbacGuard;
import com.commercecore.security.SecurityFilters;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.data.domain.PageRequest;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;

@Service
public class AuthService {

    private final UserRepository userRepository;
    private final VendorRepository vendorRepository;
    private final RefreshTokenRepository refreshTokenRepository;
    private final AuditLogRepository auditLogRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtKeyRing jwtKeyRing;
    private final RbacGuard rbacGuard;
    private final AppProperties props;
    private final DomainEventBus eventBus;
    private final ObjectMapper objectMapper;
    private final SecureRandom random = new SecureRandom();

    public AuthService(UserRepository userRepository,
                       VendorRepository vendorRepository,
                       RefreshTokenRepository refreshTokenRepository,
                       AuditLogRepository auditLogRepository,
                       PasswordEncoder passwordEncoder,
                       JwtKeyRing jwtKeyRing,
                       RbacGuard rbacGuard,
                       AppProperties props,
                       DomainEventBus eventBus,
                       ObjectMapper objectMapper) {
        this.userRepository = userRepository;
        this.vendorRepository = vendorRepository;
        this.refreshTokenRepository = refreshTokenRepository;
        this.auditLogRepository = auditLogRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtKeyRing = jwtKeyRing;
        this.rbacGuard = rbacGuard;
        this.props = props;
        this.eventBus = eventBus;
        this.objectMapper = objectMapper;
    }

    @Transactional
    public Map<String, Object> login(String email, String password, String mfaCode, String requestId, String ipAddress) {
        if (email == null || password == null || email.isBlank() || password.isBlank()) {
            throw ApiException.badRequest("VALIDATION_ERROR", "Email and password are required");
        }
        User user = userRepository.findByEmailIgnoreCase(email.trim())
                .orElseThrow(() -> ApiException.unauthorized("Invalid email or password"));
        if (!user.isActive() || !passwordEncoder.matches(password, user.getPasswordHash())) {
            throw ApiException.unauthorized("Invalid email or password");
        }
        if (props.isMfaRequiredForRole(user.getRole()) && !user.isMfaEnabled()) {
            throw new ApiException(org.springframework.http.HttpStatus.FORBIDDEN, "MFA_ENROLLMENT_REQUIRED",
                    "MFA enrollment is mandatory for " + user.getRole() + " in this profile");
        }
        if (user.isMfaEnabled()) {
            if (mfaCode == null || mfaCode.isBlank()) {
                throw new ApiException(org.springframework.http.HttpStatus.UNAUTHORIZED, "MFA_REQUIRED", "MFA verification code is required");
            }
            if (!MfaTotpHelper.verifyCode(user.getMfaSecret(), mfaCode.trim())) {
                throw new ApiException(org.springframework.http.HttpStatus.UNAUTHORIZED, "MFA_INVALID", "Invalid MFA verification code");
            }
        }
        return issueTokenBundle(user, null, requestId, ipAddress, "auth.login");
    }

    @Transactional
    public Map<String, Object> register(String name, String email, String password, String roleStr, String vendorId,
                                        String requestId, String ipAddress) {
        if (name == null || name.isBlank() || email == null || email.isBlank() || password == null || password.length() < 6) {
            throw ApiException.badRequest("VALIDATION_ERROR", "Valid name, email, and password (min 6 chars) are required");
        }
        if (userRepository.findByEmailIgnoreCase(email.trim()).isPresent()) {
            throw ApiException.conflict("EMAIL_EXISTS", "Email already registered");
        }
        if (roleStr != null && !roleStr.isBlank()) {
            try {
                UserRole requested = UserRole.valueOf(roleStr.trim().toUpperCase());
                if (requested != UserRole.CUSTOMER) {
                    throw ApiException.forbidden(
                            "Self-registration is restricted to CUSTOMER accounts; vendor/staff accounts must be provisioned by an administrator or vendor owner");
                }
            } catch (IllegalArgumentException e) {
                throw ApiException.badRequest("VALIDATION_ERROR", "Invalid role: " + roleStr);
            }
        }
        if (vendorId != null && !vendorId.isBlank()) {
            throw ApiException.forbidden("Customer self-registration cannot bind to a vendor tenant");
        }

        UserRole role = UserRole.CUSTOMER;
        String resolvedTenant = "platform";
        String resolvedVendor = null;

        User user = new User();
        user.setId("usr_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
        user.setName(SecurityFilters.sanitizeHtml(name.trim()));
        user.setEmail(email.trim().toLowerCase());
        user.setPasswordHash(passwordEncoder.encode(password));
        user.setRole(role);
        user.setTenantId(resolvedTenant);
        user.setVendorId(resolvedVendor);
        user.setAssignedWarehouseIds("[]");
        user.setActive(true);
        userRepository.save(user);

        return issueTokenBundle(user, null, requestId, ipAddress, "auth.register");
    }

    @Transactional
    public Map<String, Object> provisionVendorUser(AuthPrincipal actor, String vendorId, Map<String, Object> body,
                                                   String requestId, String ipAddress) {
        rbacGuard.requireAnyRole(actor, UserRole.ADMIN, UserRole.VENDOR_OWNER);
        rbacGuard.enforceVendorScope(actor, vendorId, false);

        String name = body.get("name") != null ? String.valueOf(body.get("name")) : null;
        String email = body.get("email") != null ? String.valueOf(body.get("email")) : null;
        String password = body.get("password") != null ? String.valueOf(body.get("password")) : null;
        String roleStr = body.get("role") != null ? String.valueOf(body.get("role")) : UserRole.VENDOR_MANAGER.name();
        if (name == null || name.isBlank() || email == null || email.isBlank() || password == null || password.length() < 8) {
            throw ApiException.badRequest("VALIDATION_ERROR", "Valid name, email, and password (min 8 chars) are required");
        }
        if (userRepository.findByEmailIgnoreCase(email.trim()).isPresent()) {
            throw ApiException.conflict("EMAIL_EXISTS", "Email already registered");
        }

        UserRole targetRole;
        try {
            targetRole = UserRole.valueOf(roleStr.trim().toUpperCase());
        } catch (IllegalArgumentException e) {
            throw ApiException.badRequest("VALIDATION_ERROR", "Invalid role: " + roleStr);
        }
        if (targetRole == UserRole.ADMIN || targetRole == UserRole.CUSTOMER) {
            throw ApiException.forbidden("Vendor provisioning supports VENDOR_OWNER, VENDOR_MANAGER, and WAREHOUSE_MANAGER only");
        }
        if (targetRole == UserRole.VENDOR_OWNER && !actor.isAdmin()) {
            throw ApiException.forbidden("Only platform ADMIN may provision a VENDOR_OWNER");
        }

        Vendor vendor = vendorRepository.findById(vendorId)
                .orElseThrow(() -> ApiException.notFound("Vendor not found"));

        String warehousesJson = "[]";
        if (body.get("assignedWarehouseIds") instanceof List<?> rawWh) {
            try {
                List<String> whIds = rawWh.stream().map(String::valueOf).toList();
                warehousesJson = objectMapper.writeValueAsString(whIds);
            } catch (Exception ignored) {
            }
        }

        User user = new User();
        user.setId("usr_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
        user.setName(SecurityFilters.sanitizeHtml(name.trim()));
        user.setEmail(email.trim().toLowerCase());
        user.setPasswordHash(passwordEncoder.encode(password));
        user.setRole(targetRole);
        user.setTenantId(vendor.getTenantId());
        user.setVendorId(vendor.getId());
        user.setAssignedWarehouseIds(warehousesJson);
        user.setActive(true);
        userRepository.save(user);

        eventBus.publish("user.provisioned", vendor.getTenantId(), vendor.getId(),
                Map.of("id", user.getId(), "email", user.getEmail(), "role", user.getRole().name()),
                actor.sub(), actor.email(), requestId, ipAddress);

        return principalToMap(toPrincipal(user));
    }

    @Transactional(noRollbackFor = ApiException.class)
    public Map<String, Object> refresh(String rawRefreshToken, String requestId, String ipAddress) {
        if (rawRefreshToken == null || rawRefreshToken.isBlank()) {
            throw ApiException.unauthorized("Missing refresh token");
        }
        String hash = sha256(rawRefreshToken);
        RefreshToken existing = refreshTokenRepository.findByTokenHash(hash)
                .orElseThrow(() -> ApiException.unauthorized("Invalid refresh token"));

        if (existing.getRevokedAt() != null) {
            // Reuse detected: revoke entire family
            List<RefreshToken> family = refreshTokenRepository.findByFamilyIdAndRevokedAtIsNull(existing.getFamilyId());
            Instant now = Instant.now();
            for (RefreshToken rt : family) {
                rt.setRevokedAt(now);
                refreshTokenRepository.save(rt);
            }
            eventBus.publish("auth.refresh_reuse_detected", "platform", null,
                    Map.of("userId", existing.getUserId(), "familyId", existing.getFamilyId()),
                    existing.getUserId(), null, requestId, ipAddress);
            throw ApiException.unauthorized("Refresh token reuse detected; session family revoked");
        }

        if (existing.getExpiresAt().isBefore(Instant.now())) {
            throw ApiException.unauthorized("Refresh token expired");
        }
        if (existing.getLastActiveAt() != null
                && existing.getLastActiveAt().plus(props.getSessionIdleTimeoutMinutes(), ChronoUnit.MINUTES).isBefore(Instant.now())) {
            existing.setRevokedAt(Instant.now());
            refreshTokenRepository.save(existing);
            throw ApiException.unauthorized("Session timed out after " + props.getSessionIdleTimeoutMinutes() + " minutes of inactivity");
        }

        User user = userRepository.findById(existing.getUserId())
                .orElseThrow(() -> ApiException.unauthorized("User not found"));
        if (!user.isActive()) {
            throw ApiException.unauthorized("User inactive");
        }

        existing.setRevokedAt(Instant.now());
        refreshTokenRepository.save(existing);

        return issueTokenBundle(user, existing.getFamilyId(), requestId, ipAddress, "auth.refresh");
    }

    @Transactional
    public void logout(String rawRefreshToken) {
        if (rawRefreshToken == null || rawRefreshToken.isBlank()) return;
        refreshTokenRepository.findByTokenHash(sha256(rawRefreshToken)).ifPresent(rt -> {
            rt.setRevokedAt(Instant.now());
            refreshTokenRepository.save(rt);
        });
    }

    @Transactional
    public AuthPrincipal updateProfile(AuthPrincipal current, String newName, String requestId, String ipAddress) {
        rbacGuard.requireAuthenticated(current);
        if (newName == null || newName.isBlank()) {
            throw ApiException.badRequest("VALIDATION_ERROR", "Name is required");
        }
        User user = userRepository.findById(current.sub())
                .orElseThrow(() -> ApiException.notFound("User not found"));
        user.setName(SecurityFilters.sanitizeHtml(newName.trim()));
        user.setUpdatedAt(Instant.now());
        userRepository.save(user);

        eventBus.publish("user.profile_updated", user.getTenantId(), user.getVendorId(),
                Map.of("id", user.getId(), "name", user.getName()),
                user.getId(), user.getEmail(), requestId, ipAddress);

        return toPrincipal(user);
    }

    public Map<String, Object> rotateKey(AuthPrincipal current, String requestId, String ipAddress) {
        rbacGuard.requireAnyRole(current, UserRole.ADMIN);
        String newKid = jwtKeyRing.rotateKey();
        eventBus.publish("security.jwt_key_rotated", "platform", null,
                Map.of("activeKid", newKid), current.sub(), current.email(), requestId, ipAddress);
        return Map.of("activeKid", newKid, "keyIds", jwtKeyRing.getKeyIds());
    }

    public Map<String, Object> exportMyData(AuthPrincipal current) {
        rbacGuard.requireAuthenticated(current);
        User user = userRepository.findById(current.sub())
                .orElseThrow(() -> ApiException.notFound("User not found"));
        List<AuditLog> logs = auditLogRepository.filterLogs(user.getVendorId(), null, PageRequest.of(0, 100))
                .stream()
                .filter(l -> user.getId().equals(l.getUserId()) || user.getEmail().equalsIgnoreCase(l.getUserEmail()))
                .toList();

        Map<String, Object> subject = new LinkedHashMap<>();
        subject.put("id", user.getId());
        subject.put("email", user.getEmail());
        subject.put("name", user.getName());
        subject.put("role", user.getRole().name());
        subject.put("vendorId", user.getVendorId());
        subject.put("tenantId", user.getTenantId());
        subject.put("createdAt", user.getCreatedAt().toString());

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("exportedAt", Instant.now().toString());
        res.put("gdprSubject", subject);
        res.put("auditRecords", logs);
        return res;
    }

    @Transactional
    public Map<String, Object> enableMfa(AuthPrincipal current, String requestId, String ipAddress) {
        rbacGuard.requireAuthenticated(current);
        User user = userRepository.findById(current.sub())
                .orElseThrow(() -> ApiException.notFound("User not found"));
        String secret = MfaTotpHelper.generateSecret();
        user.setMfaSecret(secret);
        user.setMfaEnabled(true);
        user.setUpdatedAt(Instant.now());
        userRepository.save(user);

        eventBus.publish("security.mfa_enabled", user.getTenantId(), user.getVendorId(),
                Map.of("id", user.getId(), "email", user.getEmail()),
                user.getId(), user.getEmail(), requestId, ipAddress);

        return Map.of(
                "mfaEnabled", true,
                "secret", secret,
                "otpauthUri", "otpauth://totp/CommerceCore:" + user.getEmail() + "?secret=" + secret + "&issuer=CommerceCore"
        );
    }

    public Map<String, Object> verifyMfa(AuthPrincipal current, String code) {
        rbacGuard.requireAuthenticated(current);
        User user = userRepository.findById(current.sub())
                .orElseThrow(() -> ApiException.notFound("User not found"));
        boolean valid = user.isMfaEnabled() && MfaTotpHelper.verifyCode(user.getMfaSecret(), code);
        if (!valid) {
            throw ApiException.unauthorized("Invalid MFA verification code");
        }
        return Map.of("verified", true);
    }

    @Transactional
    public Map<String, Object> eraseMyData(AuthPrincipal current, String requestId, String ipAddress) {
        rbacGuard.requireAuthenticated(current);
        User user = userRepository.findById(current.sub())
                .orElseThrow(() -> ApiException.notFound("User not found"));
        String originalEmail = user.getEmail();
        user.setName("GDPR Anonymized User");
        user.setEmail("deleted_" + user.getId() + "@anonymized.gdpr");
        user.setActive(false);
        user.setMfaEnabled(false);
        user.setMfaSecret(null);
        user.setUpdatedAt(Instant.now());
        userRepository.save(user);

        Instant now = Instant.now();
        for (RefreshToken rt : refreshTokenRepository.findByUserIdAndRevokedAtIsNull(user.getId())) {
            rt.setRevokedAt(now);
            refreshTokenRepository.save(rt);
        }

        eventBus.publish("compliance.gdpr_erasure", user.getTenantId(), user.getVendorId(),
                Map.of("id", user.getId(), "anonymized", true, "retainedFinancialAuditYears", 7),
                user.getId(), originalEmail, requestId, ipAddress);

        return Map.of("erased", true, "userId", user.getId(), "status", "ANONYMIZED");
    }

    private Map<String, Object> issueTokenBundle(User user, String familyId, String requestId, String ipAddress, String eventName) {
        AuthPrincipal principal = toPrincipal(user);
        String accessToken = jwtKeyRing.signAccessToken(principal);
        String rawRefresh = generateOpaqueToken();
        String csrfToken = generateOpaqueToken();

        RefreshToken rt = new RefreshToken();
        rt.setId("rt_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16));
        rt.setTokenHash(sha256(rawRefresh));
        rt.setUserId(user.getId());
        rt.setFamilyId(familyId != null ? familyId : "fam_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
        rt.setExpiresAt(Instant.now().plus(props.getRefreshTtlDays(), ChronoUnit.DAYS));
        refreshTokenRepository.save(rt);

        eventBus.publish(eventName, user.getTenantId(), user.getVendorId(),
                Map.of("id", user.getId(), "email", user.getEmail(), "role", user.getRole().name()),
                user.getId(), user.getEmail(), requestId, ipAddress);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("accessToken", accessToken);
        out.put("refreshToken", rawRefresh);
        out.put("csrfToken", csrfToken);
        out.put("user", principalToMap(principal));
        return out;
    }

    public AuthPrincipal toPrincipal(User user) {
        List<String> warehouses = List.of();
        try {
            warehouses = objectMapper.readValue(user.getAssignedWarehouseIds(), new TypeReference<>() {});
        } catch (Exception ignored) {
        }
        return new AuthPrincipal(
                user.getId(),
                user.getEmail(),
                user.getName(),
                user.getTenantId(),
                user.getVendorId(),
                user.getRole().name(),
                List.of(user.getRole().name()),
                rbacGuard.permissionsFor(user.getRole()),
                warehouses
        );
    }

    public Map<String, Object> principalToMap(AuthPrincipal p) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", p.sub());
        m.put("sub", p.sub());
        m.put("email", p.email());
        m.put("name", p.name());
        m.put("tenantId", p.tenantId());
        m.put("tenant_id", p.tenantId());
        m.put("vendorId", p.vendorId());
        m.put("vendor_id", p.vendorId());
        m.put("role", p.role());
        m.put("roles", p.roles());
        m.put("permissions", p.permissions());
        m.put("assignedWarehouseIds", p.assignedWarehouseIds());
        return m;
    }

    private String generateOpaqueToken() {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private String sha256(String raw) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(raw.getBytes(StandardCharsets.UTF_8));
            return Base64.getEncoder().encodeToString(hash);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
