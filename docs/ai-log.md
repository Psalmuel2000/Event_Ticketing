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

## Group 47 platform redesign

### Prompt 1: branded, API-backed event ticketing website
- **What I asked:** Redesign the existing capstone as a responsive DSA 2.0 Group 47 site with event discovery, separate login and signup, attendee bookings and tickets, organizer tools, and staff check-in while keeping the existing Node, SQLite and security behavior.
- **What came back:** A branded home and events browser, persisted event category and description fields, profile details, a role-aware navigation, separate account pages, an attendee bookings dashboard and printable digital ticket, an organizer workspace with organizer-scoped sales metrics, and a staff check-in screen with camera scanning where the browser supports it. Existing booking, payment, refund, waitlist, signed QR and atomic check-in services remain in use. `npm test` passed all 198 tests; changed JavaScript modules passed `node --check`; the local server returned 200 for the new pages and artwork assets.
- **What was wrong (and what I fixed):** The old signup API let anyone register as staff, while the brief forbids public staff self-assignment. Public signup now permits attendees and organizers only, and `npm run staff:create` provisions staff through a local hidden-password prompt. The API also did not persist event categories/descriptions or signup name/phone, and attendee booking responses lacked event and tier labels; I added backward-compatible SQLite migrations and enriched those real responses. There is no platform-wide administrator role or user-management API, so the dashboard is scoped to each organizer’s own events and does not show global figures or fabricate staff/user controls. The three referenced visual images were not present in the supplied attachment, and Chrome could not be activated for a visual browser review, so browser rendering remains unverified.
- **Rules I was unsure about:** I treated the organizer workspace as the supported management area because the codebase has no administrator role. I used local abstract SVG artwork for event categories because no event image-upload service or visual references are available. Seat numbers are omitted because ticket tiers do not support assigned seating.

### Prompt 2: organizer event creation reports an API route error
- **What I asked:** Diagnose the organizer page error shown in the supplied screenshot.
- **What came back:** The page loaded the event list and the newer sales overview endpoint as one `Promise.all`. If the running API did not have `/api/organizer/overview`, that 404 prevented the event list from rendering. A successful event create could then look like a failure when the refresh hit the same missing route.
- **What was wrong (and what I fixed):** Event management was coupled to an optional metrics endpoint. The page now renders organizer events independently, calculates event/published/available-seat counts from that response, leaves unsupported sales figures blank, and keeps a successful creation message visible. The edited module passed `node --check`; an interactive browser check was unavailable.
- **Rules I was unsure about:** The screenshot does not show the failed request URL, so I inferred the missing route was `/api/organizer/overview` from the page code and the blank statistics/event list.

### Prompt 3: display event IDs for staff check-in verification
- **What I asked:** Investigate the invalid ticket result and make the event ID visible to attendees and organizers so staff can cross-check it.
- **What came back:** The signed QR token contains a booking reference and issue time only; the check-in request separately requires staff to select the event ID. Attendee tickets and booking cards had the event ID in their API data but did not display it, and organizer attendee rows were limited to the eight recent dashboard entries.
- **What was wrong (and what I fixed):** Added the event ID to public event details, attendee booking cards and digital tickets, and the staff check-in selection/result. Added an owner-only per-event booking list so organizers can view every attendee booking and its event ID. The staff page now rejects an empty or literal `null` event selection and replaces a literal `null` error with a useful explanation. Updated API docs and OpenAPI.
- **Rules I was unsure about:** The QR payload stays unchanged to protect personal data; staff must compare the separately displayed event ID and select the matching event during check-in.

### Prompt 4: expose event IDs for check-in cross-checks
- **What I asked:** Make the event ID visible to attendees and organizers so staff can confirm they selected the correct event when scanning a ticket.
- **What came back:** The booking already stored its event ID and the attendee API response already included it, but the booking card and printable ticket did not display it. The organizer dashboard only showed eight recent bookings, not every booking for an event.
- **What was wrong (and what I fixed):** Added the event ID to public event details, attendee booking cards and printable tickets. Added an organizer-only endpoint and per-event attendee list with names, booking status and event ID. The staff page shows the selected event ID, validates the selection, includes the ID in successful check-in details and gives a cross-check hint for invalid codes. The signed QR still contains no personal data. OpenAPI and API examples were updated.
- **Rules I was unsure about:** I treated all booking statuses as attendee records in the organizer list, labeling each status so organizers can distinguish pending, cancelled, refunded, paid and checked-in bookings.

