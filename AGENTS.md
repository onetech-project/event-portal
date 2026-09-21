# Working in this repository

## Read the governance documents before changing behavior

[.specify/memory/constitution.md](.specify/memory/constitution.md) is binding and
supersedes the others on process. [PRD.md](PRD.md) owns product scope,
[ARCHITECTURE.md](ARCHITECTURE.md) owns architectural rules, [SCHEMA.md](SCHEMA.md) is
the absolute source of truth for the database. Per-feature specs live in
[specs/](specs/). An amendment to the constitution MUST update the other three in the
same change.

## There is an end-to-end acceptance suite. Use it.

[`frontend/__test__/`](frontend/__test__/README.md) is a Playwright suite that drives a **real browser** against the
real Next.js app, the real Go API, and real PostgreSQL and Redis. Only the payment
provider is substituted, and even that at the network boundary, so settlement arrives as
a genuinely signed webhook the production handler verifies.

It covers the guest purchase journey end to end (browse → book → holder forms → QRIS →
settlement → issued tickets, plus ticket lookup, hold expiry, callback-token
rejection, replay), the admin console (auth, orders, ticket validation, delete
guards), and cache coherence.

Constitution **Principle VIII** makes this an acceptance gate, not an optional tier:

- **Changing a covered flow?** Update `frontend/__test__/specs/` in the *same* change. Green-because-
  nobody-looked is not verification.
- **Fixing a bug in a covered flow?** Add a scenario, and confirm it fails against the
  unfixed code before you fix it. A regression test never seen red proves nothing.
- **Adding a new user-visible flow?** It arrives with coverage, or with an explicit
  written justification for why not.
- **The suite's configuration is at the frontend root, not in `__test__/`.** Both
  Playwright configs, `tsconfig.e2e.json` and the `.env.e2e*` files live in `frontend/`,
  because that is where the suite is invoked from; `__test__/` holds specs, support
  modules, the UAT profile and generated output. A reporter config or env template added
  later goes at the root too — it is a placement rule, not a list.
- **Never write order status, tickets, or payment state straight into the database from
  a test.** Arrange through the real API — those writes are also what invalidate the
  cache, so going around them makes the setup lie.

```bash
# Postgres, Redis, Mailpit and the object store first — the runner does not own
# them. Mailpit is not optional: the delivery specs read the real message off it
# (spec 016). Neither is the object store: the story mission and upload specs
# read the stored bytes back (spec 029).
REDIS_PORT=6380 docker compose up -d postgres redis mailpit objectstore objectstore-init && docker compose run --rm migrate up

cd frontend && bun run test:e2e       # headless
cd frontend && bun run test:e2e:slow  # headed, slowed down so a human can follow the flow
```

**Run ONLY the specs of the feature you are working on. The full run is the maintainer's**
(Principle VIII, "Who runs what", 2026-09-08). Name the file:

```bash
cd frontend && bun run test:e2e -- specs/user-management.spec.ts
```

This is a rule about who pulls the trigger, not about whether the gate applies. A scoped pass
is evidence about that feature and nothing else — do not report the acceptance gate as passed
on the strength of one. The both-cache-modes and both-throttling-modes runs below are
whole-suite properties and are the maintainer's too, which means nothing you run verifies
Principle VII's or Principle IX's kill switches.

**The whole frontend, this tier included, runs on Bun alone. Node is not a prerequisite**
(FR-065, research R40, re-established 2026-09-01).

**`"type": "module"` in `frontend/package.json` is what makes that true, and it is load-bearing.**
Playwright loads its config and every spec through `requireOrImport`, which takes the CJS branch
unless the package is ESM — and its CJS setup does
`Module._extensions[".ts"] = Module._extensions[".js"]`, which replaces Bun's native TypeScript
loader with the plain-JavaScript one. Remove the `"type"` field and the suite dies parsing
`playwright.config.ts` with a syntax error pointing at a perfectly valid type annotation. The
error names the annotation; the cause is the missing `"type"`.

**Each of those builds the frontend and serves the build.** The gate runs against the
artifact that ships, not a development server, and it rebuilds every run so it cannot
pass against source you have since edited — the same reason the API is started with
`go run`. Expect a build before the first scenario, and a line saying what the run used:

```
e2e → frontend: production build in __test__/.next-e2e | cache: on | throttle rig: on | main api throttling: OFF | session refresh: on
```

`E2E_DEV_SERVER=true` serves it from `next dev` instead. That is an **iteration aid**
for editing a component while re-running one spec — never the gate, never a default,
and not evidence that a change is good.

**Throttling: the rig is ON, the main API is OFF** (changed 2026-09-02). Two instances,
two answers:

- `api-throttle` on **8102** carries deliberately tiny thresholds and is the only place
  the limiter is exercised. `rate-limit.spec.ts` drives it and nothing else.
- `api` on **8100** — the one every other spec uses — runs **unthrottled** by default.
  It used to carry the shipped thresholds, but every request in a local run arrives from
  one address, so ~150 scenarios shared one allowance and drained each other's buckets.
  Two specs grew `retryOn429` helpers to survive it. A suite that retries past its own
  refusals is not proving the thresholds admit honest traffic, and the flakiness was
  real: turning it off took a full run from 6.2m to 4.9m.
  Put it back with `E2E_MAIN_RATE_LIMIT_ENABLED=true` when the question is specifically
  "do the shipped numbers refuse a real journey".

