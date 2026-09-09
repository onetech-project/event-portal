# Event Ticketing MVP

Guests browse events, buy tickets without an account, pay through a gateway, and
receive QR tickets by email. Admins manage the catalog, watch sales, and validate
tickets at the door.

The authoritative specifications live in [PRD.md](PRD.md),
[ARCHITECTURE.md](ARCHITECTURE.md), [SCHEMA.md](SCHEMA.md), and
[.specify/memory/constitution.md](.specify/memory/constitution.md), with per-feature
specs under [specs/](specs/). First-time setup of the private shared contract
dependency is in [CDTC_SETUP.md](CDTC_SETUP.md) — start there, nothing below builds
without it.

## Layout

```
backend/     Go modular monolith (Echo v4, sqlc, pgx)
  cmd/api/          entry point, routing, and the ONLY place domains meet
  cmd/seedadmin/    creates a local admin account
  internal/         one package per domain: admin, event, order, payment,
                    ticket, notification
  pkg/              shared non-domain utilities (db, config, logger, money, …)
  migrations/       golang-migrate up/down pairs, schema per SCHEMA.md
frontend/    Next.js App Router, TypeScript, TailwindCSS, TanStack Query
  __test__/       Playwright acceptance suite — a real browser against the real
                  stack. Specs, support modules and generated output only: it
                  shares the frontend's package.json, and its configuration
                  (playwright*.config.ts, tsconfig.e2e.json, .env.e2e*) sits at
                  the frontend root, where the suite is invoked from. It still
                  stays out of the application's build, image, type-check and
                  unit-test run.
```

Each domain owns its tables and exposes `dto.go`, `repository.go`, `service.go`,
and `handler.go`. Domains never import one another: a domain declares the
interface it needs from its neighbours, and `cmd/api/adapters.go` connects them.
`cmd/api/architecture_test.go` enforces that automatically.

## Running it

### First: access to the shared contract module

`backend/` depends on **cdtc**, the shared struct/contract repo. It lives in a private
GitLab subgroup and is wired in through a `replace` directive, so a plain `go build`
cannot fetch it until credentials are configured. Do this once, before anything below:
[CDTC_SETUP.md](CDTC_SETUP.md) covers the PAT, `GOPRIVATE`, and `GOAUTH`.

On a fresh clone `backend/vendor/` does not exist — it is gitignored — so **both** run
paths below need that access: the local one to fetch the module, and `docker compose
up` because it builds the API image from source. Once you have run `go mod vendor`
locally, the Docker build stops needing credentials: `vendor/` is part of the build
context and the compile switches to vendor mode.

Everything in containers:

```bash
docker compose up -d          # Postgres, Redis, API (:8080), frontend (:3000),
                              # Mailpit (:8025), object store (:9100)
docker compose exec api /app/seedadmin -email admin@example.com -password 'a-strong-password'
```

Or the app locally against a containerised database:

```bash
docker compose up -d postgres migrate     # migrate exits once the schema is current
docker compose up -d objectstore objectstore-init   # payment proofs and brand images
cp backend/.env.example backend/.env      # loaded automatically by godotenv
cd backend
go run ./cmd/seedadmin -email admin@example.com -password 'a-strong-password'
go run ./cmd/api                          # :8080

cd ../frontend
bun install
cp .env.example .env.local
bun run dev                               # :3000
```

Guests start at `/events`; admins sign in at `/admin/login`.

Host ports are configurable — `API_PORT`, `FRONTEND_PORT`, `POSTGRES_PORT` — so the
stack can coexist with a server you are already running locally.

## Observability

```bash
docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d
```

| | |
|---|---|
| Grafana | http://localhost:3001 (anonymous admin, local only) |
| Prometheus | http://localhost:9090 |
| Alloy pipeline UI | http://localhost:12345 |

Grafana arrives with all three datasources and a **Ticketing API — Overview**
dashboard already provisioned.

```
API  --OTLP-->  Alloy  -->  Tempo         traces (HTTP spans + every SQL query)
API  --stdout-->  Alloy  -->  Loki        JSON logs, labelled by level and service
API  <--scrape--  Prometheus              RED metrics + Go runtime stats
```

