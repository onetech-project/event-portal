# Implementation Plan: Sold Count Status Breakdown

**Branch**: `025-sold-status-breakdown` | **Date**: 2026-08-27 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/025-sold-status-breakdown/spec.md`

## Summary

The admin sold count is derived by a sum over order lines that never joins `orders`, so it
has no status filter at all and reports holds, expiries and cancellations as sales. Replace
the single figure with a per-status breakdown on the ticket-type listing, the package
listing, and the ticket-type editor.

The derivation stays derived — the constitution requires it — and gains a join to
`orders` → `order_statuses`, grouping by status name so the bucket set comes from master
data rather than a hardcoded list. The cross-domain port carries the result in builtin types
only, because `internal/order` satisfies `event.OrderChecker` *structurally* and may not
import the event domain to name a shared struct.

The one change that is not a straight refactor is in the cache. `TicketTypesAdminKey` and
`PackagesAdminKey` are both scoped under `cache.Event(id)`, and the payment domain adds that
scope **only when quota was restored**. That is correct today — an unfiltered count does not
move when an order settles — but under a status-scoped count, settling moves a unit from
Pending to Settled and the cached admin listing goes stale. The settle path must start
invalidating the event scope.

No migration. `SCHEMA.md` is untouched.

## Technical Context

**Language/Version**: Go 1.x (backend), TypeScript 5.x on Next.js App Router (frontend)

**Primary Dependencies**: pgx v5 + sqlc (generated queries), Redis via `backend/pkg/cache`,
Playwright (e2e), Vitest (frontend unit), React Hook Form + Zod (admin forms)

**Storage**: PostgreSQL. Read-only for this feature — no schema change, no migration, no new
column. `order_statuses` is read as master data.

**Testing**: `backend/scripts/test.sh ./...` (Go unit + database-backed), `vitest run`
(frontend), `e2e/` Playwright against the assembled system in both cache modes

**Target Platform**: Linux server; admin console in a desktop browser

**Project Type**: Web application — Go modular monolith + Next.js frontend

**Performance Goals**: One batched query per listing page for the breakdown, matching today's
behaviour. No N+1 across rows (FR-013); the query gains a `GROUP BY` dimension, not a round
trip.

**Constraints**: No cache call inside an order-writing transaction; no cross-domain import;
no stored sold count; invalidation strictly after commit and outside the transaction.

**Scale/Scope**: 3 admin surfaces, 2 derived queries, 1 cross-domain port, 1 cache
invalidation gap. Roughly 8 backend files, 4 frontend files, 2 e2e spec files.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Note |
|-----------|--------|------|
| I. Modular Monolith | PASS | No new service or process. Existing domains only. |
| II. Domain Isolation | **GATE** | `event.OrderChecker` is satisfied structurally by `order.Repository`. The new return type MUST be builtin (`map[uuid.UUID]map[string]int`); naming a shared struct would force `internal/order` to import `internal/event`. `cmd/api/architecture_test.go` enforces this. See research R-002. |
| III. DTO Isolation | PASS | Breakdown is exposed through `TicketTypeAdminView` / `PackageAdminDTO`; no sqlc row escapes the domain. |
| IV. Transactional Integrity | PASS | Read-only path. The new invalidation is after commit, outside the transaction — no Redis round trip under a quota row lock. |
| V. Payment Gateway Abstraction | PASS | Untouched. |
| VI. Guest-First MVP Scope | PASS | Admin-only. No guest surface changes; guests read remaining quota, never a sold count. |
| VII. Cache as Disposable Read Accelerator | **GATE** | The settle path must gain `cache.Event(eventID)`. Correctness must not depend on the cache: the suite must pass with `E2E_CACHE_ENABLED=false`. See research R-004. |
| VIII. E2E Acceptance Coverage | **GATE** | See rows below. |
| IX. Request Throttling | PASS | Untouched. |

**End-to-end acceptance (Principle VIII) — always applicable, never omit this row:**

- [x] **Does this feature touch a flow covered by `e2e/`?** Yes. `e2e/specs/admin-console.spec.ts`
      (admin event page, ticket types, packages) and `e2e/specs/cache-refresh.spec.ts` (cache
      coherence across order status transitions) must both change.
- [x] **New user-visible flow?** The breakdown itself is new presentation on an existing page.
      New scenarios required in `admin-console.spec.ts`: the four buckets read separately for
      four orders in four states; a bundle sale attributes to constituent ticket types in the
      correct bucket; a registration-only type counts as settled and shows its marker.
- [x] **Bugfix in a covered flow — which scenario reproduces it, confirmed red first?** Yes,
      this is a bugfix. Two regression scenarios must be written and **confirmed failing against
      the unfixed code before the fix lands**:
      1. `admin-console.spec.ts` — an expired order's units must not appear as settled. Against
         today's code the settled figure includes them, so the assertion fails red.
      2. `cache-refresh.spec.ts` — settling an order must move its units from the pending bucket to
         the settled bucket on the next admin read. Against today's invalidation this stays
         stale until the TTL backstop, so it fails red.
- [x] **Behaviour change under `E2E_CACHE_ENABLED=false`?** The breakdown values are identical in
      both modes; only staleness differs. Scenario 2 above passes trivially with the cache off,
      which is precisely why it must also be run with the cache on — that is where the missing
      invalidation is observable.

**Constitution amendment required?** Yes, narrowly. The Critical Data Flow Rules' quota-semantics
bullet phrases the derivation as `SUM(order_items.quantity)` without a status filter. The binding
requirement — *derived, never stored* — is preserved by this feature, but the literal expression
would now understate what the code does and could be read as prescribing the defect. Per
[AGENTS.md](../../AGENTS.md), amending the constitution requires updating `PRD.md`,
`ARCHITECTURE.md` and `SCHEMA.md` in the same change. See research R-006 for the proposed wording
and the argument for why this is a clarification rather than a reversal.

## Project Structure

### Documentation (this feature)

```text
specs/025-sold-status-breakdown/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/           # Phase 1 output
│   └── admin-sold-breakdown.md
├── checklists/
│   └── requirements.md  # 16/16 passing
├── spec.md
└── tasks.md             # Phase 2 (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

