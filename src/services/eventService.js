// Event rules for the API: create, add tiers, publish, unpublish, search.
// The repository is passed in, so tests (and Build 5) can give it a different one.

import { DomainError } from '../domain/errors.js';
import { searchEvents, summarizeEvent } from '../domain/eventSearch.js';
import { newId } from '../domain/ids.js';
import { requireDate, requireText, requireWholeNumber } from '../domain/validation.js';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const BANNER_DIRECTORY = fileURLToPath(new URL('../../public/uploads/events/', import.meta.url));
const MAX_BANNER_BYTES = 2 * 1024 * 1024;
const BANNER_TYPES = new Map([
  ['png', { mime: 'image/png', ext: 'png' }],
  ['jpeg', { mime: 'image/jpeg', ext: 'jpg' }],
  ['webp', { mime: 'image/webp', ext: 'webp' }],
]);

export function requireActor(actorId) {
  if (typeof actorId !== 'string' || actorId.trim() === '') {
    throw new DomainError('UNAUTHENTICATED', 'A valid bearer token is required');
  }
  return actorId.trim();
}

function requireObject(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new DomainError('VALIDATION', 'Request body must be a JSON object');
  }
  return input;
}

function validateBookingLimit(value) {
  const limit = value === undefined ? 10 : requireWholeNumber(value, 'maxPerBooking', 1);
  if (limit > 10) throw new DomainError('VALIDATION', 'maxPerBooking cannot exceed 10');
  return limit;
}

function parseBanner(dataUrl) {
  if (typeof dataUrl !== 'string') throw new DomainError('VALIDATION', 'Choose an image file to upload');
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match) throw new DomainError('VALIDATION', 'Banner must be a PNG, JPEG or WebP image');
  const type = BANNER_TYPES.get(match[1]);
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > MAX_BANNER_BYTES || bytes.toString('base64') !== match[2]) {
    throw new DomainError('VALIDATION', 'Banner images must be no larger than 2 MB');
  }
  const validSignature = match[1] === 'png'
    ? bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    : match[1] === 'jpeg'
      ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  if (!validSignature) throw new DomainError('VALIDATION', 'The selected file does not match its image type');
  return { type, bytes };
}

