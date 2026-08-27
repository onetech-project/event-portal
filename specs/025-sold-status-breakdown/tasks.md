---

description: "Task list for 025-sold-status-breakdown"
---

# Tasks: Sold Count Status Breakdown

**Input**: Design documents from `/specs/025-sold-status-breakdown/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/)

**Tests**: NOT optional for this feature. Constitution Principle VIII makes `e2e/` an
acceptance gate, and this is a **bugfix in a covered flow** — so the regression scenarios must
be confirmed failing against the unfixed code before the fix lands. A regression test never
seen red proves nothing. Backend and frontend unit tests are included where they pin an
invariant the e2e suite cannot express cheaply.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)
- **🔴 RED-FIRST**: Must be confirmed failing before the task that fixes it

## Path Conventions

Web app per [plan.md](./plan.md): `backend/internal/…`, `frontend/…`, `e2e/specs/…`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: A trustworthy baseline. Red-first only means something if you know what green
looked like before you started.

- [X] T001 Start infrastructure and apply migrations: `REDIS_PORT=6380 docker compose up -d postgres redis mailpit && docker compose run --rm migrate up` — expect no new migrations, this feature ships none
- [X] T002 Record a green baseline across all three tiers before editing anything: `cd backend && ./scripts/test.sh ./...`, `cd frontend && npx vitest run`, `cd e2e && npm test`

**Checkpoint**: Baseline green and recorded.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The bucket-assembly machinery both listings need. Nothing user-visible changes in
this phase — it is scaffolding US1 and US2 both consume.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [X] T003 [P] Add a `ListOrderStatuses` query to `backend/internal/order/queries/order.sql` returning `id, name` ordered by `id`. **MUST NOT filter on `is_active`** — a retired status can still own historical orders, and excluding it would drop those units and break the FR-011 sum invariant
- [X] T004 Run `cd backend && sqlc generate` to regenerate `backend/internal/order/ordersql/order.sql.go`
- [X] T005 Add `OrderStatuses(ctx) ([]string, error)` to `backend/internal/order/repository.go`, returning status names in master-list id order
- [X] T006 Declare `OrderStatuses(ctx) ([]string, error)` on the `OrderChecker` port in `backend/internal/event/order_checker.go`. Builtin types only — `order.Repository` satisfies this port structurally and must never import `internal/event` (research R-002)
- [X] T007 Add the `SoldBucket` type (`status`, `units`, `holds_inventory`) and the breakdown assembly helper in `backend/internal/event/admin_dto.go`: zero-fill every status from the master list (FR-009), order by master-list position (R-003), and classify `holds_inventory` as true for `PENDING`/`PAID` and false for everything else including unrecognised statuses (R-008)
- [X] T008 [P] Unit-test the assembly helper in `backend/internal/event/admin_dto_test.go`: zero-fill produces every status, an unknown status appears with `holds_inventory: false`, and ordering is stable
- [X] T009 [P] Add the `SoldBucket` TypeScript type and its Zod schema in `frontend/lib/types.ts` and `frontend/lib/schemas.ts`
- [X] T010 [P] Create a flat bucket-list render component in `frontend/components/admin/sold-breakdown.tsx` that renders every bucket including zeros and never labels a non-settled bucket "Sold" (FR-008, FR-009). Grouping by `holds_inventory` arrives in US3

**Checkpoint**: Bucket machinery exists and is tested. User stories can begin.

---

## Phase 3: User Story 1 - An operator separates settled sales from holds and dead orders (Priority: P1) 🎯 MVP

**Goal**: The ticket-type listing and the ticket-type editor report four buckets instead of one
merged figure, and the figures stay correct after a settlement.

**Independent test**: Drive four orders against one ticket type through the real purchase flow —
one settled, one pending, one expired, one cancelled — and confirm the row reports each in its
own bucket rather than a single total of four.

### 🔴 RED-FIRST regression for User Story 1

- [X] T011 [US1] Write the expired-not-settled regression in `e2e/specs/admin-console.spec.ts`: create an event with one ticket type, book 3 tickets through the real API, let the hold expire, then assert the settled figure reads 0 and the expired figure reads 3. **Confirm it fails RED against unfixed code** (today's merged figure reports 3 as settled). Arrange only through the real API — never write order state into the database, those writes are what invalidate the cache

### Backend implementation for User Story 1

- [X] T012 [US1] Rewrite `SoldCountByTicketTypes` in `backend/internal/order/queries/order.sql`: select `oi.order_id` in **both** UNION arms, join `orders` then `order_statuses` around the subquery, and `GROUP BY ticket_type_id, os.name`. No `WHERE` on status — grouping keeps every line attributed (research R-001). Keep the bundle arm's `oi.quantity * pt.quantity` expansion
- [X] T013 [US1] Run `cd backend && sqlc generate` to regenerate `backend/internal/order/ordersql/order.sql.go`
- [X] T014 [US1] Change `SoldCountByTicketType` in `backend/internal/order/repository.go` to return `map[uuid.UUID]map[string]int` (ticket type → status name → units)
- [X] T015 [US1] Update the `SoldCountByTicketType` signature on the port in `backend/internal/event/order_checker.go` to match
- [X] T016 [US1] In `backend/internal/event/admin_dto.go`, remove `Sold` from `TicketTypeAdminView` and add `SoldByStatus []SoldBucket` with json tag `sold_by_status` (research R-007 — the merged field is removed, not kept alongside)
- [X] T017 [US1] In `backend/internal/event/admin_service.go`, fetch the order-status master list **once per call inside `withSoldCounts`** — never inside the per-row mapper — then assemble buckets via the T007 helper and pass them into `toTicketTypeView`, which stays a pure mapper. A fetch in the row loop reintroduces the N+1 that FR-013 forbids
- [X] T018 [P] [US1] Extend `backend/internal/order/repository_test.go` (`TestSoldCountByTicketTypesIsDerivedAndBatched` and neighbours) to assert per-status attribution, bundle expansion into the right bucket, and that buckets sum to total units ordered (FR-011)

### Frontend implementation for User Story 1

- [X] T019 [P] [US1] Replace `sold: number` with `sold_by_status: SoldBucket[]` on the admin ticket-type type in `frontend/lib/types.ts`
- [X] T020 [P] [US1] Update the matching response schema in `frontend/lib/schemas.ts`
- [X] T021 [US1] Replace `{ticketType.sold} sold` on the ticket-type row in `frontend/app/(admin)/admin/events/[id]/page.tsx` (~L278) with the T010 component, keeping the "Sisa Kuota / Remaining Quota" label on the quota figure untouched
- [X] T022 [US1] Replace `${ticketType.sold} sold so far.` in `frontend/components/admin/ticket-type-form.tsx` (~L186) with the same component — FR-001 forbids a merged total on **any** admin surface, so US1 is not shippable while the editor still shows one
- [X] T023 [P] [US1] Update `frontend/components/admin/ticket-type-form.test.tsx` and add `frontend/components/admin/sold-breakdown.test.tsx`: zeros render, no unqualified "Sold" on a non-settled bucket

### 🔴 RED-FIRST cache regression for User Story 1

- [X] T024 [US1] Write the settle-invalidation regression in `e2e/specs/cache-refresh.spec.ts`: book an order, read the admin event page (populating the cache under `cache.Event(eventID)`), settle it via a genuinely signed webhook, then re-read and assert the units moved from held to settled. **Confirm it fails RED** — the settle path invalidates only `cache.Orders()` today. This must run with the cache **on**; with `E2E_CACHE_ENABLED=false` it passes trivially and proves nothing
- [X] T025 [US1] Add `EventID uuid.UUID` to `OrderRef` in `backend/internal/payment/service.go` and populate it wherever `OrderRef` is constructed — `orders.event_id` is already in hand there, so this costs no extra query on the webhook's response path
- [X] T026 [US1] In `invalidateAfterOutcome` (`backend/internal/payment/service.go` ~L801), append `cache.Event(ord.EventID)` for **every** outcome rather than only inside `if len(restored) > 0`. Keep it after commit and outside the transaction — no Redis round trip under a quota row lock (research R-004)
- [X] T027 [US1] Assert SC-001 in `e2e/specs/admin-console.spec.ts`: for a ticket type with settled orders, the settled bucket equals the number of tickets actually issued for that type — read both through the real API, and assert exact equality, not a floor. This is what catches a wrong status-to-bucket mapping that per-bucket counts alone would happily pass

**Checkpoint**: T011, T024 and T027 all green. The ticket-type listing and editor report four
buckets, settlement refreshes them, and the settled figure provably equals tickets issued.
**This is the MVP** — shippable on its own.

---

## Phase 4: User Story 2 - The same truth on package rows (Priority: P2)

**Goal**: Package rows report the same four buckets with the same labels.

**Independent test**: Drive bundle orders through the real purchase flow in each of the four
states and confirm the package row reports them separately.

**Note**: Backend work here is independent of US1 — separate query, separate port method,
separate DTO. The frontend reuses the T010 component.

### 🔴 RED-FIRST regression for User Story 2

- [X] T028 [US2] Add a package-breakdown scenario to `e2e/specs/admin-console.spec.ts`: one settled bundle order and one expired bundle order must read 1 settled and 1 expired, never 2 of anything. **Confirm RED** against the unfixed package count

### Implementation for User Story 2

- [X] T029 [US2] Rewrite `SoldCountByPackage` in `backend/internal/order/queries/order.sql` to join `orders` and `order_statuses` and group by `package_id, os.name`. A package line is stored once at the package's own price, so this stays a straight sum with no expansion arm
- [X] T030 [US2] Run `cd backend && sqlc generate` to regenerate `backend/internal/order/ordersql/order.sql.go`
- [X] T031 [US2] Change `SoldCountByPackage` in `backend/internal/order/repository.go` to return `map[uuid.UUID]map[string]int`
- [X] T032 [US2] Update the `SoldCountByPackage` signature on the port in `backend/internal/event/order_checker.go`
- [X] T033 [US2] In `backend/internal/event/admin_dto.go`, remove `Sold` from `PackageAdminDTO` and add `SoldByStatus []SoldBucket`
- [X] T034 [US2] Update `backend/internal/event/package_service.go` to assemble buckets via the T007 helper at **both** call sites — the list path (~L79) and the single-package path (~L117) — and update `toPackageAdminDTO` (~L444)
- [X] T035 [P] [US2] Update the admin package DTO type and schema in `frontend/lib/types.ts` and `frontend/lib/schemas.ts`
- [X] T036 [US2] Replace `{pkg.sold} sold` on the package row in `frontend/app/(admin)/admin/events/[id]/page.tsx` (~L426) with the T010 component, leaving `available_units` as it is
- [X] T037 [P] [US2] Add backend coverage for per-status package counts in `backend/internal/order/repository_test.go`

**Checkpoint**: US1 and US2 both work independently. No admin surface shows a merged figure.

---

## Phase 5: User Story 3 - An operator can tell which figures still hold inventory (Priority: P3)

**Goal**: The breakdown distinguishes buckets that reserve quota from those that do not, so four
numbers beside a remaining-quota figure do not invite a new wrong inference.

**Independent test**: Show the surface to an operator who has not seen it before and confirm they
can state which figures still reserve inventory, without consulting documentation.

- [X] T038 [US3] Upgrade `frontend/components/admin/sold-breakdown.tsx` from a flat list to a grouped presentation driven by `holds_inventory`, making clear which buckets bear on remaining quota (FR-007). Drive it from the field, never from a hardcoded status list — an unrecognised status must still render (FR-010)
- [X] T039 [P] [US3] Apply the dual Indonesian/English labelling convention to every bucket label in `frontend/components/admin/sold-breakdown.tsx` (FR-012), matching the existing "Sisa Kuota / Remaining Quota" pattern on the same rows
- [X] T040 [P] [US3] Extend `frontend/components/admin/sold-breakdown.test.tsx`: holding and released buckets are distinguishable, and an unknown status renders in the released group rather than disappearing
- [X] T041 [US3] Add an e2e assertion in `e2e/specs/admin-console.spec.ts` for the quota reconciliation an operator relies on (SC-004): after an expiry, the released seats appear in the expired bucket **and** are back in remaining quota, without the surface presenting that as double counting

**Checkpoint**: All three user stories independently functional.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T042 [P] Verify the registration-only marker (FR-017) reads correctly beside a non-zero settled figure in `frontend/app/(admin)/admin/events/[id]/page.tsx` — it already exists at ~L263 ("not charged; this type is registered for, not bought") but sits on the price line, one paragraph above the quota line. Move it only if proximity proves to be the problem; do not add a second marker (research R-005)
- [X] T043 [P] Add an e2e assertion in `e2e/specs/free-registration.spec.ts` pinning that marker together with a settled figure sourced from registrations, so a future edit cannot drop it while the count keeps including them
- [X] T044 Run the full e2e suite with the cache **on**: `cd e2e && npm test`. T024 is the scenario whose value depends on this mode
- [X] T045 Run the full e2e suite with the kill switch: `E2E_CACHE_ENABLED=false npm test` — Principle VII requires green in both modes
- [X] T046 Run all three tiers green: backend, frontend, e2e. Note `npm run test:e2e` under `next dev` gets OOM-killed on this machine — use the production-build runner
- [X] T047 Confirm `SCHEMA.md` is untouched and no migration was added — this feature changes no schema, so the migration-pairing rule must not be triggered
- [X] T048 **⚠️ BLOCKED on reviewer sign-off** — amend the Critical Data Flow Rules' quota-semantics bullet in `.specify/memory/constitution.md` so the derivation names the status dimension, and update `PRD.md`, `ARCHITECTURE.md` and `SCHEMA.md` in the **same commit** as [AGENTS.md](../../AGENTS.md) requires. Do not do this unilaterally: research R-006 argues it is a clarification rather than a reversal, but it is a binding document and the call is the reviewer's. If sign-off is withheld, ship the code and record the divergence
- [X] T049 [P] Open a follow-up issue for `isKnownOrderStatus` in `backend/internal/order/admin_handler.go` (~L171), which hardcodes the four status names for the admin order-list filter. Same class of hardcoding as FR-010 forbids, different surface, explicitly out of scope here (research R-010)
- [X] T050 [P] Assert FR-013 and SC-007 in `backend/internal/event/admin_service_test.go`: a page of N ticket types issues a fixed number of queries independent of N — one breakdown query plus one master-list read per page, never per row. Count queries rather than timing them; a wall-clock assertion is flaky and does not localise the regression

---

## Dependencies & Execution Order

### Phase Dependencies

```text
Phase 1 (Setup)
    │
    ▼
