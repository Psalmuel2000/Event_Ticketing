// API routes translate HTTP requests into service calls and back into HTTP.

import { requireRole, requireUser, optionalUser } from './guards.js';
import { openApiDocument } from './openapi.js';
import { DomainError } from '../domain/errors.js';
import { createRateLimiter } from '../lib/rateLimit.js';

function toNumber(value) {
  return value === undefined || value === '' ? undefined : Number(value);
}

function searchCriteria(query) {
  return {
    q: query.q,
    city: query.city,
    from: query.from,
    to: query.to,
    maxPriceCents: toNumber(query.maxPriceCents),
    onlyAvailable: query.onlyAvailable === 'true' || query.onlyAvailable === '1',
  };
}

export function registerApiRoutes(router, {
  authService,
  eventService,
  bookingService,
  waitlistService,
  checkinService,
  rateLimits = {},
}) {
  const loginLimiter = createRateLimiter({
    limit: rateLimits.login?.limit ?? 10,
    windowMs: rateLimits.login?.windowMs ?? 15 * 60 * 1000,
  });
  const checkinLimiter = createRateLimiter({
    limit: rateLimits.checkin?.limit ?? 20,
    windowMs: rateLimits.checkin?.windowMs ?? 60 * 1000,
  });
  const consume = (limiter, request) => {
    const result = limiter.consume(request.socket?.remoteAddress);
    if (!result.allowed) {
      throw new DomainError('RATE_LIMITED', 'Too many attempts. Try again later.', {
        retryAfterSeconds: result.retryAfterSeconds,
      });
    }
  };

  router.get('/openapi.json', () => ({ status: 200, body: openApiDocument }));

  router.post('/api/auth/signup', async ({ body }) => ({
    status: 201,
    body: await authService.signup(body),
  }));

  router.post('/api/auth/login', async ({ request, body }) => {
    consume(loginLimiter, request);
    return { status: 200, body: await authService.login(body) };
  });

  router.get('/api/auth/me', async ({ request }) => {
    const user = requireUser(request);
    return { status: 200, body: { user: await authService.getMe(user.id) } };
  });

  router.get('/api/events', async ({ query }) => ({
    status: 200,
    body: { events: await eventService.searchPublishedEvents(searchCriteria(query), query.sort || 'date') },
  }));

  // Register this fixed path before /api/events/:id so "mine" is not an id.
  router.get('/api/events/mine', async ({ request }) => {
    const user = requireRole(requireUser(request), 'organizer');
    return { status: 200, body: { events: await eventService.listOrganizerEvents(user.id) } };
  });

  router.post('/api/events', async ({ request, body }) => {
    const user = requireRole(requireUser(request), 'organizer');
    return { status: 201, body: await eventService.createEvent(user.id, body) };
  });

  router.get('/api/events/:id', async ({ request, params }) => {
    const user = optionalUser(request);
    return { status: 200, body: await eventService.getEvent(user?.id, params.id) };
  });

  router.post('/api/events/:id/tiers', async ({ request, params, body }) => {
    const user = requireRole(requireUser(request), 'organizer');
    return { status: 201, body: await eventService.addTier(user.id, params.id, body) };
  });

  router.post('/api/events/:id/publish', async ({ request, params }) => {
    const user = requireRole(requireUser(request), 'organizer');
    return { status: 200, body: await eventService.publishEvent(user.id, params.id) };
  });

  router.post('/api/events/:id/unpublish', async ({ request, params }) => {
    const user = requireRole(requireUser(request), 'organizer');
    return { status: 200, body: await eventService.unpublishEvent(user.id, params.id) };
  });

  router.get('/api/bookings', async ({ request }) => {
    const user = requireRole(requireUser(request), 'attendee');
    return { status: 200, body: { bookings: await bookingService.listBookings(user.id) } };
  });

  router.post('/api/bookings', async ({ request, body }) => {
    const user = requireRole(requireUser(request), 'attendee');
    return { status: 201, body: await bookingService.book(user.id, body) };
  });

  router.get('/api/bookings/:reference', async ({ request, params }) => {
    const user = requireRole(requireUser(request), 'attendee');
    return { status: 200, body: await bookingService.getBooking(user.id, params.reference) };
  });

  router.get('/api/bookings/:reference/ticket-token', async ({ request, params }) => {
    const user = requireRole(requireUser(request), 'attendee');
    return { status: 200, body: await bookingService.getTicketToken(user.id, params.reference) };
  });

  router.get('/api/bookings/:reference/cancellation-quote', async ({ request, params }) => {
    const user = requireRole(requireUser(request), 'attendee');
    return { status: 200, body: await bookingService.cancellationQuote(user.id, params.reference) };
  });

  router.post('/api/bookings/:reference/pay', async ({ request, params, body }) => {
    const user = requireRole(requireUser(request), 'attendee');
    return { status: 200, body: await bookingService.pay(user.id, params.reference, body) };
  });

  router.post('/api/bookings/:reference/cancel', async ({ request, params }) => {
    const user = requireRole(requireUser(request), 'attendee');
    return { status: 200, body: await bookingService.cancel(user.id, params.reference) };
  });

  router.get('/api/waitlist/mine', async ({ request }) => {
    const user = requireRole(requireUser(request), 'attendee');
    return { status: 200, body: { entries: await waitlistService.listMine(user.id) } };
  });

  router.post('/api/waitlist', async ({ request, body }) => {
    const user = requireRole(requireUser(request), 'attendee');
    return { status: 201, body: await waitlistService.join(user.id, body) };
  });

  router.post('/api/waitlist/:id/accept', async ({ request, params }) => {
    const user = requireRole(requireUser(request), 'attendee');
    return { status: 200, body: await waitlistService.accept(user.id, params.id) };
  });

  router.post('/api/checkin', async ({ request, body }) => {
    consume(checkinLimiter, request);
    requireRole(requireUser(request), 'staff');
    const result = await checkinService.checkIn(body?.ticketCode, body?.eventId);
    return { status: 200, body: result };
  });

  return router;
}
