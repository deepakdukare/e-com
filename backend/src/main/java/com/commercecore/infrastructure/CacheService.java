package com.commercecore.infrastructure;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Component;

import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;

@Component
public class CacheService {

    private record Entry<T>(T value, long expiresAtMs) {}

    private final Map<String, Entry<?>> store = new ConcurrentHashMap<>();
    private final RedisCacheClient redis;
    private final ObjectMapper objectMapper;

    public CacheService(RedisCacheClient redis, ObjectMapper objectMapper) {
        this.redis = redis;
        this.objectMapper = objectMapper;
    }

    @SuppressWarnings("unchecked")
    public <T> T getOrCompute(String key, long ttlMs, Supplier<T> loader) {
        if (redis.isActive()) {
            Optional<String> raw = redis.get("cc:" + key);
            if (raw.isPresent()) {
                try {
                    return (T) objectMapper.readValue(raw.get(), new TypeReference<Map<String, Object>>() {});
                } catch (Exception ignored) {
                }
            }
        }
        long now = System.currentTimeMillis();
        Entry<?> existing = store.get(key);
        if (existing != null && existing.expiresAtMs() > now) {
            return (T) existing.value();
        }
        T computed = loader.get();
        store.put(key, new Entry<>(computed, now + ttlMs));
        if (redis.isActive()) {
            try {
                redis.setEx("cc:" + key, Math.max(1L, ttlMs / 1000L), objectMapper.writeValueAsString(computed));
            } catch (Exception ignored) {
            }
        }
        return computed;
    }

    public void invalidatePrefix(String prefix) {
        store.keySet().removeIf(k -> k.startsWith(prefix));
        if (redis.isActive()) {
            redis.deleteByPrefix("cc:" + prefix);
        }
    }

    public void clear() {
        store.clear();
        if (redis.isActive()) {
            redis.deleteByPrefix("cc:");
        }
    }

    public String getMode() {
        return redis.isActive() ? "spring-data-redis-7" : "in-memory-lru";
    }

    public int size() {
        return store.size();
    }
}
