CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT,
  email TEXT UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('organizer', 'attendee', 'staff')),
  password_hash TEXT,
  phone TEXT,
  created_at TEXT NOT NULL DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  created_order BIGSERIAL UNIQUE
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  organizer_id TEXT NOT NULL REFERENCES users (id),
  title TEXT NOT NULL CHECK (length(btrim(title)) > 0),
  city TEXT NOT NULL CHECK (length(btrim(city)) > 0),
  venue TEXT NOT NULL DEFAULT '',
  starts_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Community',
  banner_url TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  created_order BIGSERIAL UNIQUE
);

CREATE TABLE IF NOT EXISTS ticket_tiers (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(btrim(name)) > 0),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  capacity INTEGER NOT NULL CHECK (capacity >= 1),
  max_per_booking INTEGER NOT NULL DEFAULT 10 CHECK (max_per_booking BETWEEN 1 AND 10),
  sold INTEGER NOT NULL DEFAULT 0 CHECK (sold >= 0 AND sold <= capacity),
  created_order BIGSERIAL UNIQUE
);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users (id),
  event_id TEXT NOT NULL REFERENCES events (id),
  tier_id TEXT NOT NULL REFERENCES ticket_tiers (id),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 10),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'cancelled', 'refunded', 'checked_in')),
  charge_id TEXT,
  created_at TEXT NOT NULL,
  paid_at TEXT,
  cancelled_at TEXT,
  expires_at TEXT,
  refund_cents INTEGER CHECK (refund_cents IS NULL OR refund_cents >= 0),
  refunded_at TEXT,
  cancel_reason TEXT,
  checked_in_at TEXT,
  created_order BIGSERIAL UNIQUE
);

CREATE TABLE IF NOT EXISTS tickets (
  ticket_id TEXT PRIMARY KEY,
  booking_reference TEXT NOT NULL REFERENCES bookings (reference) ON DELETE CASCADE,
  attendee_id TEXT NOT NULL REFERENCES users (id),
  event_id TEXT NOT NULL REFERENCES events (id),
  tier_id TEXT NOT NULL REFERENCES ticket_tiers (id),
  status TEXT NOT NULL CHECK (status IN ('valid', 'checked_in', 'cancelled', 'refunded')),
  issued_at TEXT NOT NULL,
  checked_in_at TEXT,
  CHECK ((status = 'checked_in') = (checked_in_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS staff_event_assignments (
  staff_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  assigned_by TEXT NOT NULL REFERENCES users (id),
  assigned_at TEXT NOT NULL,
  PRIMARY KEY (staff_id, event_id)
);

CREATE TABLE IF NOT EXISTS staff_tier_assignments (
  staff_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  tier_id TEXT NOT NULL REFERENCES ticket_tiers (id) ON DELETE CASCADE,
  assigned_by TEXT NOT NULL REFERENCES users (id),
  assigned_at TEXT NOT NULL,
  PRIMARY KEY (staff_id, tier_id)
);

CREATE TABLE IF NOT EXISTS waitlist_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id),
  tier_id TEXT NOT NULL REFERENCES ticket_tiers (id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 10),
  status TEXT NOT NULL CHECK (status IN ('waiting', 'offered', 'accepted', 'expired')),
  joined_at TEXT NOT NULL,
  offer_expires_at TEXT,
  booking_reference TEXT,
  created_order BIGSERIAL UNIQUE
);

CREATE INDEX IF NOT EXISTS tickets_attendee_id ON tickets (attendee_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS tickets_booking_reference ON tickets (booking_reference);
CREATE INDEX IF NOT EXISTS tickets_event_id ON tickets (event_id, status);
CREATE INDEX IF NOT EXISTS staff_event_assignments_event_id ON staff_event_assignments (event_id, staff_id);
CREATE INDEX IF NOT EXISTS staff_tier_assignments_tier_id ON staff_tier_assignments (tier_id, staff_id);
CREATE INDEX IF NOT EXISTS ticket_tiers_event_id ON ticket_tiers (event_id);
CREATE INDEX IF NOT EXISTS bookings_tier_id ON bookings (tier_id);
CREATE INDEX IF NOT EXISTS bookings_user_id ON bookings (user_id);
CREATE INDEX IF NOT EXISTS waitlist_tier_order ON waitlist_entries (tier_id, joined_at, created_order);
CREATE INDEX IF NOT EXISTS waitlist_user_id ON waitlist_entries (user_id, joined_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS waitlist_one_active_per_user_tier
  ON waitlist_entries (tier_id, user_id) WHERE status IN ('waiting', 'offered');

CREATE OR REPLACE FUNCTION validate_ticket_booking_row()
RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (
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
  ) THEN
    RAISE EXCEPTION 'Ticket must match an unissued seat in a paid booking';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION prevent_ticket_identity_changes()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.ticket_id IS DISTINCT FROM OLD.ticket_id
    OR NEW.booking_reference IS DISTINCT FROM OLD.booking_reference
    OR NEW.attendee_id IS DISTINCT FROM OLD.attendee_id
    OR NEW.event_id IS DISTINCT FROM OLD.event_id
    OR NEW.tier_id IS DISTINCT FROM OLD.tier_id
    OR NEW.issued_at IS DISTINCT FROM OLD.issued_at THEN
    RAISE EXCEPTION 'Ticket identity and ownership are immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION validate_staff_assignment_role()
RETURNS TRIGGER AS $$
BEGIN
  IF (SELECT role FROM users WHERE id = NEW.staff_id) IS DISTINCT FROM 'staff' THEN
    RAISE EXCEPTION 'Only staff accounts can be assigned to check-in';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sync_ticket_status_from_booking()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.status IN ('cancelled', 'refunded') THEN
    UPDATE tickets SET status = NEW.status, checked_in_at = NULL
    WHERE booking_reference = NEW.reference AND status = 'valid';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS validate_ticket_booking ON tickets;
CREATE TRIGGER validate_ticket_booking
BEFORE INSERT ON tickets
FOR EACH ROW EXECUTE FUNCTION validate_ticket_booking_row();

DROP TRIGGER IF EXISTS prevent_ticket_identity_changes ON tickets;
CREATE TRIGGER prevent_ticket_identity_changes
BEFORE UPDATE ON tickets
FOR EACH ROW EXECUTE FUNCTION prevent_ticket_identity_changes();

DROP TRIGGER IF EXISTS validate_staff_event_assignment ON staff_event_assignments;
CREATE TRIGGER validate_staff_event_assignment
BEFORE INSERT ON staff_event_assignments
FOR EACH ROW EXECUTE FUNCTION validate_staff_assignment_role();

DROP TRIGGER IF EXISTS validate_staff_tier_assignment ON staff_tier_assignments;
CREATE TRIGGER validate_staff_tier_assignment
BEFORE INSERT ON staff_tier_assignments
FOR EACH ROW EXECUTE FUNCTION validate_staff_assignment_role();

DROP TRIGGER IF EXISTS sync_ticket_status_from_booking ON bookings;
CREATE TRIGGER sync_ticket_status_from_booking
AFTER UPDATE OF status ON bookings
FOR EACH ROW EXECUTE FUNCTION sync_ticket_status_from_booking();
