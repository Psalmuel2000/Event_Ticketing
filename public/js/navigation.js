import { el } from './ui.js';
import { clearToken, getToken } from './session.js';
import { getCurrentUser, logout } from './api.js';
import { workspaceLinksForRole } from './role-navigation.js';

const header = document.querySelector('#site-header');
const footer = document.querySelector('[data-site-footer]');
const commonLinks = [
  ['Home', '/'],
  ['Events', '/events.html'],
  ['My bookings', '/my-bookings.html'],
  ['API docs', '/docs.html'],
];

function isCurrent(href) {
  const path = location.pathname;
  return href === '/' ? path === '/' || path === '/index.html' : path === href || path === href.replace('.html', '');
}

function link(label, href, className = '') {
  return el('a', {
    href,
    class: `${className}${isCurrent(href) ? ' is-current' : ''}`.trim(),
    ...(isCurrent(href) ? { 'aria-current': 'page' } : {}),
    text: label,
  });
}

async function signOut() {
  try {
    await logout();
  } catch {
    // Clear the local session even if the server is temporarily unreachable.
  } finally {
    clearToken();
    location.assign('/');
  }
}

function makeAccountControls(user, hasSession) {
  if (!hasSession) {
    return el('div', { class: 'header-account' }, [
      link('Log in', '/login.html', 'header-login'),
      link('Sign up', '/signup.html', 'button button--small button--primary'),
    ]);
  }
  const display = user?.name?.split(/\s+/)[0] || user?.email?.split('@')[0] || 'My account';
  const roleLabel = user?.role ? user.role[0].toUpperCase() + user.role.slice(1) : 'Signed in';
  const out = el('div', { class: 'header-account' }, [
    el('a', { class: 'profile-chip', href: user?.role === 'organizer' ? '/organizer.html' : user?.role === 'staff' ? '/checkin.html' : '/my-bookings.html' }, [
      el('span', { class: 'profile-chip__avatar', text: display.slice(0, 1).toUpperCase(), 'aria-hidden': 'true' }),
      el('span', {}, [el('strong', { text: display }), el('small', { text: roleLabel })]),
    ]),
    el('button', { type: 'button', class: 'header-logout', text: 'Log out', onclick: signOut }),
  ]);
  return out;
}

function renderHeader(user, hasSession) {
  if (!header) return;
  const workspace = workspaceLinksForRole(user?.role);
  const visibleCommonLinks = user?.role === 'staff'
    ? commonLinks.filter(([label]) => label !== 'My bookings')
    : commonLinks;
  const desktopLinks = visibleCommonLinks.map(([label, href]) => link(label, href));
  if (workspace.length) {
    desktopLinks.push(el('details', { class: 'workspace-menu' }, [
      el('summary', { text: 'Workspace' }),
      el('div', { class: 'workspace-menu__panel' }, workspace.map(([label, href]) => link(label, href))),
    ]));
  }

  const mobileItems = [...visibleCommonLinks, ...workspace].map(([label, href]) => link(label, href, 'mobile-nav__link'));
  if (!hasSession) {
    mobileItems.push(link('Log in', '/login.html', 'mobile-nav__link'));
    mobileItems.push(link('Create account', '/signup.html', 'mobile-nav__link'));
  } else {
    mobileItems.push(el('button', { type: 'button', class: 'mobile-nav__logout', text: 'Log out', onclick: signOut }));
  }

  header.replaceChildren(el('div', { class: 'site-header__inner' }, [
    el('a', { href: '/', class: 'brand', 'aria-label': 'DSA 2.0 Group 47 home' }, [
      el('img', { src: '/images/group47-logo.svg', width: 176, height: 46, alt: '' }),
    ]),
    el('nav', { class: 'site-nav', 'aria-label': 'Main navigation' }, desktopLinks),
    makeAccountControls(user, hasSession),
    el('details', { class: 'mobile-nav' }, [
      el('summary', { class: 'mobile-nav__toggle', 'aria-label': 'Open navigation menu', text: 'Menu' }),
      el('nav', { class: 'mobile-nav__panel', 'aria-label': 'Mobile navigation' }, mobileItems),
    ]),
  ]));
}

function renderFooter(user, hasSession) {
  if (!footer) return;
  footer.replaceChildren(
    el('div', { class: 'footer-main' }, [
      el('div', { class: 'footer-brand' }, [
        el('img', { src: '/images/group47-logo.svg', width: 176, height: 46, alt: 'DSA 2.0 Group 47' }),
        el('p', { text: 'Find your people. Make a memory. Your next great event starts here.' }),
      ]),
      el('div', { class: 'footer-column' }, [
        el('h2', { text: 'Explore' }),
        link('Browse events', '/events.html'),
        ...(user?.role === 'staff' ? [] : [link('My bookings', '/my-bookings.html')]),
      ]),
      el('div', { class: 'footer-column' }, [
        el('h2', { text: 'Platform' }),
        link('API documentation', '/docs.html'),
        ...workspaceLinksForRole(user?.role).map(([label, href]) => link(label, href)),
      ]),
      el('div', { class: 'footer-column' }, [
        el('h2', { text: 'About this project' }),
        el('p', { text: 'DSA 2.0 · Group 47 · Event Ticketing Capstone' }),
      ]),
    ]),
    el('div', { class: 'footer-bottom' }, [
      el('span', { text: 'Built by DSA 2.0 Group 47' }),
      el('span', { text: 'Secure booking · Signed digital tickets' }),
    ]),
  );
}

renderFooter(null, false);
async function refreshHeader() {
  const token = getToken();
  if (!token) {
    renderHeader(null, false);
    renderFooter(null, false);
    return;
  }
  renderHeader(null, true);
  renderFooter(null, true);
  try {
    const user = await getCurrentUser();
    renderHeader(user, true);
    renderFooter(user, true);
  } catch {
    renderHeader(null, Boolean(getToken()));
    renderFooter(null, Boolean(getToken()));
  }
}

refreshHeader();
globalThis.addEventListener('ticketing:session-change', refreshHeader);