```text
backend/
├── internal/
│   ├── order/                          # owns the derivation
│   │   ├── queries/order.sql           # SoldCountByTicketTypes, SoldCountByPackage — add the status join
│   │   ├── ordersql/order.sql.go       # regenerated by sqlc
│   │   └── repository.go               # SoldCountByTicketType / SoldCountByPackage return shape
│   ├── event/                          # consumes it, owns the admin DTOs
│   │   ├── order_checker.go            # the consumer-declared port (builtin types only)
│   │   ├── admin_service.go            # withSoldCounts, toTicketTypeView
│   │   ├── admin_dto.go                # TicketTypeAdminView, PackageAdminDTO
│   │   └── package_service.go          # toPackageAdminDTO
│   └── payment/
│       └── service.go                  # OrderRef.EventID + invalidateAfterOutcome
└── cmd/api/
    └── architecture_test.go            # unchanged; enforces the isolation gate

frontend/
├── app/(admin)/admin/events/[id]/page.tsx   # ticket-type row (L278) and package row (L426)
├── components/admin/ticket-type-form.tsx    # "N sold so far" (L186)
└── lib/
    ├── types.ts                             # TicketType admin shape, PackageAdminDTO
    └── schemas.ts                           # response validation

e2e/specs/
├── admin-console.spec.ts    # breakdown scenarios + expired-not-settled regression
└── cache-refresh.spec.ts    # settle-invalidates-event-scope regression
```

**Structure Decision**: Existing web-application layout, unchanged. The derivation stays in
`internal/order` (it reads `orders` and `order_items`); the presentation stays in
`internal/event` (it owns the admin ticket-type and package DTOs); the two communicate only
through the existing consumer-declared `OrderChecker` port. The cache fix lands in
`internal/payment`, which is where order outcomes are applied.

## Constitution Re-Check (post-Phase 1 design)

*Re-evaluated after `research.md`, `data-model.md`, `contracts/` and `quickstart.md`.*

| Gate | Before design | After design | Resolution |
|------|---------------|--------------|------------|
| II. Domain Isolation | GATE | **PASS** | The port returns `map[uuid.UUID]map[string]int` — builtin only, so `internal/order` still needs no import of `internal/event`. `cmd/api/architecture_test.go` fails the build if that regresses, so the gate is enforced by the suite rather than by reviewer vigilance. |
| VII. Cache | GATE | **PASS** | `invalidateAfterOutcome` gains `cache.Event(eventID)` unconditionally; `OrderRef` gains `EventID` so no extra query lands on the webhook's response path. Values are identical with the cache off — the cache accelerates, it does not decide. Invalidation stays after commit and outside the transaction. |
| VIII. E2E Acceptance | GATE | **PASS** | Two regressions named, each with its red-first failure mode written down in `quickstart.md`, plus new breakdown scenarios in `admin-console.spec.ts`. Both cache modes required. |

**No new violations introduced by the design.** The design added no project, no abstraction
layer, and no stored state; Complexity Tracking stays empty.

**One item remains open for a reviewer, not for implementation**: the constitution's
quota-semantics bullet still phrases the derivation as an unfiltered sum (research R-006).
Shipping the code without amending it leaves the governing document describing the defect. The
proposed change is a clarification — *derived, never stored* is preserved exactly — but it is
a binding document, so the call is the reviewer's, and `AGENTS.md` requires `PRD.md`,
`ARCHITECTURE.md` and `SCHEMA.md` to move in the same commit if it goes ahead.

## Complexity Tracking

> No constitution violations require justification. The three GATE rows above are obligations
> this plan discharges, not deviations. The table is retained empty deliberately: the design
> introduces no new project, no new abstraction layer, and no new stored state.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| _(none)_  | —          | —                                    |
