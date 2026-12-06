# Security checklist (Build 12)

- [x] Passwords use salted `scrypt` hashes and are never returned in API responses.
- [x] Login tokens are signed HS256 bearer tokens with an expiry and server-side role checks.
- [x] Ticket codes use HMAC-SHA256 and `timingSafeEqual`; `TICKET_TOKEN_SECRET` is separate from `AUTH_TOKEN_SECRET` and has no production default.
- [x] Every paid seat has a unique random ticket ID linked to exactly one attendee, event, booking and ticket tier.
- [x] Ticket-code payloads contain only the ticket ID, booking reference, event ID and issued-at time, never names or email addresses.
- [x] My Tickets renders a separate QR image for each valid paid ticket; the vendored encoder makes no runtime network request.
- [x] Attendee, organizer, and staff permissions are enforced on each protected API request against the current account role. Public signup always creates an attendee; organizer and staff accounts are provisioned by an operator.
- [x] Organizer and staff check-in pages require a valid current session role and return 401 or 403 when access is not allowed. Role-aware frontend navigation is covered by tests.
- [x] Organizers can only manage their own events. Staff can check in only events assigned by the organizer and, when category-scoped assignments exist, only tickets in those assigned categories.
- [x] Attendees can only access their own bookings. Organizer attendee lists expose names and booking details only to the event owner.
- [x] Organizers can check in tickets for their own events; assigned staff can check in tickets only within their assignment scope. Signed QR codes are signature-verified; manual Ticket IDs are looked up exactly. Both paths verify the event, paid booking and ticket status, then use a conditional ticket `UPDATE` so only one concurrent scan is admitted. Used, cancelled and refunded tickets are rejected.
- [x] Database writes use prepared statements, and login and check-in attempts are limited by the peer IP from the Node socket.
- [x] HTTP responses include a Content-Security-Policy without inline scripts, `X-Content-Type-Options: nosniff`, and a strict `Referrer-Policy`.
- [x] `.env` and `.env.*` are ignored by Git; `.env.example` contains placeholder values only.

The rate limiter stores counters in process memory. It protects a single server
process; a multi-process or multi-instance deployment would need a shared rate
limit store. The app does not trust `X-Forwarded-For`, so behind a proxy it
currently counts the proxy's socket address unless trusted proxy handling is
added explicitly.
