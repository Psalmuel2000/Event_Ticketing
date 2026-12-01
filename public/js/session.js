const TOKEN_KEY = 'group45-event-ticketing.token';

function notifySessionChange() {
  globalThis.dispatchEvent?.(new Event('ticketing:session-change'));
}

export function getToken() {
  try {
    return globalThis.localStorage?.getItem(TOKEN_KEY) ?? null;
  } catch {
    return null;
  }
}

export function saveToken(token) {
  if (typeof token !== 'string' || token.length === 0) throw new TypeError('A signed token is required');
  globalThis.localStorage.setItem(TOKEN_KEY, token);
  notifySessionChange();
}

export function clearToken() {
  try {
    globalThis.localStorage?.removeItem(TOKEN_KEY);
  } catch {
    // Clearing a session should stay safe if browser storage is unavailable.
  }
  notifySessionChange();
}
