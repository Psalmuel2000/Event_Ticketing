-- Build 5: the database schema. Run by src/db/connection.js every time it
-- opens a database. Every statement is IF NOT EXISTS, so running it again on a
-- database that already has data changes nothing.
--
-- The rules that must never be broken live here as constraints, so even a bug
-- in the JavaScript cannot store a booking for a tier that does not exist, or
-- sell more seats than a tier has.

-- Passwords are stored only as scrypt hashes. Existing Build 5 users may have
-- no email, role or password hash; they cannot log in until they sign up.
CREATE TABLE IF NOT EXISTS users (
  id          TEXT PRIMARY KEY,
  name        TEXT,
  email       TEXT UNIQUE,
  role        TEXT NOT NULL CHECK (role IN ('organizer', 'attendee', 'staff')),
  password_hash TEXT,
  phone       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS events (
  id            TEXT PRIMARY KEY,
  organizer_id  TEXT NOT NULL REFERENCES users (id),
  title         TEXT NOT NULL CHECK (length(trim(title)) > 0),
  city          TEXT NOT NULL CHECK (length(trim(city)) > 0),
  venue         TEXT NOT NULL DEFAULT '',
  starts_at     TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  description   TEXT NOT NULL DEFAULT '',
  category      TEXT NOT NULL DEFAULT 'Community',
  banner_url    TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS ticket_tiers (
  id           TEXT PRIMARY KEY,
  event_id     TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  name         TEXT NOT NULL CHECK (length(trim(name)) > 0),
  -- Money is always whole cents.
  price_cents  INTEGER NOT NULL CHECK (typeof(price_cents) = 'integer' AND price_cents >= 0),
  capacity     INTEGER NOT NULL CHECK (typeof(capacity) = 'integer' AND capacity >= 1),
  max_per_booking INTEGER NOT NULL DEFAULT 10 CHECK (typeof(max_per_booking) = 'integer' AND max_per_booking BETWEEN 1 AND 10),
  sold         INTEGER NOT NULL DEFAULT 0,
  -- The last line of defence against overselling.
  CHECK (sold >= 0 AND sold <= capacity)
);

CREATE TABLE IF NOT EXISTS bookings (
  id            TEXT PRIMARY KEY,
  reference     TEXT NOT NULL UNIQUE,
  user_id       TEXT NOT NULL REFERENCES users (id),
  event_id      TEXT NOT NULL REFERENCES events (id),
  tier_id       TEXT NOT NULL REFERENCES ticket_tiers (id),
  quantity      INTEGER NOT NULL CHECK (typeof(quantity) = 'integer' AND quantity BETWEEN 1 AND 10),
  amount_cents  INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND amount_cents >= 0),
  status        TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'cancelled', 'refunded', 'checked_in')),
  charge_id     TEXT,
  created_at    TEXT NOT NULL,
  paid_at       TEXT,
  cancelled_at  TEXT,
  expires_at    TEXT,
  refund_cents  INTEGER CHECK (refund_cents IS NULL OR (typeof(refund_cents) = 'integer' AND refund_cents >= 0)),
  refunded_at   TEXT,
  cancel_reason TEXT,
  checked_in_at TEXT
);

