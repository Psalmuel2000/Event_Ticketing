import { DomainError } from '../domain/errors.js';
import { systemClock } from '../lib/clock.js';
import { verifyTicketToken } from '../lib/ticketToken.js';

function invalidTicket(message = 'This ticket code is invalid') {
  return new DomainError('INVALID', message);
}

export function createCheckinService({ repository, clock = systemClock, verify = verifyTicketToken }) {
  return {
    async checkIn(ticketCode, eventId, user) {
      if (typeof eventId !== 'string' || eventId.trim() === '') {
        throw new DomainError('VALIDATION', 'Choose an event before verifying a ticket');
      }
      const wantedEventId = eventId.trim();
      const suppliedCode = typeof ticketCode === 'string' ? ticketCode.trim() : '';
      let claims;
      let ticketIdOnly = false;
      try {
        claims = verify(suppliedCode, { now: Math.floor(clock.now().getTime() / 1000) });
      } catch {
        // The printed Ticket ID is an exact database key. Do not impose a
        // UUID-format check here: older issued tickets may have a different
        // representation, and the lookup plus paid/status/assignment checks
        // below are the authority for manual verification.
        ticketIdOnly = true;
        claims = { ticketId: suppliedCode };
      }

      if (!ticketIdOnly && claims.eventId !== wantedEventId) {
        throw new DomainError('EVENT_MISMATCH', 'EVENT MISMATCH: this ticket belongs to a different event');
      }
      if (user?.role === 'staff') {
        if (!(await repository.hasStaffCheckinAccess(user.id, wantedEventId))) {
          throw new DomainError('FORBIDDEN', 'You are not assigned to check in attendees for this event');
        }
      } else if (user?.role === 'organizer') {
        const event = await repository.findEvent(wantedEventId);
        if (!event || event.organizerId !== user.id) {
          throw new DomainError('FORBIDDEN', 'Organizers can check in tickets only for their own events');
        }
      } else {
        throw new DomainError('FORBIDDEN', 'Only the event organizer or assigned staff can check in tickets');
      }

      const ticket = await repository.findTicket(claims.ticketId);
      if (!ticket) throw invalidTicket(ticketIdOnly ? 'INVALID TICKET: no ticket matches that Ticket ID' : undefined);
      if (ticket.eventId !== wantedEventId) {
        throw new DomainError('EVENT_MISMATCH', 'EVENT MISMATCH: this ticket belongs to a different event');
      }
      if (!ticketIdOnly && ticket.bookingReference !== claims.reference) throw invalidTicket();
      if (user.role === 'staff' && !(await repository.hasStaffTicketAccess(user.id, wantedEventId, ticket.tierId))) {
        throw new DomainError('FORBIDDEN', 'You are not assigned to check in tickets for this ticket category');
      }

      const checkedInAt = clock.now().toISOString();
      const bookingReference = ticket.bookingReference;
      if (await repository.checkInTicket(ticket.ticketId, bookingReference, wantedEventId, checkedInAt)) {
        const [booking, event, tier, attendee] = await Promise.all([
          repository.findBookingByReference(bookingReference),
          repository.findEvent(wantedEventId),
          repository.findTier(ticket?.tierId),
          repository.findUserById(ticket?.attendeeId),
        ]);
        return {
          status: 'admitted',
          ticketId: ticket.ticketId,
          bookingReference,
          eventId: wantedEventId,
          checkedInAt,
          attendeeName: attendee?.name ?? '',
          eventTitle: event?.title ?? '',
          tierName: tier?.name ?? '',
          bookingStatus: booking?.status ?? 'checked_in',
        };
      }

      // Read only after the atomic conditional UPDATE fails, to explain why it
      // was refused and to show the first check-in time for a duplicate.
      const currentTicket = await repository.findTicket(ticket.ticketId);
      if (!currentTicket || currentTicket.bookingReference !== bookingReference) throw invalidTicket();
      if (currentTicket.eventId !== wantedEventId) throw new DomainError('EVENT_MISMATCH', 'EVENT MISMATCH: this ticket belongs to a different event');
      if (currentTicket.status === 'checked_in') {
        throw new DomainError('DUPLICATE', `This ticket was first checked in at ${currentTicket.checkedInAt}`, {
          firstUsedAt: currentTicket.checkedInAt,
        });
      }
      if (currentTicket.status === 'cancelled' || currentTicket.status === 'refunded') {
        throw new DomainError('ADMISSION_REJECTED', `ADMISSION REJECTED: this ticket was ${currentTicket.status}`);
      }
      throw invalidTicket();
    },
  };
}