async function deleteBannerFile(bannerUrl) {
  const match = typeof bannerUrl === 'string' && /^\/uploads\/events\/[a-f0-9-]+\.(?:png|jpg|webp)$/i.exec(bannerUrl);
  if (!match) return;
  try {
    await unlink(new URL(`../../public${bannerUrl}`, import.meta.url));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export function createEventService({ repository }) {
  async function getEvent(eventId) {
    const event = await repository.findEvent(eventId);
    if (!event) throw new DomainError('NOT_FOUND', 'Event not found');
    return event;
  }

  async function getOwnEvent(actorId, eventId) {
    const event = await getEvent(eventId);
    if (event.organizerId !== actorId) {
      throw new DomainError('FORBIDDEN', 'Only the organizer of this event can change it');
    }
    return event;
  }

  async function withTiers(event) {
    const tiers = await repository.listTiersForEvent(event.id);
    return {
      ...summarizeEvent(event, tiers),
      organizerId: event.organizerId,
      tiers: tiers.map((tier) => ({ ...tier, seatsLeft: tier.capacity - tier.sold })),
    };
  }

  function eventFields(event, input) {
    requireObject(input);
    const updated = { ...event };
    if (Object.hasOwn(input, 'title')) {
      updated.title = requireText(input.title, 'title');
      if (updated.title.length > 160) throw new DomainError('VALIDATION', 'title must be 160 characters or fewer');
    }
    if (Object.hasOwn(input, 'city')) {
      updated.city = requireText(input.city, 'city');
      if (updated.city.length > 120) throw new DomainError('VALIDATION', 'city must be 120 characters or fewer');
    }
    if (Object.hasOwn(input, 'venue')) {
      if (typeof input.venue !== 'string' || input.venue.length > 200) {
        throw new DomainError('VALIDATION', 'venue must be text no longer than 200 characters');
      }
      updated.venue = input.venue.trim();
    }
    if (Object.hasOwn(input, 'startsAt')) updated.startsAt = requireDate(input.startsAt, 'startsAt');
    if (Object.hasOwn(input, 'description')) {
      if (typeof input.description !== 'string' || input.description.length > 2000) {
        throw new DomainError('VALIDATION', 'description must be text no longer than 2000 characters');
      }
      updated.description = input.description.trim();
    }
    if (Object.hasOwn(input, 'category')) {
      updated.category = requireText(input.category, 'category');
      if (updated.category.length > 80) throw new DomainError('VALIDATION', 'category must be 80 characters or fewer');
    }
    return updated;
  }

  async function saveEventFields(event, input) {
    return withTiers(await repository.updateEvent(eventFields(event, input)));
  }

  return {
    async listOrganizerEvents(actorId) {
      const organizerId = requireActor(actorId);
      const events = await repository.listEventsByOrganizer(organizerId);
      return Promise.all(events.map(withTiers));
    },

    async listCheckinEvents(actorId, role) {
      const userId = requireActor(actorId);
      let events;
      if (role === 'organizer') events = await repository.listEventsByOrganizer(userId);
      else if (role === 'staff') {
        events = await repository.listEventsForStaff(userId);
        return Promise.all(events.map(async (event) => {
          const [details, scopedAssignments] = await Promise.all([
            withTiers(event),
            repository.listStaffTierAssignmentsForStaffAndEvent(userId, event.id),
          ]);
          return scopedAssignments.length
            ? { ...details, tiers: details.tiers.filter((tier) => scopedAssignments.some((assignment) => assignment.tierId === tier.id)) }
            : details;
        }));
      }
      else throw new DomainError('FORBIDDEN', 'Only organizers and assigned staff can access event check-in');
      return Promise.all(events.map(withTiers));
    },

    async listEventStaff(actorId, eventId) {
      await getOwnEvent(requireActor(actorId), eventId);
      const [users, assignments, tierAssignments] = await Promise.all([
        repository.listUsers(),
        repository.listStaffForEvent(eventId),
        repository.listStaffTierAssignmentsForEvent(eventId),
      ]);
      const assignedById = new Map(assignments.map((assignment) => [assignment.staffId, assignment]));
      const assignedTierIdsByStaffId = new Map();
      for (const assignment of tierAssignments) {
        const tierIds = assignedTierIdsByStaffId.get(assignment.staffId) ?? [];
        tierIds.push(assignment.tierId);
        assignedTierIdsByStaffId.set(assignment.staffId, tierIds);
      }
      return users.filter((user) => user.role === 'staff').map((user) => ({
        id: user.id,
        name: user.name ?? '',
        email: user.email ?? '',
        assigned: assignedById.has(user.id),
        assignedAt: assignedById.get(user.id)?.assignedAt ?? null,
        assignedTierIds: assignedTierIdsByStaffId.get(user.id) ?? [],
      }));
    },

    async assignStaffToEvent(actorId, eventId, staffId) {
      const assignedBy = requireActor(actorId);
      await getOwnEvent(assignedBy, eventId);
      const staff = await repository.findUserById(staffId);
      if (!staff || staff.role !== 'staff') throw new DomainError('VALIDATION', 'Select an existing staff account');
      const assignment = await repository.assignStaffToEvent(staffId, eventId, assignedBy, new Date().toISOString());
      if (!assignment) throw new DomainError('NOT_FOUND', 'Event or staff account not found');
      return { staffId: assignment.staffId, eventId: assignment.eventId, assignedAt: assignment.assignedAt };
    },

    async removeStaffFromEvent(actorId, eventId, staffId) {
      const assignedBy = requireActor(actorId);
      await getOwnEvent(assignedBy, eventId);
      await repository.removeStaffFromEvent(staffId, eventId);
      return { removed: true, staffId, eventId };
    },

    async assignStaffToTier(actorId, eventId, tierId, staffId) {
      const assignedBy = requireActor(actorId);
      const event = await getOwnEvent(assignedBy, eventId);
      const tier = await repository.findTier(tierId);
      if (!tier || tier.eventId !== event.id) throw new DomainError('NOT_FOUND', 'Ticket category not found');
      const staff = await repository.findUserById(staffId);
      if (!staff || staff.role !== 'staff') throw new DomainError('VALIDATION', 'Select an existing staff account');
      const assignment = await repository.assignStaffToTier(staffId, tier.id, assignedBy, new Date().toISOString());
      if (!assignment) throw new DomainError('NOT_FOUND', 'Ticket category or staff account not found');
      return { staffId: assignment.staffId, eventId: event.id, tierId: assignment.tierId, assignedAt: assignment.assignedAt };
    },

    async removeStaffFromTier(actorId, eventId, tierId, staffId) {
      const assignedBy = requireActor(actorId);
      const event = await getOwnEvent(assignedBy, eventId);
      const tier = await repository.findTier(tierId);
      if (!tier || tier.eventId !== event.id) throw new DomainError('NOT_FOUND', 'Ticket category not found');
      await repository.removeStaffFromTier(staffId, tier.id);
      return { removed: true, staffId, eventId: event.id, tierId: tier.id };
    },

    async listOrganizerEventBookings(actorId, eventId) {
      const event = await getOwnEvent(requireActor(actorId), eventId);
      const bookings = await repository.listBookingsByEvent(event.id);
      return Promise.all(bookings.map(async (booking) => {
        const [tier, attendee] = await Promise.all([
          repository.findTier(booking.tierId),
          repository.findUserById(booking.userId),
        ]);
        return {
          reference: booking.reference,
          eventId: event.id,
          eventTitle: event.title,
          attendeeName: attendee?.name ?? '',
          tierName: tier?.name ?? '',
          quantity: booking.quantity,
          amountCents: booking.amountCents,
          status: booking.status,
          createdAt: booking.createdAt,
          checkedInAt: booking.checkedInAt ?? null,
        };
      }));
    },

    async getOrganizerOverview(actorId) {
      const organizerId = requireActor(actorId);
      const events = await repository.listEventsByOrganizer(organizerId);
      const eventData = await Promise.all(events.map(async (event) => ({
        event,
        tiers: await repository.listTiersForEvent(event.id),
        bookings: await repository.listBookingsByEvent(event.id),
      })));
      const allBookings = eventData.flatMap(({ bookings }) => Array.isArray(bookings) ? bookings : []);
      const recentBookings = await Promise.all(
        allBookings
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 8)
          .map(async (booking) => {
            const [event, tier, attendee] = await Promise.all([
              repository.findEvent(booking.eventId),
              repository.findTier(booking.tierId),
              repository.findUserById(booking.userId),
            ]);
            return {
              reference: booking.reference,
              eventId: booking.eventId,
              eventTitle: event?.title ?? '',
              tierName: tier?.name ?? '',
              attendeeName: attendee?.name ?? '',
              quantity: booking.quantity,
              amountCents: booking.amountCents,
              status: booking.status,
              createdAt: booking.createdAt,
            };
          }),
      );
      const revenueCents = allBookings.reduce((total, booking) => {
        if (booking.status === 'paid' || booking.status === 'checked_in') return total + booking.amountCents;
        if (booking.status === 'refunded') return total + Math.max(0, booking.amountCents - (booking.refundCents ?? 0));
        return total;
      }, 0);
      const publishedData = eventData.filter(({ event }) => event.status === 'published');
      return {
        totalEvents: events.length,
        publishedEvents: publishedData.length,
        totalBookings: allBookings.length,
        revenueCents,
        seatsAvailable: publishedData.reduce(
          (total, { tiers }) => total + tiers.reduce((sum, tier) => sum + tier.capacity - tier.sold, 0),
          0,
        ),
        recentBookings: Array.isArray(recentBookings) ? recentBookings : [],
      };
    },

    async createEvent(actorId, input) {
      const organizerId = requireActor(actorId);
      const { title, city, venue, startsAt } = requireObject(input);
      if (input.description !== undefined && typeof input.description !== 'string') {
        throw new DomainError('VALIDATION', 'description must be text');
      }
      const description = input.description === undefined ? '' : input.description.trim();
      const category = input.category === undefined ? 'Community' : requireText(input.category, 'category');
      if (description.length > 2000) throw new DomainError('VALIDATION', 'description must be 2000 characters or fewer');
      if (category.length > 80) throw new DomainError('VALIDATION', 'category must be 80 characters or fewer');
      const event = {
        id: newId(),
        organizerId,
        title: requireText(title, 'title'),
        city: requireText(city, 'city'),
        venue: venue === undefined ? '' : String(venue).trim(),
        startsAt: requireDate(startsAt, 'startsAt'),
        description,
        category,
        bannerUrl: '',
        createdAt: new Date().toISOString(),
        status: 'draft',
      };
      return withTiers(await repository.insertEvent(event));
    },

    async updateOwnEvent(actorId, eventId, input) {
      const event = await getOwnEvent(requireActor(actorId), eventId);
      return saveEventFields(event, input);
    },

    async deleteOwnEvent(actorId, eventId) {
      const event = await getOwnEvent(requireActor(actorId), eventId);
      const result = await repository.deleteEventIfNoActiveBookings(event.id);
      if (result.reason === 'not-found') throw new DomainError('NOT_FOUND', 'Event not found');
      if (result.reason === 'active-bookings') {
        throw new DomainError('EVENT_HAS_ACTIVE_BOOKINGS', 'Pending, paid or checked-in bookings still exist. Attendees must cancel or refund pending or paid bookings first; checked-in bookings prevent event deletion.');
      }
      if (!result.deleted) throw new DomainError('NOT_FOUND', 'Event not found');
      await deleteBannerFile(event.bannerUrl).catch(() => {});
      return { deleted: true, eventId: event.id };
    },

    async uploadBanner(actorId, eventId, dataUrl) {
      const event = await getOwnEvent(requireActor(actorId), eventId);
      const { type, bytes } = parseBanner(dataUrl);
      const fileName = `${newId()}.${type.ext}`;
      const bannerUrl = `/uploads/events/${fileName}`;
      await mkdir(BANNER_DIRECTORY, { recursive: true });
      await writeFile(new URL(`../../public${bannerUrl}`, import.meta.url), bytes, { flag: 'wx' });
      let updated;
      try {
        updated = await repository.updateEvent({ ...event, bannerUrl });
      } catch (error) {
        await deleteBannerFile(bannerUrl).catch(() => {});
        throw error;
      }
      await deleteBannerFile(event.bannerUrl).catch(() => {});
      return withTiers(updated);
    },

    async removeBanner(actorId, eventId) {
      const event = await getOwnEvent(requireActor(actorId), eventId);
      const updated = await repository.updateEvent({ ...event, bannerUrl: '' });
      await deleteBannerFile(event.bannerUrl).catch(() => {});
      return withTiers(updated);
    },

    async addTier(actorId, eventId, input) {
      const organizerId = requireActor(actorId);
      const { name, priceCents, capacity } = requireObject(input);
      await getOwnEvent(organizerId, eventId);
      const tier = {
        id: newId(),
        eventId,
        name: requireText(name, 'name'),
        // Money is ALWAYS whole cents.
        priceCents: requireWholeNumber(priceCents, 'priceCents', 0),
        capacity: requireWholeNumber(capacity, 'capacity', 1),
        maxPerBooking: validateBookingLimit(input.maxPerBooking),
        sold: 0,
      };
      const saved = await repository.insertTier(tier);
      return { ...saved, seatsLeft: saved.capacity - saved.sold };
    },

    async updateTier(actorId, eventId, tierId, input) {
      const event = await getOwnEvent(requireActor(actorId), eventId);
      const tier = await repository.findTier(tierId);
      if (!tier || tier.eventId !== event.id) throw new DomainError('NOT_FOUND', 'Ticket tier not found');
      const body = requireObject(input);
      const updated = {
        ...tier,
        ...(Object.hasOwn(body, 'name') ? { name: requireText(body.name, 'name') } : {}),
        ...(Object.hasOwn(body, 'priceCents') ? { priceCents: requireWholeNumber(body.priceCents, 'priceCents', 0) } : {}),
        ...(Object.hasOwn(body, 'capacity') ? { capacity: requireWholeNumber(body.capacity, 'capacity', 1) } : {}),
        ...(Object.hasOwn(body, 'maxPerBooking') ? { maxPerBooking: validateBookingLimit(body.maxPerBooking) } : {}),
      };
      if (updated.capacity < tier.sold) throw new DomainError('INVALID_STATE', 'Capacity cannot be lower than tickets already sold');
      const saved = await repository.updateTier(updated);
      return { ...saved, eventId: event.id, seatsLeft: saved.capacity - saved.sold };
    },

    async publishEvent(actorId, eventId) {
      const event = await getOwnEvent(requireActor(actorId), eventId);
      const tiers = await repository.listTiersForEvent(eventId);
      if (tiers.length === 0) {
        throw new DomainError('INVALID_STATE', 'Add at least one ticket tier before publishing');
      }
      return withTiers(await repository.updateEvent({ ...event, status: 'published' }));
    },

    async unpublishEvent(actorId, eventId) {
      const event = await getOwnEvent(requireActor(actorId), eventId);
      return withTiers(await repository.updateEvent({ ...event, status: 'draft' }));
    },

    // Drafts are only visible to their organizer. To anyone else they do not exist.
    async getEvent(actorId, eventId) {
      const event = await getEvent(eventId);
      if (event.status !== 'published' && event.organizerId !== actorId) {
        throw new DomainError('NOT_FOUND', 'Event not found');
      }
      return withTiers(event);
    },

    async searchPublishedEvents(criteria = {}, sortBy = 'date') {
      const published = (await repository.listEvents()).filter((event) => event.status === 'published');
      const summaries = await Promise.all(
        published.map(async (event) => summarizeEvent(event, await repository.listTiersForEvent(event.id))),
      );
      return searchEvents(summaries, criteria, sortBy);
    },
  };
}
