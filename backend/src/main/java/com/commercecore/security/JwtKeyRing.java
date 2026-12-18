package com.commercecore.security;

import com.commercecore.config.AppProperties;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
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
    private final Map<String, SecretKey> keys = new ConcurrentHashMap<>();
    private final List<String> keyOrder = Collections.synchronizedList(new ArrayList<>());
    private volatile String activeKid;
    private final SecureRandom random = new SecureRandom();

    public JwtKeyRing(AppProperties props) {
        this.props = props;
        addKey("k1-prev", deriveHmacKey(props.getJwtPreviousSecret()));
        addKey("k2-active", deriveHmacKey(props.getJwtSecret()));
        this.activeKid = "k2-active";
    }

    private void addKey(String kid, SecretKey key) {
        keys.put(kid, key);
        if (!keyOrder.contains(kid)) {
            keyOrder.add(kid);
        }
    }

    private SecretKey deriveHmacKey(String raw) {
        try {
            byte[] bytes = raw.getBytes(StandardCharsets.UTF_8);
            if (bytes.length < 32) {
                bytes = MessageDigest.getInstance("SHA-256").digest(bytes);
            }
            return Keys.hmacShaKeyFor(bytes);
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
        Exception lastErr = null;
        List<String> tryOrder = new ArrayList<>();
        tryOrder.add(activeKid);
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
