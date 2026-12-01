# AI log

Every time you give an AI tool a significant prompt, add an entry. Three lines each.
"Nothing was wrong" is allowed, but it is rarely true. Your instructor will read this.

## Build 2

### Prompt 1: Build 2 prompt (docs/build-2.md)
- **What I asked:**
- **What came back:**
- **What was wrong (or "nothing"):**

### Prompt 2:
- **What I asked:**
- **What came back:**
- **What was wrong (or "nothing"):**

## Build 3

### Prompt 1: Build 3 prompt (docs/build-3.md)
- **What I asked:** Add the architecture diagrams, booking state machine, Node HTTP router/server, configuration, startup script, and tests.
- **What came back:** A layered architecture document, explicit booking transitions, static-file HTTP server, `/health` route, startup configuration, and `node:test` coverage.
- **What was wrong (or "nothing"):** The first server draft relied on an implicit response/request property for HEAD handling and had redundant error-status logic; both were simplified. Added a regression test proving static requests cannot escape `public/`.

## Build 4

### Prompt 1: Build 4 prompt (docs/build-4.md)
- **What I asked:** The Build 4 prompt: an in-memory repository, event and booking services, a mock payment gateway, the API routes, `docs/api-examples.md` and API tests that start the real server.
- **What came back:** `src/repositories/memory.js`, `src/services/eventService.js`, `src/services/bookingService.js`, `src/lib/mockPaymentGateway.js`, `src/http/routes.js`, wiring in `src/server.js`, an error-code-to-status map in `src/http/app.js`, `docs/api-examples.md` and `test/api.test.js`.
- **What was wrong (or "nothing"):** In the Build 3 code, every DomainError came back as 400, so `SOLD_OUT` and `NOT_FOUND` would have had the wrong status; added one code-to-status map in `app.js`. The validation helpers lived privately inside `inventory.js`, so reusing them meant moving them to `src/domain/validation.js` rather than copying. Known gap left on purpose: two bookings at the same moment can both take the last seat (Build 5). *(My own review: add what you find when you read the code.)*
- **Rules I was unsure about:** whether `venue` is required (kept optional, as in Build 2); whether a stranger paying someone else's booking should get 403 or 404 (chose 403 `FORBIDDEN`); added `unpublish`, `GET /api/events/:id` and `GET /api/bookings/:reference`, which the prompt did not list but S04 and the curl examples need.

## Build 5

### Prompt 1: move to SQLite and reproduce the problem (docs/build-5.md)
- **What I asked:** `src/db/schema.sql` and `src/db/connection.js` on `node:sqlite`, a SQLite repository with the same methods as `memory.js`, `scripts/seed.js`, and `scripts/oversell-demo.js` firing 50 bookings at the last seat with `Promise.all`.
- **What came back:** The schema (users, events, ticket_tiers, bookings with PRIMARY KEY, FOREIGN KEY, UNIQUE and CHECK, including `CHECK (sold >= 0 AND sold <= capacity)`), `src/repositories/sqlite.js` with prepared `?` statements, the seed and oversell scripts, and `seed`/`oversell` in `package.json`.
- **What was wrong (or "nothing"):** The CHECK on `sold` did **not** catch the bug: every racing request saved `sold = 9 + 1 = 10`, so the column looked right while 50 bookings existed for 1 seat (a lost update). The demo had to count rows in `bookings`, not just read `sold`. SQLite also ignores FOREIGN KEY unless `PRAGMA foreign_keys = ON` is set on every connection. There is no signup yet, so bookings would fail their FOREIGN KEY on `users`; the repository inserts a bare user row the first time an id is seen (`INSERT OR IGNORE`).
- **Rules I was unsure about:** whether `users` should exist before Build 7 (kept it, with name, email and role empty for now).

### Prompt 2: fix it
- **What I asked:** Reserve seats with one atomic UPDATE and use the changed-row count; add `test/oversell.test.js`; show the demo before and after.
- **What came back:** `reserveSeats` and `releaseSeats` in both repositories, `bookingService.book` using `reserveSeats` instead of read-check-write, `cancel` using `releaseSeats`, and the oversell test. Demo before: 50 succeeded, 59 bookings for 10 seats. After: 1 succeeded, 49 `SOLD_OUT`, 10 bookings for 10 seats.
- **Why a lock variable or a second check does not work:** A second check reads the same stale number, because every request can read before any of them writes; checking twice only makes the gap smaller, not gone. A lock variable lives in one Node process, so a second server process (or a script writing to the same database) never sees it, and a forgotten unlock after an error blocks every later booking.
- **What was wrong (or "nothing"):** If saving the booking failed after the seat was taken, the seat stayed taken forever; added a `releaseSeats` in a `catch`. I checked that the test fails without the fix by putting the Build 4 lines back: all 4 oversell tests failed, then passed again with the fix. Known gap for Build 8: two cancel requests at the same moment could both pass the status check (refunds must release seats exactly once).

## Build 6

### Prompt 1: Build 6 mock-data frontend (docs/build-6.md)
- **What I asked:** Review the event browser and checkout against the Build 6 prompt: search, city and price filters, sorting, ticket quantities, sold-out handling, a hold countdown, and mock card payment with retry.
- **What came back:** The existing pages, UI helper, mock API, sample events and stylesheet already implement the requested flow. Pages use the API seam and do not call `fetch` directly.
- **What was wrong (or "nothing"):** Nothing in the Build 6 browser flow failed when served with `npm start`. The AI log had no Build 6 review entry, so I added this record. The browser checks passed for event search, combined city and maximum-price filtering, a disabled sold-out ticket, the 10-minute countdown, a declined payment with retry, and successful mock payment. `npm test` passed all 142 tests.
- **Rules I was unsure about:** None. The countdown is a mock hold; releasing expired holds belongs to Build 8.

