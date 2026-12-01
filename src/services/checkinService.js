import { DomainError } from '../domain/errors.js';
import { systemClock } from '../lib/clock.js';
import { verifyTicketToken } from '../lib/ticketToken.js';

function invalidTicket() {
  return new DomainError('INVALID', 'This ticket code is invalid or cannot be admitted');
}

export function createCheckinService({ repository, clock = systemClock, verify = verifyTicketToken }) {
  return {
    async checkIn(ticketCode, eventId) {
      let claims;
      try {
        claims = verify(ticketCode, { now: Math.floor(clock.now().getTime() / 1000) });
      } catch {
        throw invalidTicket();
      }
      if (typeof eventId !== 'string' || eventId.trim() === '') throw new DomainError('VALIDATION', 'eventId is required');
      const wantedEventId = eventId.trim();
      const checkedInAt = clock.now().toISOString();

      // The repository executes one conditional UPDATE. There is no status read
      // before the write, so simultaneous staff scans cannot both admit.
      if (await repository.checkInBooking(claims.reference, wantedEventId, checkedInAt)) {
        return { status: 'admitted', bookingReference: claims.reference, eventId: wantedEventId, checkedInAt };
      }

      // A read after a failed UPDATE only classifies the rejected attempt and
      // returns the original admission time for a duplicate scan.
      const booking = await repository.findBookingByReference(claims.reference);
      if (!booking || booking.eventId !== wantedEventId) throw invalidTicket();
      if (booking.status === 'checked_in') {
        throw new DomainError('DUPLICATE', `This ticket was first used at ${booking.checkedInAt}`, {
          firstUsedAt: booking.checkedInAt,
        });
      }
      throw invalidTicket();
    },
  };
}
