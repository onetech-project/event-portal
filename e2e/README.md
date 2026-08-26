# UAT automation (Playwright)

Full end-to-end acceptance tests: a real browser driving the real Next.js app,
against the real Go API, against real PostgreSQL and Redis.

The only thing substituted is the payment gateway — and even that is replaced at
the network boundary, so the API still speaks the Manjo REST protocol and
settlement still arrives as an authenticated callback that the production handler
verifies. Nothing in this suite writes an order status directly.

## What it covers

| Spec | Scenarios |
|---|---|
| [`guest-purchase.spec.ts`](specs/guest-purchase.spec.ts) | Browse → select → agree to terms → book → holder forms → QRIS → settlement → confirmation → issued tickets. Plus ticket lookup, hold expiry returning quota, a callback presenting a bad bearer token, and a replayed settlement. Also the end-of-journey dialog on both order screens — that it opens without moving the guest, and that its one action leads back to the event — and a bundle bought twice, whose two holder cards carry no visitor numbering. |
| [`admin-console.spec.ts`](specs/admin-console.spec.ts) | Sign in, wrong password, unauthenticated redirect, a paid order reaching the order list, ticket validation including the irreversible "Mark used" transition, unknown code, and the delete guard on an event with orders. |
| [`event-social.spec.ts`](specs/event-social.spec.ts) | Spec 024. An event's social marks in the footer with their exact accessible names and hrefs, ordered by the platform master rather than by save order; their absence on the homepage, the event list and ticket lookup; all three Help-link destinations (the event's WhatsApp, the operator's number on an event without one, the operator's number off an event); and the authoring refusals — a duplicate platform and a malformed URL — through the real admin API. Also that WhatsApp appears exactly ONCE on an event page — as the header's Help destination, never among the footer marks — and that an event whose only channel is WhatsApp therefore shows no footer row at all. Runs in BOTH cache modes: none of it is about the accelerator. |
| [`cache-refresh.spec.ts`](specs/cache-refresh.spec.ts) | The read cache (spec 014) staying invisible: newly published events appearing immediately, unpublish removing them, quota moving on booking, per-event scoping, hit counting, operator flush, and health reporting. Plus spec 024's platform master: served from cache after the first read, and — because it shares `gen:master` with the gender projections — that reading one does not evict the other. |

## Prerequisites

PostgreSQL and Redis are containers and are **not** managed by the test runner —
owning their lifecycle from a test process makes failures much harder to read.
Bring them up first:

```bash
# From the repository root.
# REDIS_PORT is offset because 6379 is often already taken locally.
REDIS_PORT=6380 docker compose up -d postgres redis mailpit
docker compose run --rm migrate up
```

Then install once:

```bash
cd e2e
npm install
npm run install-browsers
```

The frontend's dependencies must also be installed (`cd frontend && npm install`),
because the suite runs `next dev` from that directory.

## Running

```bash
cd e2e
npm test                 # headless, all specs
npm run test:headed      # watch it drive the browser
npm run test:slow        # headed, slowed to human speed (E2E_SLOW_MO=500)
npm run test:ui          # Playwright's interactive runner
npm run report           # open the HTML report from the last run

npx playwright test --grep "Guest purchase"        # one describe block
npx playwright test specs/cache-refresh.spec.ts    # one file
```

### Configuration

Every knob lives in [`support/env.ts`](support/env.ts) with defaults that match a
stock local stack, so no configuration is needed to run. An optional `.env`
(gitignored, see [`.env.example`](.env.example)) overrides them; the shell
overrides that in turn, so `E2E_SLOW_MO=500 npm test` still wins over the file.

## Running against a deployment (UAT)

A second profile drives an environment the suite does **not** own — no database,
no server lifecycle, real data alongside whatever this run creates.

