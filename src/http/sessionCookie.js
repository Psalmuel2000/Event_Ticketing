export const SESSION_COOKIE_NAME = 'group47_session';
const SESSION_MAX_AGE_SECONDS = 60 * 60;

function secureFlag(request) {
  return request?.socket?.encrypted || process.env.NODE_ENV === 'production' ? '; Secure' : '';
}

export function sessionCookie(token, request) {
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}; HttpOnly; SameSite=Strict${secureFlag(request)}`;
}

export function clearSessionCookie(request) {
  return `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secureFlag(request)}`;
}

export function sessionTokenFromRequest(request) {
  const cookieHeader = request?.headers?.cookie;
  if (typeof cookieHeader !== 'string') return null;
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== SESSION_COOKIE_NAME) continue;
    try {
      const token = decodeURIComponent(part.slice(separator + 1).trim());
      return token || null;
    } catch {
      return null;
    }
  }
  return null;
}
