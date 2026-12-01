import { DomainError } from './errors.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// All values are integer cents. Exact boundaries qualify for the better tier.
export function calculateRefund({ amountCents, startsAt, now }) {
  if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
    throw new DomainError('VALIDATION', 'amountCents must be a non-negative whole number');
  }
  const starts = new Date(startsAt).getTime();
  const current = new Date(now).getTime();
  if (!Number.isFinite(starts) || !Number.isFinite(current)) {
    throw new DomainError('VALIDATION', 'startsAt and now must be valid dates');
  }
  const remaining = starts - current;
  if (remaining <= 0) throw new DomainError('EVENT_STARTED', 'This event has already started');
  if (remaining >= 7 * DAY_MS) return amountCents;
  if (remaining >= 2 * DAY_MS) return Math.floor(amountCents * 0.5);
  return 0;
}
