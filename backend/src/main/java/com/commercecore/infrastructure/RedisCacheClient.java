package com.commercecore.infrastructure;

import com.commercecore.config.AppProperties;
import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.redis.connection.RedisConnection;
import org.springframework.data.redis.core.Cursor;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.ScanOptions;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/**
 * Spring Data Redis gateway backed by StringRedisTemplate (Lettuce), supporting
 * distributed caching and sliding-window rate limiting across horizontal API pods
 * with automatic in-memory fallback when REDIS_HOST is not configured.
 */
@Component
public class RedisCacheClient {

    private static final Logger log = LoggerFactory.getLogger(RedisCacheClient.class);

    private final AppProperties props;
    private final StringRedisTemplate redisTemplate;
    private volatile boolean reachable = false;

    public RedisCacheClient(AppProperties props, ObjectProvider<StringRedisTemplate> redisTemplateProvider) {
        this.props = props;
        this.redisTemplate = redisTemplateProvider != null ? redisTemplateProvider.getIfAvailable() : null;
    }

    @PostConstruct
    public void probe() {
        if (!isConfigured() || redisTemplate == null) {
            this.reachable = false;
            return;
        }
        try {
            String pong = redisTemplate.execute((RedisCallback<String>) RedisConnection::ping);
            this.reachable = "PONG".equalsIgnoreCase(String.valueOf(pong));
            if (this.reachable) {
                log.info("Connected to Redis 7 via Spring Data Redis at {}:{}", props.getRedisHost(), props.getRedisPort());
            }
        } catch (Exception e) {
            this.reachable = false;
            log.warn("Redis configured at {}:{} but unreachable ({}); falling back to in-memory mode",
                    props.getRedisHost(), props.getRedisPort(), e.getMessage());
        }
    }

    public boolean isConfigured() {
        return props.getRedisHost() != null && !props.getRedisHost().isBlank();
    }

    public boolean isActive() {
        return isConfigured() && reachable && redisTemplate != null;
    }

    public Optional<String> get(String key) {
        if (!isActive()) return Optional.empty();
        try {
            return Optional.ofNullable(redisTemplate.opsForValue().get(key));
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    public void setEx(String key, long ttlSeconds, String value) {
        if (!isActive()) return;
        try {
            redisTemplate.opsForValue().set(key, value, Duration.ofSeconds(Math.max(1L, ttlSeconds)));
        } catch (Exception ignored) {
        }
    }

    public void deleteByPrefix(String prefix) {
        if (!isActive()) return;
        try {
            ScanOptions options = ScanOptions.scanOptions().match(prefix + "*").count(200).build();
            List<String> matched = new ArrayList<>();
            try (Cursor<String> cursor = redisTemplate.scan(options)) {
                cursor.forEachRemaining(matched::add);
            }
            if (!matched.isEmpty()) {
                redisTemplate.delete(matched);
            }
        } catch (Exception ignored) {
        }
    }

    public Optional<Integer> incrementWindow(String key, int windowSeconds) {
        if (!isActive()) return Optional.empty();
        try {
            Long count = redisTemplate.opsForValue().increment(key);
            if (count != null) {
                if (count == 1L) {
                    redisTemplate.expire(key, Duration.ofSeconds(Math.max(1, windowSeconds)));
                }
                return Optional.of(count.intValue());
            }
        } catch (Exception ignored) {
        }
        return Optional.empty();
    }
}
