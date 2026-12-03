export interface RateLimiter {
  check: (key: string) => { allowed: true } | { allowed: false; retryAfterSeconds: number };
}

export function createRateLimiter(options: { limit: number; windowMs: number; now?: () => number }): RateLimiter {
  const { limit, windowMs } = options;
  const now = options.now ?? (() => Date.now());
  const hits = new Map<string, number[]>();
  return {
    check(key) {
      const current = now();
      const recent = (hits.get(key) ?? []).filter((at) => current - at < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        const oldest = recent[0] ?? current;
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - current) / 1000)) };
      }
      recent.push(current);
      hits.set(key, recent);
      if (hits.size > 10_000) for (const [name, times] of hits) if (times.every((at) => current - at >= windowMs)) hits.delete(name);
      return { allowed: true };
    },
  };
}
