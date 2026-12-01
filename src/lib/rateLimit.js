// In-memory fixed-window limiter keyed by the peer IP reported by Node's socket.
// It does not trust a client-supplied X-Forwarded-For header.
export function createRateLimiter({ limit, windowMs, now = () => Date.now() }) {
  if (!Number.isInteger(limit) || limit < 1 || !Number.isFinite(windowMs) || windowMs < 1) {
    throw new TypeError('A positive attempt limit and window are required');
  }
  const buckets = new Map();

  return {
    consume(key) {
      const ip = typeof key === 'string' && key ? key : 'unknown';
      const timestamp = now();
      const previous = buckets.get(ip);
      const bucket = !previous || timestamp - previous.startedAt >= windowMs
        ? { startedAt: timestamp, count: 0 }
        : previous;

      if (bucket.count >= limit) {
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil((bucket.startedAt + windowMs - timestamp) / 1000)),
        };
      }

      bucket.count += 1;
      buckets.set(ip, bucket);
      return { allowed: true, remaining: limit - bucket.count };
    },
  };
}
