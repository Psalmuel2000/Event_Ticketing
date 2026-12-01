// Services ask this clock for the current time. Tests can inject a controllable
// clock instead of waiting for real time to pass.
export function createClock(initial = new Date()) {
  let current = new Date(initial);

  return {
    now() {
      return new Date(current);
    },
    set(value) {
      current = new Date(value);
    },
    advance(milliseconds) {
      current = new Date(current.getTime() + milliseconds);
      return new Date(current);
    },
  };
}

export const systemClock = Object.freeze({ now: () => new Date() });

export const BOOKING_HOLD_MS = 10 * 60 * 1000;
export const WAITLIST_OFFER_MS = 10 * 60 * 1000;
export const MAINTENANCE_INTERVAL_MS = 60 * 1000;