```bash
cp .env.uat.example .env.uat     # fill in URLs, admin, PG_CALLBACK_TOKEN
npm run test:uat                 # the full journey, settlement included
npm run test:uat:preflight       # reads only, zero residue — for a fresh deploy
npm run report:uat
```

It is a different config ([`playwright.uat.config.ts`](playwright.uat.config.ts)),
a different spec directory ([`uat/`](uat/)) and a different env file, selected by
`E2E_TARGET=uat`. Everything else — page objects, API client, notification
builder — is shared with the local suite, so a scenario here runs the same code
against a different address rather than a second implementation that could drift.

**What is different, and why:**

- **No database.** [`support/db.ts`](support/db.ts) refuses to open a pool under
  this profile, and there is no `E2E_DATABASE_URL` to set. Its first act is
  always `TRUNCATE`, which is correct for a disposable stack and a catastrophe
  on a shared one. A preflight test asserts that refusal.
- **Assertions go through the API.** Quota via the public ticket list, status
  and totals via the guest order read, and the console's own view via
  `/admin/orders`. Ticket codes are not exposed by any endpoint — they reach the
  guest by email — so issuance is proven by its consequences (the SSE push that
  moves the browser to the confirmation screen, and the order reaching `PAID`)
  rather than by reading `tickets`.
- **Nothing may assume an empty world.** No list-length assertions, no "the
  first event". Every read is scoped to the slug this run created.
- **`PG_CALLBACK_TOKEN` is a real secret there.** It is the whole of the payment
  callback's authentication, so it is what lets the suite settle an order the
  way the gateway would. `.env.uat` is gitignored; keep it that way.

**What it leaves behind.** Everything is prefixed `uat-e2e-<runId>` and named
`[E2E <runId>]`. Teardown deletes what it can, but an event with orders against
it is undeletable by design (`CodeEventHasOrders`), so those are **unpublished**
instead — invisible to the public catalogue, still present for referential
integrity. Each run therefore leaves one draft event, one paid order, and one
email to a reserved `@example.com` address. Sweep them periodically:

```sql
SELECT slug, status FROM events WHERE slug LIKE 'uat-e2e-%';
```

### Watching the flow

`E2E_SLOW_MO` pauses that many milliseconds before every browser operation, so
the run is followable by eye. Pick your own pace:

```bash
E2E_SLOW_MO=250 npx playwright test --headed --grep "Guest purchase"
```

The per-test, expect, action and navigation timeouts all scale with it, and so
does the API's `BOOKING_HOLD` — otherwise a checkout you are watching would run
past its 30-second seat hold and fail for reasons unrelated to the code. Leave
it unset (or 0) for normal and CI runs; nothing changes at full speed.

The runner starts three processes itself and shuts them down afterwards:

| Process | Port | Notes |
|---|---|---|
| Manjo gateway stub | 8101 | [`support/gateway-stub.ts`](support/gateway-stub.ts) |
| Go API | 8100 | `go run ./cmd/api`, so it always tests the working tree |
| Next.js | 3100 | `next dev`, so a run picks up a source edit without a rebuild |

Ports are offset from the normal dev ones (8080/3000) so a run never collides
with a stack you already have open.

## How payment is driven

`POST /v1/manjo/transaction/incoming` is served by the stub, and it is the only
gateway endpoint there is: the `Gateway` interface has exactly two methods,
`CreateTransaction` and `VerifyWebhook`, so the API never polls for status. The
response shapes come from the shared contract module (`paynet.TransactionResponse`
wrapping a `method.QRResponse`), and three fields carry weight — `s` must be
true, `d.mr.qr_r` must be non-empty (checkout deliberately fails without a
payload), and `d.mr.qr_ea` must parse as RFC 3339.

Settlement is an authenticated callback, not a database write. Manjo notifications
carry no signature, no digest, and no field that could authenticate them, so a
bearer token is the entire mechanism:

```
POST /v1.0/callback/exec
Authorization: Bearer $PG_CALLBACK_TOKEN

{"ri": "<order number>", "nti": "...", "s": 5, "tt": 0}
```

