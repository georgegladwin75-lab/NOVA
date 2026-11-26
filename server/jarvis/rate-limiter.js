// Token-bucket rate limiter for NOVA tools.
//
// Ported from OpenJarvis (https://github.com/open-jarvis/OpenJarvis), Apache License 2.0.
// Original: src/openjarvis/security/rate_limiter.py
// Changes: rewritten in JavaScript; limits are expressed per minute; the clock can be replaced for tests.

export class TokenBucket {
  constructor(ratePerMinute, burst, now = () => Date.now()) {
    this.rate = ratePerMinute / 60000;   // tokens per millisecond
    this.burst = burst;
    this.tokens = burst;
    this.now = now;
    this.last = now();
  }
  consume() {
    const t = this.now();
    this.tokens = Math.min(this.burst, this.tokens + (t - this.last) * this.rate);
    this.last = t;
    if (this.tokens >= 1) { this.tokens -= 1; return { allowed: true, retryAfter: 0 }; }
    return { allowed: false, retryAfter: Math.ceil((1 - this.tokens) / this.rate / 1000) };
  }
}

export class RateLimiter {
  constructor({ defaultRate = 30, defaultBurst = 10, limits = {}, now = () => Date.now() } = {}) {
    this.defaultRate = defaultRate; this.defaultBurst = defaultBurst;
    this.limits = limits; this.now = now; this.buckets = new Map();
  }
  check(key) {
    let b = this.buckets.get(key);
    if (!b) {
      const l = this.limits[key] || {};
      b = new TokenBucket(l.rate ?? this.defaultRate, l.burst ?? this.defaultBurst, this.now);
      this.buckets.set(key, b);
    }
    return b.consume();
  }
}
