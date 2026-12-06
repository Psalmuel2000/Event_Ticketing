// Booking rules: inventory is reserved atomically, payments are idempotent,
// and every release uses a status compare-and-set before returning seats.

import { assertTransition } from '../domain/bookingStateMachine.js';
import { DomainError } from '../domain/errors.js';
import { newId, referenceCode } from '../domain/ids.js';
import { calculateRefund } from '../domain/refundPolicy.js';
import { requireQuantity, requireText, soldOutError } from '../domain/validation.js';
import { BOOKING_HOLD_MS, systemClock } from '../lib/clock.js';
import { signTicketToken } from '../lib/ticketToken.js';
import { requireActor } from './eventService.js';

function toPublicBooking(booking) {
  const { id, userId, chargeId, cancelReason, expiresAt, ...visible } = booking;
  if (expiresAt) visible.holdUntil = expiresAt;
  return visible;
}

function ticketCodeFor(ticket) {
  return signTicketToken({
    ticketId: ticket.ticketId,
    reference: ticket.bookingReference,
    eventId: ticket.eventId,
  }, { now: Math.floor(Date.parse(ticket.issuedAt) / 1000) });
}

export function createBookingService({
  repository,
  paymentGateway,
  seatService,
  clock = systemClock,
  now: legacyNow,
  bookingHoldMs = BOOKING_HOLD_MS,
}) {
  const currentTime = () => (legacyNow ? legacyNow() : clock.now());
  const seats = seatService ?? {
    transitionAndRelease: (booking, expectedStatus, updatedBooking) =>
      repository.transitionBooking(booking.reference, expectedStatus, updatedBooking, { releaseSeats: true }),
    releaseSeats: (tierId, quantity) => repository.releaseSeats(tierId, quantity),
  };

  async function getOwnBooking(actorId, reference) {
    const booking = await repository.findBookingByReference(String(reference).toUpperCase());
    if (!booking || booking.userId !== actorId) {
      // Do not reveal whether another attendee's booking reference exists.
      throw new DomainError('NOT_FOUND', 'Booking not found');
    }
    return booking;
  }

  async function uniqueReference() {
    let reference;
    do {
      reference = referenceCode();
    } while (await repository.findBookingByReference(reference));
    return reference;
  }

  async function cancelExpiredPending(booking, at) {
    const cancelled = { ...booking, status: 'cancelled', cancelledAt: at.toISOString() };
    return seats.transitionAndRelease(booking, 'pending', { ...cancelled, cancelReason: 'hold_expired' });
  }

  return {
    async listBookings(actorId) {
      const userId = requireActor(actorId);
      const bookings = await repository.listBookingsByUser(userId);
      return Promise.all(bookings.map(async (booking) => {
        const [event, tier] = await Promise.all([
          repository.findEvent(booking.eventId),
          repository.findTier(booking.tierId),
        ]);
        return {
          ...toPublicBooking(booking),
          ...(event ? {
            event: {
              id: event.id,
              title: event.title,
              category: event.category ?? 'Community',
              description: event.description ?? '',
              city: event.city,
              venue: event.venue,
              startsAt: event.startsAt,
            },
          } : {}),
          ...(tier ? { tier: { id: tier.id, name: tier.name, priceCents: tier.priceCents } } : {}),
        };
      }));
    },

    async book(actorId, input) {
      const userId = requireActor(actorId);
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('VALIDATION', 'Request body must be a JSON object');
      }
      const { tierId, quantity } = input;
      requireText(tierId, 'tierId');

      const tier = await repository.findTier(tierId);
      if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found');
      requireQuantity(quantity, tier.maxPerBooking ?? 10);
      const event = await repository.findEvent(tier.eventId);
      if (!event || event.status !== 'published') {
        throw new DomainError('INVALID_STATE', 'This event is not open for booking');
      }
      if (!(await repository.reserveSeats(tierId, quantity))) {
        throw soldOutError((await repository.findTier(tierId)) ?? tier);
      }

      const at = currentTime();
      const booking = {
        id: newId(),
        reference: await uniqueReference(),
        userId,
        eventId: event.id,
        tierId,
        quantity,
        amountCents: tier.priceCents * quantity,
        status: 'pending',
        createdAt: at.toISOString(),
        expiresAt: new Date(at.getTime() + bookingHoldMs).toISOString(),
      };
      try {
        return toPublicBooking(await repository.insertBooking(booking));
      } catch (error) {
        // The seats are ours but the booking was not saved: give them back.
        await seats.releaseSeats(tierId, quantity);
        throw error;
      }
    },

    async getBooking(actorId, reference) {
      return toPublicBooking(await getOwnBooking(requireActor(actorId), reference));
    },

    async getTicketToken(actorId, reference, ticketId) {
      const booking = await getOwnBooking(requireActor(actorId), reference);
      if (!['paid', 'checked_in'].includes(booking.status)) throw new DomainError('INVALID_STATE', 'Only paid bookings have ticket codes');
      if (typeof ticketId !== 'string' || !ticketId) throw new DomainError('VALIDATION', 'ticketId is required for an individual ticket code');
      const ticket = await repository.findTicket(ticketId);
      if (!ticket || ticket.bookingReference !== booking.reference || !['valid', 'checked_in'].includes(ticket.status)) {
        throw new DomainError('NOT_FOUND', 'Ticket not found');
      }
      return { ticketId: ticket.ticketId, ticketCode: ticketCodeFor(ticket) };
    },

    async listMyTickets(actorId) {
      const attendeeId = requireActor(actorId);
      const [tickets, attendee] = await Promise.all([
        repository.listTicketsByAttendee(attendeeId),
        repository.findUserById(attendeeId),
      ]);
      return Promise.all(tickets.map(async (ticket) => {
        const [event, tier, booking] = await Promise.all([
          repository.findEvent(ticket.eventId),
          repository.findTier(ticket.tierId),
          repository.findBookingByReference(ticket.bookingReference),
        ]);
        const result = {
          ...ticket,
          attendeeName: attendee?.name ?? '',
          event: event ? {
            id: event.id,
            title: event.title,
            startsAt: event.startsAt,
            venue: event.venue,
            city: event.city,
            category: event.category ?? 'Community',
            bannerUrl: event.bannerUrl ?? '',
          } : null,
          tier: tier ? { id: tier.id, name: tier.name, priceCents: tier.priceCents } : null,
          ...(booking ? { amountCents: booking.amountCents } : {}),
        };
        if (['valid', 'checked_in'].includes(ticket.status) && ['paid', 'checked_in'].includes(booking?.status)) {
          result.ticketCode = ticketCodeFor(ticket);
        }
        return result;
      }));
    },

    async cancellationQuote(actorId, reference) {
      const booking = await getOwnBooking(requireActor(actorId), reference);
      if (booking.status === 'pending') return { status: booking.status, amountCents: booking.amountCents, refundCents: 0 };
      assertTransition(booking.status, 'refunded');
      const event = await repository.findEvent(booking.eventId);
      const refundCents = calculateRefund({ amountCents: booking.amountCents, startsAt: event.startsAt, now: currentTime() });
      return { status: booking.status, amountCents: booking.amountCents, refundCents };
    },

    async pay(actorId, reference, input) {
      const booking = await getOwnBooking(requireActor(actorId), reference);
      if (booking.status === 'cancelled' && booking.cancelReason === 'hold_expired') {
        throw new DomainError('BOOKING_EXPIRED', 'This booking hold has expired');
      }
      assertTransition(booking.status, 'paid');
      const at = currentTime();
      const expiresAt = booking.expiresAt ?? new Date(Date.parse(booking.createdAt) + bookingHoldMs).toISOString();
      if (Date.parse(expiresAt) <= at.getTime()) {
        await cancelExpiredPending(booking, at);
        throw new DomainError('BOOKING_EXPIRED', 'This booking hold has expired');
      }
      const paymentToken = requireText(input?.paymentToken, 'paymentToken');

      const charge = await paymentGateway.charge({
        amountCents: booking.amountCents,
        paymentToken,
        idempotencyKey: booking.reference,
      });
      if (charge.status !== 'succeeded') {
        throw new DomainError('PAYMENT_DECLINED', 'The card was declined. Try another card.');
      }

      const paidAt = currentTime().toISOString();
      const paid = { ...booking, status: 'paid', chargeId: charge.chargeId, paidAt };
      const issuedTickets = Array.from({ length: booking.quantity }, () => ({
        ticketId: newId(),
        bookingReference: booking.reference,
        attendeeId: booking.userId,
        eventId: booking.eventId,
        tierId: booking.tierId,
        status: 'valid',
        issuedAt: paidAt,
        checkedInAt: null,
      }));
      let transitioned;
      try {
        transitioned = await repository.transitionBookingWithTickets(booking.reference, 'pending', paid, issuedTickets);
      } catch (error) {
        await paymentGateway.refund({
          chargeId: charge.chargeId,
          amountCents: booking.amountCents,
          idempotencyKey: `${booking.reference}:ticket-issuance-failure`,
        });
        throw error;
      }
      if (transitioned) return toPublicBooking(transitioned);

      // A cancellation may have won while the mock gateway was processing.
      // Reverse that charge idempotently instead of leaving a cancelled ticket paid.
      const afterRace = await repository.findBookingByReference(booking.reference);
      if (afterRace?.status === 'paid') return toPublicBooking(afterRace);
      await paymentGateway.refund({
        chargeId: charge.chargeId,
        amountCents: booking.amountCents,
        idempotencyKey: `${booking.reference}:payment-race`,
      });
      throw new DomainError('INVALID_TRANSITION', `Cannot pay a ${afterRace?.status ?? 'missing'} booking`);
    },

    async cancel(actorId, reference) {
      const booking = await getOwnBooking(requireActor(actorId), reference);
      const at = currentTime();
      if (booking.status === 'pending') {
        assertTransition(booking.status, 'cancelled');
        const cancelled = { ...booking, status: 'cancelled', cancelledAt: at.toISOString() };
        const result = await seats.transitionAndRelease(booking, 'pending', cancelled);
        if (result) return toPublicBooking(result);
        const current = await repository.findBookingByReference(booking.reference);
        assertTransition(current?.status ?? 'missing', 'cancelled');
      }

      assertTransition(booking.status, 'refunded');
      const event = await repository.findEvent(booking.eventId);
      const refundCents = calculateRefund({ amountCents: booking.amountCents, startsAt: event.startsAt, now: at });
      const refund = await paymentGateway.refund({
        chargeId: booking.chargeId,
        amountCents: refundCents,
        idempotencyKey: booking.reference,
      });
      if (refund.status !== 'succeeded') throw new DomainError('REFUND_FAILED', 'The refund could not be processed');

      const refunded = {
        ...booking,
        status: 'refunded',
        refundCents,
        refundedAt: at.toISOString(),
        cancelledAt: at.toISOString(),
      };
      const result = await seats.transitionAndRelease(booking, 'paid', refunded);
      if (result) return toPublicBooking(result);
      const current = await repository.findBookingByReference(booking.reference);
      assertTransition(current?.status ?? 'missing', 'refunded');
    },
  };
}