`support/payment.ts` reproduces that, so `settleOrder()` exercises the real
verification, the real status transition, ticket issuance, the PDF and email
dispatch, the SSE push that moves the browser to the confirmation screen, and the
cache invalidation — all of it. That is what makes this end to end rather than a
UI walkthrough that stops at the QR code.

The abbreviated keys and the integer enums are the wire contract, not shorthand:
`s: 5` is `status.Completed` and `tt: 0` is `callback.DEPOSIT`. Note that `0` is
also the zero value of both enums, which is why a body omitting `s` decodes as
"pending" rather than failing — `deliverNotification({ omitStatus: true })`
exercises that distinction.

`deliverNotification({ invalidToken: true })` proves the rejection path.

## Safety

The suite TRUNCATEs every application table before each test.
[`support/env.ts`](support/env.ts) refuses to run if `E2E_DATABASE_URL` points at
a non-local host or looks production-shaped. That guard is a hard failure, not a
warning — a UAT suite that can be aimed at production by a stray environment
variable is a liability rather than a test.

`genders` and `order_statuses` are deliberately left intact: they are master data
seeded by migration, and the visitor form and order queries depend on them.

## Configuration

Everything is overridable by environment variable; the defaults match the
prerequisites above.

| Variable | Default |
|---|---|
| `E2E_FRONTEND_URL` | `http://localhost:3100` |
| `E2E_API_URL` | `http://localhost:8100/api/v1` |
| `E2E_GATEWAY_URL` | `http://localhost:8101` |
| `E2E_PG_CALLBACK_TOKEN` | `uat-e2e-callback-token` — the API is started with this as `PG_CALLBACK_TOKEN`, and the suite presents it to impersonate the gateway |
| `E2E_DATABASE_URL` | `postgres://ticketing:ticketing@localhost:5433/ticketing?sslmode=disable` |
| `E2E_REDIS_URL` | `redis://localhost:6380/0` |
| `E2E_CACHE_ENABLED` | `true` — set `false` to run the suite against a cache-free API |
| `E2E_RATE_LIMIT_ENABLED` | `true` — set `false` to run the suite against an API with all request throttling off (Constitution Principle IX). Scenarios whose whole subject is a throttle refusal skip themselves in that run. |
| `E2E_MANAGE_SERVERS` | `true` — set `false` to point at servers you started yourself |
| `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` | `uat@example.com` / `uat-password-2026` |

The admin password's bcrypt hash is precomputed in `support/env.ts` so seeding
needs no bcrypt dependency and no Go toolchain. Change the password and you must
regenerate the hash.

## Writing new scenarios

Selectors go through roles and accessible names
([`support/journey.ts`](support/journey.ts)), not CSS paths. The app has almost no
test ids, and that turns out to be a feature: a change that breaks these
selectors is usually a change that broke accessibility too.

Two rules worth keeping:

- **Arrange through the API, not through SQL.** `support/api.ts` creates events
  and ticket types the way an admin would. Since those writes are also what
  invalidate the cache, arranging through them keeps the setup honest.
- **Assert on exact labels.** An earlier version of the validation test asserted
  `/used/i` and passed by matching the "Mark used" *button* on a still-valid
  card — the transition never happened. Loose regexes produce false greens, which
  are worse than no test at all.

## Known constraints

- Specs run serially (`workers: 1`). Each one truncates the database, so they
  cannot share it. This is correctness, not a tuning oversight.
- The `/healthz` degraded branch is asserted in the Go unit tests rather than
  here: taking Redis down mid-run would disrupt every other browser scenario.
- Email delivery is asserted via `orders.email_sent` rather than by reading a
  mailbox. Point `E2E_SMTP_HOST` at Mailpit (`docker compose up -d mailpit`) if
  you want to inspect the messages by hand.