-- Each paid seat becomes its own ticket. The random ticket ID, rather than the
-- booking reference or event ID, is the unique admission credential.
CREATE TABLE IF NOT EXISTS tickets (
  ticket_id        TEXT PRIMARY KEY,
  booking_reference TEXT NOT NULL REFERENCES bookings (reference) ON DELETE CASCADE,
  attendee_id      TEXT NOT NULL REFERENCES users (id),
  event_id         TEXT NOT NULL REFERENCES events (id),
  tier_id          TEXT NOT NULL REFERENCES ticket_tiers (id),
  status           TEXT NOT NULL CHECK (status IN ('valid', 'checked_in', 'cancelled', 'refunded')),
  issued_at        TEXT NOT NULL,
  checked_in_at    TEXT,
  CHECK ((status = 'checked_in') = (checked_in_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS tickets_attendee_id ON tickets (attendee_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS tickets_booking_reference ON tickets (booking_reference);
CREATE INDEX IF NOT EXISTS tickets_event_id ON tickets (event_id, status);

CREATE TRIGGER IF NOT EXISTS validate_ticket_booking
BEFORE INSERT ON tickets
WHEN NOT EXISTS (
  SELECT 1 FROM bookings b
  WHERE b.reference = NEW.booking_reference
    AND b.user_id = NEW.attendee_id
    AND b.event_id = NEW.event_id
    AND b.tier_id = NEW.tier_id
    AND b.status IN ('paid', 'checked_in')
    AND NEW.status = 'valid'
    AND NEW.checked_in_at IS NULL
    AND (SELECT count(*) FROM tickets t WHERE t.booking_reference = NEW.booking_reference)
        < b.quantity
)
BEGIN
  SELECT RAISE(ABORT, 'Ticket must match an unissued seat in a paid booking');
END;

CREATE TRIGGER IF NOT EXISTS prevent_ticket_identity_changes
BEFORE UPDATE OF ticket_id, booking_reference, attendee_id, event_id, tier_id, issued_at ON tickets
BEGIN
  SELECT RAISE(ABORT, 'Ticket identity and ownership are immutable');
END;

CREATE TABLE IF NOT EXISTS staff_event_assignments (
  staff_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  event_id    TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  assigned_by TEXT NOT NULL REFERENCES users (id),
  assigned_at TEXT NOT NULL,
  PRIMARY KEY (staff_id, event_id)
);

CREATE INDEX IF NOT EXISTS staff_event_assignments_event_id ON staff_event_assignments (event_id, staff_id);

-- A staff member may instead be scoped to selected ticket categories for an
-- event. If category assignments exist for that staff member, they take
-- precedence over an older event-wide assignment.
CREATE TABLE IF NOT EXISTS staff_tier_assignments (
  staff_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  tier_id     TEXT NOT NULL REFERENCES ticket_tiers (id) ON DELETE CASCADE,
  assigned_by TEXT NOT NULL REFERENCES users (id),
  assigned_at TEXT NOT NULL,
  PRIMARY KEY (staff_id, tier_id)
);

CREATE INDEX IF NOT EXISTS staff_tier_assignments_tier_id ON staff_tier_assignments (tier_id, staff_id);

CREATE TRIGGER IF NOT EXISTS validate_staff_tier_assignment
BEFORE INSERT ON staff_tier_assignments
WHEN (SELECT role FROM users WHERE id = NEW.staff_id) IS NOT 'staff'
BEGIN
  SELECT RAISE(ABORT, 'Only staff accounts can be assigned to ticket-category check-in');
END;

CREATE TRIGGER IF NOT EXISTS validate_staff_event_assignment
BEFORE INSERT ON staff_event_assignments
WHEN (SELECT role FROM users WHERE id = NEW.staff_id) IS NOT 'staff'
BEGIN
  SELECT RAISE(ABORT, 'Only staff accounts can be assigned to event check-in');
END;

CREATE TRIGGER IF NOT EXISTS sync_ticket_status_from_booking
AFTER UPDATE OF status ON bookings
WHEN NEW.status IN ('cancelled', 'refunded')
BEGIN
  UPDATE tickets SET status = NEW.status, checked_in_at = NULL
  WHERE booking_reference = NEW.reference AND status = 'valid';
END;

CREATE TABLE IF NOT EXISTS waitlist_entries (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users (id),
  tier_id           TEXT NOT NULL REFERENCES ticket_tiers (id) ON DELETE CASCADE,
  quantity          INTEGER NOT NULL CHECK (typeof(quantity) = 'integer' AND quantity BETWEEN 1 AND 10),
  status            TEXT NOT NULL CHECK (status IN ('waiting', 'offered', 'accepted', 'expired')),
  joined_at         TEXT NOT NULL,
  offer_expires_at  TEXT,
  booking_reference TEXT
);

CREATE INDEX IF NOT EXISTS ticket_tiers_event_id ON ticket_tiers (event_id);
CREATE INDEX IF NOT EXISTS bookings_tier_id ON bookings (tier_id);
CREATE INDEX IF NOT EXISTS bookings_user_id ON bookings (user_id);
CREATE INDEX IF NOT EXISTS waitlist_tier_order ON waitlist_entries (tier_id, joined_at, id);
CREATE INDEX IF NOT EXISTS waitlist_user_id ON waitlist_entries (user_id, joined_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS waitlist_one_active_per_user_tier
  ON waitlist_entries (tier_id, user_id) WHERE status IN ('waiting', 'offered');
