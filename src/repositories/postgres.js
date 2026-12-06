import { readFileSync } from 'node:fs';
import { Pool } from '@neondatabase/serverless';

const SCHEMA = readFileSync(new URL('../db/schema.postgres.sql', import.meta.url), 'utf8');
const SCHEMA_LOCK_ID = 47472030;

const withoutNulls = (record) =>
  Object.fromEntries(Object.entries(record).filter(([, value]) => value !== null));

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

export function createPostgresRepository({
  connectionString = process.env.DATABASE_URL,
  pool: suppliedPool,
} = {}) {
  if (!suppliedPool && !connectionString) {
    throw new Error('DATABASE_URL is required for the PostgreSQL repository');
  }

  const pool = suppliedPool ?? new Pool({
    connectionString,
    max: 1,
    idleTimeoutMillis: 10000,
  });

  const ready = (async () => {
    const client = await pool.connect();
    try {
      await client.query('SELECT pg_advisory_lock($1)', [SCHEMA_LOCK_ID]);
      try {
        await client.query(SCHEMA);
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [SCHEMA_LOCK_ID]);
      }
    } finally {
      client.release();
    }
  })();

  async function query(text, values = [], executor = pool) {
    await ready;
    return executor.query(text, values);
  }

  async function transaction(work) {
    await ready;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], 'Database transaction and rollback both failed');
      }
      throw error;
    } finally {
      client.release();
    }
  }

  const findUserById = async (id, executor = pool) =>
    toUser((await query('SELECT * FROM users WHERE id = $1', [id], executor)).rows[0]);
  const findEvent = async (id, executor = pool) =>
    toEvent((await query('SELECT * FROM events WHERE id = $1', [id], executor)).rows[0]);
  const findTier = async (id, executor = pool) =>
    toTier((await query('SELECT * FROM ticket_tiers WHERE id = $1', [id], executor)).rows[0]);
  const findBooking = async (reference, executor = pool) =>
    toBooking((await query('SELECT * FROM bookings WHERE reference = $1', [reference], executor)).rows[0]);
  const findWaitlistEntry = async (id, executor = pool) =>
    toWaitlistEntry((await query('SELECT * FROM waitlist_entries WHERE id = $1', [id], executor)).rows[0]);

  async function ensureUser(id, executor = pool) {
    await query(
      "INSERT INTO users (id, role) VALUES ($1, 'attendee') ON CONFLICT (id) DO NOTHING",
      [id],
      executor,
    );
  }

  async function insertBooking(booking, executor = pool) {
    await ensureUser(booking.userId, executor);
    await query(
      `INSERT INTO bookings (
        id, reference, user_id, event_id, tier_id, quantity, amount_cents, status, charge_id,
        created_at, paid_at, cancelled_at, expires_at, refund_cents, refunded_at, cancel_reason
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [
        booking.id, booking.reference, booking.userId, booking.eventId, booking.tierId, booking.quantity,
        booking.amountCents, booking.status, booking.chargeId ?? null, booking.createdAt, booking.paidAt ?? null,
        booking.cancelledAt ?? null, booking.expiresAt ?? null, booking.refundCents ?? null,
        booking.refundedAt ?? null, booking.cancelReason ?? null,
      ],
      executor,
    );
    return findBooking(booking.reference, executor);
  }

  return {
    ready,

    async insertUser(user) {
      const result = await query(
        'INSERT INTO users (id, name, email, role, password_hash, phone) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
        [user.id, user.name ?? null, user.email, user.role, user.passwordHash, user.phone ?? null],
      );
      return toUser(result.rows[0]);
    },
    async findUserByEmail(email) {
      return toUser((await query('SELECT * FROM users WHERE email = $1', [email])).rows[0]);
    },
    async findUserById(id) {
      return findUserById(id);
    },
    async listUsers() {
      const result = await query('SELECT * FROM users ORDER BY created_at DESC, created_order DESC');
      return result.rows.map(toUser);
    },
    async updateUserRole(id, role) {
      const result = await query('UPDATE users SET role = $1 WHERE id = $2 RETURNING *', [role, id]);
      return toUser(result.rows[0]);
    },

    async insertEvent(event) {
      await ensureUser(event.organizerId);
      await query(
        `INSERT INTO events (
          id, organizer_id, title, city, venue, starts_at, status, description, category, banner_url, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          event.id, event.organizerId, event.title, event.city, event.venue, event.startsAt, event.status,
          event.description ?? '', event.category ?? 'Community', event.bannerUrl ?? '',
          event.createdAt ?? new Date().toISOString(),
        ],
      );
      return findEvent(event.id);
    },
    async findEvent(id) {
      return findEvent(id);
    },
    async updateEvent(event) {
      await query(
        `UPDATE events
         SET title = $1, city = $2, venue = $3, starts_at = $4, status = $5,
             description = $6, category = $7, banner_url = $8
         WHERE id = $9`,
        [
          event.title, event.city, event.venue, event.startsAt, event.status, event.description ?? '',
          event.category ?? 'Community', event.bannerUrl ?? '', event.id,
        ],
      );
      return findEvent(event.id);
    },
    async deleteEventIfNoActiveBookings(eventId) {
      return transaction(async (client) => {
        const event = await query('SELECT id FROM events WHERE id = $1 FOR UPDATE', [eventId], client);
        if (!event.rowCount) return { deleted: false, reason: 'not-found' };
        const active = await query(
          "SELECT 1 FROM bookings WHERE event_id = $1 AND status NOT IN ('cancelled', 'refunded') LIMIT 1",
          [eventId],
          client,
        );
        if (active.rowCount) return { deleted: false, reason: 'active-bookings' };
        await query(
          "DELETE FROM bookings WHERE event_id = $1 AND status IN ('cancelled', 'refunded')",
          [eventId],
          client,
        );
        const deleted = await query('DELETE FROM events WHERE id = $1 RETURNING id', [eventId], client);
        return { deleted: deleted.rowCount === 1, reason: deleted.rowCount ? undefined : 'not-found' };
      });
    },
    async listEvents() {
      const result = await query('SELECT * FROM events ORDER BY created_order');
      return result.rows.map(toEvent);
    },
    async listEventsByOrganizer(organizerId) {
      const result = await query('SELECT * FROM events WHERE organizer_id = $1 ORDER BY created_order', [organizerId]);
      return result.rows.map(toEvent);
    },
    async listEventsForStaff(staffId) {
      const result = await query(
        `SELECT e.* FROM events e
         WHERE EXISTS (
           SELECT 1 FROM staff_event_assignments a WHERE a.staff_id = $1 AND a.event_id = e.id
         ) OR EXISTS (
           SELECT 1 FROM ticket_tiers t JOIN staff_tier_assignments a ON a.tier_id = t.id
           WHERE a.staff_id = $2 AND t.event_id = e.id
         )
         ORDER BY e.starts_at, e.title`,
        [staffId, staffId],
      );
      return result.rows.map(toEvent);
    },
    async hasStaffEventAccess(staffId, eventId) {
      const result = await query(
        'SELECT 1 FROM staff_event_assignments WHERE staff_id = $1 AND event_id = $2',
        [staffId, eventId],
      );
      return result.rowCount > 0;
    },
    async hasStaffCheckinAccess(staffId, eventId) {
      const result = await query(
        `SELECT 1 WHERE EXISTS (
          SELECT 1 FROM staff_event_assignments WHERE staff_id = $1 AND event_id = $2
        ) OR EXISTS (
          SELECT 1 FROM staff_tier_assignments a JOIN ticket_tiers t ON t.id = a.tier_id
          WHERE a.staff_id = $3 AND t.event_id = $4
        )`,
        [staffId, eventId, staffId, eventId],
      );
      return result.rowCount > 0;
    },
    async hasStaffTicketAccess(staffId, eventId, tierId) {
      const result = await query(
        `SELECT 1 WHERE EXISTS (
          SELECT 1 FROM staff_tier_assignments a JOIN ticket_tiers t ON t.id = a.tier_id
          WHERE a.staff_id = $1 AND t.event_id = $2 AND a.tier_id = $3
        ) OR (
          EXISTS (SELECT 1 FROM staff_event_assignments WHERE staff_id = $4 AND event_id = $5)
          AND NOT EXISTS (
            SELECT 1 FROM staff_tier_assignments a JOIN ticket_tiers t ON t.id = a.tier_id
            WHERE a.staff_id = $6 AND t.event_id = $7
          )
        )`,
        [staffId, eventId, tierId, staffId, eventId, staffId, eventId],
      );
      return result.rowCount > 0;
    },
    async listStaffForEvent(eventId) {
      const result = await query(
        'SELECT * FROM staff_event_assignments WHERE event_id = $1 ORDER BY assigned_at, staff_id',
        [eventId],
      );
      return result.rows.map(toStaffAssignment);
    },
    async assignStaffToEvent(staffId, eventId, assignedBy, assignedAt) {
      await query(
        `INSERT INTO staff_event_assignments (staff_id, event_id, assigned_by, assigned_at)
         VALUES ($1, $2, $3, $4) ON CONFLICT (staff_id, event_id) DO NOTHING`,
        [staffId, eventId, assignedBy, assignedAt],
      );
      const result = await query(
        'SELECT * FROM staff_event_assignments WHERE staff_id = $1 AND event_id = $2',
        [staffId, eventId],
      );
      return toStaffAssignment(result.rows[0]);
    },
    async removeStaffFromEvent(staffId, eventId) {
      const result = await query(
        'DELETE FROM staff_event_assignments WHERE staff_id = $1 AND event_id = $2',
        [staffId, eventId],
      );
      return result.rowCount === 1;
    },
    async listStaffTierAssignmentsForEvent(eventId) {
      const result = await query(
        `SELECT a.* FROM staff_tier_assignments a JOIN ticket_tiers t ON t.id = a.tier_id
         WHERE t.event_id = $1 ORDER BY a.assigned_at, a.staff_id, a.tier_id`,
        [eventId],
      );
      return result.rows.map(toStaffTierAssignment);
    },
    async listStaffTierAssignmentsForStaffAndEvent(staffId, eventId) {
      const result = await query(
        `SELECT a.* FROM staff_tier_assignments a JOIN ticket_tiers t ON t.id = a.tier_id
         WHERE a.staff_id = $1 AND t.event_id = $2 ORDER BY a.assigned_at, a.tier_id`,
        [staffId, eventId],
      );
      return result.rows.map(toStaffTierAssignment);
    },
    async assignStaffToTier(staffId, tierId, assignedBy, assignedAt) {
      await query(
        `INSERT INTO staff_tier_assignments (staff_id, tier_id, assigned_by, assigned_at)
         VALUES ($1, $2, $3, $4) ON CONFLICT (staff_id, tier_id) DO NOTHING`,
        [staffId, tierId, assignedBy, assignedAt],
      );
      const tier = await query('SELECT event_id FROM ticket_tiers WHERE id = $1', [tierId]);
      if (!tier.rowCount) return undefined;
      const assignments = await this.listStaffTierAssignmentsForStaffAndEvent(staffId, tier.rows[0].event_id);
      return assignments.find((assignment) => assignment.tierId === tierId);
    },
    async removeStaffFromTier(staffId, tierId) {
      const result = await query(
        'DELETE FROM staff_tier_assignments WHERE staff_id = $1 AND tier_id = $2',
        [staffId, tierId],
      );
      return result.rowCount === 1;
    },

    async insertTier(tier) {
      await query(
        `INSERT INTO ticket_tiers (id, event_id, name, price_cents, capacity, max_per_booking, sold)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [tier.id, tier.eventId, tier.name, tier.priceCents, tier.capacity, tier.maxPerBooking ?? 10, tier.sold],
      );
      return findTier(tier.id);
    },
    async findTier(id) {
      return findTier(id);
    },
    async updateTier(tier) {
      await query(
        `UPDATE ticket_tiers SET name = $1, price_cents = $2, capacity = $3,
          max_per_booking = $4, sold = $5 WHERE id = $6`,
        [tier.name, tier.priceCents, tier.capacity, tier.maxPerBooking ?? 10, tier.sold, tier.id],
      );
      return findTier(tier.id);
    },
    async listTiersForEvent(eventId) {
      const result = await query(
        'SELECT * FROM ticket_tiers WHERE event_id = $1 ORDER BY created_order',
        [eventId],
      );
      return result.rows.map(toTier);
    },

    async reserveSeats(tierId, quantity) {
      const result = await query(
        'UPDATE ticket_tiers SET sold = sold + $1 WHERE id = $2 AND sold + $1 <= capacity RETURNING id',
        [quantity, tierId],
      );
      return result.rowCount === 1;
    },
    async releaseSeats(tierId, quantity) {
      const result = await query(
        'UPDATE ticket_tiers SET sold = sold - $1 WHERE id = $2 AND sold >= $1 RETURNING id',
        [quantity, tierId],
      );
      return result.rowCount === 1;
    },

    async insertBooking(booking) {
      return insertBooking(booking);
    },
    async findBookingByReference(reference) {
      return findBooking(reference);
    },
    async listBookingsByUser(userId) {
      const result = await query(
        'SELECT * FROM bookings WHERE user_id = $1 ORDER BY created_at DESC, created_order DESC',
        [userId],
      );
      return result.rows.map(toBooking);
    },
    async listBookingsByEvent(eventId) {
      const result = await query(
        'SELECT * FROM bookings WHERE event_id = $1 ORDER BY created_at DESC, created_order DESC',
        [eventId],
      );
      return result.rows.map(toBooking);
    },
    async updateBooking(booking) {
      await query(
        `UPDATE bookings SET status = $1, charge_id = $2, paid_at = $3, cancelled_at = $4,
          expires_at = $5, refund_cents = $6, refunded_at = $7, cancel_reason = $8
         WHERE reference = $9`,
        [
          booking.status, booking.chargeId ?? null, booking.paidAt ?? null, booking.cancelledAt ?? null,
          booking.expiresAt ?? null, booking.refundCents ?? null, booking.refundedAt ?? null,
          booking.cancelReason ?? null, booking.reference,
        ],
      );
      return findBooking(booking.reference);
    },
    async transitionBooking(reference, expectedStatus, booking, { releaseSeats = false } = {}) {
      return transaction(async (client) => {
        const changed = await query(
          `UPDATE bookings SET status = $1, charge_id = $2, paid_at = $3, cancelled_at = $4,
            expires_at = $5, refund_cents = $6, refunded_at = $7, cancel_reason = $8
           WHERE reference = $9 AND status = $10 RETURNING reference`,
          [
            booking.status, booking.chargeId ?? null, booking.paidAt ?? null, booking.cancelledAt ?? null,
            booking.expiresAt ?? null, booking.refundCents ?? null, booking.refundedAt ?? null,
            booking.cancelReason ?? null, reference, expectedStatus,
          ],
          client,
        );
        if (changed.rowCount !== 1) return undefined;
        if (releaseSeats) {
          const released = await query(
            'UPDATE ticket_tiers SET sold = sold - $1 WHERE id = $2 AND sold >= $1 RETURNING id',
            [booking.quantity, booking.tierId],
            client,
          );
          if (released.rowCount !== 1) {
            throw new Error(`Could not release ${booking.quantity} seats for ${reference}`);
          }
        }
        return findBooking(reference, client);
      });
    },
    async transitionBookingWithTickets(reference, expectedStatus, booking, tickets) {
      return transaction(async (client) => {
        const changed = await query(
          `UPDATE bookings SET status = $1, charge_id = $2, paid_at = $3, cancelled_at = $4,
            expires_at = $5, refund_cents = $6, refunded_at = $7, cancel_reason = $8
           WHERE reference = $9 AND status = $10 RETURNING reference`,
          [
            booking.status, booking.chargeId ?? null, booking.paidAt ?? null, booking.cancelledAt ?? null,
            booking.expiresAt ?? null, booking.refundCents ?? null, booking.refundedAt ?? null,
            booking.cancelReason ?? null, reference, expectedStatus,
          ],
          client,
        );
        if (changed.rowCount !== 1) return undefined;
        if (booking.status !== 'paid' || tickets.length !== booking.quantity) {
          throw new Error('A paid booking must issue exactly one ticket per seat');
        }
        for (const ticket of tickets) {
          await query(
            `INSERT INTO tickets (
              ticket_id, booking_reference, attendee_id, event_id, tier_id, status, issued_at, checked_in_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              ticket.ticketId, ticket.bookingReference, ticket.attendeeId, ticket.eventId,
              ticket.tierId, ticket.status, ticket.issuedAt, ticket.checkedInAt ?? null,
            ],
            client,
          );
        }
        return findBooking(reference, client);
      });
    },
    async findTicket(ticketId) {
      const result = await query('SELECT * FROM tickets WHERE ticket_id = $1', [ticketId]);
      return toTicket(result.rows[0]);
    },
    async listTicketsByBooking(reference) {
      const result = await query(
        'SELECT * FROM tickets WHERE booking_reference = $1 ORDER BY issued_at, ticket_id',
        [reference],
      );
      return result.rows.map(toTicket);
    },
    async listTicketsByAttendee(attendeeId) {
      const result = await query(
        'SELECT * FROM tickets WHERE attendee_id = $1 ORDER BY issued_at DESC, ticket_id',
        [attendeeId],
      );
      return result.rows.map(toTicket);
    },
    async listPendingBookings() {
      const result = await query(
        "SELECT * FROM bookings WHERE status = 'pending' ORDER BY created_at, reference",
      );
      return result.rows.map(toBooking);
    },
    async checkInTicket(ticketId, reference, eventId, checkedInAt) {
      return transaction(async (client) => {
        const changed = await query(
          `UPDATE tickets SET status = 'checked_in', checked_in_at = $1
           WHERE ticket_id = $2 AND booking_reference = $3 AND event_id = $4 AND status = 'valid'
             AND EXISTS (
               SELECT 1 FROM bookings b WHERE b.reference = $5 AND b.event_id = $6
                 AND b.status IN ('paid', 'checked_in')
             )
           RETURNING ticket_id`,
          [checkedInAt, ticketId, reference, eventId, reference, eventId],
          client,
        );
        if (changed.rowCount !== 1) return false;
        await query(
          "UPDATE bookings SET status = 'checked_in', checked_in_at = $1 WHERE reference = $2 AND status = 'paid'",
          [checkedInAt, reference],
          client,
        );
        return true;
      });
    },

    async insertWaitlistEntry(entry) {
      await ensureUser(entry.userId);
      await query(
        `INSERT INTO waitlist_entries (
          id, user_id, tier_id, quantity, status, joined_at, offer_expires_at, booking_reference
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          entry.id, entry.userId, entry.tierId, entry.quantity, entry.status, entry.joinedAt,
          entry.offerExpiresAt ?? null, entry.bookingReference ?? null,
        ],
      );
      return findWaitlistEntry(entry.id);
    },
    async findWaitlistEntry(id) {
      return findWaitlistEntry(id);
    },
    async listWaitlistEntriesForTier(tierId, statuses) {
      const result = await query(
        'SELECT * FROM waitlist_entries WHERE tier_id = $1 ORDER BY joined_at, created_order',
        [tierId],
      );
      return result.rows
        .map(toWaitlistEntry)
        .filter((entry) => !statuses || statuses.includes(entry.status));
    },
    async listWaitlistEntriesByUser(userId) {
      const result = await query(
        'SELECT * FROM waitlist_entries WHERE user_id = $1 ORDER BY joined_at DESC, id',
        [userId],
      );
      return result.rows.map(toWaitlistEntry);
    },
    async offerWaitlistEntry(id, expiresAt) {
      return transaction(async (client) => {
        const entryResult = await query(
          'SELECT * FROM waitlist_entries WHERE id = $1 FOR UPDATE',
          [id],
          client,
        );
        const entry = toWaitlistEntry(entryResult.rows[0]);
        if (!entry || entry.status !== 'waiting') return undefined;
        const reserved = await query(
          'UPDATE ticket_tiers SET sold = sold + $1 WHERE id = $2 AND sold + $1 <= capacity RETURNING id',
          [entry.quantity, entry.tierId],
          client,
        );
        if (reserved.rowCount !== 1) return undefined;
        const offered = await query(
          `UPDATE waitlist_entries SET status = 'offered', offer_expires_at = $1
           WHERE id = $2 AND status = 'waiting' RETURNING id`,
          [expiresAt, id],
          client,
        );
        if (offered.rowCount !== 1) throw new Error(`Waitlist entry ${id} changed while being offered`);
        return findWaitlistEntry(id, client);
      });
    },
    async expireWaitlistOffer(id, now) {
      return transaction(async (client) => {
        const entryResult = await query(
          'SELECT * FROM waitlist_entries WHERE id = $1 FOR UPDATE',
          [id],
          client,
        );
        const entry = toWaitlistEntry(entryResult.rows[0]);
        if (!entry || entry.status !== 'offered') return undefined;
        if (Date.parse(entry.offerExpiresAt) > Date.parse(now)) return undefined;
        const expired = await query(
          `UPDATE waitlist_entries SET status = 'expired'
           WHERE id = $1 AND status = 'offered' AND offer_expires_at <= $2 RETURNING id`,
          [id, now],
          client,
        );
        if (expired.rowCount !== 1) return undefined;
        const released = await query(
          'UPDATE ticket_tiers SET sold = sold - $1 WHERE id = $2 AND sold >= $1 RETURNING id',
          [entry.quantity, entry.tierId],
          client,
        );
        if (released.rowCount !== 1) throw new Error(`Could not release expired waitlist offer seats for ${id}`);
        return findWaitlistEntry(id, client);
      });
    },
    async acceptWaitlistOffer(id, userId, booking, now) {
      return transaction(async (client) => {
        const entryResult = await query(
          'SELECT * FROM waitlist_entries WHERE id = $1 FOR UPDATE',
          [id],
          client,
        );
        const entry = toWaitlistEntry(entryResult.rows[0]);
        if (!entry || entry.userId !== userId || entry.status !== 'offered') {
          return { status: 'not_offered' };
        }
        if (Date.parse(entry.offerExpiresAt) <= Date.parse(now)) {
          const expired = await query(
            `UPDATE waitlist_entries SET status = 'expired'
             WHERE id = $1 AND status = 'offered' AND offer_expires_at <= $2 RETURNING id`,
            [id, now],
            client,
          );
          if (expired.rowCount === 1) {
            const released = await query(
              'UPDATE ticket_tiers SET sold = sold - $1 WHERE id = $2 AND sold >= $1 RETURNING id',
              [entry.quantity, entry.tierId],
              client,
            );
            if (released.rowCount !== 1) {
              throw new Error(`Could not release expired waitlist offer seats for ${id}`);
            }
          }
          return { status: 'expired', entry: await findWaitlistEntry(id, client) };
        }
        const accepted = await query(
          `UPDATE waitlist_entries SET status = 'accepted', booking_reference = $1
           WHERE id = $2 AND user_id = $3 AND status = 'offered' AND offer_expires_at > $4
           RETURNING id`,
          [booking.reference, id, userId, now],
          client,
        );
        if (accepted.rowCount !== 1) return { status: 'not_offered' };
        const savedBooking = await insertBooking(booking, client);
        return {
          status: 'accepted',
          entry: await findWaitlistEntry(id, client),
          booking: savedBooking,
        };
      });
    },
    async listExpiredWaitlistOffers(now) {
      const result = await query(
        `SELECT * FROM waitlist_entries WHERE status = 'offered' AND offer_expires_at <= $1
         ORDER BY offer_expires_at, id`,
        [now],
      );
      return result.rows.map(toWaitlistEntry);
    },

    async close() {
      await pool.end();
    },
  };
}
