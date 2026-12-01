import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateRefund } from '../src/domain/refundPolicy.js';
import { createClock } from '../src/lib/clock.js';

const DAY = 24 * 60 * 60 * 1000;

describe('calculateRefund', () => {
  const clock = createClock('2026-01-01T00:00:00.000Z');
  const amountCents = 101;

  it('refunds 100% exactly seven days before the event', () => {
    assert.equal(calculateRefund({ amountCents, startsAt: new Date(clock.now().getTime() + 7 * DAY), now: clock.now() }), 101);
  });

  it('refunds 50% at six days and 23 hours before the event', () => {
    assert.equal(calculateRefund({ amountCents, startsAt: new Date(clock.now().getTime() + 7 * DAY - 60 * 60 * 1000), now: clock.now() }), 50);
  });

  it('refunds 50% exactly two days before the event', () => {
    assert.equal(calculateRefund({ amountCents, startsAt: new Date(clock.now().getTime() + 2 * DAY), now: clock.now() }), 50);
  });

  it('refunds 0% at one day and 23 hours before the event', () => {
    assert.equal(calculateRefund({ amountCents, startsAt: new Date(clock.now().getTime() + 2 * DAY - 60 * 60 * 1000), now: clock.now() }), 0);
  });

  it('rejects cancellation at the event start', () => {
    assert.throws(
      () => calculateRefund({ amountCents, startsAt: clock.now(), now: clock.now() }),
      (error) => error.code === 'EVENT_STARTED',
    );
  });
});