The three signals are joined, which is the point of running all of them:

- Every log line emitted during a request carries `trace_id` and `span_id`, so a
  Loki line links straight to its trace in Tempo.
- Tempo links back to the log lines for a trace, and to its request-rate metrics.
- Prometheus exemplars carry a trace id, so a latency spike on a graph is one
  click from the trace that caused it.

Traces cover the database too: `pool.acquire` and per-query spans nest under the
HTTP span, so a slow checkout is attributed to a statement rather than guessed at.

Without this stack the app runs unchanged — `OTEL_EXPORTER_OTLP_ENDPOINT` is empty
by default, tracing installs a no-op provider, and incoming trace context is still
propagated.

## Docker images

Both are multi-stage.

- **Backend** — static binary built with `CGO_ENABLED=0`, shipped on
  `distroless/static` as a non-root user. No shell, no package manager, ~37 MB.
- **Frontend** — Next.js `output: "standalone"`, so the runtime stage carries only
  the traced `node_modules` and `server.js` and never runs an install.

The frontend image carries no environment in it. Every browser-visible setting is
supplied at *run* time; the server reads them per request and writes them into the
document, and the browser reads them back from there
([`frontend/lib/runtime-config.ts`](frontend/lib/runtime-config.ts)). This is what
makes promotion possible: the image that passed UAT is the image production runs,
with only the variables changed.

| Variable | Purpose |
|---|---|
| `API_BASE_URL` | Base URL of the Go API including `/api/v1`. Resolved by the *browser*, so it is the published address — never a compose service name. |

```bash
docker build -t ticketing-frontend:1.4.0 ./frontend       # once, no env baked in
docker run --env-file frontend/.env.uat  ticketing-frontend:1.4.0
docker run --env-file frontend/.env.prod ticketing-frontend:1.4.0   # same image
```

`API_BASE_URL` has a default in the image; a wrong one fails loudly.

The five `QRIS_*` values that used to sit in this table — merchant name,
registration number, terminal label, acquirer code and printed-layout version —
were retired with the frame text they fed (spec 020). Nothing reads them now, so a
deployment still exporting them starts normally and ignores them, and the release
step that had to re-verify them against a genuinely issued code is gone with them.

Do not reintroduce any of these as `NEXT_PUBLIC_*` build args. Next inlines
`NEXT_PUBLIC_*` into the JavaScript shipped to the browser, which welds the image
to one environment and turns every promotion back into a rebuild. Each name is
still read with that prefix as a fallback so older images keep working, and nothing
new should use it.

## Release step: flush the cache after deploying spec 022

**Run once, immediately after the deploy that introduces `ticket_types.is_visible`:**

```bash
docker compose exec redis redis-cli FLUSHDB     # or bump the cache generation
```

Cache keys carry no schema version and no deploy marker. A `ticket_types_public`
entry warmed *before* the deploy was built by a query with no visibility filter, so
it keeps serving invitation-only ticket types on the guest page until an unrelated
write to that event bumps its generation, or the TTL expires — whichever comes
first, and neither is bounded by anything you control.

The failure is quiet in the worst way: the page looks right, the filter is
demonstrably correct in the database, and the only symptom is an invitation ticket
purchasable by the public at whatever price it happens to carry. **SC-004 cannot be
verified post-deploy without this step** — a passing check against a cold cache says
nothing about the warm entries still being served.

This is a one-off for this deploy, not a standing operational step: after the flush,
ordinary invalidation covers the column like any other (research D19).

## Tests

```bash
cd backend && ./scripts/test.sh ./...   # Go: unit + database-backed
cd frontend && bun run test:unit        # TypeScript: logic + components
cd frontend && bun run test:e2e         # Playwright: the whole system, in a browser
                                        # (builds the frontend and tests the build)
```

