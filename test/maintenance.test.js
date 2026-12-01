import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMaintenanceJob } from '../src/jobs/maintenance.js';
import { createClock, BOOKING_HOLD_MS } from '../src/lib/clock.js';
import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createBookingService } from '../src/services/bookingService.js';
import { createEventService } from '../src/services/eventService.js';
import { createSeatService } from '../src/services/seatService.js';
import { createWaitlistService } from '../src/services/waitlistService.js';

describe('maintenance job', () => {
  it('expires old pending bookings, releases the seats, and offers them to the waitlist', async () => {
    const repository = createMemoryRepository();
    const clock = createClock('2026-12-01T00:00:00.000Z');
    const events = createEventService({ repository });
    const event = await events.createEvent('organizer', {
      title: 'Winter Concert', city: 'Lagos', startsAt: '2027-01-01T00:00:00.000Z',
    });
    const tier = await events.addTier('organizer', event.id, { name: 'General', priceCents: 10000, capacity: 1 });
    await events.publishEvent('organizer', event.id);

    const waitlist = createWaitlistService({ repository, clock });
    const seats = createSeatService({ repository, waitlistService: waitlist });
    const bookings = createBookingService({ repository, paymentGateway: createMockPaymentGateway(), seatService: seats, clock });
    const booking = await bookings.book('attendee', { tierId: tier.id, quantity: 1 });
    await waitlist.join('next-attendee', { tierId: tier.id, quantity: 1 });

    const job = createMaintenanceJob({ repository, seatService: seats, waitlistService: waitlist, clock });
    clock.advance(BOOKING_HOLD_MS);
    assert.deepEqual(await job.run(), { expiredBookings: 1, expiredOffers: 0 });
    assert.equal((await bookings.getBooking('attendee', booking.reference)).status, 'cancelled');
    assert.equal((await repository.findTier(tier.id)).sold, 1); // the newly offered seat stays held
    assert.equal((await waitlist.listMine('next-attendee'))[0].status, 'offered');
    assert.deepEqual(await job.run(), { expiredBookings: 0, expiredOffers: 0 });
    assert.equal((await repository.findTier(tier.id)).sold, 1);
  });
});
