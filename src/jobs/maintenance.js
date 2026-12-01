import { BOOKING_HOLD_MS, systemClock } from '../lib/clock.js';

// Safe to call repeatedly: each booking and waitlist offer is claimed with a
// compare-and-set before its seats are released.
export function createMaintenanceJob({
  repository,
  seatService,
  waitlistService,
  clock = systemClock,
  bookingHoldMs = BOOKING_HOLD_MS,
}) {
  return {
    async run() {
      const now = clock.now();
      let expiredBookings = 0;
      for (const booking of await repository.listPendingBookings()) {
        const deadline = booking.expiresAt
          ? Date.parse(booking.expiresAt)
          : Date.parse(booking.createdAt) + bookingHoldMs;
        if (deadline > now.getTime()) continue;
        const cancelled = { ...booking, status: 'cancelled', cancelledAt: now.toISOString(), cancelReason: 'hold_expired' };
        if (await seatService.transitionAndRelease(booking, 'pending', cancelled)) expiredBookings += 1;
      }
      const expiredOffers = await waitlistService.expireDueOffers(now);
      return { expiredBookings, expiredOffers };
    },
  };
}