### Prompt 5: organizer portal, admin dashboard and role-based access
- **What I asked:** Add the dedicated organizer workspace and strict attendee, organizer, staff and admin permissions from the Build 11 requirements.
- **What came back:** Added owner-scoped event editing, banner upload/removal, ticket tier editing and booking limits, publishing controls, attendee lists, organizer analytics, a platform admin dashboard, protected admin role assignment and a local first-admin setup command. Protected page requests now check the current account role; API authorization checks both the signed role and current database role. Public registration always creates an attendee, ignoring any role in the request body.
- **What was wrong (and what I fixed):** Signup previously trusted `role: organizer`, which allowed people to assign themselves a privileged role. I removed the role selector from signup and made administrator assignment the only route to organizer/staff/admin roles. Protected pages previously relied on token claims without checking whether an admin had changed the account role; page and API requests now reject stale role tokens. Added coverage for the requested denied and allowed cases, role-aware navigation and post-login destinations, role changes, the SQLite role migration, cookie sessions, and OpenAPI route completeness.
- **Verification:** `npm.cmd test` passed all 213 tests; JavaScript syntax checks passed for `src/`, `public/js/`, `test/` and `scripts/`; OpenAPI was regenerated. `git diff --check` reported no whitespace errors.
- **Rules I was unsure about:** I treated organizer access as an admin-assigned role, because registration must not allow users to choose their own role. Bootstrap the first administrator with `npm run admin:create`, then assign organizer roles from `/admin.html`.

## Build 12

### Prompt 1: individual attendee tickets and QR verification
- **What I asked:** Create one unique ticket record and signed QR token per paid seat, show each attendee their own digital tickets, and restrict atomic staff check-in to events assigned to that staff account.
- **What came back:** Added ticket persistence and a migration that backfills paid bookings, per-ticket token claims, the attendee ticket list and QR presentation, staff event assignments, an atomic per-ticket check-in update, success/duplicate/rejection UI states, API documentation and regression tests.
- **What was wrong (and what I fixed):** The prior Build 9 token identified a whole booking, so a booking with multiple seats had only one admission credential. Tickets now have separate random UUIDs; tokens include only ticket ID, booking reference, event ID and issue time. Staff now see and can check in only events assigned by the event owner or an admin. During migration testing I also found that `schema.sql` created `validate_staff_event_assignment` before the legacy admin-role migration rebuilt `users`; the trigger queried `users`, which is temporarily dropped and renamed inside that migration, producing `no such table: main.users`. Initialization now drops that dependent trigger immediately before the transactional table replacement and recreates it after `users` exists under its final name. The ticket migration test verifies the preserved data, active trigger behavior, and foreign-key integrity after reopening a legacy database.
- **Verification:** `npm.cmd test` passed all 227 tests. `npm.cmd start` started with temporary test-only secrets and an in-memory database; `GET /health` returned 200. The QR, token, check-in and OpenAPI focused tests passed, and the OpenAPI export was regenerated.
- **Rules I was unsure about:** None. Existing checked-in legacy bookings are migrated with each individual ticket marked checked in to avoid admitting tickets that Build 9 had already treated as checked in.



## Role removal, organizer check-in and event dashboard reliability

- **What I asked:** Remove Administrator from the platform, restore staff check-in for assigned events, allow organizers to validate their own event tickets, fix the Manage Event undefined-length error, preserve existing data, and verify the attendee, organizer and staff workflows.
- **What came back:** Removed the administrator UI and API, limited login and token roles to attendee/organizer/staff, added local organizer provisioning, enabled owner-scoped organizer check-in and organizer-owned event selection, preserved staff assignment checks, and retained signed per-ticket QR validation with its atomic duplicate protection.
- **What was wrong (and what I fixed):** The user stories define three roles, but an older admin feature had added a fourth role throughout the database, token validation, navigation and APIs. The users migration now maps legacy administrator accounts with owned events to organizers and other such accounts to attendees while retaining every account and event reference; it also preserves explicit user indexes and triggers and checks foreign-key integrity. Manage Event accessed `overview?.recentBookings.length`, which still throws if an older or partial overview omits `recentBookings`; the organizer API now guarantees an array and the page validates event/booking list responses and safely renders an empty recent-booking state. Check-in routes and the page had been staff/admin-only; organizers now receive only their own events and staff still receive only assigned events, with the server enforcing each rule before the atomic ticket update. The first full test run also exposed that an edited login token could use non-canonical Base64URL signature text that decoded to the original bytes; login-token verification now rejects non-canonical signatures, matching ticket-token verification. The page-title change required updating the static-page assertion.
- **Verification:** `npm.cmd test` passed all 231 tests. Organizer event creation/management, attendee booking and ticket access, staff assignment and event selection, valid/invalid/forged/cancelled/refunded/duplicate/simultaneous ticket scans, role boundaries, empty organizer metrics, and the SQLite migration are covered. `npm run export:openapi` regenerated the API document. The updated server started on port 3101; `/health` returned `ok`, protected organizer/check-in pages returned 401 when signed out, and the removed administrator page/API returned 404. Port 3000 was already occupied by another server, so the updated app was started on 3101 for the live smoke check.
- **Rules I was unsure about:** Public signup remains attendee-only; organizer and staff accounts are provisioned through the local operator commands, consistent with the existing security behavior. A former administrator who owned events becomes an organizer to retain those events; a former administrator without owned events becomes an attendee. No existing records are deleted.
- **Database audit follow-up:** The live SQLite file also contained a legacy account with no role. The migration retains it as an attendee and now enforces `role NOT NULL` with a CHECK limited to organizer, attendee and staff. It also adds missing legacy email/role columns and infers organizer or staff for legacy accounts with event ownership or staff assignments. The post-migration audit found only those three roles and zero foreign-key issues.

