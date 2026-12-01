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
  const waitlist = new Map(); // id -> waitlist entry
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
    async listEvents() {
      return [...events.values()].map(copy);
    },
    async listEventsByOrganizer(organizerId) {
      return [...events.values()].filter((event) => event.organizerId === organizerId).map(copy);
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
      return copy(booking);
    },
    async listPendingBookings() {
      return [...bookings.values()].filter((booking) => booking.status === 'pending').map(copy);
    },
    // The same atomic compare-and-set contract as SQLite's conditional UPDATE.
    async checkInBooking(reference, eventId, checkedInAt) {
      const booking = bookings.get(reference);
      if (!booking || booking.eventId !== eventId || booking.status !== 'paid') return false;
      booking.status = 'checked_in';
      booking.checkedInAt = checkedInAt;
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
