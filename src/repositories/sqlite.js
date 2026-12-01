// Build 5: the same repository as memory.js, stored in SQLite.
// It only reads and writes. Every rule lives in the services (and the
// constraints in src/db/schema.sql).
//
// Every query uses ? placeholders, so a value can never be read as SQL.
// The statements are prepared once, when the repository is created.

import { openDatabase } from '../db/connection.js';

// Rows use snake_case columns; the rest of the app uses camelCase objects.
// Empty optional columns (NULL) are left out, the same as in memory.js.
function withoutNulls(record) {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== null));
}

const toEvent = (row) =>
  row && {
    id: row.id,
    organizerId: row.organizer_id,
    title: row.title,
    city: row.city,
    venue: row.venue,
    startsAt: row.starts_at,
    status: row.status,
  };

const toTier = (row) =>
  row && {
    id: row.id,
    eventId: row.event_id,
    name: row.name,
    priceCents: row.price_cents,
    capacity: row.capacity,
    sold: row.sold,
  };

const toBooking = (row) =>
  row &&
  withoutNulls({
    id: row.id,
    reference: row.reference,
    userId: row.user_id,
    eventId: row.event_id,
    tierId: row.tier_id,
    quantity: row.quantity,
    amountCents: row.amount_cents,
    status: row.status,
    chargeId: row.charge_id,
    createdAt: row.created_at,
    paidAt: row.paid_at,
    cancelledAt: row.cancelled_at,
    expiresAt: row.expires_at,
    refundCents: row.refund_cents,
    refundedAt: row.refunded_at,
    cancelReason: row.cancel_reason,
    checkedInAt: row.checked_in_at,
  });

const toWaitlistEntry = (row) =>
  row &&
  withoutNulls({
    id: row.id,
    userId: row.user_id,
    tierId: row.tier_id,
    quantity: row.quantity,
    status: row.status,
    joinedAt: row.joined_at,
    offerExpiresAt: row.offer_expires_at,
    bookingReference: row.booking_reference,
  });

const toUser = (row) =>
  row &&
  withoutNulls({
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    passwordHash: row.password_hash,
  });

