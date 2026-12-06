// Build 5: open a SQLite database with node:sqlite (built into Node 22.13+).
//
// openDatabase(':memory:') gives a fresh, empty database that disappears when it
// is closed. Tests use that. The server passes a file path, so data survives a
// restart.

import { mkdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

export const MEMORY = ':memory:';

export function openDatabase(path = MEMORY) {
  if (path !== MEMORY) mkdirSync(dirname(path), { recursive: true });

  const db = new DatabaseSync(path);
  // SQLite does not check FOREIGN KEY constraints unless it is asked to.
  db.exec('PRAGMA foreign_keys = ON;');
  if (path !== MEMORY) {
    // Readers do not block the writer, and a second process waits up to 5 s
    // for a lock instead of failing at once.
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
  }
  db.exec(SCHEMA);
  // Build 7 migration for databases created before users had credentials.
  const userColumns = db.prepare('PRAGMA table_info(users)').all();
  for (const [name, definition] of [
    ['name', 'TEXT'],
    ['email', 'TEXT'],
    ['role', 'TEXT'],
    ['password_hash', 'TEXT'],
    ['phone', 'TEXT'],
  ]) {
    if (!userColumns.some((column) => column.name === name)) {
      db.exec(`ALTER TABLE users ADD COLUMN ${name} ${definition}`);
    }
  }
  const usersDefinition = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get()?.sql ?? '';
  const hasThreeRoleConstraint = /CHECK\s*\(\s*role\s+IN\s*\(\s*'organizer'\s*,\s*'attendee'\s*,\s*'staff'\s*\)\s*\)/i.test(usersDefinition);
  const requiresRole = /\brole\s+TEXT\s+NOT\s+NULL\b/i.test(usersDefinition);
  if (usersDefinition.includes("'admin'") || !hasThreeRoleConstraint || !requiresRole) {
    // SQLite cannot alter a CHECK constraint in place. Rebuild only users,
    // preserving every account and every child table. Former admin accounts
    // that own events become organizers so ownership is retained; other
    // accounts become attendees. Admin-only access is never carried forward.
    // The assignment trigger reads users, so recreate it after the replacement.
    const userIndexesAndTriggers = db.prepare(`
      SELECT sql FROM sqlite_master
      WHERE tbl_name = 'users' AND type IN ('index', 'trigger') AND sql IS NOT NULL
      ORDER BY type, name
    `).all().map((object) => object.sql);
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.exec(`
          DROP TRIGGER IF EXISTS validate_staff_event_assignment;
          DROP TRIGGER IF EXISTS validate_staff_tier_assignment;
        `);
        db.exec(`
          CREATE TABLE users_three_roles (
            id TEXT PRIMARY KEY,
            name TEXT,
            email TEXT UNIQUE,
            role TEXT NOT NULL CHECK (role IN ('organizer', 'attendee', 'staff')),
            password_hash TEXT,
            phone TEXT,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
          );
          INSERT INTO users_three_roles (id, name, email, role, password_hash, phone, created_at)
            SELECT id, name, email,
              CASE WHEN role = 'admin' AND EXISTS (SELECT 1 FROM events WHERE events.organizer_id = users.id)
                THEN 'organizer'
                WHEN role = 'admin' THEN 'attendee'
                WHEN role IS NULL AND EXISTS (SELECT 1 FROM events WHERE events.organizer_id = users.id)
                  THEN 'organizer'
                WHEN role IS NULL AND EXISTS (SELECT 1 FROM staff_event_assignments WHERE staff_id = users.id)
                  THEN 'staff'
                WHEN role IS NULL THEN 'attendee'
                ELSE role END,
              password_hash, phone, created_at
            FROM users;
          DROP TABLE users;
          ALTER TABLE users_three_roles RENAME TO users;
        `);
        db.exec('COMMIT;');
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
    for (const sql of userIndexesAndTriggers) db.exec(sql);
  }
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS validate_staff_event_assignment
    BEFORE INSERT ON staff_event_assignments
    WHEN (SELECT role FROM users WHERE id = NEW.staff_id) IS NOT 'staff'
    BEGIN
      SELECT RAISE(ABORT, 'Only staff accounts can be assigned to event check-in');
    END;
    CREATE TRIGGER IF NOT EXISTS validate_staff_tier_assignment
    BEFORE INSERT ON staff_tier_assignments
    WHEN (SELECT role FROM users WHERE id = NEW.staff_id) IS NOT 'staff'
    BEGIN
      SELECT RAISE(ABORT, 'Only staff accounts can be assigned to ticket-category check-in');
    END;
  `);
  const foreignKeyIssues = db.prepare('PRAGMA foreign_key_check').all();
  if (foreignKeyIssues.length) throw new Error('User role migration found broken database references');
  const eventColumns = db.prepare('PRAGMA table_info(events)').all();
  for (const [name, definition] of [
    ['description', "TEXT NOT NULL DEFAULT ''"],
    ['category', "TEXT NOT NULL DEFAULT 'Community'"],
    ['banner_url', "TEXT NOT NULL DEFAULT ''"],
    ['created_at', "TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z'"],
  ]) {
    if (!eventColumns.some((column) => column.name === name)) {
      db.exec(`ALTER TABLE events ADD COLUMN ${name} ${definition}`);
    }
  }
  const tierColumns = db.prepare('PRAGMA table_info(ticket_tiers)').all();
  if (!tierColumns.some((column) => column.name === 'max_per_booking')) {
    db.exec('ALTER TABLE ticket_tiers ADD COLUMN max_per_booking INTEGER NOT NULL DEFAULT 10 CHECK (max_per_booking BETWEEN 1 AND 10)');
  }
  const bookingColumns = db.prepare('PRAGMA table_info(bookings)').all();
  for (const [name, definition] of [
    ['expires_at', 'TEXT'],
    ['refund_cents', 'INTEGER'],
    ['refunded_at', 'TEXT'],
    ['cancel_reason', 'TEXT'],
    ['checked_in_at', 'TEXT'],
  ]) {
    if (!bookingColumns.some((column) => column.name === name)) {
      db.exec(`ALTER TABLE bookings ADD COLUMN ${name} ${definition}`);
    }
  }
  // Build 12: issue one legacy ticket per paid seat when an existing database
  // is first opened with the individual-ticket model.
  const legacyPaidBookings = db.prepare(`
    SELECT reference, user_id, event_id, tier_id, quantity, status, paid_at, created_at, checked_in_at
    FROM bookings WHERE status IN ('paid', 'checked_in')
  `).all();
  const countTickets = db.prepare('SELECT count(*) AS count FROM tickets WHERE booking_reference = ?');
  const insertTicket = db.prepare(`
    INSERT INTO tickets (ticket_id, booking_reference, attendee_id, event_id, tier_id, status, issued_at, checked_in_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const booking of legacyPaidBookings) {
    const existing = countTickets.get(booking.reference).count;
    const issuedAt = booking.paid_at ?? booking.created_at;
    const status = booking.status === 'checked_in' ? 'checked_in' : 'valid';
    const checkedInAt = status === 'checked_in' ? booking.checked_in_at ?? issuedAt : null;
    for (let index = existing; index < booking.quantity; index += 1) {
      insertTicket.run(randomUUID(), booking.reference, booking.user_id, booking.event_id, booking.tier_id, status, issuedAt, checkedInAt);
    }
  }
  return db;
}
