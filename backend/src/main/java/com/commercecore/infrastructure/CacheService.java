package com.commercecore.infrastructure;

import org.springframework.stereotype.Component;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;

@Component
public class CacheService {

    private record Entry<T>(T value, long expiresAtMs) {}

    private final Map<String, Entry<?>> store = new ConcurrentHashMap<>();

    @SuppressWarnings("unchecked")
    public <T> T getOrCompute(String key, long ttlMs, Supplier<T> loader) {
        long now = System.currentTimeMillis();
        Entry<?> existing = store.get(key);
        if (existing != null && existing.expiresAtMs() > now) {
            return (T) existing.value();
        }
        T computed = loader.get();
        store.put(key, new Entry<>(computed, now + ttlMs));
        return computed;
    }

    public void invalidatePrefix(String prefix) {
        store.keySet().removeIf(k -> k.startsWith(prefix));
    }

    public void clear() {
        store.clear();
    }

    public String getMode() {
        return "in-memory-lru";
    }

    public int size() {
        return store.size();
    }
}
