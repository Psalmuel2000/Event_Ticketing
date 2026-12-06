import { DomainError } from '../domain/errors.js';
import { newId, referenceCode } from '../domain/ids.js';
import { requireQuantity, requireText } from '../domain/validation.js';
import { BOOKING_HOLD_MS, WAITLIST_OFFER_MS, systemClock } from '../lib/clock.js';
import { requireActor } from './eventService.js';

const ACTIVE = ['waiting', 'offered'];
const publicEntry = ({ userId, ...entry }) => entry;
const publicBooking = ({ id, userId, chargeId, cancelReason, expiresAt, ...booking }) => {
  if (expiresAt) booking.holdUntil = expiresAt;
  return booking;
};

export function createWaitlistService({
  repository,
  clock = systemClock,
  offerDurationMs = WAITLIST_OFFER_MS,
  bookingHoldMs = BOOKING_HOLD_MS,
}) {
  const now = () => clock.now();

  async function uniqueReference() {
    let reference;
    do {
      reference = referenceCode();
    } while (await repository.findBookingByReference(reference));
    return reference;
  }

  async function offerNext(tierId) {
    const first = (await repository.listWaitlistEntriesForTier(tierId, ['waiting']))[0];
    if (!first) return undefined;
    const timestamp = now();
    return repository.offerWaitlistEntry(first.id, new Date(timestamp.getTime() + offerDurationMs).toISOString());
  }

  async function expireOffer(entryId, at = now()) {
    const expired = await repository.expireWaitlistOffer(entryId, at.toISOString());
    if (expired) await offerNext(expired.tierId);
    return expired;
  }

  async function expireDueOffers(at = now()) {
    const expired = await repository.listExpiredWaitlistOffers(at.toISOString());
    for (const entry of expired) await expireOffer(entry.id, at);
    return expired.length;
  }

  return {
    async join(actorId, input) {
      const userId = requireActor(actorId);
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('VALIDATION', 'Request body must be a JSON object');
      }
      const tierId = requireText(input.tierId, 'tierId');
      const tier = await repository.findTier(tierId);
      if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found');
      const quantity = requireQuantity(input.quantity, tier.maxPerBooking ?? 10);
      const event = await repository.findEvent(tier.eventId);
      if (!event || event.status !== 'published') throw new DomainError('NOT_FOUND', 'Ticket tier not found');
      if (tier.sold < tier.capacity) throw new DomainError('NOT_SOLD_OUT', 'Join the waitlist when this tier is sold out');
      const current = await repository.listWaitlistEntriesByUser(userId);
      if (current.some((entry) => entry.tierId === tierId && ACTIVE.includes(entry.status))) {
        throw new DomainError('ALREADY_ON_WAITLIST', 'You are already on this tier waitlist');
      }
      try {
        return publicEntry(await repository.insertWaitlistEntry({
          id: newId(),
          userId,
          tierId,
          quantity,
          status: 'waiting',
          joinedAt: now().toISOString(),
        }));
      } catch (error) {
        if (error.code === 'ALREADY_ON_WAITLIST' || /UNIQUE constraint failed: waitlist_entries/i.test(error.message)) {
          throw new DomainError('ALREADY_ON_WAITLIST', 'You are already on this tier waitlist');
        }
        throw error;
      }
    },

    async listMine(actorId) {
      const userId = requireActor(actorId);
      await expireDueOffers();
      const entries = await repository.listWaitlistEntriesByUser(userId);
      return Promise.all(entries.map(async (entry) => {
        const tier = await repository.findTier(entry.tierId);
        const event = tier ? await repository.findEvent(tier.eventId) : undefined;
        return {
          ...publicEntry(entry),
          ...(tier ? { tierName: tier.name } : {}),
          ...(event ? { eventTitle: event.title, eventId: event.id, startsAt: event.startsAt } : {}),
        };
      }));
    },

    async accept(actorId, entryId) {
      const userId = requireActor(actorId);
      const entry = await repository.findWaitlistEntry(String(entryId));
      if (!entry || entry.userId !== userId) throw new DomainError('NOT_FOUND', 'Waitlist offer not found');
      if (entry.status !== 'offered') {
        if (entry.status === 'expired') throw new DomainError('OFFER_EXPIRED', 'This waitlist offer has expired');
        throw new DomainError('INVALID_STATE', 'This waitlist entry has no active offer');
      }

      const at = now();
      const tier = await repository.findTier(entry.tierId);
      const booking = {
        id: newId(),
        reference: await uniqueReference(),
        userId,
        eventId: tier.eventId,
        tierId: entry.tierId,
        quantity: entry.quantity,
        amountCents: tier.priceCents * entry.quantity,
        status: 'pending',
        createdAt: at.toISOString(),
        expiresAt: new Date(at.getTime() + bookingHoldMs).toISOString(),
      };
      const result = await repository.acceptWaitlistOffer(entry.id, userId, booking, at.toISOString());
      if (result.status === 'expired') {
        await offerNext(entry.tierId);
        throw new DomainError('OFFER_EXPIRED', 'This waitlist offer has expired');
      }
      if (result.status !== 'accepted') throw new DomainError('INVALID_STATE', 'This waitlist offer is no longer active');
      return publicBooking(result.booking);
    },

    async offerNext(tierId) {
      return offerNext(tierId);
    },

    async expireDueOffers(at = now()) {
      return expireDueOffers(at);
    },
  };
}
