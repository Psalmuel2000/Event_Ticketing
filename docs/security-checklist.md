# Security checklist (Build 9)

- [x] Passwords use salted `scrypt` hashes and are never returned in API responses.
- [x] Login tokens are signed HS256 bearer tokens with an expiry and server-side role checks.
- [x] Ticket codes use HMAC-SHA256 and `timingSafeEqual`; `TICKET_TOKEN_SECRET` is separate from `AUTH_TOKEN_SECRET` and has no production default.
- [x] Ticket-code payloads contain only the booking reference and issued-at time, never names or email addresses.
- [x] My Tickets renders each paid booking's code as a local QR image; the vendored encoder makes no runtime network request.
- [x] Only staff can check tickets in. A conditional `UPDATE ... WHERE status = 'paid'` admits one concurrent scan; used, cancelled and refunded tickets are rejected.
- [x] Attendees can only access their own bookings; organizers can only change their own events.
- [x] Database writes use prepared statements, and login and check-in attempts are limited by the peer IP from the Node socket.
- [x] HTTP responses include a Content-Security-Policy without inline scripts, `X-Content-Type-Options: nosniff`, and a strict `Referrer-Policy`.
- [x] `.env` and `.env.*` are ignored by Git; `.env.example` contains placeholder values only.

The rate limiter stores counters in process memory. It protects a single server
process; a multi-process or multi-instance deployment would need a shared rate
limit store. The app does not trust `X-Forwarded-For`, so behind a proxy it
currently counts the proxy's socket address unless trusted proxy handling is
added explicitly.
