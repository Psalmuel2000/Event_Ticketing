import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createClock } from '../src/lib/clock.js';
import { signTicketToken, verifyTicketToken } from '../src/lib/ticketToken.js';
import { signToken } from '../src/lib/token.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { openDatabase } from '../src/db/connection.js';
import { createTicketingServer } from '../src/server.js';

const AUTH_SECRET = 'login-secret-used-by-build-twelve-checkin-tests';
const TICKET_SECRET = 'different-ticket-secret-for-build-twelve-checkin';
process.env.AUTH_TOKEN_SECRET = AUTH_SECRET;
process.env.TICKET_TOKEN_SECRET = TICKET_SECRET;

const USERS = {
  organizer: { id: 'organizer-1', role: 'organizer' },
  otherOrganizer: { id: 'organizer-2', role: 'organizer' },
  attendee: { id: 'attendee-1', role: 'attendee' },
  otherAttendee: { id: 'attendee-2', role: 'attendee' },
  staff: { id: 'staff-1', role: 'staff' },
  otherStaff: { id: 'staff-2', role: 'staff' },
};

let server;
let repository;
let db;
let clock;
let baseUrl;

function bearer(user) {
  return signToken({ sub: user.id, role: user.role });
}

async function startServer(rateLimits) {
  db = openDatabase(':memory:');
  repository = createSqliteRepository({ db });
  for (const user of Object.values(USERS)) {
    await repository.insertUser({ ...user, email: `${user.id}@example.test`, name: user.id, passwordHash: 'test-only-password-hash' });
  }
  clock = createClock('2026-12-01T12:00:00.000Z');
  server = createTicketingServer({ repository, clock, rateLimits });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}

async function stopServer() {
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  repository?.close();
  server = undefined;
  repository = undefined;
  db = undefined;
}

beforeEach(() => startServer());
afterEach(stopServer);

