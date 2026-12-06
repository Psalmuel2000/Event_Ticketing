const WORKSPACE_LINKS = Object.freeze({
  organizer: Object.freeze([
    ['Organizer Portal', '/organizer.html'],
    ['Event check-in', '/checkin.html'],
  ]),
  staff: Object.freeze([['Staff check-in', '/checkin.html']]),
});

export const LOGIN_ROLE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'organizer', label: 'Event organizer', description: 'Create and manage your events' }),
  Object.freeze({ value: 'staff', label: 'Staff / gate personnel', description: 'Verify tickets at assigned events' }),
  Object.freeze({ value: 'attendee', label: 'Attendee', description: 'Book events and view your tickets' }),
]);

export function selectedLoginRoleMatches(selectedRole, user) {
  return LOGIN_ROLE_OPTIONS.some((option) => option.value === selectedRole) && user?.role === selectedRole;
}

export function workspaceLinksForRole(role) {
  return (WORKSPACE_LINKS[role] ?? []).map(([label, href]) => [label, href]);
}

export function canViewOwnBookings(role) {
  return ['attendee', 'organizer'].includes(role);
}

const PROTECTED_DESTINATIONS = new Map([
  ['/organizer.html', ['organizer']],
  ['/organizer', ['organizer']],
  ['/checkin.html', ['staff', 'organizer']],
  ['/checkin', ['staff', 'organizer']],
]);

export function destinationForRole(user, requestedNext) {
  if (requestedNext?.startsWith('/') && !requestedNext.startsWith('//')) {
    try {
      const candidate = new URL(requestedNext, 'https://group47.internal');
      if (candidate.origin === 'https://group47.internal') {
        const allowedRoles = PROTECTED_DESTINATIONS.get(candidate.pathname);
        if (!allowedRoles || allowedRoles.includes(user?.role)) return requestedNext;
      }
    } catch {
      // Invalid destinations fall back to the account's home page.
    }
  }
  if (user?.role === 'organizer') return '/organizer.html';
  if (user?.role === 'staff') return '/checkin.html';
  return '/my-bookings.html';
}