Phase 2 (Foundational) ── BLOCKS everything below
    │
    ├──────────────┬──────────────┐
    ▼              ▼              │
Phase 3 (US1)   Phase 4 (US2)     │   backend work is independent;
    │              │              │   frontend shares the T010 component
    └──────┬───────┘              │
           ▼                      │
      Phase 5 (US3) ◀─────────────┘   upgrades T010, so needs both surfaces using it
           │
           ▼
      Phase 6 (Polish)
```

### User Story Dependencies

- **US1 (P1)**: Depends only on Foundational. Fully independent. **This is the MVP.**
- **US2 (P2)**: Depends only on Foundational. Backend is fully independent of US1; the frontend
  reuses T010, which Foundational delivers — so US2 can ship before, after, or beside US1.
- **US3 (P3)**: Depends on T010 existing and on at least one surface consuming it. Delivers
  presentation on top, so it naturally follows US1 and US2.

### Within Each User Story

SQL → `sqlc generate` → repository → port → DTO → service → frontend types → frontend render →
tests. The generate step gates compilation; nothing after it can start until it runs.

The three 🔴 RED-FIRST tasks (T011 and T024 for US1, T028 for US2) invert this: they come **before** the
implementation they cover and must be observed failing.

### Parallel Opportunities

- **Phase 2**: T008, T009, T010 all parallel once T007 lands. T003 parallel with nothing (it
  gates T004).
- **Phase 3**: T018 (backend tests) parallel with T019/T020 (frontend types). T023 parallel with
  T024's authoring.
- **Phase 4**: T035 and T037 parallel with each other and with T036's authoring.
- **Phase 5**: T039 and T040 parallel.
- **Phase 6**: T042, T043, T049, T050 parallel. T044/T045/T046 are serial — they are full suite runs.

---

## Parallel Example: User Story 1

```text
# After T017 (service assembles buckets) lands, launch together:
T018  Backend per-status coverage in backend/internal/order/repository_test.go
T019  frontend/lib/types.ts        — sold_by_status on the ticket-type shape
T020  frontend/lib/schemas.ts      — matching Zod schema

