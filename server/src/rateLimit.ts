// Token bucket rate limiter, plus a keyed variant with bounded memory.
export class TokenBucket {
  private tokens: number;
  private last: number;
  readonly ratePerSec: number;
  readonly burst: number;
  private readonly now: () => number;
  constructor(ratePerSec: number, burst: number, now: () => number = Date.now) {
    this.ratePerSec = ratePerSec;
    this.burst = burst;
    this.now = now;
    this.tokens = burst;
    this.last = now();
  }
  take(n = 1): boolean {
    const t = this.now();
    this.tokens = Math.min(this.burst, this.tokens + ((t - this.last) / 1000) * this.ratePerSec);
    this.last = t;
    if (this.tokens < n) return false;
    this.tokens -= n;
    return true;
  }
}

/** Per-key buckets (e.g. per remote IP). Evicts the oldest keys beyond maxKeys. */
export class KeyedLimiter {
  private readonly buckets = new Map<string, TokenBucket>();
  readonly ratePerSec: number;
  readonly burst: number;
  readonly maxKeys: number;
  private readonly now: () => number;
  constructor(ratePerSec: number, burst: number, maxKeys = 50_000, now: () => number = Date.now) {
    this.ratePerSec = ratePerSec;
    this.burst = burst;
    this.maxKeys = maxKeys;
    this.now = now;
  }
  take(key: string, n = 1): boolean {
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxKeys) {
        const first = this.buckets.keys().next().value;
        if (first !== undefined) this.buckets.delete(first);
      }
      b = new TokenBucket(this.ratePerSec, this.burst, this.now);
      this.buckets.set(key, b);
    }
    return b.take(n);
  }
}
