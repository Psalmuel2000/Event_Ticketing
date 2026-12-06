import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTicketingServer } from '../src/server.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { signToken } from '../src/lib/token.js';

process.env.AUTH_TOKEN_SECRET = 'test-secret-for-group45-event-ticketing-build-seven';

describe('authentication and authorization', () => {
  let server;
  let baseUrl;
  let repository;

  beforeEach(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    repository = createMemoryRepository();
    server = createTicketingServer({ repository });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  async function request(method, path, { token, cookie, body } = {}) {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = text; }
    return { status: response.status, body: parsed, headers: response.headers };
  }

  async function signup(email, role = 'attendee', password = 'correct horse battery') {
    return request('POST', '/api/auth/signup', { body: { email, password, role } });
  }

  async function createPublishedEvent(organizerToken) {
    const eventResponse = await request('POST', '/api/events', {
      token: organizerToken,
      body: { title: 'Build 7 Demo', city: 'Lagos', venue: 'Demo Hall', startsAt: '2027-02-01T17:00:00Z' },
    });
    assert.equal(eventResponse.status, 201);
    const event = eventResponse.body;
    const tierResponse = await request('POST', `/api/events/${event.id}/tiers`, {
      token: organizerToken,
      body: { name: 'General', priceCents: 250000, capacity: 5 },
    });
    assert.equal(tierResponse.status, 201);
    const publishResponse = await request('POST', `/api/events/${event.id}/publish`, { token: organizerToken });
    assert.equal(publishResponse.status, 200);
    return { event, tier: tierResponse.body };
  }

  it('signs up, hashes the password, returns a token and never returns password data', async () => {
    const result = await signup(' Organizer@Example.com ', 'organizer');
    assert.equal(result.status, 201);
    assert.deepEqual(result.body.user, {
      id: result.body.user.id,
      email: 'organizer@example.com',
      role: 'organizer',
    });
    assert.equal(typeof result.body.token, 'string');
    assert.match(result.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
    assert.equal('password' in result.body, false);
    assert.equal('passwordHash' in result.body, false);

    const stored = await repository.findUserByEmail('organizer@example.com');
    assert.match(stored.passwordHash, /^scrypt\$/);
    assert.notEqual(stored.passwordHash, 'correct horse battery');
    assert.equal('password' in stored, false);

    await signup('second-organizer@example.com', 'organizer');
    const secondStored = await repository.findUserByEmail('second-organizer@example.com');
    assert.notEqual(secondStored.passwordHash, stored.passwordHash, 'identical passwords must get separate random salts');

    const me = await request('GET', '/api/auth/me', { token: result.body.token });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.email, 'organizer@example.com');
    assert.equal('passwordHash' in me.body.user, false);
  });

  it('validates password length and rejects a repeated normalized email with EMAIL_TAKEN', async () => {
    assert.equal((await signup('short@example.com', 'attendee', 'short')).body.error.code, 'VALIDATION');
    assert.equal((await signup('same@example.com')).status, 201);
    const duplicate = await signup(' SAME@example.com ');
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error.code, 'EMAIL_TAKEN');
  });

  it('stores signup roles and profile details, and rejects unsupported roles', async () => {
    const result = await request('POST', '/api/auth/signup', {
      body: {
        name: 'Ada Okafor',
        phone: '+234 800 000 0000',
        email: 'ada-profile@example.com',
        password: 'correct horse battery',
        role: 'attendee',
      },
    });
    assert.equal(result.status, 201);
    assert.equal(result.body.user.name, 'Ada Okafor');
    assert.equal(result.body.user.phone, '+234 800 000 0000');
    const me = await request('GET', '/api/auth/me', { token: result.body.token });
    assert.equal(me.body.user.name, 'Ada Okafor');
    assert.equal(me.body.user.phone, '+234 800 000 0000');

    for (const role of ['organizer', 'staff']) {
      const attemptedSignup = await request('POST', '/api/auth/signup', {
        body: { email: `public-${role}@example.com`, password: 'correct horse battery', role },
      });
      assert.equal(attemptedSignup.status, 201);
      assert.equal(attemptedSignup.body.user.role, role, `signup must retain the selected ${role} role`);
      const tokenUser = await request('GET', '/api/auth/me', { token: attemptedSignup.body.token });
      assert.equal(tokenUser.body.user.role, role);
    }

    const unsupportedRole = await request('POST', '/api/auth/signup', {
      body: { email: 'public-invalid@example.com', password: 'correct horse battery', role: 'admin' },
    });
    assert.equal(unsupportedRole.status, 400);
    assert.equal(unsupportedRole.body.error.code, 'VALIDATION');
  });

  it('replaces the phone field with a required signup role selector', async () => {
    const response = await request('GET', '/signup.html');
    assert.equal(response.status, 200);
    assert.match(response.body, /<select id="signup-role" name="role" required>/);
    assert.match(response.body, /<option value="attendee">Attendee<\/option>/);
    assert.match(response.body, /<option value="organizer">Organizer<\/option>/);
    assert.match(response.body, /<option value="staff">Staff<\/option>/);
    assert.doesNotMatch(response.body, /id="signup-phone"|name="phone"/);
  });

  it('logs in with the correct password', async () => {
    await signup('login@example.com');
    const result = await request('POST', '/api/auth/login', {
      body: { email: 'login@example.com', password: 'correct horse battery' },
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.user.email, 'login@example.com');
    assert.equal(typeof result.body.token, 'string');
    assert.equal('password' in result.body, false);
    assert.match(result.headers.get('set-cookie'), /group47_session=/);
  });

  it('clears the browser session cookie on logout', async () => {
    const attendee = (await signup('logout@example.com')).body;
    const result = await request('POST', '/api/auth/logout', { cookie: `group47_session=${attendee.token}` });
    assert.equal(result.status, 200);
    assert.match(result.headers.get('set-cookie'), /Max-Age=0/);
  });

  it('uses the same INVALID_CREDENTIALS code and message for unknown email and wrong password', async () => {
    await signup('known@example.com');
    const wrongPassword = await request('POST', '/api/auth/login', {
      body: { email: 'known@example.com', password: 'wrong password' },
    });
    const unknownEmail = await request('POST', '/api/auth/login', {
      body: { email: 'unknown@example.com', password: 'wrong password' },
    });
    const shortWrongPassword = await request('POST', '/api/auth/login', {
      body: { email: 'known@example.com', password: 'short' },
    });
    assert.equal(wrongPassword.status, 401);
    assert.equal(unknownEmail.status, 401);
    assert.equal(shortWrongPassword.status, 401);
    assert.deepEqual(wrongPassword.body, unknownEmail.body);
    assert.deepEqual(wrongPassword.body, shortWrongPassword.body);
    assert.equal(wrongPassword.body.error.code, 'INVALID_CREDENTIALS');
  });

  it('rejects edited tokens and tokens whose header uses another algorithm', async () => {
    const valid = (await signup('token@example.com')).body.token;
    const last = valid.at(-1);
    const edited = `${valid.slice(0, -1)}${last === 'A' ? 'B' : 'A'}`;
    const badAlgorithm = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${valid.split('.')[1]}.`;
    for (const token of [edited, badAlgorithm]) {
      const result = await request('GET', '/api/auth/me', { token });
      assert.equal(result.status, 401);
      assert.equal(result.body.error.code, 'UNAUTHENTICATED');
    }
  });

  it('rejects expired tokens', async () => {
    const oldNow = Math.floor(Date.now() / 1000) - 120;
    const expired = signToken({ sub: 'attendee-1', role: 'attendee' }, { now: oldNow, expiresInSeconds: 60 });
    const result = await request('GET', '/api/auth/me', { token: expired });
    assert.equal(result.status, 401);
    assert.equal(result.body.error.code, 'UNAUTHENTICATED');
  });

  it('checks roles on the server and restricts organizers to their own events', async () => {
    const attendee = (await signup('attendee@example.com')).body;
    const organizer = (await signup('organizer@example.com', 'organizer')).body;
    const otherOrganizer = (await signup('other-organizer@example.com', 'organizer')).body;

    const portal = await request('GET', '/organizer.html', { cookie: `group47_session=${organizer.token}` });
    assert.equal(portal.status, 200);
    assert.equal(portal.headers.get('cache-control'), 'no-store');
    const organizerCheckin = await request('GET', '/checkin.html', { cookie: `group47_session=${organizer.token}` });
    assert.equal(organizerCheckin.status, 200);

    const wrongRole = await request('POST', '/api/events', {
      token: attendee.token,
      body: { title: 'Not allowed', city: 'Lagos', startsAt: '2027-02-01' },
    });
    assert.equal(wrongRole.status, 403);
    assert.equal(wrongRole.body.error.code, 'FORBIDDEN');

    const { event } = await createPublishedEvent(organizer.token);
    const attempt = await request('POST', `/api/events/${event.id}/unpublish`, { token: otherOrganizer.token });
    assert.equal(attempt.status, 403);
    assert.equal(attempt.body.error.code, 'FORBIDDEN');
  });

  describe('three-role separation', () => {
    async function provision(id, email, role) {
      return repository.insertUser({ id, email, role, passwordHash: 'test-only-password-hash' });
    }

    it('blocks an attendee from the Organizer Portal with HTTP 403', async () => {
      const attendee = (await signup('portal-attendee@example.com')).body;
      const page = await request('GET', '/organizer.html', { cookie: `group47_session=${attendee.token}` });
      assert.equal(page.status, 403);
      assert.match(page.body, /Access denied/);
      const checkinPage = await request('GET', '/checkin.html', { cookie: `group47_session=${attendee.token}` });
      assert.equal(checkinPage.status, 403);
    });

    it('lets staff access check-in while blocking organizer event management', async () => {
      await provision('portal-staff', 'portal-staff@example.com', 'staff');
      const token = signToken({ sub: 'portal-staff', role: 'staff' });
      assert.equal((await request('GET', '/checkin.html', { cookie: `group47_session=${token}` })).status, 200);
      assert.equal((await request('GET', '/organizer.html', { cookie: `group47_session=${token}` })).status, 403);
    });

    it('blocks attendee event creation through the API', async () => {
      const attendee = (await signup('create-attendee@example.com')).body;
      const result = await request('POST', '/api/events', {
        token: attendee.token,
        body: { title: 'Unauthorized event', city: 'Lagos', startsAt: '2027-02-01T17:00:00Z' },
      });
      assert.equal(result.status, 403);
      assert.equal(result.body.error.code, 'FORBIDDEN');
    });

    it('blocks an attendee from editing an existing event', async () => {
      const attendee = (await signup('edit-attendee@example.com')).body;
      const organizer = (await signup('edit-organizer@example.com', 'organizer')).body;
      const { event } = await createPublishedEvent(organizer.token);
      const result = await request('PATCH', `/api/events/${event.id}`, {
        token: attendee.token,
        body: { title: 'Changed by attendee' },
      });
      assert.equal(result.status, 403);
      assert.equal(result.body.error.code, 'FORBIDDEN');
    });

    it("prevents an organizer from editing another organizer's event", async () => {
      const owner = (await signup('owner@example.com', 'organizer')).body;
      const other = (await signup('other@example.com', 'organizer')).body;
      const { event } = await createPublishedEvent(owner.token);
      const result = await request('PATCH', `/api/events/${event.id}`, {
        token: other.token,
        body: { title: 'Changed by another organizer' },
      });
      assert.equal(result.status, 403);
      assert.equal(result.body.error.code, 'FORBIDDEN');
    });

    it('keeps staff separate from organizer functions', async () => {
      await provision('staff-role-test', 'staff-role-test@example.com', 'staff');
      const token = signToken({ sub: 'staff-role-test', role: 'staff' });
      const result = await request('POST', '/api/events', {
        token,
        body: { title: 'Staff event', city: 'Lagos', startsAt: '2027-02-01T17:00:00Z' },
      });
      assert.equal(result.status, 403);
      assert.equal(result.body.error.code, 'FORBIDDEN');
      const removedRoleEndpoint = await request('GET', '/api/admin/users', { token });
      assert.equal(removedRoleEndpoint.status, 404);
    });

    it('does not accept or serve an administrator role or dashboard', async () => {
      assert.throws(() => signToken({ sub: 'removed-role', role: 'admin' }), /supported role/);
      const page = await request('GET', '/admin.html');
      const endpoint = await request('GET', '/api/admin/events');
      assert.equal(page.status, 404);
      assert.equal(endpoint.status, 404);
    });

    it('requires authentication for the portal and organizer API', async () => {
      const page = await request('GET', '/organizer.html');
      const endpoint = await request('GET', '/api/events/mine');
      assert.equal(page.status, 401);
      assert.match(page.body, /Sign in required/);
      assert.equal(endpoint.status, 401);
      assert.equal(endpoint.body.error.code, 'UNAUTHENTICATED');
    });

    it('invalidates a protected page session after the user role changes', async () => {
      const organizer = (await signup('role-change@example.com', 'organizer')).body;
      await repository.updateUserRole(organizer.user.id, 'attendee');
      const page = await request('GET', '/organizer.html', { cookie: `group47_session=${organizer.token}` });
      assert.equal(page.status, 401);
    });
  });

  it('returns NOT_FOUND when one attendee reads another attendee’s booking', async () => {
    const organizer = (await signup('booking-organizer@example.com', 'organizer')).body;
    const ada = (await signup('ada@example.com')).body;
    const bayo = (await signup('bayo@example.com')).body;
    const { tier } = await createPublishedEvent(organizer.token);
    const bookingResponse = await request('POST', '/api/bookings', {
      token: ada.token,
      body: { tierId: tier.id, quantity: 1 },
    });
    assert.equal(bookingResponse.status, 201);

    const privateRead = await request('GET', `/api/bookings/${bookingResponse.body.reference}`, { token: bayo.token });
    assert.equal(privateRead.status, 404);
    assert.equal(privateRead.body.error.code, 'NOT_FOUND');
    const ownList = await request('GET', '/api/bookings', { token: bayo.token });
    assert.deepEqual(ownList.body.bookings, []);
  });
});
