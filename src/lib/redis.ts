import { getEnv } from './env';
import { logger } from './logger';

export interface RedisSetOptions {
  /** 過期秒數（EX） */
  ex?: number;
  /** 僅於鍵不存在時寫入（NX） */
  nx?: boolean;
}

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * 統一快取／限流／併發鎖介面
 * 支援 Upstash Redis REST API，未設定環境變數時自動降級為程序內記憶體實作。
 */
export interface RedisClient {
  readonly mode: 'upstash' | 'memory';
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: RedisSetOptions): Promise<'OK' | null>;
  del(...keys: string[]): Promise<number>;
  incr(key: string): Promise<number>;
  incrByFloat(key: string, increment: number): Promise<number>;
  expire(key: string, seconds: number): Promise<boolean>;
  ttl(key: string): Promise<number>;
  acquireLock(key: string, token: string, ttlSeconds: number): Promise<boolean>;
  releaseLock(key: string, token: string): Promise<boolean>;
  checkRateLimit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult>;
}

interface MemoryEntry {
  value: string;
  expiresAtMs: number | null;
}

/**
 * 程序內記憶體 Redis 降級實作（供本機無 Redis 開發與 Vitest 自動化測試使用）
 */
export class InMemoryRedisStore implements RedisClient {
  public readonly mode = 'memory' as const;
  private readonly store = new Map<string, MemoryEntry>();

  private getValidEntry(key: string): MemoryEntry | null {
    const entry = this.store.get(key);
    if (!entry) {
      return null;
    }
    if (entry.expiresAtMs !== null && Date.now() >= entry.expiresAtMs) {
      this.store.delete(key);
      return null;
    }
    return entry;
  }

  async get(key: string): Promise<string | null> {
    return this.getValidEntry(key)?.value ?? null;
  }

  async set(key: string, value: string, options?: RedisSetOptions): Promise<'OK' | null> {
    const existing = this.getValidEntry(key);
    if (options?.nx && existing !== null) {
      return null;
    }
    const expiresAtMs =
      options?.ex !== undefined && options.ex > 0 ? Date.now() + options.ex * 1000 : null;
    this.store.set(key, { value, expiresAtMs });
    return 'OK';
  }

  async del(...keys: string[]): Promise<number> {
    let deleted = 0;
    for (const key of keys) {
      if (this.store.delete(key)) {
        deleted += 1;
      }
    }
    return deleted;
  }

  async incr(key: string): Promise<number> {
    const entry = this.getValidEntry(key);
    const current = entry ? Number.parseInt(entry.value, 10) : 0;
    if (Number.isNaN(current)) {
      throw new Error(`Redis 鍵值非整數，無法執行 incr：${key}`);
    }
    const next = current + 1;
    this.store.set(key, {
      value: String(next),
      expiresAtMs: entry?.expiresAtMs ?? null,
    });
    return next;
  }

  async incrByFloat(key: string, increment: number): Promise<number> {
    const entry = this.getValidEntry(key);
    const current = entry ? Number.parseFloat(entry.value) : 0;
    if (Number.isNaN(current)) {
      throw new Error(`Redis 鍵值非數值，無法執行 incrByFloat：${key}`);
    }
    const next = Number((current + increment).toFixed(6));
    this.store.set(key, {
      value: String(next),
      expiresAtMs: entry?.expiresAtMs ?? null,
    });
    return next;
  }

  async expire(key: string, seconds: number): Promise<boolean> {
    const entry = this.getValidEntry(key);
    if (!entry) {
      return false;
    }
    entry.expiresAtMs = Date.now() + seconds * 1000;
    this.store.set(key, entry);
    return true;
  }

  async ttl(key: string): Promise<number> {
    const entry = this.getValidEntry(key);
    if (!entry) {
      return -2;
    }
    if (entry.expiresAtMs === null) {
      return -1;
    }
    return Math.max(0, Math.ceil((entry.expiresAtMs - Date.now()) / 1000));
  }

  async acquireLock(key: string, token: string, ttlSeconds: number): Promise<boolean> {
    const res = await this.set(key, token, { nx: true, ex: ttlSeconds });
    return res === 'OK';
  }

  async releaseLock(key: string, token: string): Promise<boolean> {
    const current = await this.get(key);
    if (current !== token) {
      return false;
    }
    const deleted = await this.del(key);
    return deleted > 0;
  }

