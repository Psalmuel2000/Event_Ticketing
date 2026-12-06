# Group 47 API examples

Start the app in PowerShell. Generate separate secrets for login tokens and
ticket codes, then start the server in the same window:

```powershell
$authSecretBytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($authSecretBytes)
$env:AUTH_TOKEN_SECRET = [Convert]::ToBase64String($authSecretBytes)
do {
  $ticketSecretBytes = New-Object byte[] 32
  $rng.GetBytes($ticketSecretBytes)
  $env:TICKET_TOKEN_SECRET = [Convert]::ToBase64String($ticketSecretBytes)
} while ($env:TICKET_TOKEN_SECRET -eq $env:AUTH_TOKEN_SECRET)
$rng.Dispose()
npm.cmd start
```

Keep the authentication secret for later restarts if you want existing browser
sessions to remain valid. Keep `TICKET_TOKEN_SECRET` private too; it must differ
from the login secret. Do not commit or share either secret.

The site is at http://localhost:3000 and the interactive API docs are at
http://localhost:3000/docs. SQLite data is stored in `data/ticketing.db` and
survives a restart. `npm run seed` creates sample events; those legacy events
do not have credentials for their organizer, so use the organizer page to make
an event you can manage.

All protected API calls use `Authorization: Bearer <token>`. Signup and login
also set an HttpOnly browser session cookie for protected pages. Tokens expire
after one hour. Public signup always creates an attendee and ignores any role
in the request body. Provision organizer and staff accounts locally with
`npm run organizer:create` and `npm run staff:create`. Event organizers assign
staff to their own events. The application has no administrator role or
role-management endpoint.
In the examples below, copy the token from each response into the relevant
shell variable:

```bash
ORGANIZER_TOKEN=paste-organizer-token-here
ATTENDEE_TOKEN=paste-attendee-token-here
```

## 1. Sign up and log in

Register an attendee. Public signup always creates the attendee role:

```bash
curl -s -X POST http://localhost:3000/api/auth/signup \
  -H 'content-type: application/json' \
  -d '{"name":"Ada Okafor","phone":"+234 800 000 0000","email":"attendee@example.com","password":"strong-password-1"}'
```

Signup returns `{ "user": { "id", "email", "role" }, "token": "..." }`.
Passwords are stored as scrypt hashes and are never returned. A repeated email
gets `409 EMAIL_TAKEN`.

```bash
curl -s -X POST http://localhost:3000/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"organizer@example.com","password":"strong-password-1"}'
```

Wrong passwords and unknown emails both get `401 INVALID_CREDENTIALS` with the
same message. To check a token:

```bash
curl -s http://localhost:3000/api/auth/me -H "Authorization: Bearer $ORGANIZER_TOKEN"
```

Public signup always creates an attendee, even if a caller tries to send a
different role. Organizer and staff accounts are created by the course
operator using the local interactive provisioning commands above.

## 2. Create, tier and publish an event (organizer)

```bash
curl -s -X POST http://localhost:3000/api/events \
  -H 'content-type: application/json' -H "Authorization: Bearer $ORGANIZER_TOKEN" \
  -d '{"title":"Lagos Tech Meetup","city":"Lagos","venue":"Landmark Centre","startsAt":"2027-02-05T17:00:00Z"}'
```

Copy the returned `id` and set it as `EVENT_ID`. Add a tier. Money is a whole
number of cents (or kobo): `250000` is ₦2,500.

```bash
EVENT_ID=paste-event-id-here
curl -s -X POST "http://localhost:3000/api/events/$EVENT_ID/tiers" \
  -H 'content-type: application/json' -H "Authorization: Bearer $ORGANIZER_TOKEN" \
  -d '{"name":"General","priceCents":250000,"capacity":100}'
```

Publish the event:

```bash
curl -s -X POST "http://localhost:3000/api/events/$EVENT_ID/publish" \
  -H "Authorization: Bearer $ORGANIZER_TOKEN"
```

`GET /api/events/mine` lists only the signed-in organizer’s events. Another
organizer gets `403 FORBIDDEN` if they try to change this event.

An organizer can permanently delete an event they own after all attendees have
cancelled or refunded their bookings. This also permanently deletes those
cancelled/refunded booking and ticket records, plus ticket tiers, waitlist
entries, staff assignments and the uploaded banner. Pending, paid or checked-in
bookings block deletion; attendees must resolve those bookings first:

```bash
curl -s -X DELETE "http://localhost:3000/api/events/$EVENT_ID" \
  -H "Authorization: Bearer $ORGANIZER_TOKEN"
```

The API returns `409 EVENT_HAS_ACTIVE_BOOKINGS` while a pending, paid or
checked-in booking remains. Attendees can cancel/refund pending or paid
bookings; a checked-in ticket prevents deletion.

The event owner can view all bookings and attendee names for one of their
events. Each row includes the event ID that staff can cross-check with the
attendee’s ticket. Attendee emails and account IDs are not returned:

