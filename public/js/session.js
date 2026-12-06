const TOKEN_KEY = 'group47-event-ticketing.token';

function notifySessionChange() {
  globalThis.dispatchEvent?.(new Event('ticketing:session-change'));
}

export function getToken() {
  try {
    return globalThis.sessionStorage?.getItem(TOKEN_KEY) ?? null;
  } catch {
    return null;
  }
}

export function saveToken(token) {
  if (typeof token !== 'string' || token.length === 0) throw new TypeError('A signed token is required');
  globalThis.sessionStorage.setItem(TOKEN_KEY, token);
  notifySessionChange();
}

export function clearToken() {
  try {
    globalThis.sessionStorage?.removeItem(TOKEN_KEY);
  } catch {
    // Clearing a session should stay safe if browser storage is unavailable.
  }
  notifySessionChange();
}