  async checkRateLimit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    const count = await this.incr(key);
    if (count === 1) {
      await this.expire(key, windowSeconds);
    }
    const remainingTtl = await this.ttl(key);
    const retryAfterSeconds = remainingTtl > 0 ? remainingTtl : windowSeconds;
    const allowed = count <= limit;
    return {
      allowed,
      count,
      remaining: Math.max(0, limit - count),
      retryAfterSeconds: allowed ? 0 : retryAfterSeconds,
    };
  }

  /**
   * 僅供測試環境清空狀態使用
   */
  clear(): void {
    this.store.clear();
  }
}

interface UpstashResponse<T> {
  result: T;
  error?: string;
}

/**
 * Upstash Redis REST API 實作（支援 Serverless / Edge 友善的無連線池存取）
 */
export class UpstashRedisClient implements RedisClient {
  public readonly mode = 'upstash' as const;
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(baseUrl: string, token: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = token;
  }

  private async command<T>(args: Array<string | number>): Promise<T> {
    const response = await fetch(this.baseUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args),
      cache: 'no-store',
    });

    if (!response.ok) {
      throw new Error(`Upstash Redis REST 請求失敗（HTTP ${response.status}）`);
    }

    const payload = (await response.json()) as UpstashResponse<T>;
    if (payload.error) {
      throw new Error(`Upstash Redis 指令錯誤：${payload.error}`);
    }
    return payload.result;
  }

  async get(key: string): Promise<string | null> {
    return this.command<string | null>(['GET', key]);
  }

  async set(key: string, value: string, options?: RedisSetOptions): Promise<'OK' | null> {
    const args: Array<string | number> = ['SET', key, value];
    if (options?.ex !== undefined && options.ex > 0) {
      args.push('EX', Math.ceil(options.ex));
    }
    if (options?.nx) {
      args.push('NX');
    }
    return this.command<'OK' | null>(args);
  }

  async del(...keys: string[]): Promise<number> {
    if (keys.length === 0) {
      return 0;
    }
    return this.command<number>(['DEL', ...keys]);
  }

  async incr(key: string): Promise<number> {
    return this.command<number>(['INCR', key]);
  }

  async incrByFloat(key: string, increment: number): Promise<number> {
    const raw = await this.command<string | number>(['INCRBYFLOAT', key, increment]);
    return typeof raw === 'number' ? raw : Number.parseFloat(raw);
  }

  async expire(key: string, seconds: number): Promise<boolean> {
    const res = await this.command<number>(['EXPIRE', key, Math.ceil(seconds)]);
    return res === 1;
  }

  async ttl(key: string): Promise<number> {
    return this.command<number>(['TTL', key]);
  }

  async acquireLock(key: string, token: string, ttlSeconds: number): Promise<boolean> {
    const res = await this.set(key, token, { nx: true, ex: ttlSeconds });
    return res === 'OK';
  }

  async releaseLock(key: string, token: string): Promise<boolean> {
    // 透過 Lua Script 原子比對持有者 Token 後才刪除，避免誤刪他人的併發鎖
    const lua =
      'if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) else return 0 end';
    const res = await this.command<number>(['EVAL', lua, 1, key, token]);
    return res === 1;
  }

  async checkRateLimit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    const count = await this.incr(key);
    if (count === 1) {
      await this.expire(key, windowSeconds);
    }
    const remainingTtl = await this.ttl(key);
    const retryAfterSeconds = remainingTtl > 0 ? remainingTtl : windowSeconds;
    const allowed = count <= limit;
    return {
      allowed,
      count,
      remaining: Math.max(0, limit - count),
      retryAfterSeconds: allowed ? 0 : retryAfterSeconds,
    };
  }
}

const globalForRedis = globalThis as unknown as {
  hibiRedis?: RedisClient;
};

/**
 * 取得全域 Redis 實例（未設定 Upstash 憑證時自動降級為程序內 InMemoryRedisStore）
 */
export function getRedis(): RedisClient {
  if (globalForRedis.hibiRedis) {
    return globalForRedis.hibiRedis;
  }

  const env = getEnv();
  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
    globalForRedis.hibiRedis = new UpstashRedisClient(
      env.UPSTASH_REDIS_REST_URL,
      env.UPSTASH_REDIS_REST_TOKEN,
    );
  } else {
    if (env.NODE_ENV === 'production') {
      logger.warn('未設定 UPSTASH_REDIS_REST_URL，已降級為程序內記憶體快取（僅限單實例）');
    }
    globalForRedis.hibiRedis = new InMemoryRedisStore();
  }

  return globalForRedis.hibiRedis;
}

/**
 * 僅供測試環境替換或重置 Redis 單例使用
 */
export function setRedisForTest(client: RedisClient | undefined): void {
  globalForRedis.hibiRedis = client;
}
