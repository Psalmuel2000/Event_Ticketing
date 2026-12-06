import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { canViewOwnBookings, destinationForRole, LOGIN_ROLE_OPTIONS, selectedLoginRoleMatches, workspaceLinksForRole } from '../public/js/role-navigation.js';

describe('role-based frontend navigation', () => {
  it('offers only the three supported roles and checks the account role returned by the server', () => {
    const roles = ['organizer', 'staff', 'attendee'];
    assert.deepEqual(LOGIN_ROLE_OPTIONS.map(({ value }) => value), roles);
    for (const role of roles) {
      assert.equal(selectedLoginRoleMatches(role, { role }), true);
      assert.equal(selectedLoginRoleMatches(role, { role: roles.find((candidate) => candidate !== role) }), false);
    }
    assert.equal(selectedLoginRoleMatches('unsupported', { role: 'unsupported' }), false);
    assert.equal(selectedLoginRoleMatches('', { role: 'attendee' }), false);
    const loginPage = readFileSync(fileURLToPath(new URL('../public/login.html', import.meta.url)), 'utf8');
    assert.doesNotMatch(loginPage, /data-login-role="admin"|Administrator/i);
  });

  it('shows only the workspace links authorized for each role', () => {
    assert.deepEqual(workspaceLinksForRole('attendee'), []);
    assert.deepEqual(workspaceLinksForRole('organizer'), [
      ['Organizer Portal', '/organizer.html'],
      ['Event check-in', '/checkin.html'],
    ]);
    assert.deepEqual(workspaceLinksForRole('staff'), [['Staff check-in', '/checkin.html']]);
    assert.deepEqual(workspaceLinksForRole('unsupported'), []);
  });

  it('hides booking navigation from staff and keeps it for booking roles', () => {
    assert.equal(canViewOwnBookings('staff'), false);
    for (const role of ['attendee', 'organizer']) assert.equal(canViewOwnBookings(role), true);
  });

  it('sends each role to its own dashboard and rejects unauthorized next destinations', () => {
    assert.equal(destinationForRole({ role: 'attendee' }), '/my-bookings.html');
    assert.equal(destinationForRole({ role: 'organizer' }), '/organizer.html');
    assert.equal(destinationForRole({ role: 'staff' }), '/checkin.html');
    assert.equal(destinationForRole({ role: 'attendee' }, '/organizer.html'), '/my-bookings.html');
    assert.equal(destinationForRole({ role: 'organizer' }, '/checkin.html'), '/checkin.html');
    assert.equal(destinationForRole({ role: 'staff' }, '/checkin.html'), '/checkin.html');
    assert.equal(destinationForRole({ role: 'staff' }, '//outside.example'), '/checkin.html');
    assert.equal(destinationForRole({ role: 'attendee' }, '/\\outside.example/path'), '/my-bookings.html');
  });
});