# Then T021 and T022 (both edit render sites) — serial only because
# T021 and T022 touch different files but share the T010 component contract.
```

---

## Implementation Strategy

### MVP First (User Story 1 only)

Phases 1 → 2 → 3 delivers the whole defect fix for the surface operators actually use, including
the cache correction. The package listing still shows its merged figure at that point, which is a
known and acceptable intermediate state — it is the *pre-existing* behaviour, not a new
inconsistency. Stop here and ship if you need to.

### Incremental Delivery

1. **Phases 1–3** → ticket-type listing and editor honest, settlement refreshes them. Ship.
2. **Phase 4** → packages match. Ship.
3. **Phase 5** → the holds-inventory grouping. Ship.
4. **Phase 6** → both cache modes verified, governance settled.

### Red-First Discipline

Three tasks must be observed failing before their fix: T011 (expired counted as settled), T024
(settlement leaves the cached listing stale), T028 (package count merges states). Record the red
output. Principle VIII is explicit that green-because-nobody-looked is not verification, and T024
in particular is invisible unless run with the cache on.

---

## Notes

- **`ticket_types.quota` is REMAINING quota**, never an original allocation. Nothing in this
  feature changes that, and every label saying so stays.
- **Never write order status, tickets, or payment state straight into the database from a test.**
  Arrange through the real API — those writes are also what invalidate the cache, so going around
  them makes the setup lie. This is what makes T024 meaningful.
- **Domains never import one another.** `cmd/api/architecture_test.go` enforces it and will fail
  the build if the port stops using builtin types.
- No migration ships with this feature. If you find yourself writing one, stop — the design is
  read-only by construction.