```bash
curl -s "http://localhost:3000/api/events/$EVENT_ID/bookings" \
  -H "Authorization: Bearer $ORGANIZER_TOKEN"
```

The event detail page, attendee booking card, and digital ticket also display
the event ID. At check-in, staff select the event and compare the ID shown on
the attendee ticket; the signed QR itself intentionally contains only a booking
reference and issue time.

The organizer dashboard summary is scoped to the signed-in organizer and
includes their event counts, net demo revenue after refunds, available ticket
inventory and up to eight recent bookings:

```bash
curl -s http://localhost:3000/api/organizer/overview \
  -H "Authorization: Bearer $ORGANIZER_TOKEN"
```

## 3. Browse events (anyone)

Search supports `q` (event text), `category`, `city`, `from`, `to`,
`maxPriceCents`, `onlyAvailable=true` and
`sort=date|newest|price|availability`:

```bash
curl -s 'http://localhost:3000/api/events?category=Music&city=lagos&maxPriceCents=300000&sort=newest'
curl -s "http://localhost:3000/api/events/$EVENT_ID"
```

## 4. Book and pay (attendee)

Create an attendee account through signup and copy its token into
`ATTENDEE_TOKEN`. Copy the tier id from the organizer’s tier response into
`TIER_ID`:

```bash
TIER_ID=paste-tier-id-here
curl -s -X POST http://localhost:3000/api/bookings \
  -H 'content-type: application/json' -H "Authorization: Bearer $ATTENDEE_TOKEN" \
  -d "{\"tierId\":\"$TIER_ID\",\"quantity\":2}"
```

Only attendee accounts can create and pay for bookings. Organizer and staff
accounts may browse event listings, but the booking controls are unavailable
to them and the API returns `403 FORBIDDEN` if they try to book, pay, or use a
waitlist offer.

Copy the returned reference into `REF`. The mock gateway accepts
`tok_success` and declines `tok_declined` (the booking stays pending so payment
can be retried):

```bash
REF=paste-booking-reference-here
curl -s "http://localhost:3000/api/bookings/$REF" -H "Authorization: Bearer $ATTENDEE_TOKEN"
curl -s http://localhost:3000/api/bookings -H "Authorization: Bearer $ATTENDEE_TOKEN"
curl -s -X POST "http://localhost:3000/api/bookings/$REF/pay" \
  -H 'content-type: application/json' -H "Authorization: Bearer $ATTENDEE_TOKEN" \
  -d '{"paymentToken":"tok_success"}'
```

An attendee can see or cancel only their own bookings. If a different attendee
uses a booking reference, the API returns `404 NOT_FOUND` so it does not reveal
whether that reference exists. Preview the refund before cancelling a paid
booking. The amount is in whole cents: at least 7 days before the event it is
100%, from 2 days up to 7 days it is 50% rounded down, and under 2 days it is 0.

```bash
curl -s "http://localhost:3000/api/bookings/$REF/cancellation-quote" \
  -H "Authorization: Bearer $ATTENDEE_TOKEN"
curl -s -X POST "http://localhost:3000/api/bookings/$REF/cancel" \
  -H "Authorization: Bearer $ATTENDEE_TOKEN"
```

When a tier is sold out, an attendee can join its FIFO waitlist. The attendee
chooses how many seats they need (up to 10). A seat release offers enough seats
to the first waiting person and reserves them until the offer expires. Accepting
an offer creates a pending booking with a fresh 10-minute payment hold.

```bash
curl -s -X POST http://localhost:3000/api/waitlist \
  -H 'content-type: application/json' -H "Authorization: Bearer $ATTENDEE_TOKEN" \
  -d "{\"tierId\":\"$TIER_ID\",\"quantity\":1}"
curl -s http://localhost:3000/api/waitlist/mine \
  -H "Authorization: Bearer $ATTENDEE_TOKEN"
```

When an entry has `status: "offered"`, copy its `id` and accept it before
`offerExpiresAt`:

```bash
WAITLIST_ENTRY_ID=paste-entry-id-here
curl -s -X POST "http://localhost:3000/api/waitlist/$WAITLIST_ENTRY_ID/accept" \
  -H "Authorization: Bearer $ATTENDEE_TOKEN"
```

The returned booking is pending. Pay it through the same `/api/bookings/$REF/pay`
endpoint shown above; a declined mock card can be retried before `holdUntil`.

## 5. Individual tickets, QR codes and staff check-in

Payment creates one individual ticket record for every seat. An attendee can
view only their own tickets at `/tickets.html` or through `GET /api/tickets`.
Each record has its own Ticket ID and signed `ticketCode`; cancelled and
refunded tickets do not include a usable code. The code binds the Ticket ID,
booking reference and Event ID with an issue time and contains no personal
information.

To request a code for one ticket, pass its `ticketId`:

