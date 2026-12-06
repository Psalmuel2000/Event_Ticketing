import { createHmac, timingSafeEqual } from 'node:crypto';

const TOKEN_LIFETIME_SECONDS = 60 * 60;
const ROLES = new Set(['attendee', 'organizer', 'staff']);

export function getTokenSecret(secret = process.env.AUTH_TOKEN_SECRET) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error('AUTH_TOKEN_SECRET must contain at least 32 characters');
  }
  return secret;
}

function encodeJson(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function decodeJson(segment) {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) throw new Error('Malformed token');
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
}

function signature(input, secret) {
  return createHmac('sha256', secret).update(input).digest();
}

export function signToken({ sub, role }, {
  secret = process.env.AUTH_TOKEN_SECRET,
  now = Math.floor(Date.now() / 1000),
  expiresInSeconds = TOKEN_LIFETIME_SECONDS,
} = {}) {
  const key = getTokenSecret(secret);
  if (typeof sub !== 'string' || sub.length === 0 || !ROLES.has(role)) {
    throw new TypeError('A token needs a subject and a supported role');
  }
  if (!Number.isInteger(now) || !Number.isInteger(expiresInSeconds)) {
    throw new TypeError('Token times must be whole seconds');
  }

  const header = encodeJson({ alg: 'HS256', typ: 'JWT' });
  const payload = encodeJson({ sub, role, iat: now, exp: now + expiresInSeconds });
  const unsigned = `${header}.${payload}`;
  return `${unsigned}.${signature(unsigned, key).toString('base64url')}`;
}

export function verifyToken(token, {
  secret = process.env.AUTH_TOKEN_SECRET,
  now = Math.floor(Date.now() / 1000),
} = {}) {
  const key = getTokenSecret(secret);
  if (typeof token !== 'string' || token.length > 4096) throw new Error('Malformed token');
  const segments = token.split('.');
  if (segments.length !== 3 || segments.some((segment) => segment.length === 0)) throw new Error('Malformed token');

  const [headerSegment, payloadSegment, signatureSegment] = segments;
  const header = decodeJson(headerSegment);
  if (header?.alg !== 'HS256') throw new Error('Unsupported token algorithm');
  if (header?.typ !== 'JWT') throw new Error('Malformed token header');

  if (!/^[A-Za-z0-9_-]+$/.test(signatureSegment)) throw new Error('Malformed token signature');
  const suppliedSignature = Buffer.from(signatureSegment, 'base64url');
  // Node's base64url decoder accepts alternate final characters whose unused
  // low bits differ but decode to the same bytes. Require the canonical form.
  if (suppliedSignature.toString('base64url') !== signatureSegment) throw new Error('Non-canonical token signature');
  const expectedSignature = signature(`${headerSegment}.${payloadSegment}`, key);
  if (suppliedSignature.length !== expectedSignature.length || !timingSafeEqual(suppliedSignature, expectedSignature)) {
    throw new Error('Invalid token signature');
  }

  const claims = decodeJson(payloadSegment);
  if (
    !claims ||
    typeof claims.sub !== 'string' ||
    claims.sub.length === 0 ||
    !ROLES.has(claims.role) ||
    !Number.isInteger(claims.iat) ||
    !Number.isInteger(claims.exp) ||
    claims.exp <= now ||
    claims.iat > now + 60
  ) {
    throw new Error('Invalid or expired token claims');
  }
  return claims;
}
