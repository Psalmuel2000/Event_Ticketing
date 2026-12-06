import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { openApiDocument } from '../src/http/openapi.js';
import { Router } from '../src/http/router.js';
import { registerApiRoutes } from '../src/http/routes.js';

describe('OpenAPI document', () => {
  const router = registerApiRoutes(new Router(), { eventService: {}, bookingService: {}, checkinService: {} });
  router.get('/health', () => {});

  const operations = Object.entries(openApiDocument.paths).flatMap(([path, methods]) =>
    Object.keys(methods).map((method) => ({ method: method.toUpperCase(), path })),
  );

  it('documents only routes that exist', () => {
    for (const { method, path } of operations) {
      const concrete = path.replace(/\{[^}]+\}/g, 'example');
      assert.ok(router.match(method, concrete), `${method} ${path} is documented but has no route`);
    }
  });

  it('documents every API route', () => {
    const expected = [
      'GET /health',
      'POST /api/auth/signup',
      'POST /api/auth/login',
      'POST /api/auth/logout',
      'GET /api/auth/me',
      'POST /api/events',
      'GET /api/events',
      'GET /api/events/mine',
      'GET /api/organizer/overview',
      'GET /api/events/{id}',
      'PATCH /api/events/{id}',
      'GET /api/events/{id}/bookings',
      'GET /api/events/{id}/staff',
      'POST /api/events/{id}/staff',
      'DELETE /api/events/{id}/staff/{userId}',
      'POST /api/events/{id}/tiers/{tierId}/staff',
      'DELETE /api/events/{id}/tiers/{tierId}/staff/{userId}',
      'DELETE /api/events/{id}',
      'POST /api/events/{id}/tiers',
      'PATCH /api/events/{id}/tiers/{tierId}',
      'POST /api/events/{id}/banner',
      'DELETE /api/events/{id}/banner',
      'POST /api/events/{id}/publish',
      'POST /api/events/{id}/unpublish',
      'GET /api/bookings',
      'GET /api/tickets',
      'POST /api/bookings',
      'GET /api/bookings/{reference}',
      'GET /api/bookings/{reference}/ticket-token',
      'POST /api/bookings/{reference}/pay',
      'POST /api/bookings/{reference}/cancel',
      'GET /api/bookings/{reference}/cancellation-quote',
      'GET /api/waitlist/mine',
      'POST /api/waitlist',
      'POST /api/waitlist/{id}/accept',
      'GET /api/checkin/events',
      'POST /api/checkin',
    ];
    assert.deepEqual(operations.map(({ method, path }) => `${method} ${path}`).sort(), expected.sort());
  });

  it('points every $ref at a defined component', () => {
    const refs = JSON.stringify(openApiDocument).match(/#\/components\/[a-z]+\/\w+/gi) ?? [];
    for (const target of refs) {
      const [, , group, name] = target.split('/');
      assert.ok(openApiDocument.components[group]?.[name], `${target} is not defined`);
    }
  });

  it('exposes only attendee, organizer, and staff roles and no administrator routes', () => {
    assert.deepEqual(openApiDocument.components.schemas.User.properties.role.enum, ['attendee', 'organizer', 'staff']);
    assert.equal(Object.keys(openApiDocument.paths).some((path) => path.startsWith('/api/admin')), false);
  });
});
