import { createHmac, timingSafeEqual } from 'node:crypto';

const REFERENCE_PATTERN = /^[A-Z2-9]{8}$/;
const TICKET_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function getTicketTokenSecret(secret = process.env.TICKET_TOKEN_SECRET) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error('TICKET_TOKEN_SECRET must contain at least 32 bytes');
  }
  if (secret === process.env.AUTH_TOKEN_SECRET) {
    throw new Error('TICKET_TOKEN_SECRET must differ from AUTH_TOKEN_SECRET');
  }
  return secret;
}

function signature(payload, secret) {
  return createHmac('sha256', secret).update(payload).digest();
}

function encodePayload(payload) {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodePayload(segment) {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) throw new Error('Malformed ticket token');
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
}

export function signTicketToken({ ticketId, reference, eventId }, {
  secret = process.env.TICKET_TOKEN_SECRET,
  now = Math.floor(Date.now() / 1000),
} = {}) {
  const key = getTicketTokenSecret(secret);
  if (typeof ticketId !== 'string' || !TICKET_ID_PATTERN.test(ticketId)) {
    throw new TypeError('A ticket token needs a valid individual ticket ID');
  }
  if (typeof reference !== 'string' || !REFERENCE_PATTERN.test(reference)) {
    throw new TypeError('A ticket token needs a valid booking reference');
  }
  if (typeof eventId !== 'string' || eventId.trim() === '' || eventId.length > 128) {
    throw new TypeError('A ticket token needs a valid event ID');
  }
  if (!Number.isInteger(now) || now < 0) throw new TypeError('Ticket issued-at time must be a non-negative whole second');

  // Keep personal information out of the QR: this is the complete payload.
  const encoded = encodePayload({ ticketId, reference, eventId, iat: now });
  return `${encoded}.${signature(encoded, key).toString('base64url')}`;
}

export function verifyTicketToken(token, {
  secret = process.env.TICKET_TOKEN_SECRET,
  now = Math.floor(Date.now() / 1000),
} = {}) {
  const key = getTicketTokenSecret(secret);
  if (typeof token !== 'string' || token.length > 2048) throw new Error('Malformed ticket token');
  const parts = token.split('.');
  if (parts.length !== 2 || parts.some((part) => part.length === 0)) throw new Error('Malformed ticket token');

  const [encoded, suppliedText] = parts;
  if (!/^[A-Za-z0-9_-]+$/.test(suppliedText)) throw new Error('Malformed ticket signature');
  const supplied = Buffer.from(suppliedText, 'base64url');
  // Node's decoder accepts alternate final characters whose unused low bits
  // differ but decode to the same bytes. Only accept the canonical encoding.
  if (supplied.toString('base64url') !== suppliedText) throw new Error('Non-canonical ticket signature');
  const expected = signature(encoded, key);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new Error('Invalid ticket signature');
  }

  const payload = decodePayload(encoded);
  if (
    !payload ||
    Object.keys(payload).length !== 4 ||
    typeof payload.ticketId !== 'string' ||
    !TICKET_ID_PATTERN.test(payload.ticketId) ||
    typeof payload.reference !== 'string' ||
    !REFERENCE_PATTERN.test(payload.reference) ||
    typeof payload.eventId !== 'string' ||
    payload.eventId.trim() === '' ||
    payload.eventId.length > 128 ||
    !Number.isInteger(payload.iat) ||
    payload.iat < 0 ||
    payload.iat > now + 60
  ) {
    throw new Error('Invalid ticket claims');
  }
  return payload;
}
