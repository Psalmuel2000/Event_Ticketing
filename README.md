# DSA 2.0 | Group 47 Event Ticketing Platform

**Organizers publish events. Attendees buy tickets. Staff check people in with QR codes.**

You will build a full-stack ticketing platform over nine weekly Build sessions, using an AI coding tool as your partner. The app looks simple on the surface. It hides three hard problems, and solving them well is what this project is about.

## The three hard problems

1. **Overselling.** One ticket is left and fifty people press Buy at the same moment. Exactly one of them must get it.
2. **Refunds.** When someone cancels, how much money goes back depends on how close the event is, and the seats must be released exactly once.
3. **Waitlists.** When an event is sold out and a seat frees up, the person who has waited longest is offered it, for a limited time, and then it passes to the next person.

## What you will build

| Role          | What they can do                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **Organizer** | Create, edit and publish events and ticket tiers. See bookings for their own events only.                                   |
| **Attendee**  | Browse and search events, book tickets, pay (mock payment), cancel and get a refund, join waitlists, see their own tickets. |
| **Staff**     | Scan tickets at the door for events they are assigned to. Nothing else.                                                     |

The finished project has a website (HTML, CSS, JavaScript), a JavaScript API, and a database. Payments are simulated: no real money moves.

## How the course works

Every Build session has four steps:

1. **Gap lesson.** Your instructor teaches the things you have not been taught yet but need for this build.
2. **Prompt and build.** You give your AI tool a clear description of the milestone and the rules, and let it write a first draft.
3. **Review.** You read the code, run it, and decide what is wrong. You fix it, and you tell the AI why it was wrong.
4. **Ship.** You commit on a branch named `build-N`, open a pull request into `main`, and merge it.

**The AI writing the code is not the skill being graded.** The skill is knowing what to ask for, and knowing whether what came back is correct.

### The AI log

Keep a file called `docs/ai-log.md`. For every important prompt, write:

- what you asked,
- what came back,
- what was wrong with it (or "nothing"), and what you changed.

You will add at least one entry in every build. It counts toward your grade.

## The nine Build classes

The capstone is built in nine Build classes, one milestone each. Every class follows the same four steps: a short gap lesson, prompt and build, review, ship. The full list of what each class delivers and when it is done is in [docs/milestones.md](docs/milestones.md).

| Build | Class                                           | You deliver                                                                                                                                       | New ideas taught first                                                                               |
| ----- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 1     | Domain core in the terminal                     | Events, ticket tiers, bookings with a capacity rule, a first-in-first-out waitlist, fast lookup by reference                                      | Running Node, modules, `Map`, classes, errors, money as whole cents, Big O                           |
| 2     | Search, sorting and the first tests             | Search, filter and sort events with your own merge sort, the backlog as user stories, the first automated tests                                   | `node:test`, pure functions, comparators, stability, user stories and acceptance criteria            |
| 3     | Architecture, state machine and server skeleton | A layered design, the booking life cycle as a state machine, a web server with `/health` and static files                                         | HTTP requests and responses, status codes, routers, state machines, diagrams                         |
| 4     | A working REST API (in memory)                  | Create, publish, search, book, pay (mock) and cancel through an API                                                                               | `async`/`await`, dependency injection, repositories, REST design                                     |
| 5     | SQLite and the overselling fix                  | Data in SQLite, and the last-ticket problem reproduced and then fixed                                                                             | SQL, atomic updates, constraints, parameterised queries, concurrency                                 |
| 6     | Frontend on mock data                           | Browse, filter, view an event, choose tickets, check out with a countdown, mock card payment                                                      | The DOM, forms, ES modules in the browser, accessibility basics                                      |
| 7     | Login, roles and a connected app                | Signup and login, three roles, private data, the website talking to the real API                                                                  | `fetch`, password hashing, tokens, authentication versus authorization                               |
| 8     | Refunds, waitlist, expiry and a real test suite | A refund policy, cancelling, waitlist offers with a time limit, unpaid bookings that expire, a debugging exercise                                 | A controllable clock in tests, boundary cases, testing concurrency, debugging method, scheduled jobs |
| 9     | QR check-in, CI and security                    | Signed QR tickets, staff check-in, forged and repeated scans rejected, security headers, rate limiting, tests on every push, a demo-ready project | Signing versus encrypting, GitHub Actions, security headers, secrets                                 |

