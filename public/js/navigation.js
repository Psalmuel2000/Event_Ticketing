import { el } from './ui.js';
import { clearToken, getToken } from './session.js';
import { getCurrentUser } from './api.js';

const nav = document.querySelector('.site-header nav');

function sessionControl() {
  return nav?.querySelector('[data-session-control]');
}

function renderSessionControl() {
  const current = sessionControl();
  if (!current) return;

  if (getToken()) {
    if (current.tagName === 'BUTTON') return;

    const button = el('button', {
      type: 'button',
      class: 'nav-action',
      'data-session-control': '',
      'aria-label': 'Sign out of your account',
      text: 'Sign out',
    });
    button.addEventListener('click', () => {
      clearToken();
      location.assign('/');
    });
    current.replaceWith(button);
    return;
  }

  if (current.tagName === 'BUTTON') {
    current.replaceWith(el('a', {
      href: '/login',
      'data-session-control': '',
      text: 'Sign in',
    }));
  }
}

renderSessionControl();
globalThis.addEventListener('ticketing:session-change', renderSessionControl);

if (getToken()) {
  getCurrentUser().catch(() => {
    // The API wrapper clears rejected tokens; keep a session on network errors.
  });
}