## Build 7

### Prompt 1: Login, roles and a connected app (docs/build-7.md)
- **What I asked:** Add scrypt password storage, expiring HS256 bearer tokens, signup/login/me, server-side role checks, private booking access, organizer ownership, and real API-backed attendee and organizer pages without external packages.
- **What came back:** The authentication services and guards, SQLite credential migration, bearer-authenticated API, login/tickets/organizer pages, updated API docs, and tests for credentials, token failures, role checks and booking privacy.
- **What was wrong (and what I fixed):** Build 6’s API mock shape did not match the real event search response: the home page expected `event.tiers`, while the REST API returns `minPriceCents` and `seatsLeft`; I changed the event cards to use the API summary fields. The old API identified callers with a client-supplied `x-user-id`, had no credential storage or role enforcement, and exposed another attendee’s booking as `FORBIDDEN`; these now use signed bearer claims, server-side role checks, and `NOT_FOUND` for another attendee’s booking. API examples and OpenAPI still described `x-user-id`, so I updated and regenerated them. Review also added a migration test for existing SQLite files and verified different salts for equal passwords. `npm test` passed 157 tests; an isolated SQLite HTTP smoke flow successfully signed up an organizer and attendee, published an event, booked and paid, and served all new pages. The requested interactive browser flow could not be completed: the browser access host was unavailable, and computer use stopped because it could not confidently identify the open Chrome URL.
- **Rules I was unsure about:** The existing project registers endpoints centrally in `src/http/routes.js` rather than having `src/routes/auth.js`, so I followed the existing router convention. Signup defaults an omitted role to `attendee`. The checkout countdown remains a client-side Build 6 mock until Build 8 adds persistent booking expiry; a true server-side hold expiry is not claimed here.
- **Follow-up after startup failed without configuration:** `npm.cmd start` requires `AUTH_TOKEN_SECRET` to be set in that PowerShell session. I verified startup and `/health` with a generated 32-byte secret, and updated the Windows setup commands in `README.md` and `docs/api-examples.md` to generate it before starting.

## Build 8

### Prompt 1: refunds, waitlist, expiry and the real test suite (docs/build-8.md)
- **What I asked:** Add an injectable clock, the whole-cent refund policy, paid cancellation with one-time seat release, FIFO timed waitlist offers, expiry maintenance, attendee UI and tests for the stated boundaries and flows.
- **What came back:** `calculateRefund`, repository compare-and-set transitions, idempotent mock refunds, SQLite waitlist persistence, join/accept routes, timed offers, hold-expiry maintenance, refund quotes, My Tickets cancellation/offer controls and fixed-clock tests for both repositories.
- **What was wrong (and what I fixed):** The first test run found that one older service-level test constructs `bookingService` without the new seat service, and the SQLite shape assertion did not yet include `expiresAt`. I added a repository-backed fallback for that service construction and updated the persistence expectation. A later test run exposed a FIFO tie bug: the controllable clock gave multiple entries the same timestamp, and sorting ties by random id could offer seats out of join order. Both repositories now preserve insertion order for ties. The final `npm.cmd test` run passed all 176 tests, the changed browser modules passed `node --check`, and the server started successfully with an in-memory database. I also reviewed cancellation races: a duplicate refund request is idempotent at the mock gateway, while only one status compare-and-set can release seats.
- **Rules I was unsure about:** The prompt does not give hold or offer durations, so both use 10 minutes, matching the existing checkout countdown; accepting an offer creates a pending booking with a new 10-minute payment hold. A waitlist request is for its full quantity, so the FIFO head waits until all requested seats are available instead of being skipped. `docs/debugging-exercise.md` was not in the repository, so I could not complete the instructor-provided exercise write-up.

## Build 9

### Prompt 1: QR check-in, CI and security (docs/build-9.md)
- **What I asked:** Add separate HMAC-signed ticket codes, staff-only check-in with atomic duplicate protection, security headers, per-IP rate limits, CI, a security checklist and tests without adding packages.
- **What came back:** Ticket token signing and verification, an owner-only ticket-code API, atomic SQLite check-in, a staff check-in page, login/check-in limits, security headers, workflow, checklist, API docs, tests and QR rendering for every paid ticket. The requested `public/js/qr.js` was absent, so after the project owner asked me to finish and fill the folder I vendored the MIT-licensed `qrcode-generator` file from its [upstream repository](https://github.com/kazuhikoarase/qrcode-generator) and call its documented API as a black box. The final `npm test` run passed all 191 tests; a startup smoke check returned 200 for `/health`, `/tickets` and `/js/qr.js`.
- **What was wrong (and what I fixed):** The existing API docs page had an inline script, which would violate the new CSP; moved initialization into an external ES module. Startup previously documented only `AUTH_TOKEN_SECRET`, but Build 9 also requires a separate `TICKET_TOKEN_SECRET`; updated the setup instructions and environment example. One new token test compared a controlled issue time to wall-clock time; changed it to use the same injected clock. Review caught an extra Markdown fence in the new API examples and removed it. The final forged-code check found that non-canonical Base64URL signature characters could decode to the same bytes; verification now requires canonical encoding. Added the encoder's MIT notice and a test for generating an image data URL from a signed ticket token.
- **Rules I was unsure about:** The prompt says the vendored encoder is a black box but does not specify its API; I used the upstream `qrcode(typeNumber, errorCorrectionLevel)`, `addData`, `make`, and `createDataURL` interface. The check-in form asks staff to enter the event ID because the signed QR payload intentionally contains only a booking reference and issue time.

