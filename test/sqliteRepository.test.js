// Build 5: the SQLite repository and the constraints in src/db/schema.sql.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/db/connection.js';
import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createBookingService } from '../src/services/bookingService.js';
import { createEventService } from '../src/services/eventService.js';

function services(repository) {
  return {
    events: createEventService({ repository }),
    bookings: createBookingService({ repository, paymentGateway: createMockPaymentGateway() }),
  };
}

async function publishedTier(events, tier = {}) {
  const event = await events.createEvent('org-1', { title: 'Lagos Tech Meetup', city: 'Lagos', startsAt: '2026-12-05T17:00:00Z' });
  const added = await events.addTier('org-1', event.id, { name: 'General', priceCents: 500000, capacity: 5, ...tier });
  await events.publishEvent('org-1', event.id);
  return { event, tier: added };
}

describe('SQLite repository', () => {
  it('keeps its data after the database is closed and opened again (a server restart)', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'ticketing-'));
    const path = join(directory, 'ticketing.db');
    try {
      const first = createSqliteRepository({ path });
      const { events, bookings } = services(first);
      const { event, tier } = await publishedTier(events);
      assert.equal(event.category, 'Community');
      assert.equal(typeof event.createdAt, 'string');
      const booking = await bookings.book('ada', { tierId: tier.id, quantity: 2 });
      await bookings.pay('ada', booking.reference, { paymentToken: 'tok_success' });
      first.close();

      const second = createSqliteRepository({ path });
      const again = services(second);
      const view = await again.events.getEvent('someone', event.id);
      assert.equal(view.title, 'Lagos Tech Meetup');
      assert.equal(view.tiers[0].seatsLeft, 3);
      const saved = await again.bookings.getBooking('ada', booking.reference);
      assert.equal(saved.status, 'paid');
      assert.equal(saved.quantity, 2);
      second.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('returns records shaped like the in-memory repository, without empty fields', async () => {
    const repository = createSqliteRepository();
    const { events, bookings } = services(repository);
    const { tier } = await publishedTier(events);
    const booking = await bookings.book('ada', { tierId: tier.id, quantity: 1 });
    const stored = await repository.findBookingByReference(booking.reference);
    assert.deepEqual(Object.keys(stored).sort(), [
      'amountCents', 'createdAt', 'eventId', 'expiresAt', 'id', 'quantity', 'reference', 'status', 'tierId', 'userId',
    ]);
    assert.equal(await repository.findTier('missing'), undefined);
    repository.close();
  });

  it('treats a value that looks like SQL as plain text (placeholders, not string joining)', async () => {
    const repository = createSqliteRepository();
    const { events } = services(repository);
    const title = "Robert'); DROP TABLE events; --";
    const created = await events.createEvent('org-1', { title, city: 'Lagos', startsAt: '2026-12-05T17:00:00Z' });
    assert.equal((await repository.findEvent(created.id)).title, title);
    assert.equal(await repository.findEvent("' OR '1'='1"), undefined);
    assert.equal((await repository.listEvents()).length, 1);
    repository.close();
  });

  it('reserveSeats takes seats only while there is room, and releaseSeats gives them back', async () => {
    const repository = createSqliteRepository();
    const { events } = services(repository);
    const { tier } = await publishedTier(events, { capacity: 3 });
    assert.equal(await repository.reserveSeats(tier.id, 2), true);
    assert.equal(await repository.reserveSeats(tier.id, 2), false);
    assert.equal(await repository.reserveSeats(tier.id, 1), true);
    assert.equal((await repository.findTier(tier.id)).sold, 3);
    assert.equal(await repository.releaseSeats(tier.id, 3), true);
    assert.equal(await repository.releaseSeats(tier.id, 1), false); // never below 0
    assert.equal((await repository.findTier(tier.id)).sold, 0);
    repository.close();
  });
});

