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
# Postgres, Redis and Mailpit first — the runner does not own them. Mailpit is not
# optional: the delivery specs read the real message off it (spec 016).
REDIS_PORT=6380 docker compose up -d postgres redis mailpit && docker compose run --rm migrate up

cd frontend && bun run test:e2e       # headless
cd frontend && bun run test:e2e:slow  # headed, slowed down so a human can follow the flow
```

**Node must be on `PATH` for this tier, and only this tier** (FR-065, research R40).
Playwright's binary has a `#!/usr/bin/env node` shebang; Bun runs it with Node when Node is
present and with itself when it is not, and under Bun its TypeScript transform never engages —
so the suite dies parsing `playwright.config.ts` with a syntax error pointing at a perfectly
valid type annotation. Everything else in the frontend needs only Bun.

**Each of those builds the frontend and serves the build.** The gate runs against the
artifact that ships, not a development server, and it rebuilds every run so it cannot
pass against source you have since edited — the same reason the API is started with
`go run`. Expect a build before the first scenario, and a line saying what the run used:

```
e2e → frontend: production build in __test__/.next-e2e | cache: on | throttling: on (shipped thresholds)
```

`E2E_DEV_SERVER=true` serves it from `next dev` instead. That is an **iteration aid**
for editing a component while re-running one spec — never the gate, never a default,
and not evidence that a change is good.

**Throttling is ON by default at the shipped thresholds**, and each scenario presents
its own client address so no two share an allowance. A new spec file needs its own entry
in `CLIENT_SUBNETS` (`frontend/__test__/support/env.ts`) — reuse one and an unrelated
scenario starts failing with "Too many attempts."

The suite must also pass with the cache off (`E2E_CACHE_ENABLED=false`) — that is how
Principle VII's kill switch is actually verified.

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