### Prompt 5: organizer event deletion
- **What I asked:** Add an organizer-facing option to delete an event completely.
- **What came back:** Added an owner-only delete API and dashboard control. Deletion removes event tiers, waitlist entries, staff assignments, banner and cancelled/refunded bookings and tickets.
- **What was wrong (and what I fixed):** Deletion must not erase active purchases: the SQLite repository now checks and deletes in one transaction, refusing pending, paid or checked-in bookings. Attendees must first cancel or refund. The confirmation states that cancelled/refunded booking and ticket history will also be deleted. Other organizers cannot delete the event because the service checks event ownership.
- **Verification:** OpenAPI export completed; automated tests were not run in this request.
- **Rules I was unsure about:** I interpreted “after attendee has cancelled the booking” to mean all event bookings must be cancelled or refunded before deletion; those records are then removed with the event.

### Prompt 6: delete after cancellations and attendee-only booking
- **What I asked:** Allow organizers to delete events after attendees cancel, and restrict ticket booking to attendees.
- **What came back:** Deletion now accepts only events with cancelled/refunded bookings; those records and their tickets are removed transactionally. Event pages hide booking and waitlist controls from organizer/staff accounts, and backend booking, payment, waitlist-join and offer-accept routes require the attendee role.
- **What was wrong (and what I fixed):** The earlier rule blocked deletion after cancellation, and event checkout still let organizers attempt to book. Added status-aware transactional deletion and role checks at the API and frontend layers.
- **Verification:** OpenAPI export completed; automated tests were not run in this request.
- **Rules I was unsure about:** Cancelled/refunded booking history is permanently removed with the event. Pending, paid or checked-in bookings still block deletion.

### Prompt 7: manual Ticket ID check-in and ticket-category staff assignments
- **What I asked:** Fix staff verification when an attendee supplies the Ticket ID shown on their ticket, and let organizers assign staff to specific categories such as Family or VIP.
- **What came back:** Check-in accepts either the signed QR token or an exact Ticket ID lookup. Both paths validate the selected event, paid booking, ticket status, and staff scope before the existing atomic check-in update. Added persistent staff-to-category assignments, organizer APIs and controls to assign/remove staff by category, and category-aware staff event lists and authorization.
- **What was wrong (and what I fixed):** Manual verification first required the pasted Ticket ID to match a strict UUID pattern, so it rejected the value before checking the ticket record. It now looks up the exact supplied ID and returns INVALID when no record matches. Previously staff assignments applied only to whole events; the database, repositories and server had no ticket-category assignment model. Organizers can now choose a staff account and a ticket category; if that staff member has category assignments for an event, check-in is limited to those categories. Also made the organizer assignment panel handle absent tier arrays safely and report an invalid staff-list response clearly.
- **Verification:** `npm.cmd test` passed all 234 tests. New API coverage verifies manual Ticket ID admission, duplicate and unknown IDs, cancelled ticket rejection, organizer category assignment, category-filtered staff event lists, allowed assigned-category check-in, and denial for an unassigned category. `node --check` passed for the changed server and browser JavaScript modules. `npm.cmd run export:openapi` regenerated the API document. The first full test run exposed a stale OpenAPI route inventory that omitted the existing event-delete route; I corrected the expectation and reran the passing suite.
- **Rules I was unsure about:** A whole-event assignment covers all categories until the same staff member receives one or more category-scoped assignments; then those selected categories define their check-in scope. The organizer UI explains this precedence.
