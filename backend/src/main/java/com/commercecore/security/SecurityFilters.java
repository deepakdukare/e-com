package com.commercecore.security;

import com.commercecore.config.AppProperties;
import com.commercecore.infrastructure.MetricsRegistry;
import com.commercecore.infrastructure.RedisCacheClient;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class SecurityFilters extends OncePerRequestFilter {

    private final AppProperties props;
    private final MetricsRegistry metrics;
    private final ObjectMapper objectMapper;
    private final JwtKeyRing jwtKeyRing;
    private final RedisCacheClient redis;
    private final ConcurrentHashMap<String, WindowCounter> rateWindows = new ConcurrentHashMap<>();

    private record WindowCounter(long windowStartMs, AtomicInteger count) {}

    public SecurityFilters(AppProperties props,
                           MetricsRegistry metrics,
                           ObjectMapper objectMapper,
                           JwtKeyRing jwtKeyRing,
                           RedisCacheClient redis) {
        this.props = props;
        this.metrics = metrics;
        this.objectMapper = objectMapper;
        this.jwtKeyRing = jwtKeyRing;
        this.redis = redis;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {

        String requestId = Optional.ofNullable(request.getHeader("X-Request-Id"))
                .filter(s -> !s.isBlank())
                .orElseGet(() -> UUID.randomUUID().toString());
        request.setAttribute("requestId", requestId);
        response.setHeader("X-Request-Id", requestId);
        MDC.put("requestId", requestId);

        // OWASP security headers
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("X-Frame-Options", "DENY");
        response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
        response.setHeader("X-XSS-Protection", "1; mode=block");
        response.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
        response.setHeader("Content-Security-Policy", "default-src 'self'");

        long startNs = System.nanoTime();
        String path = request.getRequestURI();

        // Rate limiting (1000 req/min per authenticated user, 100 req/min for unauthenticated IP)
        if (!"/api/v1/health".equals(path) && !"/api/v2/health".equals(path) && !"/metrics".equals(path)) {
            String authHeader = request.getHeader("Authorization");
            String principalKey = null;
            if (authHeader != null && authHeader.startsWith("Bearer ")) {
                try {
                    principalKey = jwtKeyRing.verifyAccessToken(authHeader.substring(7).trim()).sub();
                } catch (Exception ignored) {
                }
            }
            boolean isAuthenticated = principalKey != null;
            int limit = isAuthenticated ? props.getRateLimitAuth() : props.getRateLimitAnon();
            String clientIp = request.getRemoteAddr() != null ? request.getRemoteAddr() : "unknown";
            String bucketKey = isAuthenticated ? "user:" + principalKey : "anon:" + clientIp;
            int currentCount = incrementAndGetCount(bucketKey);
            response.setHeader("X-RateLimit-Limit", String.valueOf(limit));
            response.setHeader("X-RateLimit-Remaining", String.valueOf(Math.max(0, limit - currentCount)));
            if (currentCount > limit) {
                writeJsonError(response, 429, "RATE_LIMIT_EXCEEDED", "Too many requests", requestId);
                return;
            }
        }

        // Double-submit CSRF protection for state-changing requests when session cookies exist
        String method = request.getMethod();
        boolean isMutating = "POST".equals(method) || "PUT".equals(method) || "PATCH".equals(method) || "DELETE".equals(method);
        boolean isPublicAuth = path.endsWith("/auth/login") || path.endsWith("/auth/register") || path.endsWith("/auth/refresh");
        if (isMutating && !isPublicAuth) {
            String xsrfCookie = readCookie(request, "XSRF-TOKEN");
            String refreshCookie = readCookie(request, "refreshToken");
            String authHeader = request.getHeader("Authorization");
            String csrfHeader = request.getHeader("X-CSRF-Token");
            boolean cookieSessionPresent = refreshCookie != null && (authHeader == null || !authHeader.startsWith("Bearer "));
            if ((xsrfCookie != null && refreshCookie != null && (csrfHeader == null || !xsrfCookie.equals(csrfHeader)))
                    || (cookieSessionPresent && (csrfHeader == null || xsrfCookie == null || !xsrfCookie.equals(csrfHeader)))) {
                writeJsonError(response, 403, "CSRF_TOKEN_INVALID", "Invalid or missing CSRF token", requestId);
                return;
            }
        }

        try {
            filterChain.doFilter(request, response);
        } finally {
            if (path.startsWith("/api/")) {
                double durationMs = (System.nanoTime() - startNs) / 1_000_000.0;
                metrics.recordHttpRequest(method, path, response.getStatus(), durationMs);
            }
            MDC.remove("requestId");
        }
    }

    private int incrementAndGetCount(String key) {
        if (redis.isActive()) {
            long minuteBucket = System.currentTimeMillis() / 60_000L;
            Optional<Integer> distributed = redis.incrementWindow("cc:rl:" + key + ":" + minuteBucket, 60);
            if (distributed.isPresent()) {
                return distributed.get();
            }
        }
        long now = System.currentTimeMillis();
        WindowCounter counter = rateWindows.compute(key, (k, existing) -> {
            if (existing == null || now - existing.windowStartMs() >= 60_000L) {
                return new WindowCounter(now, new AtomicInteger(1));
            }
            existing.count().incrementAndGet();
            return existing;
        });
        return counter.count().get();
    }

    private String readCookie(HttpServletRequest request, String name) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) return null;
        for (Cookie c : cookies) {
            if (name.equals(c.getName())) return c.getValue();
        }
        return null;
    }

    private void writeJsonError(HttpServletResponse response, int status, String code, String message, String requestId)
            throws IOException {
        response.setStatus(status);
        response.setContentType("application/json");
        Map<String, Object> body = Map.of("error", Map.of(
                "code", code,
                "message", message,
                "requestId", requestId
        ));
        response.getWriter().write(objectMapper.writeValueAsString(body));
    }

    public static String sanitizeHtml(String input) {
        if (input == null) return null;
        return input
                .replaceAll("(?i)<script[^>]*>.*?</script>", "")
                .replaceAll("(?i)<[^>]+on\\w+\\s*=[^>]*>", "")
                .replace("<", "&lt;")
                .replace(">", "&gt;");
    }
}
