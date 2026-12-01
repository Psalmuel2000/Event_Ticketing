import { DomainError } from '../domain/errors.js';
import { newId } from '../domain/ids.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { signToken } from '../lib/token.js';

export const USER_ROLES = Object.freeze(['attendee', 'organizer', 'staff']);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INVALID_CREDENTIALS = () => new DomainError('INVALID_CREDENTIALS', 'Email or password is incorrect');
let dummyPasswordHash;

function requireObject(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new DomainError('VALIDATION', 'Request body must be a JSON object');
  }
  return input;
}

function normalizedEmail(value) {
  if (typeof value !== 'string') throw new DomainError('VALIDATION', 'email must be a valid email address');
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
    throw new DomainError('VALIDATION', 'email must be a valid email address');
  }
  return email;
}

function requirePassword(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 1024) {
    throw new DomainError('VALIDATION', 'password must contain between 8 and 1024 characters');
  }
  return value;
}

function publicUser(user) {
  return { id: user.id, email: user.email, role: user.role };
}

function emailTaken(error) {
  return error?.code === 'EMAIL_TAKEN' || /UNIQUE constraint failed:\s*users\.email/i.test(error?.message ?? '');
}

export function createAuthService({ repository }) {
  async function issueSession(user) {
    return { user: publicUser(user), token: signToken({ sub: user.id, role: user.role }) };
  }

  return {
    async signup(input) {
      const body = requireObject(input);
      const email = normalizedEmail(body.email);
      const password = requirePassword(body.password);
      const role = body.role ?? 'attendee';
      if (!USER_ROLES.includes(role)) {
        throw new DomainError('VALIDATION', `role must be one of: ${USER_ROLES.join(', ')}`);
      }

      const existing = await repository.findUserByEmail(email);
      if (existing) throw new DomainError('EMAIL_TAKEN', 'An account with this email already exists');

      const user = {
        id: newId(),
        email,
        role,
        passwordHash: hashPassword(password),
      };
      let saved;
      try {
        saved = await repository.insertUser(user);
      } catch (error) {
        if (emailTaken(error)) throw new DomainError('EMAIL_TAKEN', 'An account with this email already exists');
        throw error;
      }
      return issueSession(saved);
    },

    async login(input) {
      const body = requireObject(input);
      const email = normalizedEmail(body.email);
      // Sign-in failures must not disclose whether the email exists. Password
      // length rules apply at signup; a short but well-formed attempt is simply
      // an invalid credential, just like an unknown email.
      if (typeof body.password !== 'string' || body.password.length > 1024) throw INVALID_CREDENTIALS();
      const password = body.password;
      const user = await repository.findUserByEmail(email);

      // Do the same password work for unknown and legacy accounts without a hash.
      if (!dummyPasswordHash) dummyPasswordHash = hashPassword('not-a-real-user-password');
      const passwordHash = user?.passwordHash ?? dummyPasswordHash;
      if (!verifyPassword(password, passwordHash) || !user?.passwordHash) throw INVALID_CREDENTIALS();

      return issueSession(user);
    },

    async getMe(userId) {
      const user = await repository.findUserById(userId);
      if (!user?.passwordHash) throw new DomainError('UNAUTHENTICATED', 'A valid bearer token is required');
      return publicUser(user);
    },
  };
}
