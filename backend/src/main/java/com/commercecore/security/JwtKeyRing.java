package com.commercecore.security;

import com.commercecore.config.AppProperties;
import com.commercecore.domain.JwtSigningKey;
import com.commercecore.repository.JwtSigningKeyRepository;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import jakarta.annotation.PostConstruct;
import org.springframework.stereotype.Component;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

@Component
public class JwtKeyRing {

    private final AppProperties props;
    private final JwtSigningKeyRepository keyRepo;
    private final AesGcmEncryption encryption;
    private final SecurityStartupValidator startupValidator;
    private final Map<String, SecretKey> keys = new ConcurrentHashMap<>();
    private final List<String> keyOrder = Collections.synchronizedList(new ArrayList<>());
    private volatile String activeKid;
    private final SecureRandom random = new SecureRandom();

    public JwtKeyRing(AppProperties props,
                      JwtSigningKeyRepository keyRepo,
                      AesGcmEncryption encryption,
                      SecurityStartupValidator startupValidator) {
        this.props = props;
        this.keyRepo = keyRepo;
        this.encryption = encryption;
        this.startupValidator = startupValidator;
    }

    @PostConstruct
    public synchronized void initializeKeys() {
        startupValidator.validateOnStartup();
        List<JwtSigningKey> existing = keyRepo.findAllByOrderByCreatedAtAsc();
        if (existing.isEmpty()) {
            persistSeededKey("k1-prev", deriveKeyBytes(props.getJwtPreviousSecret()), false, Instant.now().minusSeconds(60));
            persistSeededKey("k2-active", deriveKeyBytes(props.getJwtSecret()), true, Instant.now());
            existing = keyRepo.findAllByOrderByCreatedAtAsc();
        }
        loadKeysFromEntities(existing);
        if (this.activeKid == null && !keyOrder.isEmpty()) {
            this.activeKid = keyOrder.get(keyOrder.size() - 1);
        }
    }

    private void persistSeededKey(String kid, byte[] rawBytes, boolean active, Instant createdAt) {
        JwtSigningKey entity = new JwtSigningKey();
        entity.setKid(kid);
        entity.setEncryptedSecret(encryption.encrypt(Base64.getEncoder().encodeToString(rawBytes)));
        entity.setActive(active);
        entity.setCreatedAt(createdAt);
        keyRepo.save(entity);
    }

    private synchronized void loadKeysFromEntities(List<JwtSigningKey> entities) {
        for (JwtSigningKey entity : entities) {
            try {
                String b64 = encryption.decrypt(entity.getEncryptedSecret());
                byte[] secretBytes = Base64.getDecoder().decode(b64);
                addKey(entity.getKid(), Keys.hmacShaKeyFor(secretBytes));
                if (entity.isActive()) {
                    this.activeKid = entity.getKid();
                }
            } catch (Exception ignored) {
            }
        }
    }

    private void addKey(String kid, SecretKey key) {
        keys.put(kid, key);
        if (!keyOrder.contains(kid)) {
            keyOrder.add(kid);
        }
    }

    private byte[] deriveKeyBytes(String raw) {
        try {
            byte[] bytes = raw.getBytes(StandardCharsets.UTF_8);
            if (bytes.length < 32) {
                bytes = MessageDigest.getInstance("SHA-256").digest(bytes);
            }
            return bytes;
        } catch (Exception e) {
            throw new IllegalStateException("Failed to derive HMAC key", e);
        }
    }

    public String getActiveKid() {
        return activeKid;
    }

    public List<String> getKeyIds() {
        synchronized (keyOrder) {
            return new ArrayList<>(keyOrder);
        }
    }

    public synchronized String rotateKey() {
        byte[] rnd = new byte[32];
        random.nextBytes(rnd);
        String newKid = "k-" + System.currentTimeMillis();

        List<JwtSigningKey> all = keyRepo.findAllByOrderByCreatedAtAsc();
        for (JwtSigningKey k : all) {
            if (k.isActive()) {
                k.setActive(false);
                keyRepo.save(k);
            }
        }
        persistSeededKey(newKid, rnd, true, Instant.now());

        addKey(newKid, Keys.hmacShaKeyFor(rnd));
        this.activeKid = newKid;
        return newKid;
    }

    public String signAccessToken(AuthPrincipal principal) {
        String kid = this.activeKid;
        SecretKey key = keys.get(kid);
        Instant now = Instant.now();
        Instant exp = now.plusSeconds(props.getAccessTtlSeconds());

        var builder = Jwts.builder()
                .header().keyId(kid).and()
                .subject(principal.sub())
                .claim("email", principal.email())
                .claim("name", principal.name())
                .claim("tenant_id", principal.tenantId())
                .claim("vendor_id", principal.vendorId())
                .claim("role", principal.role())
                .claim("roles", principal.roles())
                .claim("permissions", principal.permissions())
                .claim("assignedWarehouseIds", principal.assignedWarehouseIds())
                .issuedAt(Date.from(now))
                .expiration(Date.from(exp))
                .signWith(key, Jwts.SIG.HS256);

        return builder.compact();
    }

    public AuthPrincipal verifyAccessToken(String token) {
        if (token == null || token.isBlank()) {
            throw new IllegalArgumentException("Empty token");
        }
        try {
            return parseWithKnownKeys(token);
        } catch (IllegalArgumentException firstErr) {
            // Reload persisted keys in case another replica rotated the signing key
            loadKeysFromEntities(keyRepo.findAllByOrderByCreatedAtAsc());
            return parseWithKnownKeys(token);
        }
    }

    private AuthPrincipal parseWithKnownKeys(String token) {
        Exception lastErr = null;
        List<String> tryOrder = new ArrayList<>();
        if (activeKid != null) {
            tryOrder.add(activeKid);
        }
        for (String kid : getKeyIds()) {
            if (!kid.equals(activeKid)) tryOrder.add(kid);
        }

        for (String kid : tryOrder) {
            SecretKey key = keys.get(kid);
            if (key == null) continue;
            try {
                Claims claims = Jwts.parser()
                        .verifyWith(key)
                        .build()
                        .parseSignedClaims(token)
                        .getPayload();
                return toPrincipal(claims);
            } catch (Exception e) {
                lastErr = e;
            }
        }
        throw new IllegalArgumentException("Invalid or expired token", lastErr);
    }

    @SuppressWarnings("unchecked")
    private AuthPrincipal toPrincipal(Claims claims) {
        List<String> roles = claims.get("roles", List.class);
        List<String> permissions = claims.get("permissions", List.class);
        List<String> warehouses = claims.get("assignedWarehouseIds", List.class);
        return new AuthPrincipal(
                claims.getSubject(),
                claims.get("email", String.class),
                claims.get("name", String.class),
                claims.get("tenant_id", String.class),
                claims.get("vendor_id", String.class),
                claims.get("role", String.class),
                roles != null ? roles : List.of(),
                permissions != null ? permissions : List.of(),
                warehouses != null ? warehouses : List.of()
        );
    }
}