describe('database constraints', () => {
  function seededDatabase() {
    const db = openDatabase();
    db.prepare("INSERT INTO users (id, role) VALUES (?, 'organizer')").run('org-1');
    db.prepare(
      "INSERT INTO events (id, organizer_id, title, city, starts_at) VALUES ('e1', 'org-1', 'T', 'Lagos', '2026-12-05')",
    ).run();
    db.prepare(
      "INSERT INTO ticket_tiers (id, event_id, name, price_cents, capacity) VALUES ('t1', 'e1', 'General', 100, 2)",
    ).run();
    return db;
  }

  it('CHECK refuses to store more seats sold than the capacity, or fewer than 0', () => {
    const db = seededDatabase();
    assert.throws(() => db.prepare("UPDATE ticket_tiers SET sold = 3 WHERE id = 't1'").run(), /CHECK constraint failed/);
    assert.throws(() => db.prepare("UPDATE ticket_tiers SET sold = -1 WHERE id = 't1'").run(), /CHECK constraint failed/);
    db.close();
  });

  it('CHECK refuses money that is not whole cents, and unknown statuses', () => {
    const db = seededDatabase();
    assert.throws(
      () => db.prepare("INSERT INTO ticket_tiers (id, event_id, name, price_cents, capacity) VALUES ('t2', 'e1', 'X', 9.99, 1)").run(),
      /CHECK constraint failed/,
    );
    assert.throws(() => db.prepare("UPDATE events SET status = 'archived' WHERE id = 'e1'").run(), /CHECK constraint failed/);
    db.close();
  });

  it('FOREIGN KEY refuses a booking for a tier that does not exist', () => {
    const db = seededDatabase();
    db.prepare("INSERT INTO users (id, role) VALUES (?, 'attendee')").run('ada');
    assert.throws(
      () =>
        db
          .prepare(
            `INSERT INTO bookings (id, reference, user_id, event_id, tier_id, quantity, amount_cents, status, created_at)
             VALUES ('b1', 'ABCDEFGH', 'ada', 'e1', 'no-such-tier', 1, 100, 'pending', '2026-01-01')`,
          )
          .run(),
      /FOREIGN KEY constraint failed/,
    );
    db.close();
  });

  it('UNIQUE refuses two bookings with the same reference', () => {
    const db = seededDatabase();
    db.prepare("INSERT INTO users (id, role) VALUES (?, 'attendee')").run('ada');
    const insert = db.prepare(
      `INSERT INTO bookings (id, reference, user_id, event_id, tier_id, quantity, amount_cents, status, created_at)
       VALUES (?, 'ABCDEFGH', 'ada', 'e1', 't1', 1, 100, 'pending', '2026-01-01')`,
    );
    insert.run('b1');
    assert.throws(() => insert.run('b2'), /UNIQUE constraint failed/);
    db.close();
  });
});