The three hard problems arrive where you would expect: overselling in Build 5, and refunds and waitlists in Build 8.

For every Build class, work on a branch named `build-N` (for example `build-2`), open a pull request into `main`, and merge it.

## Stack

- **Frontend:** HTML, CSS, JavaScript (no framework)
- **Backend:** Node.js 22.13 or newer, JavaScript API
- **Database:** SQLite
- **Tests:** Node's built-in test runner
- No outside packages are needed. Check your Node version with `node --version`.

## Run the app

Set two private secrets of at least 32 bytes, then start the server. Ticket
codes use a different secret from login tokens. In PowerShell, generate both
secrets and start the server in the same window:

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

Open http://localhost:3000. The website and API use the same server. Both
secrets are required at startup; do not commit or share them. Keep the same
authentication secret when restarting if you want browser sessions to remain
valid. `.env.example` lists the variable names but contains no real values.

Build 8 added paid-booking refunds, attendee waitlists and timed seat offers.
Waitlist offers last 10 minutes. Pending bookings and accepted waitlist
bookings hold seats for 10 minutes; a server maintenance job checks for expired
bookings and offers every minute.
Refund quotes are available on My Tickets before an attendee confirms a
cancellation. My Tickets shows a separate signed QR code for every paid seat.
Organizers can assign staff to an entire event or to selected ticket
categories, such as Family or VIP. Category assignments restrict that staff
member to those categories. At `/checkin`, staff can scan the signed QR code
or enter the exact Ticket ID printed on the attendee ticket. The server checks
the event assignment, paid booking and unused ticket status before admission.
Login and check-in attempts are limited by IP. The API examples are in
[docs/api-examples.md](docs/api-examples.md), and controls are summarized in
[docs/security-checklist.md](docs/security-checklist.md).

## Group 47 website

The branded website uses the real event and booking APIs. Start at /, browse at /events.html, sign in at /login.html, register an attendee at /signup.html, and manage attendee tickets at /my-bookings.html and /tickets.html.
Organizer event creation and management is at /organizer.html; event check-in is at /checkin.html. Organizers can manage only their own events and check in tickets for those events. Organizers can delete an owned event after pending/paid bookings are cancelled or refunded; checked-in tickets prevent deletion. Deleting also removes cancelled/refunded booking history, event tiers, waitlist entries, staff assignments and banner. Staff accounts are assigned to events by their organizer and can check in only those events. Only attendee accounts can book tickets, pay or join/accept waitlist offers. Organizer and staff accounts are provisioned locally with `npm run organizer:create` and `npm run staff:create`; public signup always creates an attendee account. The application supports attendee, organizer, and staff roles. Protected workspaces return 401 when signed out and 403 for the wrong role. Browser sessions use an HttpOnly cookie, and protected APIs also verify the current account role on every request.

## Deploy to Vercel

The Vercel adapter routes requests through the same Node.js server used locally,
including protected pages and static files. Vercel Functions use an in-memory
SQLite database in this configuration: data is temporary and can differ between
function instances. This is suitable for a demo, not production ticket sales;
use a persistent database before relying on bookings or accounts.

Import the repository into Vercel with the project root as the root directory.
No custom build command is required. Add `AUTH_TOKEN_SECRET` and
`TICKET_TOKEN_SECRET` as Vercel environment variables for Preview and
Production. Each value must be a different, randomly generated secret with at
least 32 characters. The application can build without these values, but
authentication and ticket signing require them at runtime.
