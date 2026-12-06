import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { signTicketToken, verifyTicketToken, getTicketTokenSecret } from '../src/lib/ticketToken.js';

const AUTH_SECRET = 'login-secret-used-by-ticket-token-tests-00001';
const TICKET_SECRET = 'separate-ticket-secret-for-build-nine-tests';
process.env.AUTH_TOKEN_SECRET = AUTH_SECRET;
process.env.TICKET_TOKEN_SECRET = TICKET_SECRET;

describe('ticket token', () => {
  it('signs the individual ticket ID, booking reference, event ID and issued-at time only', () => {
    const payload = { ticketId: '99f0f7af-98c9-4a13-a492-6c24b2c62664', reference: 'A4WMMBBT', eventId: 'event-1' };
    const ticketCode = signTicketToken(payload, { now: 1_800_000_000 });
    const claims = verifyTicketToken(ticketCode, { now: 1_800_000_001 });
    assert.deepEqual(claims, { ...payload, iat: 1_800_000_000 });
    assert.deepEqual(Object.keys(claims).sort(), ['eventId', 'iat', 'reference', 'ticketId']);
    assert.doesNotMatch(ticketCode, /attendee|email|phone/i);
  });

  it('rejects an ordinary booking reference and malformed ticket claims', () => {
    assert.throws(() => verifyTicketToken('A4WMMBBT'));
    assert.throws(() => signTicketToken({ ticketId: 'A4WMMBBT', reference: 'A4WMMBBT', eventId: 'event-1' }));
    assert.throws(() => signTicketToken({ ticketId: '99f0f7af-98c9-4a13-a492-6c24b2c62664', reference: 'A4WMMBBT', eventId: '' }));
  });

  it('rejects a forged or edited ticket code', () => {
    const ticketCode = signTicketToken({
      ticketId: '99f0f7af-98c9-4a13-a492-6c24b2c62664',
      reference: 'A4WMMBBT',
      eventId: 'event-1',
    });
    const last = ticketCode.at(-1);
    const forged = `${ticketCode.slice(0, -1)}${last === 'A' ? 'B' : 'A'}`;
    assert.throws(() => verifyTicketToken(forged));
  });

  it('requires a strong ticket secret distinct from the login secret', () => {
    assert.throws(() => getTicketTokenSecret('short'), /at least 32 bytes/);
    assert.throws(() => getTicketTokenSecret(AUTH_SECRET), /differ from AUTH_TOKEN_SECRET/);
    const previous = process.env.TICKET_TOKEN_SECRET;
    delete process.env.TICKET_TOKEN_SECRET;
    try {
      assert.throws(() => getTicketTokenSecret(), /TICKET_TOKEN_SECRET/);
    } finally {
      process.env.TICKET_TOKEN_SECRET = previous;
    }
  });

  it('rejects an issued-at time far in the future', () => {
    const ticketCode = signTicketToken({
      ticketId: '99f0f7af-98c9-4a13-a492-6c24b2c62664',
      reference: 'A4WMMBBT',
      eventId: 'event-1',
    }, { now: 1000 });
    assert.throws(() => verifyTicketToken(ticketCode, { now: 100 }));
  });
});