export function createSqliteRepository({ path, db = openDatabase(path) } = {}) {
  const sql = {
    ensureUser: db.prepare('INSERT OR IGNORE INTO users (id) VALUES (?)'),
    insertUser: db.prepare('INSERT INTO users (id, email, role, password_hash) VALUES (?, ?, ?, ?)'),
    findUserByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
    findUserById: db.prepare('SELECT * FROM users WHERE id = ?'),

    insertEvent: db.prepare(
      `INSERT INTO events (id, organizer_id, title, city, venue, starts_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ),
    findEvent: db.prepare('SELECT * FROM events WHERE id = ?'),
    updateEvent: db.prepare(
      `UPDATE events SET title = ?, city = ?, venue = ?, starts_at = ?, status = ?
       WHERE id = ?`,
    ),
    listEvents: db.prepare('SELECT * FROM events ORDER BY rowid'),
    listEventsByOrganizer: db.prepare('SELECT * FROM events WHERE organizer_id = ? ORDER BY rowid'),

    insertTier: db.prepare(
      `INSERT INTO ticket_tiers (id, event_id, name, price_cents, capacity, sold)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ),
    findTier: db.prepare('SELECT * FROM ticket_tiers WHERE id = ?'),
    updateTier: db.prepare(
      'UPDATE ticket_tiers SET name = ?, price_cents = ?, capacity = ?, sold = ? WHERE id = ?',
    ),
    listTiersForEvent: db.prepare('SELECT * FROM ticket_tiers WHERE event_id = ? ORDER BY rowid'),

    // THE OVERSELLING FIX. Checking for room and taking the seats happen in one
    // statement, so SQLite does both or neither. If two requests race for the
    // last seat, the second one finds `sold + ? <= capacity` is false and
    // changes no row.
    reserveSeats: db.prepare(
      'UPDATE ticket_tiers SET sold = sold + ? WHERE id = ? AND sold + ? <= capacity',
    ),
    releaseSeats: db.prepare('UPDATE ticket_tiers SET sold = sold - ? WHERE id = ? AND sold >= ?'),

    insertBooking: db.prepare(
      `INSERT INTO bookings (id, reference, user_id, event_id, tier_id, quantity, amount_cents,
                             status, charge_id, created_at, paid_at, cancelled_at, expires_at, refund_cents, refunded_at, cancel_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    findBookingByReference: db.prepare('SELECT * FROM bookings WHERE reference = ?'),
    listBookingsByUser: db.prepare('SELECT * FROM bookings WHERE user_id = ? ORDER BY created_at DESC, rowid DESC'),
    updateBooking: db.prepare(
      `UPDATE bookings SET status = ?, charge_id = ?, paid_at = ?, cancelled_at = ?, expires_at = ?,
                           refund_cents = ?, refunded_at = ?, cancel_reason = ?
       WHERE reference = ?`,
    ),
    transitionBooking: db.prepare(
      `UPDATE bookings SET status = ?, charge_id = ?, paid_at = ?, cancelled_at = ?, expires_at = ?,
                           refund_cents = ?, refunded_at = ?, cancel_reason = ?
       WHERE reference = ? AND status = ?`,
    ),
    listPendingBookings: db.prepare("SELECT * FROM bookings WHERE status = 'pending' ORDER BY created_at, reference"),
    checkInBooking: db.prepare(
      `UPDATE bookings SET status = 'checked_in', checked_in_at = ?
       WHERE reference = ? AND event_id = ? AND status = 'paid'`,
    ),
    insertWaitlistEntry: db.prepare(
      `INSERT INTO waitlist_entries (id, user_id, tier_id, quantity, status, joined_at, offer_expires_at, booking_reference)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    findWaitlistEntry: db.prepare('SELECT * FROM waitlist_entries WHERE id = ?'),
    listWaitlistEntriesForTier: db.prepare('SELECT * FROM waitlist_entries WHERE tier_id = ? ORDER BY joined_at, rowid'),
    listWaitlistEntriesByUser: db.prepare('SELECT * FROM waitlist_entries WHERE user_id = ? ORDER BY joined_at DESC, id'),
    updateWaitlistOffer: db.prepare(
      `UPDATE waitlist_entries SET status = 'offered', offer_expires_at = ?
       WHERE id = ? AND status = 'waiting'`,
    ),
    expireWaitlistOffer: db.prepare(
      `UPDATE waitlist_entries SET status = 'expired'
       WHERE id = ? AND status = 'offered' AND offer_expires_at <= ?`,
    ),
    acceptWaitlistOffer: db.prepare(
      `UPDATE waitlist_entries SET status = 'accepted', booking_reference = ?
       WHERE id = ? AND user_id = ? AND status = 'offered' AND offer_expires_at > ?`,
    ),
    listExpiredWaitlistOffers: db.prepare(
      "SELECT * FROM waitlist_entries WHERE status = 'offered' AND offer_expires_at <= ? ORDER BY offer_expires_at, id",
    ),
  };

  const findEvent = (id) => toEvent(sql.findEvent.get(id));
  const findTier = (id) => toTier(sql.findTier.get(id));
  const findBooking = (reference) => toBooking(sql.findBookingByReference.get(reference));
  const findUserById = (id) => toUser(sql.findUserById.get(id));
  const findWaitlistEntry = (id) => toWaitlistEntry(sql.findWaitlistEntry.get(id));

  function withTransaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function insertBooking(booking) {
    sql.ensureUser.run(booking.userId);
    sql.insertBooking.run(
      booking.id,
      booking.reference,
      booking.userId,
      booking.eventId,
      booking.tierId,
      booking.quantity,
      booking.amountCents,
      booking.status,
      booking.chargeId ?? null,
      booking.createdAt,
      booking.paidAt ?? null,
      booking.cancelledAt ?? null,
      booking.expiresAt ?? null,
      booking.refundCents ?? null,
      booking.refundedAt ?? null,
      booking.cancelReason ?? null,
    );
    return findBooking(booking.reference);
  }

  return {
    async insertUser(user) {
      sql.insertUser.run(user.id, user.email, user.role, user.passwordHash);
      return findUserById(user.id);
    },
    async findUserByEmail(email) {
      return toUser(sql.findUserByEmail.get(email));
    },
    async findUserById(id) {
      return findUserById(id);
    },

    async insertEvent(event) {
      sql.ensureUser.run(event.organizerId);
      sql.insertEvent.run(
        event.id,
        event.organizerId,
        event.title,
        event.city,
        event.venue,
        event.startsAt,
        event.status,
      );
      return findEvent(event.id);
    },
    async findEvent(id) {
      return findEvent(id);
    },
    async updateEvent(event) {
      sql.updateEvent.run(event.title, event.city, event.venue, event.startsAt, event.status, event.id);
      return findEvent(event.id);
    },
    async listEvents() {
      return sql.listEvents.all().map(toEvent);
    },
    async listEventsByOrganizer(organizerId) {
      return sql.listEventsByOrganizer.all(organizerId).map(toEvent);
    },

    async insertTier(tier) {
      sql.insertTier.run(tier.id, tier.eventId, tier.name, tier.priceCents, tier.capacity, tier.sold);
      return findTier(tier.id);
    },
    async findTier(id) {
      return findTier(id);
    },
    async updateTier(tier) {
      sql.updateTier.run(tier.name, tier.priceCents, tier.capacity, tier.sold, tier.id);
      return findTier(tier.id);
    },
    async listTiersForEvent(eventId) {
      return sql.listTiersForEvent.all(eventId).map(toTier);
    },

    // true if the seats were taken, false if there was not enough room.
    async reserveSeats(tierId, quantity) {
      return sql.reserveSeats.run(quantity, tierId, quantity).changes === 1;
    },
    // true if the seats were given back.
    async releaseSeats(tierId, quantity) {
      return sql.releaseSeats.run(quantity, tierId, quantity).changes === 1;
    },

    async insertBooking(booking) {
      return insertBooking(booking);
    },
    async findBookingByReference(reference) {
      return findBooking(reference);
    },
    async listBookingsByUser(userId) {
      return sql.listBookingsByUser.all(userId).map(toBooking);
    },
    async updateBooking(booking) {
      sql.updateBooking.run(
        booking.status,
        booking.chargeId ?? null,
        booking.paidAt ?? null,
        booking.cancelledAt ?? null,
        booking.expiresAt ?? null,
        booking.refundCents ?? null,
        booking.refundedAt ?? null,
        booking.cancelReason ?? null,
        booking.reference,
      );
      return findBooking(booking.reference);
    },
    async transitionBooking(reference, expectedStatus, booking, { releaseSeats = false } = {}) {
      return withTransaction(() => {
        const changed = sql.transitionBooking.run(
          booking.status,
          booking.chargeId ?? null,
          booking.paidAt ?? null,
          booking.cancelledAt ?? null,
          booking.expiresAt ?? null,
          booking.refundCents ?? null,
          booking.refundedAt ?? null,
          booking.cancelReason ?? null,
          reference,
          expectedStatus,
        ).changes;
        if (changed !== 1) return undefined;
        if (releaseSeats) {
          const released = sql.releaseSeats.run(booking.quantity, booking.tierId, booking.quantity).changes;
          if (released !== 1) throw new Error(`Could not release ${booking.quantity} seats for ${reference}`);
        }
        return findBooking(reference);
      });
    },
    async listPendingBookings() {
      return sql.listPendingBookings.all().map(toBooking);
    },
    // Admission is one SQLite statement: only one concurrent request can move
    // this paid booking to checked_in.
    async checkInBooking(reference, eventId, checkedInAt) {
      return sql.checkInBooking.run(checkedInAt, reference, eventId).changes === 1;
    },

    async insertWaitlistEntry(entry) {
      sql.ensureUser.run(entry.userId);
      sql.insertWaitlistEntry.run(
        entry.id, entry.userId, entry.tierId, entry.quantity, entry.status, entry.joinedAt,
        entry.offerExpiresAt ?? null, entry.bookingReference ?? null,
      );
      return findWaitlistEntry(entry.id);
    },
    async findWaitlistEntry(id) {
      return findWaitlistEntry(id);
    },
    async listWaitlistEntriesForTier(tierId, statuses) {
      return sql.listWaitlistEntriesForTier.all(tierId)
        .map(toWaitlistEntry)
        .filter((entry) => !statuses || statuses.includes(entry.status));
    },
    async listWaitlistEntriesByUser(userId) {
      return sql.listWaitlistEntriesByUser.all(userId).map(toWaitlistEntry);
    },
    async offerWaitlistEntry(id, expiresAt) {
      return withTransaction(() => {
        const entry = findWaitlistEntry(id);
        if (!entry || entry.status !== 'waiting') return undefined;
        if (sql.reserveSeats.run(entry.quantity, entry.tierId, entry.quantity).changes !== 1) return undefined;
        if (sql.updateWaitlistOffer.run(expiresAt, id).changes !== 1) {
          throw new Error(`Waitlist entry ${id} changed while being offered`);
        }
        return findWaitlistEntry(id);
      });
    },
    async expireWaitlistOffer(id, now) {
      return withTransaction(() => {
        const entry = findWaitlistEntry(id);
        if (!entry || entry.status !== 'offered') return undefined;
        if (Date.parse(entry.offerExpiresAt) > Date.parse(now)) return undefined;
        if (sql.expireWaitlistOffer.run(id, now).changes !== 1) return undefined;
        if (sql.releaseSeats.run(entry.quantity, entry.tierId, entry.quantity).changes !== 1) {
          throw new Error(`Could not release expired waitlist offer seats for ${id}`);
        }
        return findWaitlistEntry(id);
      });
    },
    async acceptWaitlistOffer(id, userId, booking, now) {
      return withTransaction(() => {
        const entry = findWaitlistEntry(id);
        if (!entry || entry.userId !== userId || entry.status !== 'offered') return { status: 'not_offered' };
        if (Date.parse(entry.offerExpiresAt) <= Date.parse(now)) {
          if (sql.expireWaitlistOffer.run(id, now).changes === 1) {
            if (sql.releaseSeats.run(entry.quantity, entry.tierId, entry.quantity).changes !== 1) {
              throw new Error(`Could not release expired waitlist offer seats for ${id}`);
            }
          }
          return { status: 'expired', entry: findWaitlistEntry(id) };
        }
        if (sql.acceptWaitlistOffer.run(booking.reference, id, userId, now).changes !== 1) {
          return { status: 'not_offered' };
        }
        insertBooking(booking);
        return { status: 'accepted', entry: findWaitlistEntry(id), booking: findBooking(booking.reference) };
      });
    },
    async listExpiredWaitlistOffers(now) {
      return sql.listExpiredWaitlistOffers.all(now).map(toWaitlistEntry);
    },

    close() {
      if (db.isOpen) db.close();
    },
  };
}
