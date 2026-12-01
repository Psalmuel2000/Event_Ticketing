import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../src/lib/rateLimit.js';

describe('per-IP attempt limiter', () => {
  it('allows a fixed number of attempts per key and resets after the window', () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 2, windowMs: 10_000, now: () => now });
    assert.deepEqual(limiter.consume('192.0.2.1'), { allowed: true, remaining: 1 });
    assert.deepEqual(limiter.consume('192.0.2.1'), { allowed: true, remaining: 0 });
    assert.deepEqual(limiter.consume('192.0.2.1'), { allowed: false, retryAfterSeconds: 10 });
    assert.equal(limiter.consume('192.0.2.2').allowed, true);
    now = 10_000;
    assert.deepEqual(limiter.consume('192.0.2.1'), { allowed: true, remaining: 1 });
  });
});
