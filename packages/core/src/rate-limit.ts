export interface RateLimitResult {
  ok: boolean;
  /** Seconds until the current window closes (use it for the Retry-After header). */
  retryAfter: number;
  remaining: number;
}

export interface RateLimiter {
  consume(key: string, now?: number): Promise<RateLimitResult>;
}

export interface RateLimitOptions {
  /** Requests allowed per window. Default 60. */
  limit?: number;
  /** Window size in seconds. Default 60. */
  windowSeconds?: number;
}

const windowOf = (now: number, w: number) => Math.floor(now / (w * 1000));
const retryAfterOf = (now: number, w: number) => Math.max(1, w - Math.floor((now / 1000) % w));

/** Fixed window, in process memory. Fine for one instance or as a fallback. */
export class MemoryRateLimiter implements RateLimiter {
  private counts = new Map<string, number>();
  readonly limit: number;
  readonly windowSeconds: number;
  constructor(o: RateLimitOptions = {}) {
    this.limit = o.limit ?? 60;
    this.windowSeconds = o.windowSeconds ?? 60;
  }

  async consume(key: string, now = Date.now()): Promise<RateLimitResult> {
    const win = windowOf(now, this.windowSeconds);
    const k = `${key}:${win}`;
    for (const old of this.counts.keys()) if (!old.endsWith(`:${win}`)) this.counts.delete(old);
    const n = (this.counts.get(k) ?? 0) + 1;
    this.counts.set(k, n);
    return { ok: n <= this.limit, retryAfter: retryAfterOf(now, this.windowSeconds), remaining: Math.max(0, this.limit - n) };
  }
}

/** The two commands we need. ioredis and node-redis clients both fit. */
export interface RedisLike {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
}

/**
 * Fixed window in Redis: INCR <prefix><key>:<window> with a TTL.
 * If Redis fails it falls back to memory for `cooldownMs` instead of blocking every agent request
 * (with several instances the limit then becomes per instance, which is usually the right trade-off).
 */
export class RedisRateLimiter implements RateLimiter {
  private readonly fallback: MemoryRateLimiter;
  private downUntil = 0;
  readonly limit: number;
  readonly windowSeconds: number;
  constructor(
    private readonly redis: RedisLike,
    o: RateLimitOptions & { keyPrefix?: string; cooldownMs?: number; onFallback?: (err: unknown) => void } = {},
  ) {
    this.limit = o.limit ?? 60;
    this.windowSeconds = o.windowSeconds ?? 60;
    this.keyPrefix = o.keyPrefix ?? 'hg:rl:';
    this.cooldownMs = o.cooldownMs ?? 30_000;
    this.onFallback = o.onFallback;
    this.fallback = new MemoryRateLimiter(o);
  }
  private readonly keyPrefix: string;
  private readonly cooldownMs: number;
  private readonly onFallback?: (err: unknown) => void;

  async consume(key: string, now = Date.now()): Promise<RateLimitResult> {
    if (now >= this.downUntil) {
      try {
        const k = `${this.keyPrefix}${key}:${windowOf(now, this.windowSeconds)}`;
        const n = await this.redis.incr(k);
        if (n === 1) await this.redis.expire(k, this.windowSeconds);
        return { ok: n <= this.limit, retryAfter: retryAfterOf(now, this.windowSeconds), remaining: Math.max(0, this.limit - n) };
      } catch (e) {
        this.downUntil = now + this.cooldownMs;
        this.onFallback?.(e);
      }
    }
    return this.fallback.consume(key, now);
  }
}
