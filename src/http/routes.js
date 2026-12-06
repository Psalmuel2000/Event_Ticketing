// API routes translate HTTP requests into service calls and back into HTTP.

import { requireRole, requireUser, optionalUser } from './guards.js';
import { openApiDocument } from './openapi.js';
import { DomainError } from '../domain/errors.js';
import { createRateLimiter } from '../lib/rateLimit.js';
import { clearSessionCookie, sessionCookie } from './sessionCookie.js';

function toNumber(value) {
  return value === undefined || value === '' ? undefined : Number(value);
}

function searchCriteria(query) {
  return {
    q: query.q,
    city: query.city,
    category: query.category,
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

  router.post('/api/auth/signup', async ({ request, body }) => {
    const session = await authService.signup(body);
    return {
      status: 201,
      body: session,
      headers: { 'set-cookie': sessionCookie(session.token, request) },
    };
  });

  router.post('/api/auth/login', async ({ request, body }) => {
    consume(loginLimiter, request);
    const session = await authService.login(body);
    return {
      status: 200,
      body: session,
      headers: { 'set-cookie': sessionCookie(session.token, request) },
    };
  });

  router.post('/api/auth/logout', async ({ request }) => ({
    status: 200,
    body: { loggedOut: true },
    headers: { 'set-cookie': clearSessionCookie(request) },
  }));

  router.get('/api/auth/me', async ({ request }) => {
    const user = await requireUser(request, authService);
    return { status: 200, body: { user: await authService.getMe(user.id) } };
  });

  router.get('/api/events', async ({ query }) => ({
    status: 200,
    body: { events: await eventService.searchPublishedEvents(searchCriteria(query), query.sort || 'date') },
  }));

  // Register this fixed path before /api/events/:id so "mine" is not an id.
  router.get('/api/events/mine', async ({ request }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return { status: 200, body: { events: await eventService.listOrganizerEvents(user.id) } };
  });

  router.get('/api/events/:id/bookings', async ({ request, params }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return { status: 200, body: { bookings: await eventService.listOrganizerEventBookings(user.id, params.id) } };
  });

  router.get('/api/events/:id/staff', async ({ request, params }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return { status: 200, body: { staff: await eventService.listEventStaff(user.id, params.id) } };
  });

  router.post('/api/events/:id/staff', async ({ request, params, body }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return {
      status: 201,
      body: await eventService.assignStaffToEvent(user.id, params.id, body?.userId),
    };
  });

  router.delete('/api/events/:id/staff/:userId', async ({ request, params }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return {
      status: 200,
      body: await eventService.removeStaffFromEvent(user.id, params.id, params.userId),
    };
  });

  router.post('/api/events/:id/tiers/:tierId/staff', async ({ request, params, body }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return {
      status: 201,
      body: await eventService.assignStaffToTier(user.id, params.id, params.tierId, body?.userId),
    };
  });

  router.delete('/api/events/:id/tiers/:tierId/staff/:userId', async ({ request, params }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return {
      status: 200,
      body: await eventService.removeStaffFromTier(user.id, params.id, params.tierId, params.userId),
    };
  });

  router.get('/api/organizer/overview', async ({ request }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return { status: 200, body: { overview: await eventService.getOrganizerOverview(user.id) } };
  });

  router.post('/api/events', async ({ request, body }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return { status: 201, body: await eventService.createEvent(user.id, body) };
  });

  router.get('/api/events/:id', async ({ request, params }) => {
    const user = await optionalUser(request, authService);
    return { status: 200, body: await eventService.getEvent(user?.id, params.id) };
  });

  router.patch('/api/events/:id', async ({ request, params, body }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return { status: 200, body: await eventService.updateOwnEvent(user.id, params.id, body) };
  });

  router.delete('/api/events/:id', async ({ request, params }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return { status: 200, body: await eventService.deleteOwnEvent(user.id, params.id) };
  });

  router.post('/api/events/:id/banner', async ({ request, params, body }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return { status: 200, body: await eventService.uploadBanner(user.id, params.id, body?.dataUrl) };
  });

  router.delete('/api/events/:id/banner', async ({ request, params }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return { status: 200, body: await eventService.removeBanner(user.id, params.id) };
  });

  router.post('/api/events/:id/tiers', async ({ request, params, body }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return { status: 201, body: await eventService.addTier(user.id, params.id, body) };
  });

  router.patch('/api/events/:id/tiers/:tierId', async ({ request, params, body }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return { status: 200, body: await eventService.updateTier(user.id, params.id, params.tierId, body) };
  });

  router.post('/api/events/:id/publish', async ({ request, params }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return { status: 200, body: await eventService.publishEvent(user.id, params.id) };
  });

  router.post('/api/events/:id/unpublish', async ({ request, params }) => {
    const user = requireRole(await requireUser(request, authService), 'organizer');
    return { status: 200, body: await eventService.unpublishEvent(user.id, params.id) };
  });

  router.get('/api/bookings', async ({ request }) => {
    const user = requireRole(await requireUser(request, authService), 'attendee', 'organizer');
    return { status: 200, body: { bookings: await bookingService.listBookings(user.id) } };
  });

  router.get('/api/tickets', async ({ request }) => {
    const user = requireRole(await requireUser(request, authService), 'attendee', 'organizer');
    return { status: 200, body: { tickets: await bookingService.listMyTickets(user.id) } };
  });

  router.post('/api/bookings', async ({ request, body }) => {
    const user = requireRole(await requireUser(request, authService), 'attendee');
    return { status: 201, body: await bookingService.book(user.id, body) };
  });

  router.get('/api/bookings/:reference', async ({ request, params }) => {
    const user = requireRole(await requireUser(request, authService), 'attendee', 'organizer');
    return { status: 200, body: await bookingService.getBooking(user.id, params.reference) };
  });

  router.get('/api/bookings/:reference/ticket-token', async ({ request, params, query }) => {
    const user = requireRole(await requireUser(request, authService), 'attendee', 'organizer');
    return { status: 200, body: await bookingService.getTicketToken(user.id, params.reference, query.ticketId) };
  });

  router.get('/api/bookings/:reference/cancellation-quote', async ({ request, params }) => {
    const user = requireRole(await requireUser(request, authService), 'attendee', 'organizer');
    return { status: 200, body: await bookingService.cancellationQuote(user.id, params.reference) };
  });

  router.post('/api/bookings/:reference/pay', async ({ request, params, body }) => {
    const user = requireRole(await requireUser(request, authService), 'attendee');
    return { status: 200, body: await bookingService.pay(user.id, params.reference, body) };
  });

  router.post('/api/bookings/:reference/cancel', async ({ request, params }) => {
    const user = requireRole(await requireUser(request, authService), 'attendee', 'organizer');
    return { status: 200, body: await bookingService.cancel(user.id, params.reference) };
  });

  router.get('/api/waitlist/mine', async ({ request }) => {
    const user = requireRole(await requireUser(request, authService), 'attendee', 'organizer');
    return { status: 200, body: { entries: await waitlistService.listMine(user.id) } };
  });

  router.post('/api/waitlist', async ({ request, body }) => {
    const user = requireRole(await requireUser(request, authService), 'attendee');
    return { status: 201, body: await waitlistService.join(user.id, body) };
  });

  router.post('/api/waitlist/:id/accept', async ({ request, params }) => {
    const user = requireRole(await requireUser(request, authService), 'attendee');
    return { status: 200, body: await waitlistService.accept(user.id, params.id) };
  });

  router.get('/api/checkin/events', async ({ request }) => {
    const user = requireRole(await requireUser(request, authService), 'staff', 'organizer');
    return { status: 200, body: { events: await eventService.listCheckinEvents(user.id, user.role) } };
  });

  router.post('/api/checkin', async ({ request, body }) => {
    consume(checkinLimiter, request);
    const user = requireRole(await requireUser(request, authService), 'staff', 'organizer');
    const result = await checkinService.checkIn(body?.ticketCode, body?.eventId, user);
    return { status: 200, body: result };
  });

  return router;
}
