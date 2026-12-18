import Redis from 'ioredis';
import { env } from '../config/env';

export interface CacheProvider {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<void>;
  delByPrefix(prefix: string): Promise<void>;
  clear(): Promise<void>;
  isRedisConnected(): boolean;
}

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

class HybridCacheService implements CacheProvider {
  private redis: Redis | null = null;
  private redisReady = false;
  private memory = new Map<string, MemoryEntry>();

  constructor() {
    if (env.redisUrl) {
      this.redis = new Redis(env.redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        retryStrategy: () => null,
      });

      this.redis.on('ready', () => {
        this.redisReady = true;
      });
      this.redis.on('error', () => {
        this.redisReady = false;
      });
      this.redis.connect().catch(() => {
        this.redisReady = false;
      });
    }
  }

  public isRedisConnected(): boolean {
    return this.redisReady;
  }

  public async get<T>(key: string): Promise<T | null> {
    if (this.redis && this.redisReady) {
      try {
        const raw = await this.redis.get(key);
        return raw ? (JSON.parse(raw) as T) : null;
      } catch {
        // Fallback to in-memory cache
      }
    }

    const entry = this.memory.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.memory.delete(key);
      return null;
    }
    return JSON.parse(entry.value) as T;
  }

  public async set<T>(key: string, value: T, ttlSeconds = 3600): Promise<void> {
    const serialized = JSON.stringify(value);
    if (this.redis && this.redisReady) {
      try {
        await this.redis.set(key, serialized, 'EX', ttlSeconds);
        return;
      } catch {
        // Fallback to in-memory cache
      }
    }
    this.memory.set(key, {
      value: serialized,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  public async del(key: string): Promise<void> {
    if (this.redis && this.redisReady) {
      try {
        await this.redis.del(key);
      } catch {
        // ignore
      }
    }
    this.memory.delete(key);
  }

  public async delByPrefix(prefix: string): Promise<void> {
    if (this.redis && this.redisReady) {
      try {
        const keys = await this.redis.keys(`${prefix}*`);
        if (keys.length > 0) {
          await this.redis.del(...keys);
        }
      } catch {
        // ignore
      }
    }
    for (const key of this.memory.keys()) {
      if (key.startsWith(prefix)) {
        this.memory.delete(key);
      }
    }
  }

  public async clear(): Promise<void> {
    this.memory.clear();
  }
}

export const cache = new HybridCacheService();