```bash
TICKET_ID=paste-individual-ticket-id-here
curl -s "http://localhost:3000/api/bookings/$REF/ticket-token?ticketId=$TICKET_ID" \
  -H "Authorization: Bearer $ATTENDEE_TOKEN"
```

The QR on the attendee's digital ticket is generated from that signed code by
the vendored local encoder. A booking for three seats has three Ticket IDs and
three distinct QR codes.

Provision a staff account in a local interactive terminal, then sign in through
the site and copy its token into `STAFF_TOKEN`:

```powershell
npm run staff:create
```

Public signup rejects the `staff` role. The event's organizer must assign the
staff account to the event or to a specific ticket category before check-in.
An event-wide assignment covers all categories unless the same staff member
also has category-scoped assignments; those assignments then restrict access
to the selected categories. To assign an existing staff user to the whole event:

```bash
STAFF_USER_ID=paste-staff-user-id-here
curl -s -X POST "http://localhost:3000/api/events/$EVENT_ID/staff" \
  -H 'content-type: application/json' -H "Authorization: Bearer $ORGANIZER_TOKEN" \
  -d "{\"userId\":\"$STAFF_USER_ID\"}"
```

To assign that staff member to one category instead, use its tier ID. The
organizer can find tier IDs from `GET /api/events/$EVENT_ID`:

```bash
TIER_ID=paste-ticket-category-id-here
curl -s -X POST "http://localhost:3000/api/events/$EVENT_ID/tiers/$TIER_ID/staff" \
  -H 'content-type: application/json' -H "Authorization: Bearer $ORGANIZER_TOKEN" \
  -d "{\"userId\":\"$STAFF_USER_ID\"}"
```

Staff select an assigned event at `/checkin.html`, then scan the attendee QR
or paste its signed token. They can also enter the exact Ticket ID printed on
the attendee ticket. Category-scoped staff see only their assigned ticket
categories in `GET /api/checkin/events`. The check-in request is:

```bash
STAFF_TOKEN=paste-staff-token-here
TICKET_CODE=paste-ticket-code-here
curl -s -X POST http://localhost:3000/api/checkin \
  -H 'content-type: application/json' -H "Authorization: Bearer $STAFF_TOKEN" \
  -d "{\"eventId\":\"$EVENT_ID\",\"ticketCode\":\"$TICKET_CODE\"}"
```

The first valid scan returns `status: "admitted"` and the attendee, event,
Ticket ID, category, booking reference and check-in time. A repeated scan
returns `409 DUPLICATE` and includes `firstUsedAt`. A forged code or unknown
Ticket ID returns `400 INVALID`; a wrong selected event returns
`409 EVENT_MISMATCH`; a cancelled or refunded ticket returns
`409 ADMISSION_REJECTED`. A staff account without access to the event or
ticket category receives `403 FORBIDDEN`. Login allows 10 attempts
per IP per 15 minutes; check-in allows 20 attempts per IP per minute.

## Errors

Errors use this shape: `{ "error": { "code": "SOLD_OUT", "message": "..." } }`.
Duplicate check-in errors also include the `firstUsedAt` timestamp.

| Code | Status | When |
|---|---:|---|
| `VALIDATION`, `INVALID_JSON` | 400 | Input is missing or invalid |
| `UNAUTHENTICATED`, `INVALID_CREDENTIALS` | 401 | Missing, invalid or expired token; invalid login |
| `PAYMENT_DECLINED` | 402 | Mock payment declined; booking remains pending |
| `FORBIDDEN` | 403 | Account role cannot perform this action, or organizer does not own event |
| `NOT_FOUND` | 404 | Missing resource or another attendee’s private booking |
| `EMAIL_TAKEN` | 409 | Email is already registered |
| `SOLD_OUT`, `INVALID_STATE`, `INVALID_TRANSITION`, `EVENT_HAS_ACTIVE_BOOKINGS` | 409 | Request conflicts with current event or booking state |
| `EVENT_STARTED`, `BOOKING_EXPIRED` | 409 | Event has started or the booking hold expired |
| `NOT_SOLD_OUT`, `ALREADY_ON_WAITLIST`, `OFFER_EXPIRED` | 409 | Waitlist join or offer conflicts with current state |
| `REFUND_FAILED` | 502 | Mock payment gateway could not complete a refund |
| `INVALID` | 400 | Ticket code is forged or unknown, or the supplied Ticket ID does not exist |
| `DUPLICATE` | 409 | Ticket was already checked in; includes `firstUsedAt` |
| `EVENT_MISMATCH` | 409 | Ticket belongs to another selected event |
| `ADMISSION_REJECTED` | 409 | Ticket belongs to a cancelled or refunded booking |
| `RATE_LIMITED` | 429 | Login or check-in attempt limit reached for this IP |

## Health check

```bash
curl -s http://localhost:3000/health
```
