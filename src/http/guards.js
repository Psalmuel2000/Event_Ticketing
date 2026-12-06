import { DomainError } from '../domain/errors.js';
import { verifyToken } from '../lib/token.js';

export async function requireUser(request, authService) {
  const authorization = request?.headers?.authorization;
  const match = typeof authorization === 'string' && /^Bearer\s+([^\s]+)$/i.exec(authorization);
  if (!match) throw new DomainError('UNAUTHENTICATED', 'A valid bearer token is required');

  let claims;
  try {
    claims = verifyToken(match[1]);
  } catch {
    throw new DomainError('UNAUTHENTICATED', 'A valid bearer token is required');
  }
  if (authService) {
    let current;
    try {
      current = await authService.getMe(claims.sub);
    } catch {
      throw new DomainError('UNAUTHENTICATED', 'A valid bearer token is required');
    }
    if (current.role !== claims.role) throw new DomainError('UNAUTHENTICATED', 'Your role changed. Please sign in again');
  }
  return { id: claims.sub, role: claims.role };
}

export async function optionalUser(request, authService) {
  if (request?.headers?.authorization === undefined) return null;
  return requireUser(request, authService);
}

export function requireRole(user, ...roles) {
  if (!user?.id) throw new DomainError('UNAUTHENTICATED', 'A valid bearer token is required');
  if (!roles.includes(user.role)) throw new DomainError('FORBIDDEN', 'Your account role cannot perform this action');
  return user;
}
