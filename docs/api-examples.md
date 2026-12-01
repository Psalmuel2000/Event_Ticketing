# API examples (Build 9)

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

All protected calls use `Authorization: Bearer <token>`. Signup and login
return a token that expires after one hour. In the examples below, copy the
token from each response into the relevant shell variable:

```bash
ORGANIZER_TOKEN=paste-organizer-token-here
ATTENDEE_TOKEN=paste-attendee-token-here
```

## 1. Sign up and log in

Create an organizer account (repeat with role `attendee` for a buyer):

```bash
curl -s -X POST http://localhost:3000/api/auth/signup \
  -H 'content-type: application/json' \
  -d '{"email":"organizer@example.com","password":"strong-password-1","role":"organizer"}'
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

## 3. Browse events (anyone)

Search supports `q` (title or venue), `city`, `from`, `to`, `maxPriceCents`,
`onlyAvailable=true` and `sort=date|price|availability`:

```bash
curl -s 'http://localhost:3000/api/events?city=lagos&maxPriceCents=300000&sort=price'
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

## 5. Ticket code and staff check-in

After the booking is paid, its attendee can request a signed ticket code. The
code contains only the booking reference and issue time, so it can be encoded
as a QR code without exposing personal information:

```bash
curl -s "http://localhost:3000/api/bookings/$REF/ticket-token" \
  -H "Authorization: Bearer $ATTENDEE_TOKEN"
```

Create or sign in to a staff account and copy its token into `STAFF_TOKEN`.
Staff enter the event ID and paste the returned `ticketCode` at
http://localhost:3000/checkin, or call the route directly:

```bash
STAFF_TOKEN=paste-staff-token-here
TICKET_CODE=paste-ticket-code-here
curl -s -X POST http://localhost:3000/api/checkin \
  -H 'content-type: application/json' -H "Authorization: Bearer $STAFF_TOKEN" \
  -d "{\"eventId\":\"$EVENT_ID\",\"ticketCode\":\"$TICKET_CODE\"}"
```

Only a staff account can check in a ticket. The first valid scan returns
`status: "admitted"`; a repeated scan returns `409 DUPLICATE` and includes
`firstUsedAt`. Forged, cancelled, refunded or wrong-event codes return
`400 INVALID`. Login allows 10 attempts per IP per 15 minutes; check-in allows
20 attempts per IP per minute.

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
| `SOLD_OUT`, `INVALID_STATE`, `INVALID_TRANSITION` | 409 | Request conflicts with current state |
| `EVENT_STARTED`, `BOOKING_EXPIRED` | 409 | Event has started or the booking hold expired |
| `NOT_SOLD_OUT`, `ALREADY_ON_WAITLIST`, `OFFER_EXPIRED` | 409 | Waitlist join or offer conflicts with current state |
| `REFUND_FAILED` | 502 | Mock payment gateway could not complete a refund |
| `INVALID` | 400 | Ticket code is forged, cancelled, refunded, or for another event |
| `DUPLICATE` | 409 | Ticket was already checked in; includes `firstUsedAt` |
| `RATE_LIMITED` | 429 | Login or check-in attempt limit reached for this IP |

## Health check

```bash
curl -s http://localhost:3000/health
```
