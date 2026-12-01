import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { signTicketToken, verifyTicketToken, getTicketTokenSecret } from '../src/lib/ticketToken.js';

const AUTH_SECRET = 'login-secret-used-by-ticket-token-tests-00001';
const TICKET_SECRET = 'separate-ticket-secret-for-build-nine-tests';
process.env.AUTH_TOKEN_SECRET = AUTH_SECRET;
process.env.TICKET_TOKEN_SECRET = TICKET_SECRET;

describe('ticket token', () => {
  it('signs only the booking reference and issued-at time', () => {
    const ticketCode = signTicketToken('A4WMMBBT', { now: 1_800_000_000 });
    const claims = verifyTicketToken(ticketCode, { now: 1_800_000_001 });
    assert.deepEqual(claims, { reference: 'A4WMMBBT', iat: 1_800_000_000 });
    assert.deepEqual(Object.keys(claims).sort(), ['iat', 'reference']);
  });

  it('rejects a forged or edited ticket code', () => {
    const ticketCode = signTicketToken('A4WMMBBT');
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
    const ticketCode = signTicketToken('A4WMMBBT', { now: 1000 });
    assert.throws(() => verifyTicketToken(ticketCode, { now: 100 }));
  });
});