describe('Build 7 database migration', () => {
  it('adds password_hash when opening a database created before signup existed', () => {
    const directory = mkdtempSync(join(tmpdir(), 'ticketing-legacy-'));
    const path = join(directory, 'legacy.db');
    try {
      const legacy = new DatabaseSync(path);
      legacy.exec(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          name TEXT,
          email TEXT UNIQUE,
          role TEXT,
          created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00Z'
        );
        INSERT INTO users (id) VALUES ('legacy-user');
      `);
      legacy.close();

      const migrated = openDatabase(path);
      const columns = migrated.prepare('PRAGMA table_info(users)').all().map((column) => column.name);
      assert.ok(columns.includes('password_hash'));
      assert.equal(migrated.prepare('SELECT password_hash FROM users WHERE id = ?').get('legacy-user').password_hash, null);
      assert.equal(migrated.prepare('SELECT role FROM users WHERE id = ?').get('legacy-user').role, 'attendee');
      assert.equal(migrated.prepare('PRAGMA table_info(users)').all().find((column) => column.name === 'role').notnull, 1);
      migrated.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('adds missing email and role columns and keeps a legacy event owner as an organizer', () => {
    const directory = mkdtempSync(join(tmpdir(), 'ticketing-legacy-profile-'));
    const path = join(directory, 'legacy.db');
    try {
      const legacy = new DatabaseSync(path);
      legacy.exec(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          name TEXT,
          created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00Z'
        );
        CREATE TABLE events (id TEXT PRIMARY KEY, organizer_id TEXT NOT NULL REFERENCES users (id));
        INSERT INTO users (id, name) VALUES ('legacy-owner', 'Legacy owner');
        INSERT INTO events (id, organizer_id) VALUES ('legacy-event', 'legacy-owner');
      `);
      legacy.close();

      const migrated = openDatabase(path);
      const user = migrated.prepare('SELECT email, role, password_hash FROM users WHERE id = ?').get('legacy-owner');
      assert.equal(user.email, null);
      assert.equal(user.role, 'organizer');
      assert.equal(user.password_hash, null);
      assert.equal(migrated.prepare('SELECT count(*) AS count FROM events WHERE organizer_id = ?').get('legacy-owner').count, 1);
      assert.deepEqual(migrated.prepare('PRAGMA foreign_key_check').all(), []);
      migrated.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('three-role database migration', () => {
  it('preserves user and event data, removes administrator roles, and keeps foreign keys and triggers', () => {
    const directory = mkdtempSync(join(tmpdir(), 'ticketing-three-role-migration-'));
    const path = join(directory, 'legacy.db');
    try {
      const legacy = new DatabaseSync(path);
      legacy.exec(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          name TEXT,
          email TEXT UNIQUE,
          role TEXT CHECK (role IN ('organizer', 'attendee', 'staff', 'admin')),
          password_hash TEXT,
          phone TEXT,
          created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00Z'
        );
        CREATE TABLE events (
          id TEXT PRIMARY KEY, organizer_id TEXT NOT NULL REFERENCES users (id),
          title TEXT NOT NULL DEFAULT 'Legacy event', city TEXT NOT NULL DEFAULT 'Lagos',
          venue TEXT NOT NULL DEFAULT '', starts_at TEXT NOT NULL DEFAULT '2027-01-01',
          status TEXT NOT NULL DEFAULT 'published'
        );
        CREATE INDEX users_name_lookup ON users (name);
        CREATE TABLE user_name_audit (user_id TEXT NOT NULL, name TEXT NOT NULL);
        CREATE TRIGGER audit_user_name_change AFTER UPDATE OF name ON users
        BEGIN
          INSERT INTO user_name_audit (user_id, name) VALUES (NEW.id, NEW.name);
        END;
        INSERT INTO users (id, name, email, role) VALUES
          ('admin-owner', 'Former admin organizer', 'owner@example.test', 'admin'),
          ('admin-unused', 'Former admin', 'unused@example.test', 'admin'),
          ('org-1', 'Organizer', 'org@example.test', 'organizer'),
          ('staff-1', 'Staff', 'staff@example.test', 'staff'),
          ('attendee-1', 'Attendee', 'attendee@example.test', 'attendee'),
          ('legacy-null', 'Legacy user without role', 'legacy@example.test', NULL);
        INSERT INTO events (id, organizer_id) VALUES ('event-1', 'admin-owner');
      `);
      legacy.close();

      const migrated = openDatabase(path);
      assert.equal(migrated.prepare('SELECT count(*) AS count FROM users').get().count, 6);
      assert.equal(migrated.prepare('SELECT email FROM users WHERE id = ?').get('org-1').email, 'org@example.test');
      assert.equal(migrated.prepare('SELECT role FROM users WHERE id = ?').get('admin-owner').role, 'organizer');
      assert.equal(migrated.prepare('SELECT role FROM users WHERE id = ?').get('admin-unused').role, 'attendee');
      assert.equal(migrated.prepare('SELECT role FROM users WHERE id = ?').get('legacy-null').role, 'attendee');
      assert.equal(migrated.prepare('SELECT organizer_id FROM events WHERE id = ?').get('event-1').organizer_id, 'admin-owner');
      assert.ok(migrated.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'users_name_lookup'").get());
      migrated.prepare("UPDATE users SET name = 'Renamed' WHERE id = 'org-1'").run();
      assert.equal(migrated.prepare('SELECT name FROM user_name_audit WHERE user_id = ?').get('org-1').name, 'Renamed');
      migrated.prepare(`
        INSERT INTO staff_event_assignments (staff_id, event_id, assigned_by, assigned_at)
        VALUES ('staff-1', 'event-1', 'admin-unused', '2026-01-01T00:00:00Z')
      `).run();
      assert.equal(migrated.prepare('SELECT count(*) AS count FROM staff_event_assignments').get().count, 1);
      assert.throws(() => migrated.prepare("UPDATE users SET role = 'admin' WHERE id = 'org-1'").run(), /CHECK constraint failed/);
      assert.throws(() => migrated.prepare("UPDATE users SET role = NULL WHERE id = 'org-1'").run(), /NOT NULL constraint failed/);
      assert.throws(() => migrated.prepare(`
        INSERT INTO staff_event_assignments (staff_id, event_id, assigned_by, assigned_at)
        VALUES ('attendee-1', 'event-1', 'org-1', '2026-01-01T00:00:00Z')
      `).run(), /Only staff accounts/);
      assert.deepEqual(migrated.prepare('PRAGMA foreign_key_check').all(), []);
      migrated.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('Build 8 and 9 database migrations', () => {
  it('adds booking expiry, refund and check-in fields and creates the waitlist table', () => {
    const db = openDatabase();
    const userColumns = db.prepare('PRAGMA table_info(users)').all().map((column) => column.name);
    const eventColumns = db.prepare('PRAGMA table_info(events)').all().map((column) => column.name);
    const bookingColumns = db.prepare('PRAGMA table_info(bookings)').all().map((column) => column.name);
    const waitlistTable = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'waitlist_entries'").get();
    assert.ok(bookingColumns.includes('expires_at'));
    assert.ok(bookingColumns.includes('refund_cents'));
    assert.ok(bookingColumns.includes('cancel_reason'));
    assert.ok(bookingColumns.includes('checked_in_at'));
    assert.ok(userColumns.includes('phone'));
    assert.ok(eventColumns.includes('description'));
    assert.ok(eventColumns.includes('category'));
    assert.ok(eventColumns.includes('created_at'));
    assert.equal(waitlistTable.name, 'waitlist_entries');
    db.close();
  });
});

describe('Build 12 individual ticket migration', () => {
  it('backfills one ticket per seat for existing paid bookings', () => {
    const directory = mkdtempSync(join(tmpdir(), 'ticketing-ticket-migration-'));
    const path = join(directory, 'legacy.db');
    let legacy;
    let migrated;
    try {
      legacy = new DatabaseSync(path);
      legacy.exec(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE users (
          id TEXT PRIMARY KEY, name TEXT, email TEXT UNIQUE,
          role TEXT CHECK (role IN ('organizer', 'attendee', 'staff')),
          password_hash TEXT, phone TEXT,
          created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00Z'
        );
        CREATE TABLE events (
          id TEXT PRIMARY KEY, organizer_id TEXT NOT NULL REFERENCES users (id),
          title TEXT NOT NULL, city TEXT NOT NULL, venue TEXT NOT NULL DEFAULT '', starts_at TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'draft', description TEXT NOT NULL DEFAULT '',
          category TEXT NOT NULL DEFAULT 'Community', banner_url TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00Z'
        );
        CREATE TABLE ticket_tiers (
          id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events (id), name TEXT NOT NULL,
          price_cents INTEGER NOT NULL, capacity INTEGER NOT NULL, max_per_booking INTEGER NOT NULL DEFAULT 10,
          sold INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE bookings (
          id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users (id),
          event_id TEXT NOT NULL REFERENCES events (id), tier_id TEXT NOT NULL REFERENCES ticket_tiers (id),
          quantity INTEGER NOT NULL, amount_cents INTEGER NOT NULL, status TEXT NOT NULL,
          charge_id TEXT, created_at TEXT NOT NULL, paid_at TEXT, cancelled_at TEXT, expires_at TEXT,
          refund_cents INTEGER, refunded_at TEXT, cancel_reason TEXT, checked_in_at TEXT
        );
        INSERT INTO users (id, name, email, role) VALUES
          ('organizer-1', 'Organizer', 'organizer@example.test', 'organizer'),
          ('attendee-1', 'Attendee', 'attendee@example.test', 'attendee'),
          ('staff-1', 'Staff', 'staff@example.test', 'staff');
        INSERT INTO events (id, organizer_id, title, city, starts_at, status)
          VALUES ('event-1', 'organizer-1', 'Legacy event', 'Lagos', '2027-01-01T00:00:00Z', 'published');
        INSERT INTO ticket_tiers (id, event_id, name, price_cents, capacity, sold)
          VALUES ('tier-1', 'event-1', 'General', 50000, 3, 2);
        INSERT INTO bookings (id, reference, user_id, event_id, tier_id, quantity, amount_cents, status, charge_id, created_at, paid_at)
          VALUES ('booking-1', 'A4WMMBBT', 'attendee-1', 'event-1', 'tier-1', 2, 100000, 'paid', 'charge-1', '2026-01-01T00:00:00Z', '2026-01-01T00:01:00Z');
      `);
      legacy.close();
      legacy = undefined;

      migrated = openDatabase(path);
      const tickets = migrated.prepare('SELECT * FROM tickets WHERE booking_reference = ? ORDER BY ticket_id').all('A4WMMBBT');
      assert.equal(tickets.length, 2);
      assert.equal(new Set(tickets.map((ticket) => ticket.ticket_id)).size, 2);
      assert.ok(tickets.every((ticket) => ticket.attendee_id === 'attendee-1'));
      assert.ok(tickets.every((ticket) => ticket.event_id === 'event-1'));
      assert.ok(tickets.every((ticket) => ticket.tier_id === 'tier-1'));
      assert.ok(tickets.every((ticket) => ticket.status === 'valid'));
      assert.ok(tickets.every((ticket) => ticket.issued_at === '2026-01-01T00:01:00Z'));
      migrated.prepare(`
        INSERT INTO staff_event_assignments (staff_id, event_id, assigned_by, assigned_at)
        VALUES ('staff-1', 'event-1', 'organizer-1', '2026-01-01T00:02:00Z')
      `).run();
      assert.throws(() => migrated.prepare(`
        INSERT INTO staff_event_assignments (staff_id, event_id, assigned_by, assigned_at)
        VALUES ('attendee-1', 'event-1', 'organizer-1', '2026-01-01T00:02:00Z')
      `).run(), /Only staff accounts can be assigned/);
      assert.deepEqual(migrated.prepare('PRAGMA foreign_key_check').all(), []);
      migrated.close();
      migrated = undefined;
    } finally {
      legacy?.close();
      migrated?.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
