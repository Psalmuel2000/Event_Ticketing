import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createClock } from '../src/lib/clock.js';
import { signTicketToken, verifyTicketToken } from '../src/lib/ticketToken.js';
import { signToken } from '../src/lib/token.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createTicketingServer } from '../src/server.js';

const AUTH_SECRET = 'login-secret-used-by-build-nine-checkin-tests';
const TICKET_SECRET = 'different-ticket-secret-for-build-nine-checkin';
process.env.AUTH_TOKEN_SECRET = AUTH_SECRET;
process.env.TICKET_TOKEN_SECRET = TICKET_SECRET;

const USERS = {
  organizer: { id: 'organizer-1', role: 'organizer' },
  attendee: { id: 'attendee-1', role: 'attendee' },
  staff: { id: 'staff-1', role: 'staff' },
};

let server;
let repository;
let clock;
let baseUrl;

function bearer(user) {
  return signToken({ sub: user.id, role: user.role });
}

async function startServer(rateLimits) {
  repository = createSqliteRepository();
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

async function createBooking({ pay = false } = {}) {
  const eventResult = await call('POST', '/api/events', {
    user: USERS.organizer,
    body: { title: 'Build 9 Test Event', city: 'Lagos', startsAt: '2027-01-15T18:00:00.000Z' },
  });
  assert.equal(eventResult.status, 201);
  const event = eventResult.body;
  const tierResult = await call('POST', `/api/events/${event.id}/tiers`, {
    user: USERS.organizer,
    body: { name: 'General', priceCents: 250000, capacity: 3 },
  });
  assert.equal(tierResult.status, 201);
  assert.equal((await call('POST', `/api/events/${event.id}/publish`, { user: USERS.organizer })).status, 200);
  const bookingResult = await call('POST', '/api/bookings', {
    user: USERS.attendee,
    body: { tierId: tierResult.body.id, quantity: 1 },
  });
  assert.equal(bookingResult.status, 201);
  const booking = bookingResult.body;
  if (pay) {
    const payment = await call('POST', `/api/bookings/${booking.reference}/pay`, {
      user: USERS.attendee,
      body: { paymentToken: 'tok_success' },
    });
    assert.equal(payment.body.status, 'paid');
  }
  return { event, booking };
}

async function ticketCodeFor(reference) {
  const result = await call('GET', `/api/bookings/${reference}/ticket-token`, { user: USERS.attendee });
  assert.equal(result.status, 200);
  return result.body.ticketCode;
}

describe('Build 9 staff check-in', () => {
  it('returns a signed paid-ticket code with no personal data', async () => {
    const { booking } = await createBooking({ pay: true });
    const ticketCode = await ticketCodeFor(booking.reference);
    const claims = verifyTicketToken(ticketCode, { now: Math.floor(clock.now().getTime() / 1000) });
    assert.equal(claims.reference, booking.reference);
    assert.equal(claims.iat, Math.floor(clock.now().getTime() / 1000));
    assert.deepEqual(Object.keys(claims).sort(), ['iat', 'reference']);
  });

  it('rejects a forged or edited code', async () => {
    const { event, booking } = await createBooking({ pay: true });
    const code = await ticketCodeFor(booking.reference);
    const last = code.at(-1);
    const edited = `${code.slice(0, -1)}${last === 'A' ? 'B' : 'A'}`;
    const result = await call('POST', '/api/checkin', {
      user: USERS.staff,
      body: { eventId: event.id, ticketCode: edited },
    });
    assert.equal(result.status, 400);
    assert.equal(result.body.error.code, 'INVALID');
  });

  it('admits a paid ticket once and reports when the duplicate was first used', async () => {
    const { event, booking } = await createBooking({ pay: true });
    const ticketCode = await ticketCodeFor(booking.reference);
    const first = await call('POST', '/api/checkin', {
      user: USERS.staff,
      body: { eventId: event.id, ticketCode },
    });
    assert.equal(first.status, 200);
    assert.equal(first.body.status, 'admitted');
    assert.equal(first.body.bookingReference, booking.reference);
    assert.equal(first.body.checkedInAt, clock.now().toISOString());

    const duplicate = await call('POST', '/api/checkin', {
      user: USERS.staff,
      body: { eventId: event.id, ticketCode },
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error.code, 'DUPLICATE');
    assert.equal(duplicate.body.error.firstUsedAt, first.body.checkedInAt);
  });

  it('rejects cancelled and refunded booking codes', async () => {
    const cancelled = await createBooking();
    await call('POST', `/api/bookings/${cancelled.booking.reference}/cancel`, { user: USERS.attendee });
    const cancelledResult = await call('POST', '/api/checkin', {
      user: USERS.staff,
      body: {
        eventId: cancelled.event.id,
        ticketCode: signTicketToken(cancelled.booking.reference),
      },
    });
    assert.equal(cancelledResult.body.error.code, 'INVALID');

    const refunded = await createBooking({ pay: true });
    await call('POST', `/api/bookings/${refunded.booking.reference}/cancel`, { user: USERS.attendee });
    const refundedResult = await call('POST', '/api/checkin', {
      user: USERS.staff,
      body: {
        eventId: refunded.event.id,
        ticketCode: signTicketToken(refunded.booking.reference),
      },
    });
    assert.equal(refundedResult.body.error.code, 'INVALID');
  });

  it('rejects a valid code when the caller is not staff', async () => {
    const { event, booking } = await createBooking({ pay: true });
    const result = await call('POST', '/api/checkin', {
      user: USERS.attendee,
      body: { eventId: event.id, ticketCode: await ticketCodeFor(booking.reference) },
    });
    assert.equal(result.status, 403);
    assert.equal(result.body.error.code, 'FORBIDDEN');
  });

  it('uses one atomic update so simultaneous staff scans admit exactly one', async () => {
    const { event, booking } = await createBooking({ pay: true });
    const ticketCode = await ticketCodeFor(booking.reference);
    const results = await Promise.all([
      call('POST', '/api/checkin', { user: USERS.staff, body: { eventId: event.id, ticketCode } }),
      call('POST', '/api/checkin', { user: USERS.staff, body: { eventId: event.id, ticketCode } }),
    ]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
    assert.equal(results.find((result) => result.status === 409).body.error.code, 'DUPLICATE');
    const saved = await repository.findBookingByReference(booking.reference);
    assert.equal(saved.status, 'checked_in');
    assert.equal(saved.checkedInAt, clock.now().toISOString());
  });

  it('limits login and check-in attempts per IP and sends Retry-After', async () => {
    await stopServer();
    await startServer({
      login: { limit: 1, windowMs: 60_000 },
      checkin: { limit: 1, windowMs: 60_000 },
    });

    const firstLogin = await call('POST', '/api/auth/login', {
      body: { email: 'unknown@example.com', password: 'incorrect-password' },
    });
    assert.equal(firstLogin.status, 401);
    const limitedLogin = await call('POST', '/api/auth/login', {
      body: { email: 'unknown@example.com', password: 'incorrect-password' },
    });
    assert.equal(limitedLogin.status, 429);
    assert.equal(limitedLogin.headers.get('retry-after'), '60');

    const firstCheckin = await call('POST', '/api/checkin', {
      user: USERS.staff,
      body: { eventId: 'event-1', ticketCode: 'made-up' },
    });
    assert.equal(firstCheckin.body.error.code, 'INVALID');
    const limitedCheckin = await call('POST', '/api/checkin', {
      user: USERS.staff,
      body: { eventId: 'event-1', ticketCode: 'made-up' },
    });
    assert.equal(limitedCheckin.status, 429);
    assert.equal(limitedCheckin.headers.get('retry-after'), '60');
  });
});
