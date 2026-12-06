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
    description: row.description,
    category: row.category,
    bannerUrl: row.banner_url,
    createdAt: row.created_at,
  };

const toTier = (row) =>
  row && {
    id: row.id,
    eventId: row.event_id,
    name: row.name,
    priceCents: row.price_cents,
    capacity: row.capacity,
    maxPerBooking: row.max_per_booking,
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

const toTicket = (row) =>
  row && {
    ticketId: row.ticket_id,
    bookingReference: row.booking_reference,
    attendeeId: row.attendee_id,
    eventId: row.event_id,
    tierId: row.tier_id,
    status: row.status,
    issuedAt: row.issued_at,
    checkedInAt: row.checked_in_at,
  };

const toStaffAssignment = (row) =>
  row && {
    staffId: row.staff_id,
    eventId: row.event_id,
    assignedBy: row.assigned_by,
    assignedAt: row.assigned_at,
  };

const toStaffTierAssignment = (row) =>
  row && {
    staffId: row.staff_id,
    tierId: row.tier_id,
    assignedBy: row.assigned_by,
    assignedAt: row.assigned_at,
  };

const toUser = (row) =>
  row &&
  withoutNulls({
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    passwordHash: row.password_hash,
    phone: row.phone,
  });

export function createSqliteRepository({ path, db = openDatabase(path) } = {}) {
  const sql = {
    ensureUser: db.prepare("INSERT OR IGNORE INTO users (id, role) VALUES (?, 'attendee')"),
    insertUser: db.prepare('INSERT INTO users (id, name, email, role, password_hash, phone) VALUES (?, ?, ?, ?, ?, ?)'),
    findUserByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
    findUserById: db.prepare('SELECT * FROM users WHERE id = ?'),
    listUsers: db.prepare('SELECT * FROM users ORDER BY created_at DESC, rowid DESC'),
    updateUserRole: db.prepare('UPDATE users SET role = ? WHERE id = ?'),

    insertEvent: db.prepare(
      `INSERT INTO events (id, organizer_id, title, city, venue, starts_at, status, description, category, banner_url, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    findEvent: db.prepare('SELECT * FROM events WHERE id = ?'),
    updateEvent: db.prepare(
      `UPDATE events SET title = ?, city = ?, venue = ?, starts_at = ?, status = ?, description = ?, category = ?, banner_url = ?
       WHERE id = ?`,
    ),
    listEvents: db.prepare('SELECT * FROM events ORDER BY rowid'),
    listEventsByOrganizer: db.prepare('SELECT * FROM events WHERE organizer_id = ? ORDER BY rowid'),
    hasActiveBookingsForEvent: db.prepare(`
      SELECT 1 FROM bookings
      WHERE event_id = ? AND status NOT IN ('cancelled', 'refunded')
      LIMIT 1
    `),
    deleteCancelledBookingsForEvent: db.prepare(`
      DELETE FROM bookings WHERE event_id = ? AND status IN ('cancelled', 'refunded')
    `),
    deleteEvent: db.prepare('DELETE FROM events WHERE id = ?'),
    listEventsForStaff: db.prepare(`
      SELECT e.* FROM events e
      WHERE EXISTS (SELECT 1 FROM staff_event_assignments a WHERE a.staff_id = ? AND a.event_id = e.id)
         OR EXISTS (
           SELECT 1 FROM ticket_tiers t JOIN staff_tier_assignments a ON a.tier_id = t.id
           WHERE a.staff_id = ? AND t.event_id = e.id
         )
      ORDER BY e.starts_at, e.title
    `),
    hasStaffEventAccess: db.prepare('SELECT 1 AS allowed FROM staff_event_assignments WHERE staff_id = ? AND event_id = ?'),
    hasStaffCheckinAccess: db.prepare(`
      SELECT 1 WHERE EXISTS (
        SELECT 1 FROM staff_event_assignments WHERE staff_id = ? AND event_id = ?
      ) OR EXISTS (
        SELECT 1 FROM staff_tier_assignments a JOIN ticket_tiers t ON t.id = a.tier_id
        WHERE a.staff_id = ? AND t.event_id = ?
      )
    `),
    hasStaffTicketAccess: db.prepare(`
      SELECT 1 WHERE EXISTS (
        SELECT 1 FROM staff_tier_assignments a JOIN ticket_tiers t ON t.id = a.tier_id
        WHERE a.staff_id = ? AND t.event_id = ? AND a.tier_id = ?
      ) OR (
        EXISTS (SELECT 1 FROM staff_event_assignments WHERE staff_id = ? AND event_id = ?)
        AND NOT EXISTS (
          SELECT 1 FROM staff_tier_assignments a JOIN ticket_tiers t ON t.id = a.tier_id
          WHERE a.staff_id = ? AND t.event_id = ?
        )
      )
    `),
    listStaffForEvent: db.prepare('SELECT * FROM staff_event_assignments WHERE event_id = ? ORDER BY assigned_at, staff_id'),
    insertStaffAssignment: db.prepare('INSERT OR IGNORE INTO staff_event_assignments (staff_id, event_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)'),
    deleteStaffAssignment: db.prepare('DELETE FROM staff_event_assignments WHERE staff_id = ? AND event_id = ?'),
    listStaffTierAssignmentsForEvent: db.prepare(`
      SELECT a.* FROM staff_tier_assignments a JOIN ticket_tiers t ON t.id = a.tier_id
      WHERE t.event_id = ? ORDER BY a.assigned_at, a.staff_id, a.tier_id
    `),
    listStaffTierAssignmentsForStaffAndEvent: db.prepare(`
      SELECT a.* FROM staff_tier_assignments a JOIN ticket_tiers t ON t.id = a.tier_id
      WHERE a.staff_id = ? AND t.event_id = ? ORDER BY a.assigned_at, a.tier_id
    `),
    insertStaffTierAssignment: db.prepare('INSERT OR IGNORE INTO staff_tier_assignments (staff_id, tier_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)'),
    deleteStaffTierAssignment: db.prepare('DELETE FROM staff_tier_assignments WHERE staff_id = ? AND tier_id = ?'),

    insertTier: db.prepare(
      `INSERT INTO ticket_tiers (id, event_id, name, price_cents, capacity, max_per_booking, sold)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ),
    findTier: db.prepare('SELECT * FROM ticket_tiers WHERE id = ?'),
    updateTier: db.prepare(
      'UPDATE ticket_tiers SET name = ?, price_cents = ?, capacity = ?, max_per_booking = ?, sold = ? WHERE id = ?',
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
    listBookingsByEvent: db.prepare('SELECT * FROM bookings WHERE event_id = ? ORDER BY created_at DESC, rowid DESC'),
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
    insertTicket: db.prepare(`
      INSERT INTO tickets (ticket_id, booking_reference, attendee_id, event_id, tier_id, status, issued_at, checked_in_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `),
    findTicket: db.prepare('SELECT * FROM tickets WHERE ticket_id = ?'),
    listTicketsByBooking: db.prepare('SELECT * FROM tickets WHERE booking_reference = ? ORDER BY issued_at, ticket_id'),
    listTicketsByAttendee: db.prepare('SELECT * FROM tickets WHERE attendee_id = ? ORDER BY issued_at DESC, ticket_id'),
    checkInTicket: db.prepare(`
      UPDATE tickets SET status = 'checked_in', checked_in_at = ?
      WHERE ticket_id = ? AND booking_reference = ? AND event_id = ? AND status = 'valid'
        AND EXISTS (
          SELECT 1 FROM bookings b WHERE b.reference = ? AND b.event_id = ?
            AND b.status IN ('paid', 'checked_in')
        )
    `),
    markBookingCheckedIn: db.prepare(`
      UPDATE bookings SET status = 'checked_in', checked_in_at = ?
      WHERE reference = ? AND status = 'paid'
    `),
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
      sql.insertUser.run(user.id, user.name ?? null, user.email, user.role, user.passwordHash, user.phone ?? null);
      return findUserById(user.id);
    },
    async findUserByEmail(email) {
      return toUser(sql.findUserByEmail.get(email));
    },
    async findUserById(id) {
      return findUserById(id);
    },
    async listUsers() {
      return sql.listUsers.all().map(toUser);
    },
    async updateUserRole(id, role) {
      if (sql.updateUserRole.run(role, id).changes !== 1) return undefined;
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
        event.description ?? '',
        event.category ?? 'Community',
        event.bannerUrl ?? '',
        event.createdAt ?? new Date().toISOString(),
      );
      return findEvent(event.id);
    },
    async findEvent(id) {
      return findEvent(id);
    },
    async updateEvent(event) {
      sql.updateEvent.run(event.title, event.city, event.venue, event.startsAt, event.status, event.description ?? '', event.category ?? 'Community', event.bannerUrl ?? '', event.id);
      return findEvent(event.id);
    },
    async deleteEventIfNoActiveBookings(eventId) {
      return withTransaction(() => {
        if (!sql.findEvent.get(eventId)) return { deleted: false, reason: 'not-found' };
        if (sql.hasActiveBookingsForEvent.get(eventId)) return { deleted: false, reason: 'active-bookings' };
        sql.deleteCancelledBookingsForEvent.run(eventId);
        const deleted = sql.deleteEvent.run(eventId).changes === 1;
        return { deleted, reason: deleted ? undefined : 'not-found' };
      });
    },
    async listEvents() {
      return sql.listEvents.all().map(toEvent);
    },
    async listEventsByOrganizer(organizerId) {
      return sql.listEventsByOrganizer.all(organizerId).map(toEvent);
    },
    async listEventsForStaff(staffId) {
      return sql.listEventsForStaff.all(staffId, staffId).map(toEvent);
    },
    async hasStaffEventAccess(staffId, eventId) {
      return Boolean(sql.hasStaffEventAccess.get(staffId, eventId));
    },
    async hasStaffCheckinAccess(staffId, eventId) {
      return Boolean(sql.hasStaffCheckinAccess.get(staffId, eventId, staffId, eventId));
    },
    async hasStaffTicketAccess(staffId, eventId, tierId) {
      return Boolean(sql.hasStaffTicketAccess.get(staffId, eventId, tierId, staffId, eventId, staffId, eventId));
    },
    async listStaffForEvent(eventId) {
      return sql.listStaffForEvent.all(eventId).map(toStaffAssignment);
    },
    async assignStaffToEvent(staffId, eventId, assignedBy, assignedAt) {
      sql.insertStaffAssignment.run(staffId, eventId, assignedBy, assignedAt);
      return toStaffAssignment(sql.listStaffForEvent.all(eventId).find((row) => row.staff_id === staffId));
    },
    async removeStaffFromEvent(staffId, eventId) {
      return sql.deleteStaffAssignment.run(staffId, eventId).changes === 1;
    },
    async listStaffTierAssignmentsForEvent(eventId) {
      return sql.listStaffTierAssignmentsForEvent.all(eventId).map(toStaffTierAssignment);
    },
    async listStaffTierAssignmentsForStaffAndEvent(staffId, eventId) {
      return sql.listStaffTierAssignmentsForStaffAndEvent.all(staffId, eventId).map(toStaffTierAssignment);
    },
    async assignStaffToTier(staffId, tierId, assignedBy, assignedAt) {
      sql.insertStaffTierAssignment.run(staffId, tierId, assignedBy, assignedAt);
      return toStaffTierAssignment(sql.listStaffTierAssignmentsForStaffAndEvent.all(staffId, sql.findTier.get(tierId)?.event_id)
        .find((assignment) => assignment.tier_id === tierId));
    },
    async removeStaffFromTier(staffId, tierId) {
      return sql.deleteStaffTierAssignment.run(staffId, tierId).changes === 1;
    },

    async insertTier(tier) {
      sql.insertTier.run(tier.id, tier.eventId, tier.name, tier.priceCents, tier.capacity, tier.maxPerBooking ?? 10, tier.sold);
      return findTier(tier.id);
    },
    async findTier(id) {
      return findTier(id);
    },
    async updateTier(tier) {
      sql.updateTier.run(tier.name, tier.priceCents, tier.capacity, tier.maxPerBooking ?? 10, tier.sold, tier.id);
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
    async listBookingsByEvent(eventId) {
      return sql.listBookingsByEvent.all(eventId).map(toBooking);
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
    async transitionBookingWithTickets(reference, expectedStatus, booking, tickets) {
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
        if (booking.status !== 'paid' || tickets.length !== booking.quantity) {
          throw new Error('A paid booking must issue exactly one ticket per seat');
        }
        for (const ticket of tickets) {
          sql.insertTicket.run(ticket.ticketId, ticket.bookingReference, ticket.attendeeId, ticket.eventId,
            ticket.tierId, ticket.status, ticket.issuedAt, ticket.checkedInAt ?? null);
        }
        return findBooking(reference);
      });
    },
    async findTicket(ticketId) {
      return toTicket(sql.findTicket.get(ticketId));
    },
    async listTicketsByBooking(reference) {
      return sql.listTicketsByBooking.all(reference).map(toTicket);
    },
    async listTicketsByAttendee(attendeeId) {
      return sql.listTicketsByAttendee.all(attendeeId).map(toTicket);
    },
    async listPendingBookings() {
      return sql.listPendingBookings.all().map(toBooking);
    },
    // The conditional ticket UPDATE and booking status update run under one
    // write transaction, so a ticket can only admit one concurrent scanner.
    async checkInTicket(ticketId, reference, eventId, checkedInAt) {
      return withTransaction(() => {
        const changed = sql.checkInTicket.run(checkedInAt, ticketId, reference, eventId, reference, eventId).changes;
        if (changed !== 1) return false;
        sql.markBookingCheckedIn.run(checkedInAt, reference);
        return true;
      });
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
