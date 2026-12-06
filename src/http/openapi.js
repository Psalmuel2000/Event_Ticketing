// The API description in OpenAPI 3.1 format, served at GET /openapi.json.
// public/docs.html turns it into the readable docs at /docs.html.
// When you add or change a route in routes.js, change it here too:
// test/openapi.test.js fails if a documented route does not exist.

const json = (schema) => ({ content: { 'application/json': { schema } } });
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });

const errorResponse = (description, codes) => ({
  description: `${description} Possible codes: ${codes.map((code) => `\`${code}\``).join(', ')}.`,
  ...json(ref('Error')),
});

// Protected calls use a signed token returned by signup or login.
const asUser = [{ BearerAuth: [] }];
const anyone = [];
const eventIdParam = { name: 'id', in: 'path', required: true, description: 'Event id', schema: { type: 'string' } };
const referenceParam = {
  name: 'reference',
  in: 'path',
  required: true,
  description: 'Booking reference, for example `A4WMMBBT`',
  schema: { type: 'string' },
};

const errors = {
  validation: errorResponse('The input is missing or wrong.', ['VALIDATION', 'INVALID_JSON']),
  unauthenticated: errorResponse('A valid bearer token is required.', ['UNAUTHENTICATED']),
  forbidden: errorResponse('Your account role or ownership does not allow this action.', ['FORBIDDEN']),
  notFound: errorResponse('It does not exist (or is a draft you cannot see).', ['NOT_FOUND']),
};

export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'DSA 2.0 | Group 47 Event Ticketing API',
    version: '0.9.0',
    description: [
      'The Build 12 API: role-separated event and account management, individual paid tickets, per-ticket QR codes, refunds, waitlists, and event-assigned staff check-in.',
      '',
      'Since Build 5, data is stored in **SQLite** (`data/ticketing.db`) and survives a restart. When many people book the last seats at the same moment, exactly enough of them succeed and the rest get `SOLD_OUT`.',
      '',
      '**Authentication.** Sign up or log in, then send the returned token as `Authorization: Bearer <token>`. The browser also receives an HttpOnly session cookie for protected pages. Tokens expire after one hour.',
      '',
      '**Money** is always a whole number of the smallest unit (kobo or cents): `500000` is 5,000.00.',
      '',
      '**Errors** always have the same shape: `{ "error": { "code": "SOLD_OUT", "message": "..." } }`.',
    ].join('\n'),
  },
  servers: [{ url: '/', description: 'This server' }],
  tags: [
    { name: 'Accounts', description: 'Create accounts and authenticate with signed bearer tokens.' },
    { name: 'Events', description: 'Organizers create and publish events. Anyone can search published ones.' },
    { name: 'Bookings', description: 'Attendees book, pay and cancel. Paid cancellations use the event-time refund policy.' },
    { name: 'Waitlist', description: 'Attendees join sold-out tiers and accept timed seat offers.' },
    { name: 'Check-in', description: 'Organizers and assigned event staff admit paid tickets with signed ticket codes.' },
    { name: 'System' },
  ],
  paths: {
    '/api/auth/signup': {
      post: {
        tags: ['Accounts'],
        summary: 'Create an account',
        description: 'Creates an account with the selected attendee, organizer, or staff role; omitted role defaults to attendee. Staff need an organizer to assign them to an event before check-in. Passwords are stored as scrypt hashes and are never returned.',
        operationId: 'signup',
        security: anyone,
        requestBody: { required: true, ...json(ref('SignupRequest')) },
        responses: {
          201: { description: 'The account and signed bearer token.', ...json(ref('AuthSession')) },
          400: errors.validation,
          409: errorResponse('An account already uses this email.', ['EMAIL_TAKEN']),
        },
      },
    },
    '/api/auth/login': {
      post: {
        tags: ['Accounts'],
        summary: 'Log in',
        operationId: 'login',
        security: anyone,
        requestBody: { required: true, ...json(ref('LoginRequest')) },
        responses: {
          200: { description: 'The account and signed bearer token.', ...json(ref('AuthSession')) },
          400: errors.validation,
          401: errorResponse('The email or password is incorrect.', ['INVALID_CREDENTIALS']),
          429: errorResponse('Too many login attempts from this IP.', ['RATE_LIMITED']),
        },
      },
    },
    '/api/auth/me': {
      get: {
        tags: ['Accounts'],
        summary: 'Get the signed-in account',
        operationId: 'getCurrentUser',
        security: asUser,
        responses: {
          200: { description: 'The current account. Password data is never included.', ...json({ type: 'object', properties: { user: ref('User') } }) },
          401: errors.unauthenticated,
        },
      },
    },
    '/health': {
      get: {
        tags: ['System'],
        summary: 'Health check',
        operationId: 'health',
        security: anyone,
        responses: { 200: { description: 'The server is up.', ...json({ type: 'object', properties: { status: { const: 'ok' } } }) } },
      },
    },
    '/api/events/mine': {
      get: {
        tags: ['Events'],
        summary: 'List my events',
        description: 'Lists events owned by the signed-in organizer, including drafts.',
        operationId: 'listOrganizerEvents',
        security: asUser,
        responses: {
          200: { description: 'The organizer’s events.', ...json({ type: 'object', properties: { events: { type: 'array', items: ref('EventDetail') } } }) },
          401: errors.unauthenticated,
          403: errors.forbidden,
        },
      },
    },
    '/api/organizer/overview': {
      get: {
        tags: ['Events'],
        summary: 'Get my organizer dashboard summary',
        description: 'Returns counts, net revenue, available inventory and recent bookings for the signed-in organizer’s events only.',
        operationId: 'getOrganizerOverview',
        security: asUser,
        responses: {
          200: { description: 'Organizer-scoped overview and recent bookings.', ...json({ type: 'object', properties: { overview: ref('OrganizerOverview') } }) },
          401: errors.unauthenticated,
          403: errors.forbidden,
        },
      },
    },
    '/api/events': {
      post: {
        tags: ['Events'],
        summary: 'Create an event',
        description: 'Organizers can create a **draft** event that they own. Drafts are not on the public list. (S02)',
        operationId: 'createEvent',
        security: asUser,
        requestBody: { required: true, ...json(ref('NewEvent')) },
        responses: {
          201: { description: 'The new draft event.', ...json(ref('EventDetail')) },
          400: errors.validation,
          401: errors.unauthenticated,
          403: errors.forbidden,
        },
      },
      get: {
        tags: ['Events'],
        summary: 'Search published events',
        description: 'Search, filter and sort **published** events. Every parameter is optional. (S05)',
        operationId: 'searchEvents',
        security: anyone,
        parameters: [
          { name: 'q', in: 'query', description: 'Text in the title or venue, ignoring case.', schema: { type: 'string' } },
          { name: 'city', in: 'query', description: 'Exact city, ignoring case.', schema: { type: 'string' }, example: 'lagos' },
          { name: 'category', in: 'query', description: 'Exact event category, ignoring case.', schema: { type: 'string' } },
          { name: 'from', in: 'query', description: 'Earliest start, inclusive.', schema: { type: 'string', format: 'date' } },
          {
            name: 'to',
            in: 'query',
            description: 'Latest start, inclusive. A date-only value includes the whole day.',
            schema: { type: 'string', format: 'date' },
          },
          {
            name: 'maxPriceCents',
            in: 'query',
            description: 'Cheapest tier must cost at most this. Events with no tiers are left out.',
            schema: { type: 'integer', minimum: 0 },
          },
          { name: 'onlyAvailable', in: 'query', description: 'Only events with seats left.', schema: { type: 'boolean' } },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['date', 'newest', 'price', 'availability'], default: 'date' } },
        ],
        responses: {
          200: {
            description: 'Matching events. Ties are broken by title, then id.',
            ...json({ type: 'object', properties: { events: { type: 'array', items: ref('EventSummary') } } }),
          },
          400: errors.validation,
        },
      },
    },
    '/api/events/{id}': {
      get: {
        tags: ['Events'],
        summary: 'View an event',
        description: 'A published event, or your own draft. Includes each tier with its seats left.',
        operationId: 'getEvent',
        // Anyone can view a published event; a bearer token also permits viewing your own draft.
        security: [{}, { BearerAuth: [] }],
        parameters: [eventIdParam],
        responses: {
          200: { description: 'The event and its tiers.', ...json(ref('EventDetail')) },
          401: errors.unauthenticated,
          404: errors.notFound,
        },
      },
    },
    '/api/events/{id}/bookings': {
      get: {
        tags: ['Events'],
        summary: 'List attendees for my event',
        description: 'Returns every booking for an event owned by the signed-in organizer, with the event ID for staff cross-checking. Attendee email addresses and account IDs are not exposed.',
        operationId: 'listEventBookings',
        security: asUser,
        parameters: [eventIdParam],
        responses: {
          200: { description: 'All bookings for this organizer-owned event.', ...json({ type: 'object', properties: { bookings: { type: 'array', items: ref('OrganizerEventBooking') } } }) },
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
        },
      },
    },
    '/api/events/{id}/tiers': {
      post: {
        tags: ['Events'],
        summary: 'Add a ticket tier',
        description: 'Only the organizer of the event can add tiers. (S03)',
        operationId: 'addTier',
        security: asUser,
        parameters: [eventIdParam],
        requestBody: { required: true, ...json(ref('NewTier')) },
        responses: {
          201: { description: 'The new tier, with 0 sold.', ...json(ref('Tier')) },
          400: errors.validation,
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
        },
      },
    },
    '/api/events/{id}/publish': {
      post: {
        tags: ['Events'],
        summary: 'Publish an event',
        description: 'Puts the event on the public list. It needs at least one tier. (S04)',
        operationId: 'publishEvent',
        security: asUser,
        parameters: [eventIdParam],
        responses: {
          200: { description: 'The published event.', ...json(ref('EventDetail')) },
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
          409: errorResponse('The event has no tiers.', ['INVALID_STATE']),
        },
      },
    },
    '/api/events/{id}/unpublish': {
      post: {
        tags: ['Events'],
        summary: 'Unpublish an event',
        description: 'Takes the event off the public list and makes it a draft again. (S04)',
        operationId: 'unpublishEvent',
        security: asUser,
        parameters: [eventIdParam],
        responses: {
          200: { description: 'The event, now a draft.', ...json(ref('EventDetail')) },
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
        },
      },
    },
    '/api/bookings': {
      get: {
        tags: ['Bookings'],
        summary: 'List my bookings',
        description: 'Lists bookings belonging to the signed-in attendee or organizer account.',
        operationId: 'listMyBookings',
        security: asUser,
        responses: {
          200: { description: 'The attendee’s bookings.', ...json({ type: 'object', properties: { bookings: { type: 'array', items: ref('Booking') } } }) },
          401: errors.unauthenticated,
          403: errors.forbidden,
        },
      },
      post: {
        tags: ['Bookings'],
        summary: 'Book tickets',
        description: 'Attendees only: holds seats in a tier of a published event. Organizers and staff cannot book tickets. The booking starts as `pending`. (S06)',
        operationId: 'book',
        security: asUser,
        requestBody: { required: true, ...json(ref('NewBooking')) },
        responses: {
          201: { description: 'The pending booking.', ...json(ref('Booking')) },
          400: errors.validation,
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
          409: errorResponse('Not enough seats left, or the event is not published.', ['SOLD_OUT', 'INVALID_STATE']),
        },
      },
    },
    '/api/bookings/{reference}': {
      get: {
        tags: ['Bookings'],
        summary: 'View a booking',
        operationId: 'getBooking',
        security: asUser,
        parameters: [referenceParam],
        responses: {
          200: { description: 'The booking.', ...json(ref('Booking')) },
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
        },
      },
    },
    '/api/bookings/{reference}/ticket-token': {
      get: {
        tags: ['Bookings'],
        summary: 'Get the signed code for a paid ticket',
        description: 'Only the attendee who owns a paid booking can request an HMAC-signed code for one ticket in that booking. The token is bound to that ticket ID, booking reference and event ID, with an issued-at time; it contains no personal data.',
        operationId: 'getTicketToken',
        security: asUser,
        parameters: [referenceParam, {
          name: 'ticketId', in: 'query', required: true,
          description: 'The individual ticket ID to encode. A booking with multiple seats has one code per ticket.',
          schema: { type: 'string', format: 'uuid' },
        }],
        responses: {
          200: { description: 'A signed code suitable for encoding as a QR code.', ...json(ref('TicketToken')) },
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
          409: errorResponse('Only a paid booking has ticket codes.', ['INVALID_STATE']),
        },
      },
    },
    '/api/bookings/{reference}/pay': {
      post: {
        tags: ['Bookings'],
        summary: 'Pay for a booking (mock)',
        description: [
          'Attendees only: pays a `pending` booking with a mock payment token. Organizers and staff cannot pay for ticket bookings. No card number is ever sent. (S07)',
          '',
          '- `tok_success` pays.',
          '- `tok_declined` is declined: you get `402 PAYMENT_DECLINED`, the booking stays pending, and you can try again.',
          '',
          'Paying a paid or cancelled booking is refused with `INVALID_TRANSITION`, and the card is never charged twice.',
        ].join('\n'),
        operationId: 'pay',
        security: asUser,
        parameters: [referenceParam],
        requestBody: {
          required: true,
          ...json({
            type: 'object',
            required: ['paymentToken'],
            properties: { paymentToken: { type: 'string', enum: ['tok_success', 'tok_declined'] } },
          }),
        },
        responses: {
          200: { description: 'The booking, now paid.', ...json(ref('Booking')) },
          400: errors.validation,
          401: errors.unauthenticated,
          402: errorResponse('The mock card was declined.', ['PAYMENT_DECLINED']),
          403: errors.forbidden,
          404: errors.notFound,
          409: errorResponse('The booking is already paid, cancelled or expired.', ['INVALID_TRANSITION', 'BOOKING_EXPIRED']),
        },
      },
    },
    '/api/bookings/{reference}/cancel': {
      post: {
        tags: ['Bookings'],
        summary: 'Cancel a booking',
        description: 'Cancels a pending booking or refunds a paid booking according to the time remaining before the event. Seats are released once.',
        operationId: 'cancel',
        security: asUser,
        parameters: [referenceParam],
        responses: {
          200: { description: 'The booking is cancelled or refunded.', ...json(ref('Booking')) },
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
          409: errorResponse('The event has started or the booking cannot be cancelled.', ['EVENT_STARTED', 'INVALID_TRANSITION']),
          502: errorResponse('The mock payment gateway could not complete the refund.', ['REFUND_FAILED']),
        },
      },
    },
    '/api/bookings/{reference}/cancellation-quote': {
      get: {
        tags: ['Bookings'],
        summary: 'Preview a cancellation refund',
        operationId: 'getCancellationQuote',
        security: asUser,
        parameters: [referenceParam],
        responses: {
          200: { description: 'The whole-cent refund amount for this booking.', ...json(ref('RefundQuote')) },
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
          409: errorResponse('The event has started or the booking cannot be cancelled.', ['EVENT_STARTED', 'INVALID_TRANSITION']),
        },
      },
    },
    '/api/waitlist/mine': {
      get: {
        tags: ['Waitlist'],
        summary: 'List my waitlist entries and active offers',
        operationId: 'listMyWaitlist',
        security: asUser,
        responses: {
          200: { description: 'The current attendee’s waitlist entries.', ...json({ type: 'object', properties: { entries: { type: 'array', items: ref('WaitlistEntry') } } }) },
          401: errors.unauthenticated,
          403: errors.forbidden,
        },
      },
    },
    '/api/waitlist': {
      post: {
        tags: ['Waitlist'],
        summary: 'Join a sold-out ticket tier waitlist',
        description: 'Attendees only. Organizers and staff cannot join a waitlist.',
        operationId: 'joinWaitlist',
        security: asUser,
        requestBody: { required: true, ...json(ref('NewWaitlistEntry')) },
        responses: {
          201: { description: 'The new entry at the end of the queue.', ...json(ref('WaitlistEntry')) },
          400: errors.validation,
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
          409: errorResponse('The tier is not sold out or this attendee is already waiting.', ['NOT_SOLD_OUT', 'ALREADY_ON_WAITLIST']),
        },
      },
    },
    '/api/waitlist/{id}/accept': {
      post: {
        tags: ['Waitlist'],
        summary: 'Accept a timed seat offer',
        description: 'Attendees only. Accepting an offer creates a pending booking.',
        operationId: 'acceptWaitlistOffer',
        security: asUser,
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'A pending booking using the held seats.', ...json(ref('Booking')) },
          401: errors.unauthenticated,
          403: errors.forbidden,
          404: errors.notFound,
          409: errorResponse('The offer expired or is no longer active.', ['OFFER_EXPIRED', 'INVALID_STATE']),
        },
      },
    },
    '/api/checkin': {
      post: {
        tags: ['Check-in'],
        summary: 'Check in a ticket',
        description: 'The event organizer or assigned staff can check in tickets. Staff with category-scoped assignments can admit only those ticket categories. Supply either the signed QR code or the exact Ticket ID printed on the attendee ticket. Signed codes are signature-verified; both inputs are checked against the paid booking and unused ticket record, and one conditional database UPDATE admits at most one simultaneous scan.',
        operationId: 'checkInTicket',
        security: asUser,
        requestBody: { required: true, ...json(ref('CheckinRequest')) },
        responses: {
          200: { description: 'The ticket was admitted.', ...json(ref('CheckinResult')) },
          400: errorResponse('The signed code or Ticket ID is invalid.', ['INVALID', 'VALIDATION']),
          401: errors.unauthenticated,
          403: errors.forbidden,
          409: errorResponse('The code was used already, belongs to another event, or has been cancelled or refunded.', ['DUPLICATE', 'EVENT_MISMATCH', 'ADMISSION_REJECTED']),
          429: errorResponse('Too many check-in attempts from this IP.', ['RATE_LIMITED']),
        },
      },
    },
  },
  components: {
    securitySchemes: {
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Use the signed token from signup or login. Tokens expire after one hour.',
      },
    },
    schemas: {
      User: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          email: { type: 'string', format: 'email' },
          role: { type: 'string', enum: ['attendee', 'organizer', 'staff'] },
          name: { type: 'string' },
          phone: { type: 'string' },
        },
      },
      SignupRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          name: { type: 'string', maxLength: 100 },
          role: { type: 'string', enum: ['attendee', 'organizer', 'staff'], default: 'attendee' },
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8, writeOnly: true },
        },
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string', writeOnly: true },
        },
      },
      AuthSession: {
        type: 'object',
        properties: {
          user: ref('User'),
          token: { type: 'string', description: 'Signed bearer token; expires in one hour.' },
        },
      },
      Error: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: { type: 'string', example: 'SOLD_OUT' },
              message: { type: 'string', example: 'Only 1 ticket(s) left in General' },
              firstUsedAt: { type: 'string', format: 'date-time', description: 'Included for duplicate check-in attempts.' },
            },
          },
        },
      },
      NewEvent: {
        type: 'object',
        required: ['title', 'city', 'startsAt'],
        properties: {
          title: { type: 'string', example: 'Lagos Tech Meetup' },
          city: { type: 'string', example: 'Lagos' },
          venue: { type: 'string', example: 'Landmark Centre' },
          startsAt: { type: 'string', format: 'date-time', example: '2026-12-05T17:00:00Z' },
          description: { type: 'string', maxLength: 2000 },
          category: { type: 'string', maxLength: 80, example: 'Music' },
        },
      },
      EventSummary: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          city: { type: 'string' },
          venue: { type: 'string' },
          startsAt: { type: 'string', format: 'date-time' },
          status: { type: 'string', enum: ['draft', 'published'] },
          tierCount: { type: 'integer' },
          minPriceCents: { type: ['integer', 'null'], description: 'Price of the cheapest tier, or null with no tiers.' },
          seatsLeft: { type: 'integer', description: 'Seats left across all tiers.' },
          description: { type: 'string' },
          category: { type: 'string' },
          bannerUrl: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      EventDetail: {
        allOf: [
          ref('EventSummary'),
          {
            type: 'object',
            properties: { organizerId: { type: 'string' }, bannerUrl: { type: 'string' }, tiers: { type: 'array', items: ref('Tier') } },
          },
        ],
      },
      OrganizerOverview: {
        type: 'object',
        properties: {
          totalEvents: { type: 'integer' },
          publishedEvents: { type: 'integer' },
          totalBookings: { type: 'integer' },
          revenueCents: { type: 'integer', description: 'Net demo revenue after refunds, across the organizer’s events.' },
          seatsAvailable: { type: 'integer' },
          recentBookings: { type: 'array', items: ref('OrganizerBookingSummary') },
        },
      },
      OrganizerBookingSummary: {
        type: 'object',
        properties: {
          reference: { type: 'string' },
          eventId: { type: 'string' },
          eventTitle: { type: 'string' },
          tierName: { type: 'string' },
          attendeeName: { type: 'string', description: 'Name supplied at signup, if available.' },
          quantity: { type: 'integer' },
          amountCents: { type: 'integer' },
          status: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      OrganizerEventBooking: {
        type: 'object',
        properties: {
          reference: { type: 'string' },
          eventId: { type: 'string' },
          eventTitle: { type: 'string' },
          attendeeName: { type: 'string', description: 'Name supplied at signup, if available.' },
          tierName: { type: 'string' },
          quantity: { type: 'integer' },
          amountCents: { type: 'integer' },
          status: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' },
          checkedInAt: { type: ['string', 'null'], format: 'date-time' },
        },
      },
      NewTier: {
        type: 'object',
        required: ['name', 'priceCents', 'capacity'],
        properties: {
          name: { type: 'string', example: 'General' },
          priceCents: { type: 'integer', minimum: 0, example: 500000 },
          capacity: { type: 'integer', minimum: 1, example: 100 },
          maxPerBooking: { type: 'integer', minimum: 1, maximum: 10, default: 10 },
        },
      },
      Tier: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          eventId: { type: 'string' },
          name: { type: 'string' },
          priceCents: { type: 'integer' },
          capacity: { type: 'integer' },
          sold: { type: 'integer' },
          seatsLeft: { type: 'integer' },
          maxPerBooking: { type: 'integer', minimum: 1, maximum: 10 },
        },
      },
      NewBooking: {
        type: 'object',
        required: ['tierId', 'quantity'],
        properties: { tierId: { type: 'string' }, quantity: { type: 'integer', minimum: 1, maximum: 10, example: 2 } },
      },
      TicketToken: {
        type: 'object',
        required: ['ticketId', 'ticketCode'],
        properties: {
          ticketId: { type: 'string', format: 'uuid' },
          ticketCode: { type: 'string', description: 'HMAC-SHA256 signature over ticketId, booking reference, eventId and iat; no personal data is included.' },
        },
      },
      CheckinRequest: {
        type: 'object',
        required: ['ticketCode', 'eventId'],
        properties: {
          ticketCode: { type: 'string', description: 'Either the signed QR ticket code or the exact Ticket ID printed on the attendee ticket.' },
          eventId: { type: 'string' },
        },
      },
      CheckinResult: {
        type: 'object',
        properties: {
          status: { const: 'admitted' },
          ticketId: { type: 'string', format: 'uuid' },
          bookingReference: { type: 'string' },
          eventId: { type: 'string' },
          checkedInAt: { type: 'string', format: 'date-time' },
          attendeeName: { type: 'string' },
          eventTitle: { type: 'string' },
          tierName: { type: 'string' },
          bookingStatus: { type: 'string', enum: ['checked_in', 'paid'] },
        },
      },
      NewWaitlistEntry: {
        type: 'object',
        required: ['tierId', 'quantity'],
        properties: { tierId: { type: 'string' }, quantity: { type: 'integer', minimum: 1, maximum: 10 } },
      },
      WaitlistEntry: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          tierId: { type: 'string' },
          quantity: { type: 'integer' },
          status: { type: 'string', enum: ['waiting', 'offered', 'accepted', 'expired'] },
          joinedAt: { type: 'string', format: 'date-time' },
          offerExpiresAt: { type: 'string', format: 'date-time' },
          bookingReference: { type: 'string' },
        },
      },
      RefundQuote: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['pending', 'paid'] },
          amountCents: { type: 'integer' },
          refundCents: { type: 'integer' },
        },
      },
      Booking: {
        type: 'object',
        properties: {
          reference: { type: 'string', example: 'A4WMMBBT' },
          eventId: { type: 'string' },
          tierId: { type: 'string' },
          quantity: { type: 'integer' },
          amountCents: { type: 'integer', description: 'Tier price times quantity.' },
          status: { type: 'string', enum: ['pending', 'paid', 'cancelled', 'refunded', 'checked_in'] },
          createdAt: { type: 'string', format: 'date-time' },
          paidAt: { type: 'string', format: 'date-time' },
          cancelledAt: { type: 'string', format: 'date-time' },
          holdUntil: { type: 'string', format: 'date-time' },
          refundCents: { type: 'integer' },
          refundedAt: { type: 'string', format: 'date-time' },
          event: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              category: { type: 'string' },
              description: { type: 'string' },
              city: { type: 'string' },
              venue: { type: 'string' },
              startsAt: { type: 'string', format: 'date-time' },
            },
          },
          tier: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              priceCents: { type: 'integer' },
            },
          },
        },
      },
    },
  },
};

// Role-separated organizer operations are served at /openapi.json and rendered by /docs.
Object.assign(openApiDocument.paths, {
  '/api/auth/logout': {
    post: {
      tags: ['Accounts'], summary: 'Log out', operationId: 'logout', security: anyone,
      description: 'Clears the browser session cookie. The client also clears its bearer token.',
      responses: { 200: { description: 'The session was cleared.', ...json({ type: 'object', properties: { loggedOut: { const: true } } }) } },
    },
  },
  '/api/events/{id}': {
    ...openApiDocument.paths['/api/events/{id}'],
    patch: {
      tags: ['Events'], summary: 'Edit my event', operationId: 'updateOwnEvent', security: asUser,
      description: 'Organizers can edit only events they own.',
      parameters: [eventIdParam], requestBody: { required: true, ...json(ref('EventUpdate')) },
      responses: { 200: { description: 'The updated event.', ...json(ref('EventDetail')) }, 400: errors.validation, 401: errors.unauthenticated, 403: errors.forbidden, 404: errors.notFound },
    },
    delete: {
      tags: ['Events'], summary: 'Delete my event', operationId: 'deleteOwnEvent', security: asUser,
      description: 'Organizers can permanently delete only events they own after every booking has been cancelled or refunded. The deletion also removes those cancelled/refunded booking and ticket records, ticket tiers, waitlist entries, staff assignments and the uploaded banner. Pending, paid or checked-in bookings block deletion.',
      parameters: [eventIdParam],
      responses: {
        200: { description: 'The event and its dependent event data were deleted.', ...json({ type: 'object', required: ['deleted', 'eventId'], properties: { deleted: { const: true }, eventId: { type: 'string' } } }) },
        401: errors.unauthenticated, 403: errors.forbidden, 404: errors.notFound,
        409: errorResponse('Pending, paid or checked-in bookings remain. Attendees must cancel/refund pending or paid bookings; checked-in bookings prevent deletion.', ['EVENT_HAS_ACTIVE_BOOKINGS']),
      },
    },
  },
  '/api/events/{id}/bookings': {
    ...openApiDocument.paths['/api/events/{id}/bookings'],
    get: {
      ...openApiDocument.paths['/api/events/{id}/bookings'].get,
      description: 'Organizers can view bookings for their own events. Attendee email addresses and account IDs are not exposed.',
    },
  },
  '/api/events/{id}/banner': {
    post: {
      tags: ['Events'], summary: 'Upload or replace an event banner', operationId: 'uploadEventBanner', security: asUser,
      description: 'Organizer-owned events only. Accepts PNG, JPEG or WebP data URLs up to 2 MB.',
      parameters: [eventIdParam], requestBody: { required: true, ...json(ref('BannerUpload')) },
      responses: { 200: { description: 'The updated event.', ...json(ref('EventDetail')) }, 400: errors.validation, 401: errors.unauthenticated, 403: errors.forbidden, 404: errors.notFound },
    },
    delete: {
      tags: ['Events'], summary: 'Remove an event banner', operationId: 'removeEventBanner', security: asUser, parameters: [eventIdParam],
      responses: { 200: { description: 'The updated event.', ...json(ref('EventDetail')) }, 401: errors.unauthenticated, 403: errors.forbidden, 404: errors.notFound },
    },
  },
  '/api/events/{id}/tiers/{tierId}': {
    patch: {
      tags: ['Events'], summary: 'Edit a ticket tier', operationId: 'updateTier', security: asUser,
      parameters: [eventIdParam, { name: 'tierId', in: 'path', required: true, schema: { type: 'string' } }],
      requestBody: { required: true, ...json(ref('TierUpdate')) },
      responses: { 200: { description: 'The updated tier.', ...json(ref('Tier')) }, 400: errors.validation, 401: errors.unauthenticated, 403: errors.forbidden, 404: errors.notFound },
    },
  },
});

Object.assign(openApiDocument.components.schemas, {
  EventUpdate: {
    type: 'object', minProperties: 1,
    properties: {
      title: { type: 'string', maxLength: 160 }, city: { type: 'string', maxLength: 120 },
      venue: { type: 'string', maxLength: 200 }, startsAt: { type: 'string', format: 'date-time' },
      description: { type: 'string', maxLength: 2000 }, category: { type: 'string', maxLength: 80 },
    },
  },
  TierUpdate: {
    type: 'object', minProperties: 1,
    properties: {
      name: { type: 'string' }, priceCents: { type: 'integer', minimum: 0 }, capacity: { type: 'integer', minimum: 1 },
      maxPerBooking: { type: 'integer', minimum: 1, maximum: 10 },
    },
  },
  BannerUpload: {
    type: 'object', required: ['dataUrl'], properties: { dataUrl: { type: 'string', description: 'PNG, JPEG or WebP data URL; maximum image size 2 MB.' } },
  },
});

Object.assign(openApiDocument.paths, {
  '/api/tickets': {
    get: {
      tags: ['Bookings'], summary: 'List my individual tickets', operationId: 'listMyTickets', security: asUser,
      description: 'Lists only the signed-in attendee’s tickets. A paid booking with quantity three returns three separate ticket IDs and QR codes. Cancelled and refunded tickets have no ticketCode.',
      responses: {
        200: { description: 'The caller’s individual tickets.', ...json({ type: 'object', properties: { tickets: { type: 'array', items: ref('DigitalTicket') } } }) },
        401: errors.unauthenticated, 403: errors.forbidden,
      },
    },
  },
  '/api/checkin/events': {
    get: {
      tags: ['Check-in'], summary: 'List events available for my check-in role', operationId: 'listCheckinEvents', security: asUser,
      description: 'Organizers receive their own events. Staff receive events assigned by the organizer and only the ticket categories they may check in.',
      responses: {
        200: { description: 'Events available to this checker.', ...json({ type: 'object', properties: { events: { type: 'array', items: ref('EventDetail') } } }) },
        401: errors.unauthenticated, 403: errors.forbidden,
      },
    },
  },
  '/api/events/{id}/staff': {
    get: {
      tags: ['Events'], summary: 'List staff assignments for my event', operationId: 'listEventStaff', security: asUser,
      description: 'The event owner can see whole-event and ticket-category staff assignments.',
      parameters: [eventIdParam],
      responses: {
        200: { description: 'Staff assignment states.', ...json({ type: 'object', properties: { staff: { type: 'array', items: ref('EventStaff') } } }) },
        401: errors.unauthenticated, 403: errors.forbidden, 404: errors.notFound,
      },
    },
    post: {
      tags: ['Events'], summary: 'Assign staff to my event', operationId: 'assignStaffToEvent', security: asUser,
      description: 'The event owner can assign an existing staff account to the whole event. Category-scoped assignments, when present, limit that staff member to those categories.',
      parameters: [eventIdParam], requestBody: { required: true, ...json(ref('EventStaffRequest')) },
      responses: {
        201: { description: 'The assignment.', ...json(ref('EventStaffAssignment')) },
        400: errors.validation, 401: errors.unauthenticated, 403: errors.forbidden, 404: errors.notFound,
      },
    },
  },
  '/api/events/{id}/staff/{userId}': {
    delete: {
      tags: ['Events'], summary: 'Remove staff from my event', operationId: 'removeStaffFromEvent', security: asUser,
      parameters: [eventIdParam, { name: 'userId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'The assignment was removed.', ...json({ type: 'object', properties: { removed: { const: true }, staffId: { type: 'string' }, eventId: { type: 'string' } } }) },
        401: errors.unauthenticated, 403: errors.forbidden, 404: errors.notFound,
      },
    },
  },
  '/api/events/{id}/tiers/{tierId}/staff': {
    post: {
      tags: ['Events'], summary: 'Assign staff to one ticket category', operationId: 'assignStaffToTier', security: asUser,
      description: 'The event owner can assign an existing staff account to this ticket category. If the staff member has category-scoped assignments in the event, they can check in only assigned categories.',
      parameters: [eventIdParam, { name: 'tierId', in: 'path', required: true, schema: { type: 'string' } }],
      requestBody: { required: true, ...json(ref('EventStaffRequest')) },
      responses: {
        201: { description: 'The ticket-category assignment.', ...json({ type: 'object', properties: { staffId: { type: 'string' }, eventId: { type: 'string' }, tierId: { type: 'string' }, assignedAt: { type: 'string', format: 'date-time' } } }) },
        400: errors.validation, 401: errors.unauthenticated, 403: errors.forbidden, 404: errors.notFound,
      },
    },
  },
  '/api/events/{id}/tiers/{tierId}/staff/{userId}': {
    delete: {
      tags: ['Events'], summary: 'Remove staff from one ticket category', operationId: 'removeStaffFromTier', security: asUser,
      parameters: [eventIdParam, { name: 'tierId', in: 'path', required: true, schema: { type: 'string' } }, { name: 'userId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'The ticket-category assignment was removed.', ...json({ type: 'object', properties: { removed: { const: true }, staffId: { type: 'string' }, eventId: { type: 'string' }, tierId: { type: 'string' } } }) },
        401: errors.unauthenticated, 403: errors.forbidden, 404: errors.notFound,
      },
    },
  },
});

Object.assign(openApiDocument.components.schemas, {
  DigitalTicket: {
    type: 'object', required: ['ticketId', 'bookingReference', 'attendeeId', 'eventId', 'tierId', 'status', 'issuedAt'],
    properties: {
      ticketId: { type: 'string', format: 'uuid' }, bookingReference: { type: 'string' }, attendeeId: { type: 'string' },
      eventId: { type: 'string' }, tierId: { type: 'string' }, status: { type: 'string', enum: ['valid', 'checked_in', 'cancelled', 'refunded'] },
      issuedAt: { type: 'string', format: 'date-time' }, checkedInAt: { type: ['string', 'null'], format: 'date-time' },
      attendeeName: { type: 'string' }, ticketCode: { type: 'string', description: 'Present only while the ticket belongs to a paid, non-cancelled booking. Signed payload contains ticketId, booking reference, eventId and iat only.' },
      event: { type: ['object', 'null'], properties: { id: { type: 'string' }, title: { type: 'string' }, startsAt: { type: 'string', format: 'date-time' }, venue: { type: 'string' }, city: { type: 'string' }, category: { type: 'string' }, bannerUrl: { type: 'string' } } },
      tier: { type: ['object', 'null'], properties: { id: { type: 'string' }, name: { type: 'string' }, priceCents: { type: 'integer' } } },
    },
  },
  EventStaff: {
    type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, email: { type: 'string', format: 'email' }, assigned: { type: 'boolean', description: 'Whether staff are assigned to every category in the event.' }, assignedAt: { type: ['string', 'null'], format: 'date-time' }, assignedTierIds: { type: 'array', items: { type: 'string' }, description: 'Categories that restrict this staff member when at least one is assigned.' } },
  },
  EventStaffRequest: { type: 'object', required: ['userId'], properties: { userId: { type: 'string', description: 'An existing account whose current role is staff.' } } },
  EventStaffAssignment: { type: 'object', properties: { staffId: { type: 'string' }, eventId: { type: 'string' }, assignedAt: { type: 'string', format: 'date-time' } } },
});