async function call(method, path, { user, body } = {}) {
  const headers = {};
  if (user) headers.authorization = `Bearer ${bearer(user)}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let payload;
  try { payload = await response.json(); } catch { payload = {}; }
  return { status: response.status, headers: response.headers, body: payload };
}

async function createBooking({ pay = false, quantity = 1, organizer = USERS.organizer } = {}) {
  const eventResult = await call('POST', '/api/events', {
    user: organizer,
    body: { title: 'Build 12 Test Event', city: 'Lagos', venue: 'Demo Hall', startsAt: '2027-01-15T18:00:00.000Z' },
  });
  assert.equal(eventResult.status, 201);
  const event = eventResult.body;
  const tierResult = await call('POST', `/api/events/${event.id}/tiers`, {
    user: organizer,
    body: { name: 'General', priceCents: 250000, capacity: 10 },
  });
  assert.equal(tierResult.status, 201);
  assert.equal((await call('POST', `/api/events/${event.id}/publish`, { user: organizer })).status, 200);
  assert.equal((await call('POST', `/api/events/${event.id}/staff`, {
    user: organizer,
    body: { userId: USERS.staff.id },
  })).status, 201);
  const bookingResult = await call('POST', '/api/bookings', {
    user: USERS.attendee,
    body: { tierId: tierResult.body.id, quantity },
  });
  assert.equal(bookingResult.status, 201);
  const booking = bookingResult.body;
  if (pay) {
    const payment = await call('POST', `/api/bookings/${booking.reference}/pay`, {
      user: USERS.attendee,
      body: { paymentToken: 'tok_success' },
    });
    assert.equal(payment.status, 200);
    assert.equal(payment.body.status, 'paid');
  }
  return { event, booking, tier: tierResult.body };
}

async function ticketCodeFor(reference, ticketId) {
  const result = await call('GET', `/api/bookings/${reference}/ticket-token?ticketId=${encodeURIComponent(ticketId)}`, { user: USERS.attendee });
  assert.equal(result.status, 200);
  return result.body.ticketCode;
}

async function paidTickets(reference) {
  return repository.listTicketsByBooking(reference);
}

async function checkIn(eventId, ticketCode, user = USERS.staff) {
  return call('POST', '/api/checkin', { user, body: { eventId, ticketCode } });
}

describe('Build 12 individual digital tickets and check-in', () => {
  it('gives each paid attendee ticket its own unique ticket ID', async () => {
    const { event, booking } = await createBooking({ pay: true });
    const tickets = await paidTickets(booking.reference);
    assert.equal(tickets.length, 1);
    assert.equal(new Set(tickets.map((ticket) => ticket.ticketId)).size, 1);
    for (const ticket of tickets) {
      assert.match(ticket.ticketId, /^[0-9a-f-]{36}$/i);
      assert.equal(ticket.attendeeId, USERS.attendee.id);
      assert.equal(ticket.eventId, event.id);
      assert.equal(ticket.bookingReference, booking.reference);
      assert.equal(ticket.tierId, booking.tierId);
      assert.equal(ticket.status, 'valid');
      assert.ok(ticket.issuedAt);
      assert.equal(ticket.checkedInAt, null);
    }
    const { tickets: attendeeTickets } = (await call('GET', '/api/tickets', { user: USERS.attendee })).body;
    assert.equal(attendeeTickets.filter((ticket) => ticket.bookingReference === booking.reference).length, 1);
  });

  it('creates three different ticket IDs for three tickets in one booking', async () => {
    const { booking } = await createBooking({ pay: true, quantity: 3 });
    const tickets = await paidTickets(booking.reference);
    assert.equal(tickets.length, 3);
    assert.equal(new Set(tickets.map((ticket) => ticket.ticketId)).size, 3);
  });

  it('does not expose another attendee’s tickets or ticket tokens', async () => {
    const { booking } = await createBooking({ pay: true });
    const [ticket] = await paidTickets(booking.reference);
    const otherTickets = await call('GET', '/api/tickets', { user: USERS.otherAttendee });
    const otherToken = await call('GET', `/api/bookings/${booking.reference}/ticket-token?ticketId=${ticket.ticketId}`, { user: USERS.otherAttendee });
    assert.deepEqual(otherTickets.body.tickets, []);
    assert.equal(otherToken.status, 404);
    assert.equal(otherToken.body.error.code, 'NOT_FOUND');
  });

  it('does not issue tickets or QR codes for an unpaid booking', async () => {
    const { booking } = await createBooking();
    const listed = await call('GET', '/api/tickets', { user: USERS.attendee });
    const token = await call('GET', `/api/bookings/${booking.reference}/ticket-token`, { user: USERS.attendee });
    assert.deepEqual(listed.body.tickets, []);
    assert.equal((await paidTickets(booking.reference)).length, 0);
    assert.equal(token.status, 409);
    assert.equal(token.body.error.code, 'INVALID_STATE');
  });

  it('issues a different signed QR token bound to each of three tickets', async () => {
    const { event, booking } = await createBooking({ pay: true, quantity: 3 });
    const tickets = await paidTickets(booking.reference);
    const codes = await Promise.all(tickets.map((ticket) => ticketCodeFor(booking.reference, ticket.ticketId)));
    assert.equal(new Set(codes).size, 3);
    for (let index = 0; index < tickets.length; index += 1) {
      const claims = verifyTicketToken(codes[index], { now: Math.floor(clock.now().getTime() / 1000) });
      assert.deepEqual(claims, {
        ticketId: tickets[index].ticketId,
        reference: booking.reference,
        eventId: event.id,
        iat: Math.floor(Date.parse(tickets[index].issuedAt) / 1000),
      });
      assert.equal(tickets[index].attendeeId, USERS.attendee.id);
    }
  });

  it('accepts a valid paid individual ticket and returns admission details', async () => {
    const { event, booking, tier } = await createBooking({ pay: true });
    const [ticket] = await paidTickets(booking.reference);
    const result = await checkIn(event.id, await ticketCodeFor(booking.reference, ticket.ticketId));
    assert.equal(result.status, 200);
    assert.equal(result.body.status, 'admitted');
    assert.equal(result.body.ticketId, ticket.ticketId);
    assert.equal(result.body.bookingReference, booking.reference);
    assert.equal(result.body.eventId, event.id);
    assert.equal(result.body.attendeeName, USERS.attendee.id);
    assert.equal(result.body.eventTitle, 'Build 12 Test Event');
    assert.equal(result.body.tierName, tier.name);
    assert.equal(result.body.checkedInAt, clock.now().toISOString());
  });

  it('accepts the printed Ticket ID and rejects a second check-in of that ID', async () => {
    const { event, booking } = await createBooking({ pay: true });
    const [ticket] = await paidTickets(booking.reference);

    const first = await checkIn(event.id, ticket.ticketId);
    const duplicate = await checkIn(event.id, ticket.ticketId);

    assert.equal(first.status, 200);
    assert.equal(first.body.ticketId, ticket.ticketId);
    assert.equal(first.body.status, 'admitted');
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error.code, 'DUPLICATE');
    assert.equal(duplicate.body.error.firstUsedAt, first.body.checkedInAt);
  });

  it('rejects a Ticket ID that does not match a stored ticket', async () => {
    const { event } = await createBooking({ pay: true });
    const result = await checkIn(event.id, '00000000-0000-4000-8000-000000000000');
    assert.equal(result.status, 400);
    assert.equal(result.body.error.code, 'INVALID');
  });

  it('lets organizers assign staff to ticket categories and limits check-in to those categories', async () => {
    const { event, booking, tier } = await createBooking({ pay: true });
    const vipResult = await call('POST', `/api/events/${event.id}/tiers`, {
      user: USERS.organizer,
      body: { name: 'VIP', priceCents: 500000, capacity: 5 },
    });
    assert.equal(vipResult.status, 201);
    const assignment = await call('POST', `/api/events/${event.id}/tiers/${tier.id}/staff`, {
      user: USERS.organizer,
      body: { userId: USERS.otherStaff.id },
    });
    assert.equal(assignment.status, 201);
    assert.equal(assignment.body.tierId, tier.id);
    assert.equal((await call('POST', `/api/events/${event.id}/tiers/${tier.id}/staff`, {
      user: USERS.attendee,
      body: { userId: USERS.otherStaff.id },
    })).status, 403);

    const listedStaff = await call('GET', `/api/events/${event.id}/staff`, { user: USERS.organizer });
    const scopedStaff = listedStaff.body.staff.find((person) => person.id === USERS.otherStaff.id);
    assert.deepEqual(scopedStaff.assignedTierIds, [tier.id]);
    const staffEvents = await call('GET', '/api/checkin/events', { user: USERS.otherStaff });
    assert.deepEqual(staffEvents.body.events[0].tiers.map((item) => item.id), [tier.id]);

    const allowed = await call('POST', '/api/checkin', {
      user: USERS.otherStaff,
      body: { eventId: event.id, ticketCode: (await paidTickets(booking.reference))[0].ticketId },
    });
    assert.equal(allowed.status, 200);

    const vipBooking = await call('POST', '/api/bookings', {
      user: USERS.attendee,
      body: { tierId: vipResult.body.id, quantity: 1 },
    });
    assert.equal(vipBooking.status, 201);
    const vipPayment = await call('POST', `/api/bookings/${vipBooking.body.reference}/pay`, {
      user: USERS.attendee,
      body: { paymentToken: 'tok_success' },
    });
    assert.equal(vipPayment.status, 200);
    const [vipTicket] = await paidTickets(vipBooking.body.reference);
    const denied = await call('POST', '/api/checkin', {
      user: USERS.otherStaff,
      body: { eventId: event.id, ticketCode: vipTicket.ticketId },
    });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error.code, 'FORBIDDEN');
  });

  it('rejects an Event ID pasted as a ticket code', async () => {
    const { event, booking } = await createBooking({ pay: true });
    assert.equal((await checkIn(event.id, event.id)).body.error.code, 'INVALID');
  });

  it('rejects a plain booking reference as a ticket token', async () => {
    const { event, booking } = await createBooking({ pay: true });
    assert.equal((await checkIn(event.id, booking.reference)).body.error.code, 'INVALID');
  });

  it('rejects a forged or edited QR token', async () => {
    const { event, booking } = await createBooking({ pay: true });
    const [ticket] = await paidTickets(booking.reference);
    const code = await ticketCodeFor(booking.reference, ticket.ticketId);
    const last = code.at(-1);
    const edited = `${code.slice(0, -1)}${last === 'A' ? 'B' : 'A'}`;
    const result = await checkIn(event.id, edited);
    assert.equal(result.status, 400);
    assert.equal(result.body.error.code, 'INVALID');
  });

  it('returns EVENT MISMATCH when a valid ticket is checked against another event', async () => {
    const first = await createBooking({ pay: true });
    const second = await createBooking({ pay: true });
    const [ticket] = await paidTickets(first.booking.reference);
    const result = await checkIn(second.event.id, await ticketCodeFor(first.booking.reference, ticket.ticketId));
    assert.equal(result.status, 409);
    assert.equal(result.body.error.code, 'EVENT_MISMATCH');
  });

  it('rejects a cancelled ticket', async () => {
    const { event, booking } = await createBooking({ pay: true });
    const [ticket] = await paidTickets(booking.reference);
    const code = signTicketToken({ ticketId: ticket.ticketId, reference: booking.reference, eventId: event.id }, {
      now: Math.floor(Date.parse(ticket.issuedAt) / 1000),
    });
    db.prepare("UPDATE tickets SET status = 'cancelled' WHERE ticket_id = ?").run(ticket.ticketId);
    const result = await checkIn(event.id, code);
    assert.equal(result.status, 409);
    assert.equal(result.body.error.code, 'ADMISSION_REJECTED');
    const manualIdResult = await checkIn(event.id, ticket.ticketId);
    assert.equal(manualIdResult.status, 409);
    assert.equal(manualIdResult.body.error.code, 'ADMISSION_REJECTED');
  });

  it('rejects a refunded ticket and does not return a QR for it', async () => {
    const { event, booking } = await createBooking({ pay: true });
    const [ticket] = await paidTickets(booking.reference);
    const oldCode = signTicketToken({ ticketId: ticket.ticketId, reference: booking.reference, eventId: event.id }, {
      now: Math.floor(Date.parse(ticket.issuedAt) / 1000),
    });
    const refund = await call('POST', `/api/bookings/${booking.reference}/cancel`, { user: USERS.attendee });
    assert.equal(refund.status, 200);
    assert.equal((await repository.findTicket(ticket.ticketId)).status, 'refunded');
    const listed = await call('GET', '/api/tickets', { user: USERS.attendee });
    const refundedTicket = listed.body.tickets.find((item) => item.ticketId === ticket.ticketId);
    assert.equal(refundedTicket.status, 'refunded');
    assert.equal('ticketCode' in refundedTicket, false);
    const result = await checkIn(event.id, oldCode);
    assert.equal(result.status, 409);
    assert.equal(result.body.error.code, 'ADMISSION_REJECTED');
  });

  it('rejects a duplicate scan and reports the original check-in time', async () => {
    const { event, booking } = await createBooking({ pay: true });
    const [ticket] = await paidTickets(booking.reference);
    const code = await ticketCodeFor(booking.reference, ticket.ticketId);
    const first = await checkIn(event.id, code);
    const duplicate = await checkIn(event.id, code);
    assert.equal(first.status, 200);
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error.code, 'DUPLICATE');
    assert.equal(duplicate.body.error.firstUsedAt, first.body.checkedInAt);
  });

  it('admits exactly one simultaneous scan of the same ticket', async () => {
    const { event, booking } = await createBooking({ pay: true });
    const [ticket] = await paidTickets(booking.reference);
    const code = await ticketCodeFor(booking.reference, ticket.ticketId);
    const results = await Promise.all([checkIn(event.id, code), checkIn(event.id, code)]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
    assert.equal(results.find((result) => result.status === 409).body.error.code, 'DUPLICATE');
    const stored = await repository.findTicket(ticket.ticketId);
    assert.equal(stored.status, 'checked_in');
    assert.equal(stored.checkedInAt, clock.now().toISOString());
  });

  it('denies an attendee attempting staff check-in', async () => {
    const { event, booking } = await createBooking({ pay: true });
    const [ticket] = await paidTickets(booking.reference);
    const code = await ticketCodeFor(booking.reference, ticket.ticketId);
    const attendee = await checkIn(event.id, code, USERS.attendee);
    assert.equal(attendee.status, 403);
    assert.equal(attendee.body.error.code, 'FORBIDDEN');
  });

  it('allows an organizer to check in a paid ticket for their own event', async () => {
    const { event, booking } = await createBooking({ pay: true });
    const [ticket] = await paidTickets(booking.reference);
    const code = await ticketCodeFor(booking.reference, ticket.ticketId);
    const result = await checkIn(event.id, code, USERS.organizer);
    assert.equal(result.status, 200);
    assert.equal(result.body.status, 'admitted');
    assert.equal(result.body.ticketId, ticket.ticketId);
  });

  it('does not let an organizer check in tickets for another organizer event', async () => {
    const { event, booking } = await createBooking({ pay: true, organizer: USERS.otherOrganizer });
    const [ticket] = await paidTickets(booking.reference);
    const code = await ticketCodeFor(booking.reference, ticket.ticketId);
    const denied = await checkIn(event.id, code, USERS.organizer);
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error.code, 'FORBIDDEN');
  });

  it('denies a staff member without an assignment for the selected event', async () => {
    const { event, booking } = await createBooking({ pay: true });
    const [ticket] = await paidTickets(booking.reference);
    const code = await ticketCodeFor(booking.reference, ticket.ticketId);
    const unassigned = await checkIn(event.id, code, USERS.otherStaff);
    assert.equal(unassigned.status, 403);
    assert.equal(unassigned.body.error.code, 'FORBIDDEN');
  });

  it('requires authentication for staff check-in', async () => {
    const { event } = await createBooking({ pay: true });
    const unauthenticated = await call('POST', '/api/checkin', { body: { eventId: event.id, ticketCode: 'signed-code' } });
    assert.equal(unauthenticated.status, 401);
  });

  it('shows only assigned events in the staff selector', async () => {
    const { event } = await createBooking();
    const assigned = await call('GET', '/api/checkin/events', { user: USERS.staff });
    const unassigned = await call('GET', '/api/checkin/events', { user: USERS.otherStaff });
    assert.deepEqual(assigned.body.events.map((item) => item.id), [event.id]);
    assert.deepEqual(unassigned.body.events, []);
    const organizerEvents = await call('GET', '/api/checkin/events', { user: USERS.organizer });
    assert.deepEqual(organizerEvents.body.events.map((item) => item.id), [event.id]);
    const attendeeEvents = await call('GET', '/api/checkin/events', { user: USERS.attendee });
    assert.equal(attendeeEvents.status, 403);
  });

  it('limits login and check-in attempts per IP and sends Retry-After', async () => {
    await stopServer();
    await startServer({ login: { limit: 1, windowMs: 60_000 }, checkin: { limit: 1, windowMs: 60_000 } });
    const { event } = await createBooking();
    const firstLogin = await call('POST', '/api/auth/login', {
      body: { email: 'unknown@example.com', password: 'incorrect-password' },
    });
    const limitedLogin = await call('POST', '/api/auth/login', {
      body: { email: 'unknown@example.com', password: 'incorrect-password' },
    });
    assert.equal(firstLogin.status, 401);
    assert.equal(limitedLogin.status, 429);
    assert.equal(limitedLogin.headers.get('retry-after'), '60');

    const firstCheckin = await call('POST', '/api/checkin', {
      user: USERS.staff,
      body: { eventId: event.id, ticketCode: 'made-up' },
    });
    const limitedCheckin = await call('POST', '/api/checkin', {
      user: USERS.staff,
      body: { eventId: event.id, ticketCode: 'made-up' },
    });
    assert.equal(firstCheckin.body.error.code, 'INVALID');
    assert.equal(limitedCheckin.status, 429);
    assert.equal(limitedCheckin.headers.get('retry-after'), '60');
  });
});
