import { DomainError } from '../domain/errors.js';
import { verifyToken } from '../lib/token.js';

export function requireUser(request) {
  const authorization = request?.headers?.authorization;
  const match = typeof authorization === 'string' && /^Bearer\s+([^\s]+)$/i.exec(authorization);
  if (!match) throw new DomainError('UNAUTHENTICATED', 'A valid bearer token is required');

  try {
    const claims = verifyToken(match[1]);
    return { id: claims.sub, role: claims.role };
  } catch {
    throw new DomainError('UNAUTHENTICATED', 'A valid bearer token is required');
  }
}

export function optionalUser(request) {
  if (request?.headers?.authorization === undefined) return null;
  return requireUser(request);
}

export function requireRole(user, ...roles) {
  if (!user?.id) throw new DomainError('UNAUTHENTICATED', 'A valid bearer token is required');
  if (!roles.includes(user.role)) throw new DomainError('FORBIDDEN', 'Your account role cannot perform this action');
  return user;
}
