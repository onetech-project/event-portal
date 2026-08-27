# Quickstart: Validating the Sold Count Status Breakdown

**Feature**: 025-sold-status-breakdown | **Date**: 2026-08-27

How to prove this feature works end to end. Shapes and field meanings live in
[contracts/admin-sold-breakdown.md](./contracts/admin-sold-breakdown.md) and
[data-model.md](./data-model.md); this file is the run guide.

## Prerequisites

The runner does not own the infrastructure — start it first. Mailpit is not optional; the
delivery specs read real messages off it.

```bash
REDIS_PORT=6380 docker compose up -d postgres redis mailpit
docker compose run --rm migrate up
```

No new migration ships with this feature, so `migrate up` should report nothing to apply
beyond whatever the branch already had.

## The red-first obligation

Constitution Principle VIII makes this an acceptance gate. Two scenarios **must be written and
confirmed failing against the unfixed code before the fix lands** — a regression test never
seen red proves nothing.

**Regression 1 — an expired order must not read as settled** (`e2e/specs/admin-console.spec.ts`)

Arrange through the real API, never by writing order state into the database: those writes are
also what invalidate the cache, so going around them makes the setup lie.

1. Create an event with one ticket type, quota 10.
2. Book an order for 3 tickets and let its hold expire.
3. Open the admin event page.

*Against unfixed code*: the settled figure includes the 3 expired units — the assertion that
settled reads 0 fails red. *After the fix*: settled 0, expired 3.

**Regression 2 — settling must refresh the cached admin listing**
(`e2e/specs/cache-refresh.spec.ts`)

1. Create an event with one ticket type; book an order.
2. Read the admin event page — the units appear in the pending bucket, and the listing is now
   cached under `cache.Event(eventID)`.
3. Settle the order through a genuinely signed webhook.
4. Read the admin event page again.

*Against unfixed code*: the settle path invalidates only `cache.Orders()`, so the cached
listing still shows the units as pending until the TTL backstop — fails red. *After the fix*: the
units have moved to settled on the next read.

This one must run **with the cache on**. With `E2E_CACHE_ENABLED=false` it passes trivially,
which is exactly why passing it in that mode proves nothing about the invalidation.

## Full validation sequence

### 1. Backend

```bash
cd backend && ./scripts/test.sh ./...
```

Covers the derivation, the port shape, and the architecture test. `cmd/api/architecture_test.go`
is the gate on research R-002: if the `OrderChecker` return type stops being builtin and
`internal/order` reaches for `internal/event`, this fails.

After editing `backend/internal/order/queries/order.sql`, regenerate before testing:

```bash
cd backend && sqlc generate
```

Expected outcomes:
- The grouped query returns one row per (ticket type, status); a ticket type with no orders
  returns no rows and is zero-filled by the event domain.
- The buckets sum to total units ordered — assert against an independent count of
  `order_items` (FR-011).
- A bundled sale attributes to constituent ticket types in the correct bucket.

### 2. Frontend

`node` is not on PATH and `npx` is intercepted — use the project's documented invocation for
`tsc`/`vitest` rather than assuming a bare `npx`.

```bash
cd frontend && npx vitest run
```

Expected outcomes:
- Every bucket renders, zeros included — a zero bucket is never collapsed away (FR-009).
- No bucket is labelled "Sold" unqualified except the settled one (FR-008).
- Buckets that hold inventory are visually distinguished from those that do not (FR-007).
- A registration-only ticket type still shows its "registered for, not bought" marker beside a
  non-zero settled figure (FR-017).

### 3. End to end, both cache modes

```bash
cd e2e && npm test                              # cache on
E2E_CACHE_ENABLED=false npm test                # kill switch, Principle VII
```

`npm run test:slow` runs headed and slowed down if you want to watch the flow.

Note: `npm run test:e2e` under `next dev` gets OOM-killed on this machine — use the
production-build runner.

Both modes must pass. Regression 2 is the scenario whose *value* depends on the mode.

## Verifying the four buckets by hand

Drive four orders against one ticket type through the real purchase flow, one per state, then
read `GET /admin/events/:id`:

| Order | End state | Expected bucket | Holds inventory |
|-------|-----------|-----------------|-----------------|
| A: booked, paid | `PAID` | settled | yes |
| B: booked, left alone | `PENDING` | pending | yes |
| C: booked, hold expired | `EXPIRED` | expired | no |
| D: booked, cancelled | `CANCELLED` | cancelled | no |

Then check the reconciliation that matters (SC-004): `remaining quota + PENDING units +
PAID units` is unchanged from before any of the four orders existed. C and D returned their
seats, so they must not enter that sum — if they do, `holds_inventory` is being ignored.

## Governance checklist before merge

- [ ] `e2e/specs/` updated in the **same** change (Principle VIII).
- [ ] Both regressions confirmed red against unfixed code, and recorded as such.
- [ ] Suite green with the cache on **and** with `E2E_CACHE_ENABLED=false`.
- [ ] `SCHEMA.md` untouched — there is no migration in this feature.
- [ ] Constitution quota-semantics bullet amended, with `PRD.md`, `ARCHITECTURE.md` and
      `SCHEMA.md` updated in the same commit if so (research R-006). This is the one item
      requiring a reviewer's explicit sign-off.
