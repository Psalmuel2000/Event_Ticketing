// Build 4: a repository that keeps everything in memory.
// It only reads and writes. Every rule lives in the services.
// Build 5 adds src/repositories/sqlite.js with the same async methods. The
// server uses SQLite; this one stays for fast tests and comparison.
//
// Records are copied in and out, so a caller can never change stored data by
// editing an object it was handed. That is how a real database behaves too.

const copy = (record) => (record === undefined ? undefined : structuredClone(record));

export function createMemoryRepository() {
  const events = new Map(); // eventId -> event
  const tiers = new Map(); // tierId -> tier
  const bookings = new Map(); // reference -> booking  (O(1) lookup by reference)
  const tickets = new Map(); // ticketId -> individual admission ticket
  const waitlist = new Map(); // id -> waitlist entry
  const staffAssignments = new Map(); // `${eventId}:${staffId}` -> assignment
  const staffTierAssignments = new Map(); // `${tierId}:${staffId}` -> category-scoped assignment
  const users = new Map(); // userId -> user
  const userIdsByEmail = new Map(); // normalized email -> userId

  function reserve(tierId, quantity) {
    const tier = tiers.get(tierId);
    if (!tier || tier.sold + quantity > tier.capacity) return false;
    tier.sold += quantity;
    return true;
  }

  function release(tierId, quantity) {
    const tier = tiers.get(tierId);
    if (!tier || tier.sold < quantity) return false;
    tier.sold -= quantity;
    return true;
  }

  return {
    async insertUser(user) {
      if (userIdsByEmail.has(user.email)) {
        throw Object.assign(new Error('UNIQUE constraint failed: users.email'), { code: 'EMAIL_TAKEN' });
      }
      users.set(user.id, copy(user));
      userIdsByEmail.set(user.email, user.id);
      return copy(user);
    },
    async findUserByEmail(email) {
      const id = userIdsByEmail.get(email);
      return copy(users.get(id));
    },
    async findUserById(id) {
      return copy(users.get(id));
    },
    async listUsers() {
      return [...users.values()].map(copy);
    },
    async updateUserRole(id, role) {
      const user = users.get(id);
      if (!user) return undefined;
      user.role = role;
      return copy(user);
    },

    async insertEvent(event) {
      events.set(event.id, copy(event));
      return copy(event);
    },
    async findEvent(id) {
      return copy(events.get(id));
    },
    async updateEvent(event) {
      events.set(event.id, copy(event));
      return copy(event);
    },
    async deleteEventIfNoActiveBookings(eventId) {
      if (!events.has(eventId)) return { deleted: false, reason: 'not-found' };
      const eventBookings = [...bookings.values()].filter((booking) => booking.eventId === eventId);
      if (eventBookings.some((booking) => !['cancelled', 'refunded'].includes(booking.status))) {
        return { deleted: false, reason: 'active-bookings' };
      }
      const deletedReferences = new Set(eventBookings.map((booking) => booking.reference));
      for (const reference of deletedReferences) bookings.delete(reference);
      for (const [ticketId, ticket] of tickets) {
        if (deletedReferences.has(ticket.bookingReference)) tickets.delete(ticketId);
      }
      const tierIds = new Set([...tiers.values()].filter((tier) => tier.eventId === eventId).map((tier) => tier.id));
      for (const tierId of tierIds) tiers.delete(tierId);
      for (const [entryId, entry] of waitlist) {
        if (tierIds.has(entry.tierId)) waitlist.delete(entryId);
      }
      for (const [key, assignment] of staffAssignments) {
        if (assignment.eventId === eventId) staffAssignments.delete(key);
      }
      for (const [key, assignment] of staffTierAssignments) {
        if (tierIds.has(assignment.tierId)) staffTierAssignments.delete(key);
      }
      return { deleted: events.delete(eventId), reason: undefined };
    },
    async listEvents() {
      return [...events.values()].map(copy);
    },
    async listEventsByOrganizer(organizerId) {
      return [...events.values()].filter((event) => event.organizerId === organizerId).map(copy);
    },
    async listEventsForStaff(staffId) {
      const assignedEventIds = new Set([
        ...[...staffAssignments.values()].filter((assignment) => assignment.staffId === staffId).map((assignment) => assignment.eventId),
        ...[...staffTierAssignments.values()]
          .filter((assignment) => assignment.staffId === staffId)
          .map((assignment) => tiers.get(assignment.tierId)?.eventId)
          .filter(Boolean),
      ]);
      return [...assignedEventIds].map((eventId) => copy(events.get(eventId))).filter(Boolean);
    },
    async hasStaffEventAccess(staffId, eventId) {
      return staffAssignments.has(`${eventId}:${staffId}`);
    },
    async hasStaffCheckinAccess(staffId, eventId) {
      return staffAssignments.has(`${eventId}:${staffId}`) || [...staffTierAssignments.values()].some(
        (assignment) => assignment.staffId === staffId && tiers.get(assignment.tierId)?.eventId === eventId,
      );
    },
    async hasStaffTicketAccess(staffId, eventId, tierId) {
      const scopedAssignments = [...staffTierAssignments.values()].filter(
        (assignment) => assignment.staffId === staffId && tiers.get(assignment.tierId)?.eventId === eventId,
      );
      if (scopedAssignments.length) return scopedAssignments.some((assignment) => assignment.tierId === tierId);
      return staffAssignments.has(`${eventId}:${staffId}`);
    },
    async listStaffForEvent(eventId) {
      return [...staffAssignments.values()].filter((assignment) => assignment.eventId === eventId).map(copy);
    },
    async assignStaffToEvent(staffId, eventId, assignedBy, assignedAt) {
      if (users.get(staffId)?.role !== 'staff' || !events.has(eventId)) return undefined;
      const key = `${eventId}:${staffId}`;
      if (!staffAssignments.has(key)) staffAssignments.set(key, { staffId, eventId, assignedBy, assignedAt });
      return copy(staffAssignments.get(key));
    },
    async removeStaffFromEvent(staffId, eventId) {
      return staffAssignments.delete(`${eventId}:${staffId}`);
    },
    async listStaffTierAssignmentsForEvent(eventId) {
      return [...staffTierAssignments.values()]
        .filter((assignment) => tiers.get(assignment.tierId)?.eventId === eventId)
        .map(copy);
    },
    async listStaffTierAssignmentsForStaffAndEvent(staffId, eventId) {
      return [...staffTierAssignments.values()]
        .filter((assignment) => assignment.staffId === staffId && tiers.get(assignment.tierId)?.eventId === eventId)
        .map(copy);
    },
    async assignStaffToTier(staffId, tierId, assignedBy, assignedAt) {
      if (users.get(staffId)?.role !== 'staff' || !tiers.has(tierId)) return undefined;
      const key = `${tierId}:${staffId}`;
      if (!staffTierAssignments.has(key)) staffTierAssignments.set(key, { staffId, tierId, assignedBy, assignedAt });
      return copy(staffTierAssignments.get(key));
    },
    async removeStaffFromTier(staffId, tierId) {
      return staffTierAssignments.delete(`${tierId}:${staffId}`);
    },

    async insertTier(tier) {
      tiers.set(tier.id, copy(tier));
      return copy(tier);
    },
    async findTier(id) {
      return copy(tiers.get(id));
    },
    async updateTier(tier) {
      tiers.set(tier.id, copy(tier));
      return copy(tier);
    },
    async listTiersForEvent(eventId) {
      return [...tiers.values()].filter((tier) => tier.eventId === eventId).map(copy);
    },

    // The same contract as sqlite.js: check and take the seats in one step.
    // There is no `await` between the check and the change, and JavaScript
    // runs one piece of code at a time, so no other request can get in between.
    async reserveSeats(tierId, quantity) {
      return reserve(tierId, quantity);
    },
    async releaseSeats(tierId, quantity) {
      return release(tierId, quantity);
    },

    async insertBooking(booking) {
      bookings.set(booking.reference, copy(booking));
      return copy(booking);
    },
    async findBookingByReference(reference) {
      return copy(bookings.get(reference));
    },
    async listBookingsByUser(userId) {
      return [...bookings.values()]
        .filter((booking) => booking.userId === userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(copy);
    },
    async listBookingsByEvent(eventId) {
      return [...bookings.values()]
        .filter((booking) => booking.eventId === eventId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(copy);
    },
    async updateBooking(booking) {
      bookings.set(booking.reference, copy(booking));
      return copy(booking);
    },
    async transitionBooking(reference, expectedStatus, booking, { releaseSeats = false } = {}) {
      const current = bookings.get(reference);
      if (!current || current.status !== expectedStatus) return undefined;
      if (releaseSeats && !release(current.tierId, current.quantity)) {
        throw new Error(`Could not release ${current.quantity} seats for ${reference}`);
      }
      bookings.set(reference, copy(booking));
      if (['cancelled', 'refunded'].includes(booking.status)) {
        for (const ticket of tickets.values()) {
          if (ticket.bookingReference === reference && ticket.status === 'valid') ticket.status = booking.status;
        }
      }
      return copy(booking);
    },
    async transitionBookingWithTickets(reference, expectedStatus, booking, newTickets) {
      const current = bookings.get(reference);
      if (!current || current.status !== expectedStatus) return undefined;
      if (booking.status !== 'paid' || newTickets.length !== booking.quantity) {
        throw new Error('A paid booking must issue exactly one ticket per seat');
      }
      if ([...tickets.values()].some((ticket) => ticket.bookingReference === reference)) {
        throw new Error('Tickets have already been issued for this booking');
      }
      const ids = new Set([...tickets.keys()]);
      for (const ticket of newTickets) {
        if (
          ids.has(ticket.ticketId) || ticket.bookingReference !== reference || ticket.attendeeId !== booking.userId ||
          ticket.eventId !== booking.eventId || ticket.tierId !== booking.tierId || ticket.status !== 'valid' || ticket.checkedInAt != null
        ) {
          throw new Error('Ticket IDs must be unique and ticket records must match their paid booking');
        }
        ids.add(ticket.ticketId);
      }
      bookings.set(reference, copy(booking));
      for (const ticket of newTickets) tickets.set(ticket.ticketId, copy(ticket));
      return copy(booking);
    },
    async findTicket(ticketId) {
      return copy(tickets.get(ticketId));
    },
    async listTicketsByBooking(reference) {
      return [...tickets.values()].filter((ticket) => ticket.bookingReference === reference).map(copy);
    },
    async listTicketsByAttendee(attendeeId) {
      return [...tickets.values()]
        .filter((ticket) => ticket.attendeeId === attendeeId)
        .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt) || a.ticketId.localeCompare(b.ticketId))
        .map(copy);
    },
    async listPendingBookings() {
      return [...bookings.values()].filter((booking) => booking.status === 'pending').map(copy);
    },
    // The same atomic per-ticket compare-and-set contract as SQLite.
    async checkInTicket(ticketId, reference, eventId, checkedInAt) {
      const ticket = tickets.get(ticketId);
      const booking = bookings.get(reference);
      if (!ticket || !booking || ticket.bookingReference !== reference || ticket.eventId !== eventId ||
          !['paid', 'checked_in'].includes(booking.status) || ticket.status !== 'valid') return false;
      ticket.status = 'checked_in';
      ticket.checkedInAt = checkedInAt;
      if (booking.status === 'paid') {
        booking.status = 'checked_in';
        booking.checkedInAt = checkedInAt;
      }
      return true;
    },

    async insertWaitlistEntry(entry) {
      const duplicate = [...waitlist.values()].some(
        (item) => item.tierId === entry.tierId && item.userId === entry.userId && ['waiting', 'offered'].includes(item.status),
      );
      if (duplicate) throw Object.assign(new Error('Already on waitlist'), { code: 'ALREADY_ON_WAITLIST' });
      waitlist.set(entry.id, copy(entry));
      return copy(entry);
    },
    async findWaitlistEntry(id) {
      return copy(waitlist.get(id));
    },
    async listWaitlistEntriesForTier(tierId, statuses) {
      return [...waitlist.values()]
        .filter((item) => item.tierId === tierId && (!statuses || statuses.includes(item.status)))
        // Stable sort preserves Map insertion order when the controllable
        // clock gives two attendees the same joinedAt timestamp.
        .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
        .map(copy);
    },
    async listWaitlistEntriesByUser(userId) {
      return [...waitlist.values()]
        .filter((item) => item.userId === userId)
        .sort((a, b) => b.joinedAt.localeCompare(a.joinedAt))
        .map(copy);
    },
    async offerWaitlistEntry(id, expiresAt) {
      const entry = waitlist.get(id);
      if (!entry || entry.status !== 'waiting') return undefined;
      if (!reserve(entry.tierId, entry.quantity)) return undefined;
      entry.status = 'offered';
      entry.offerExpiresAt = expiresAt;
      return copy(entry);
    },
    async expireWaitlistOffer(id, now) {
      const entry = waitlist.get(id);
      if (!entry || entry.status !== 'offered' || Date.parse(entry.offerExpiresAt) > Date.parse(now)) return undefined;
      if (!release(entry.tierId, entry.quantity)) {
        throw new Error(`Could not release waitlist offer seats for ${id}`);
      }
      entry.status = 'expired';
      return copy(entry);
    },
    async acceptWaitlistOffer(id, userId, booking, now) {
      const entry = waitlist.get(id);
      if (!entry || entry.userId !== userId || entry.status !== 'offered') return { status: 'not_offered' };
      if (Date.parse(entry.offerExpiresAt) <= Date.parse(now)) {
        if (!release(entry.tierId, entry.quantity)) {
          throw new Error(`Could not release expired waitlist offer seats for ${id}`);
        }
        entry.status = 'expired';
        return { status: 'expired', entry: copy(entry) };
      }
      entry.status = 'accepted';
      entry.bookingReference = booking.reference;
      bookings.set(booking.reference, copy(booking));
      return { status: 'accepted', entry: copy(entry), booking: copy(booking) };
    },
    async listExpiredWaitlistOffers(now) {
      return [...waitlist.values()]
        .filter((item) => item.status === 'offered' && Date.parse(item.offerExpiresAt) <= Date.parse(now))
        .map(copy);
    },

    close() {},
  };
}