Each scenario still presents its own client address, so a new spec file needs its own
entry in `CLIENT_SUBNETS` (`frontend/__test__/support/env.ts`) — the staff-login limit and
the account lockout are still on, on the rig.

The suite must also pass with the cache off (`E2E_CACHE_ENABLED=false`) and with
throttling off everywhere (`E2E_RATE_LIMIT_ENABLED=false`) — that is how Principle VII's
and Principle IX's kill switches are actually verified. In the second mode the throttled
scenarios skip themselves and the "nothing is refused" ones run.

**Staff sessions SLIDE, and there are two carriers** (spec 030, Better Auth's model).

A staff session lasts `SESSION_TTL` **from its last use**, and using it pushes that
end forward — at most once per `SESSION_UPDATE_AGE`. There is no absolute ceiling and
nothing to refresh: one opaque credential lasts as long as the session does. A session ends
by going a whole lifetime unused, or by being **revoked**, which is now the only early end
there is.

The two carriers do **not** revoke alike, and the difference is deliberate:

- the **`staff_session` cookie** carries a random 32-byte secret, is resolved against the
  database on every request, and is refused on the very next one after a revocation. This
  is what the console uses.
- a **stateless bearer JWT**, minted at `POST /api/v1/auth/token` against a live session, is
  accepted on its signature and expiry alone with no row read. A revoked staff member keeps
  API access until it expires; `JWT_TTL` (15m) is the only bound, and there is no
  denylist. That exposure is what constitution **10.0.0** amended Principle XIII to admit,
  under a fence written there — read it before touching that path.

**The rig is ON, the shipped default is OFF.** The main API on 8100 slides sessions with
`SESSION_UPDATE_AGE=0s`, so a scenario can watch an end move without waiting out the
shipped 24h; `api-throttle` on 8102 is left unconfigured, so every run also exercises an
instance where the feature is off. The suite must pass with `E2E_STAFF_REFRESH_ENABLED=false`
as well — that run verifies SC-002, that a session lasts `SESSION_TTL` from sign-in and never
moves, exactly as before the feature. The sliding scenarios skip themselves and the off-mode
one takes over. **Scenarios read the mode from the API's own BEHAVIOUR, not from the flag** —
they sign in, use the session, and see whether its end moved — so a UAT run against a deployment
reads the truth rather than a local guess. It used to read the sign-in response's `expires_at`
instead, which stopped working the day `SESSION_TTL` took over both modes and made the two
lifetimes identical.

## The other two test tiers still apply

```bash
cd backend && ./scripts/test.sh ./...   # Go: unit + database-backed
cd frontend && bun run test:unit        # TypeScript: logic + components
```

The acceptance suite proves the assembled system; it does not replace these. Conversely, a defect only
reachable through the assembled system belongs in `frontend/__test__/`, not approximated in a unit
test.

## Things that bite

- **`ticket_types.quota` is REMAINING quota**, never an original allocation.
- **No cache call inside an order-writing transaction** — the quota `UPDATE` holds a row
  lock, and a Redis round trip inside it serializes every concurrent buyer.
- **No gateway call inside a transaction either**, for the same reason.
- **Domains never import one another.** `cmd/api/architecture_test.go` enforces it.
- **`SCHEMA.md` changes in the same commit as any migration.**
- **The Go suite and the acceptance suite share one database, and MUST NOT run at the same
  time.** Both point at `ticketing_test` on 5433 — `backend/scripts/test.sh` defaults
  `TEST_DATABASE_URL` to it, and `frontend/.env.e2e` sets `E2E_DATABASE_URL` to the same
  string. Every database-backed Go package TRUNCATES that schema on setup, which is why the Go
  runner uses `-p 1` for itself; nothing stops it truncating a browser run in progress.

  Measured 2026-09-04: starting `./scripts/test.sh ./...` while `bun run test:e2e` was running
  deleted the seeded admin mid-run and produced **18 failures** across specs that share nothing
  but a login. They present as `admin login failed with 401: Those sign-in details are
  incorrect` and one `500` — not as anything resembling a database problem, and they fail in
  ~250ms, which reads like a broken component rather than a missing fixture. Diagnosing it as a
  code regression costs a full suite run; the tell is that the failures span unrelated specs
  and every one of them dies at sign-in.
- **A stale server on an e2e port is silently adopted, not replaced.** `reuseExistingServer`
  is on outside CI, so if anything is already listening Playwright uses it and never spawns
  its own — and an adopted process has **no piped output**, so its `[name]` prefix vanishes
  from the run log. The suite owns **four** ports: `3100` frontend, `8100` api, `8101`
  gateway-stub, `8102` **api-throttle**. `8102` is the one that gets forgotten, because only
  `rate-limit.spec.ts` touches it and that file runs near the end — so a stale instance
  passes `/healthz` at start-up, dies mid-run, and surfaces 5 failures at test ~147 with
  `Unable to connect` in 3ms. That reads like a throttling regression and is not one. Kill
  all four before a run, and check the log actually contains `[api-throttle]` lines.