**The e2e suite is the acceptance gate, not an optional extra** (Constitution
Principle VIII). It drives a real browser against the real Next.js app, the real Go
API, and real PostgreSQL and Redis — the payment provider is the only substitution, and
even that is replaced at the network boundary so settlement still arrives as a signed
webhook the production handler verifies. If you change the purchase journey, the admin
console, or anything the cache serves, update `frontend/__test__/specs/` in the same change; if you
fix a bug in one of those flows, add a scenario that fails against the unfixed code.
It needs Postgres and Redis up first — [`frontend/__test__/README.md`](frontend/__test__/README.md) has the
prerequisites, the coverage table, and `E2E_SLOW_MO` for watching a run at human speed.

The Go suite talks to a real PostgreSQL. `scripts/test.sh` points at a
`ticketing_test` database and runs packages one at a time, since each truncates the
shared schema on setup. Database-backed tests skip themselves when
`TEST_DATABASE_URL` is unset, so the suite still runs on a bare checkout:

```bash
cd backend && ./scripts/setup-test-db.sh   # recreates it and applies every migration
```

## Migrations

[golang-migrate](https://github.com/golang-migrate/migrate), versioned in
`backend/migrations/` as `{version}_{name}.up.sql` + `.down.sql`. Applied versions
are recorded in a `schema_migrations` table, so a migration is applied exactly once
and the database can say which version it is on.

### The object store

Payment proofs and event brand images live in an S3-compatible store (MinIO in
Compose, `:9100`). It is **optional at runtime**: an unset `OBJECTSTORE_ENDPOINT`
disables it, uploads are refused with a message saying so, and nothing else
degrades — no guest path, no sale, no award depends on it.

`objectstore-init` is not optional if you enable the store. It creates the bucket
and applies the policy that makes `brand/*` publicly readable while leaving
`proofs/*` private, and that policy is the entire safety argument for serving
brand images without a credential:

- **`s3:GetObject` on `brand/*` only** — never bucket-wide.
- **No `s3:ListBucket`.** An enumerable bucket would expose every payment proof
  under `proofs/*`, turning a branding feature into a data breach. Object keys
  end in a UUID for the same reason: a public address must not be guessable from
  an event id.
- **No public write anywhere.**

Verify it rather than trusting it — with the store up, `brand/` should answer 200
anonymously while a proof, a bucket listing and any write all answer 403.

`docker compose up` runs them: a one-shot `migrate` service that the API
`depends_on` with `service_completed_successfully`, so the API never starts against
a stale schema. Nothing else applies migrations — the API binary does not, and the
runtime image no longer even ships them.

To run them by hand, install the CLI once:

```bash
go install -tags 'postgres' github.com/golang-migrate/migrate/v4/cmd/migrate@latest
export TICKETING_DB="postgres://ticketing:ticketing@localhost:5433/ticketing?sslmode=disable"

migrate -path backend/migrations -database "$TICKETING_DB" up        # apply everything
migrate -path backend/migrations -database "$TICKETING_DB" version   # current version
migrate -path backend/migrations -database "$TICKETING_DB" down 1    # roll back one
```

Or without installing anything, via the same image Compose uses:

```bash
docker compose run --rm migrate version
```

### Adding a migration

```bash
migrate create -ext sql -dir backend/migrations -seq -digits 6 add_something
```

Both files are required, and the `down` must actually reverse the `up` — that is
the whole point of committing it. `sqlc.yaml` points at the directory rather than a
file list, so a new migration is picked up by `sqlc generate` with no config change
(sqlc replays the `.up.sql` files in order and ignores the `.down.sql` ones).

### Adopting a database that predates version tracking

Databases created before this change carry the schema but no `schema_migrations`
row, so a plain `up` tries to re-create existing tables, fails, and leaves the
version marked *dirty*. Stamp it at the version it is already on instead:

```bash
migrate -path backend/migrations -database "$TICKETING_DB" force 2   # both migrations already applied
migrate -path backend/migrations -database "$TICKETING_DB" up        # "no change"
```

`force` sets the version without running any SQL — it is also how you clear a dirty
flag after a failed migration, once you have checked by hand what did and did not
apply.

## Things worth knowing before changing anything

- **`ticket_types.quota` is the REMAINING quota**, not an original allocation.
  Checkout decrements it; cancel, expire, deny, and failure restore it. There is
  no stored total, and `sold` is always derived from `SUM(order_items.quantity)`.
- **Booking and payment are separate calls since spec 008.** `POST /ticket/book`
  commits order, items, empty attendee slots, and the quota deduction together
  with a 1-hour hold; `POST /ticket/checkout/:order_id` saves the visitor forms
  and only then calls the provider, outside any transaction (holding a quota row
  lock across a network round trip would serialize every concurrent buyer). A
  failed provider call keeps the hold and the saved forms — the guest retries
  from the same order.
- **The webhook is idempotent.** An already-`PAID` order short-circuits, and every
  status change is guarded on the order still being `PENDING`, so a replayed
  notification cannot restore quota twice.
- **Exactly one path can settle an order**: a notification from the gateway. The
  in-process expiry sweeper can only *release* one, and every status change is
  guarded on the status the caller saw, so the two can race without restoring
  quota twice or issuing two sets of tickets. There is no third path — nothing in
  this system records a payment on a person's word.
- **A lost notification is recovered by asking the gateway to resend it.** The
  gateway retries a failed callback three times over about thirty seconds and then
  stops, so an outage inside that window strands a guest who genuinely paid. Ops
  tops up the quota if the seats were resold and asks the gateway to redeliver
  that transaction's notification; the redelivered one settles the order through
  the ordinary path, taking its seats back in the same transaction. If the quota
  cannot cover the whole order the settle is refused — 200 with a body naming the
  shortfall, because a retry would fail identically.
- **The guest never leaves the site to pay.** Checkout opens a QRIS charge and
  routes to `/events/{slug}/orders/{order_number}`, which renders the QR from the stored payload
  on demand and counts down to the deadline the GATEWAY returned. The page does not
  poll: it listens on the status stream and falls back to periodic reads only while
  that stream is demonstrably failing.
- **No object storage exists.** `tickets.qr_code_url` stays NULL and QR images are
  rendered on demand from `ticket_code`; `events.banner_url` is a plain URL an
  admin supplies.
- **SCHEMA.md is locked.** Ticket-code lookups are exact matches against the
  existing index — normalize the input, never wrap the column in `UPPER()`.
- **The acceptance suite covers all of the above, and expects to be updated with them.** The
  purchase journey, the admin console, and the cache are under acceptance test. A
  change to any of them ships with its `frontend/__test__/specs/` change; a bugfix in any of them
  ships with a scenario that was red before the fix. See Constitution Principle VIII.

## Payment configuration

| Variable | Default | Notes |
|---|---|---|
| `PG_BASE_URL` | **none — required** | The Manjo gateway's address. There is no compiled-in hostname and no sandbox/production selector, so the deployment says where the gateway is or the process refuses to start. |
| `PG_SERVER_KEY` / `PG_CLIENT_KEY` | empty | Sent in the session-open body as `ac.cr.{client_secret,client_id}`. The gateway checks they are present, not what they are. |
| `PG_CALLBACK_TOKEN` | **none — required** | The bearer token the gateway presents on `POST /v1.0/callback/exec`. A mismatch is the only case where that endpoint answers non-200. |
| `PAYMENT_WINDOW` | `15m` | **Not the payment deadline** — the gateway returns that (`qr_ea`) and it is adopted verbatim. This survives as two things: the fallback used when no usable expiry came back (which also raises a signal), and the expectation an adopted expiry is measured against. |
| `PAYMENT_SWEEP_INTERVAL` | `30s` | How often abandoned orders past their deadline are expired and their quota returned. |

`PAYMENT_EXPIRY` and `QR_REFRESH_AFTER` are **removed**, along with the startup check
that enforced `QR_REFRESH_AFTER < PAYMENT_WINDOW < PAYMENT_EXPIRY`. None of the three
still means what it did — the first is no longer sent, the second is no longer ours to
decide, the third has nothing to drive — and a check comparing values that lost their
old meaning is worse than no check, because it still looks like it is protecting
something.

## Throttling and lockout

Every limit has its own switch and its own thresholds; `backend/.env.example` carries the
full set with the reasoning. What follows is the part you need before turning one off —
**each row says what disabling it exposes**, because "disabled" is not a neutral state.

| Switch | Default | Turning it off exposes |
|---|---|---|
| `RATE_LIMIT_ENABLED` | `true` | Everything below at once. Booking holds quota for an hour without payment; checkout opens a real, billable gateway session per press; the guest resend sends real mail to a buyer's inbox; and the status-stream cap is the only bound on held-open connections, each of which also re-reads the database. |
| `RATE_LIMIT_BOOK_ENABLED` | `true` | Quota held by rows nobody paid for, at whatever rate a caller manages. |
| `RATE_LIMIT_AVAILABILITY_ENABLED` | `true` | A cheap read, but an unbounded one; it is also the surface the acceptance suite's throttle rig exercises. |
| `RATE_LIMIT_CHECKOUT_ENABLED` | `true` | An outbound, billable gateway call per press, with no ceiling. |
| `RATE_LIMIT_REGISTER_ENABLED` | `true` | The **only** volume bound on free registration since spec 022 removed the one-email-per-event rule. Off, an invitation allocation is protected by quota and the sales window alone, and a stranger's inbox is reachable in a loop. |
| `RATE_LIMIT_RESEND_ENABLED` | `true` | Unbounded mail to one buyer's inbox. Guest-visible: this window is what the confirmation screen counts down from. |
| `RATE_LIMIT_STATUS_STREAM_ENABLED` | `true` | Unbounded concurrent held-open connections per client, each periodically re-reading the database. |
| `RATE_LIMIT_STAFF_LOGIN_ENABLED` | `true` | Staff sign-in as it was before spec 027: **no limit of any kind** on the one unauthenticated surface in the API. Leaves lockout as the sole defence, and lockout cannot see one leaked password tried across many usernames. |
| `AUTH_LOCKOUT_ENABLED` | `true` | Unlimited attempts against a single account from many addresses, each staying under the per-client throttle the whole time. |

Neither of the last two is protecting a weak secret. The issued credential is **12 characters
from a 32-symbol alphabet** (~2^60), so brute force is not the threat and no throttle is what
prevents it. They limit **credential stuffing** and the blast radius of a password that leaked
— these are handed over on paper or read aloud, which is the realistic way one escapes.

The last two are complements, not duplicates: the throttle is keyed per **client** and
slows one attacker; lockout is keyed per **identifier** and stops a distributed attempt on
one account. Disabling either leaves a real gap. Disabling both returns staff sign-in to
exactly the state spec 027 found it in.

`RATE_LIMIT_IDLE_TTL` (`3m`) is shared by every surface that retains state and **must
exceed the longest refill window it retains**. Too short and an exhausted client is
evicted before it refills, returning with a clean slate — a limit that looks enforced and
is not. Startup refuses a configuration where it does not hold, and names the value that
would work.

There is no public ticket-lookup throttle. It was removed with the route it protected
(spec 027 FR-140); `RATE_LIMIT_TICKET_LOOKUP_*` and the older `TICKET_LOOKUP_*` names are
ignored, and there is no longer an unauthenticated ticket route to enumerate.

## Local end-to-end runs

This section is about driving the flow *by hand*. For the automated version, see
[`frontend/__test__/`](frontend/__test__/README.md) — it does all of the below without you clicking anything.

Pointing `PG_BASE_URL` at a stub is the ordinary way to run this system offline, not a
special test mode: the whole purchase flow — checkout, callback, ticket generation,
email — runs against a stub gateway and a local SMTP catcher without touching the
network.

The gateway cannot reach a callback on `localhost` either, so against a real
environment post the notification yourself:

```fish
curl -X POST http://localhost:8080/v1.0/callback/exec \
  -H "Authorization: Bearer $PG_CALLBACK_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"ri":"ORD-20260810-XXXXXX","nti":"A48593","s":5,"td":"2026-08-10T10:15:22+07:00","tt":0}'
```

There is no "check payment status" button any more. The gateway offers no call that
reads a transaction's status, so nothing could answer it. A lost notification is
recovered by asking the gateway to **resend** it: **Admin → Orders → Payment
history** shows every notification recorded against an order and what it holds
against what remains, which is what ops reads before requesting the resend and
sizing any quota top-up.
