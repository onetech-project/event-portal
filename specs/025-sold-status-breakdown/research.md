# Phase 0 Research: Sold Count Status Breakdown

**Feature**: 025-sold-status-breakdown | **Date**: 2026-08-27

All Technical Context unknowns are resolved below. No NEEDS CLARIFICATION remains.

---

## R-001 — How the derivation gains a status dimension

**Decision**: Carry `order_id` out of the existing UNION subquery, join `orders` and
`order_statuses` around it, and add the status name to the `GROUP BY`. One row per
(ticket type, status).

The current query, in `backend/internal/order/queries/order.sql`, unions two arms — direct
ticket-type lines, and bundle lines expanded through `package_tickets` — and groups by ticket
type alone. It never references `orders`, which is the whole defect: there is no status filter
because there is no `orders` row in scope to filter on. The subquery must therefore select
`oi.order_id` in both arms so the outer query has something to join on.

**Rationale**: Grouping by status rather than filtering to one status is what satisfies FR-010
and FR-011 together. A `WHERE status = 'PAID'` variant would answer the settled question and
silently discard every other line; grouping keeps every line in the result, attributed, so the
buckets provably sum to total units ordered. It also means a status added to the master list
appears in the output with no code change.

**Alternatives considered**:
- *Four separate scalar queries, one per status.* Four round trips per listing where there is
  one today, and the status set becomes hardcoded in Go — a direct FR-010 violation.
- *Filter to PAID and keep a second unfiltered total.* Cheapest change, but delivers none of
  the breakdown the spec asks for and leaves the misleading total in place.
- *Return the raw rows and aggregate in Go.* Moves work off the database for no benefit and
  makes FR-013's batching guarantee harder to state.

**Note**: The bundle arm multiplies `oi.quantity * pt.quantity`, and that stays. Dropping it
would under-report every bundled sale in every bucket, which is the trap the existing comment
on the query already warns about.

---

## R-002 — The cross-domain port's return type

**Decision**: `SoldCountByTicketType(ctx, ids) (map[uuid.UUID]map[string]int, error)` —
ticket type → status name → units. Builtin types only. Same shape for `SoldCountByPackage`.

**Rationale**: This is a hard constraint, not a style preference. `event.OrderChecker` is a
consumer-declared port (ARCHITECTURE.md §3.2) and `order.Repository` satisfies it
**structurally** — `cmd/api/main.go` wires `orderRepo` straight in with the comment that it
"satisfies `event.OrderChecker` structurally, so the event domain gets its delete guards and
sold counts without importing `internal/order`". Structural satisfaction requires the method
signatures to match exactly. If the port named a struct such as `event.SoldByStatus`, then
`internal/order` would have to import `internal/event` to return it, inverting the dependency
and breaking Domain Isolation. `cmd/api/architecture_test.go` fails the build if it happens.

The existing signature returns `map[uuid.UUID]int` for exactly this reason. `map[string]int`
is its natural extension.

**Alternatives considered**:
- *A shared struct in a neutral package.* Would work, but creates a third package that exists
  solely to hold one type, for two call sites. Rejected as unnecessary structure.
- *An adapter in `cmd/api` that translates.* Adapters exist there for the reverse direction
  (`eventProviderAdapter`), but adding one here would replace a zero-cost structural match with
  hand-written translation for no isolation benefit.

The event domain maps the builtin `map[string]int` into its own DTO shape immediately, so the
untyped form never travels beyond `withSoldCounts` and `toPackageAdminDTO`.

---

## R-003 — Materializing zero buckets, and their order

**Decision**: The event domain materializes the full bucket set from the order-status master
list, filling absent statuses with zero, and emits them as an **ordered array** in master-list
id order.

**Rationale**: The grouped query returns no row for a status with no units, but FR-009 requires
a zero bucket to be displayed as zero rather than omitted — otherwise "no expired orders" and
"expired bucket missing" render identically. Filling must happen server-side: doing it in the
frontend means the frontend holds the status list, which is the hardcoding FR-010 forbids.

An array rather than a map because JSON object key order is not guaranteed and a map gives the
frontend no defined render order. Ordering by the master list's own id is deterministic and
requires no client-side sort. The seeded ids — 1 PENDING, 2 PAID, 3 CANCELLED, 4 EXPIRED — are
a fixed part of the schema contract (migration 0013 pins them so a partial index predicate can
name one as a literal), so this order is stable rather than incidental.

**Alternatives considered**:
- *Map keyed by status name.* Simpler to produce, but leaves render order undefined and pushes
  the zero-filling problem to the client.
- *Frontend fills the zeros from a constant.* Violates FR-010 directly.

---

## R-004 — The cache invalidation gap on settlement

**Decision**: `payment.invalidateAfterOutcome` must add `cache.Event(eventID)` for **every**
outcome, not only when quota was restored. `OrderRef` gains an `EventID` field to make the
scope resolvable without an extra query.

**Rationale**: This is the one place the feature changes behaviour rather than presentation,
and it is easy to miss.

`cache.TicketTypesAdminKey(eventID)` and `cache.PackagesAdminKey(eventID)` are both scoped
under `cache.Event(id)` (`backend/pkg/cache/surfaces.go`). `invalidateAfterOutcome` builds its
scope list as `[]cache.Scope{cache.Orders()}` and appends `cache.Event(...)` only inside
`if len(restored) > 0` — that is, only on expire / cancel / deny / failure, where quota went
back to the pool.

Today that is correct. An unfiltered count does not move when an order settles: the line was
already counted at booking time, and PAID changes nothing about `SUM(quantity)`. Under a
status-scoped count the same settlement moves a unit out of the pending bucket and into the
settled bucket, so the cached admin listing for that event becomes wrong the instant a webhook
lands, and stays wrong until the TTL backstop expires.

`OrderRef` currently carries `ID`, `OrderNumber`, `Status` and `PaymentExpiresAt` — no event
id. Two ways to get one: extend `OrderRef` (the `orders` row already has `event_id`, so it is
free at the point `OrderRef` is built), or resolve it through the existing
`eventScopes.EventIDsForTicketTypes` helper. The first is chosen: the helper's lookup is
driven by restored holds, which are empty on the settle path, so reusing it would mean issuing
a fresh query on the webhook's response path for data already in hand.

**Booking and registration paths need no change** — `order/service.go` already invalidates
`cache.Event(req.EventID)` at checkout, and `registration_service.go` does the same. Those are
where a PENDING unit first appears, and they are already covered.

**Alternatives considered**:
- *Stop caching the admin ticket-type list.* The precedent exists — `admin_service.go` leaves
  the event-name lookup deliberately uncached. But the ticket-type listing is a real read
  surface and dropping its cache to avoid one invalidation trades a fix for a regression.
- *Rely on the TTL backstop.* Constitution Principle VII treats the TTL as a backstop, not a
  coherence mechanism. Cache coherence in the Critical Data Flow Rules requires invalidation on
  the write that changes the data.

---

## R-005 — The registration-only marker is already built

**Decision**: FR-017 needs verification and an e2e assertion, not new UI.

`TicketTypeAdminView` already carries `IsVisible` (`admin_dto.go`), `toTicketTypeView` already
populates it, `frontend/lib/types.ts` already types it, and the admin event page already
renders a marker for it — `frontend/app/(admin)/admin/events/[id]/page.tsx` prints
"— not charged; this type is registered for, not bought" beside the price when `is_visible` is
false.

**Rationale**: The clarification chose the row-level marker over a fifth bucket precisely
because a ticket type is wholly purchasable or wholly registration-only. That marker already
exists and already says the right thing. The work is to confirm it is legible *next to the
settled figure* — currently it sits on the price line, one paragraph above the quota line — and
to pin it with a scenario so a future edit cannot quietly drop it while the settled figure
keeps counting registrations.

**Alternatives considered**: Adding a second marker on the quota line. Rejected as duplication;
if proximity proves to be a problem the existing marker should move, not multiply.

---

## R-006 — Constitution amendment: clarification, not reversal

**Decision**: Amend the Critical Data Flow Rules' quota-semantics bullet to name the status
dimension, and update `PRD.md`, `ARCHITECTURE.md` and `SCHEMA.md` in the same commit as
[AGENTS.md](../../AGENTS.md) requires.

The current text reads, in part: *"any sold-count shown alongside it MUST be derived
(`SUM(order_items.quantity)`), never stored."*

**Rationale**: The binding obligation is *derived, never stored*, and its stated rationale is
about preventing an admin edit from resetting a stored counter above the true remainder. This
feature preserves that obligation exactly. The parenthetical is an illustration of what
"derived" means, not a specification of the correct sum — but read literally it describes the
defect, and a future reader could cite it to reject the fix. Leaving it unamended sets the
governing document against the code.

**Proposed wording**: keep the sentence and extend the parenthetical to require the sum be
attributed by the status of the order each line belongs to, and to state that an unattributed
sum overstates settled sales by counting holds and released orders.

**Alternatives considered**:
- *Leave the constitution alone.* Defensible — this is arguably a clarification of intent
  rather than a change to it. Rejected because the literal text would then contradict shipped
  behaviour, and the repository's own rule is that governance documents move together.
- *Treat it as a full amendment with a version bump.* Heavier than warranted; the principle is
  unchanged and no rule is reversed.

The decision to amend is recorded here but is the reviewer's to confirm — it is the one part of
this plan that touches a binding document.

---

## R-007 — The legacy `sold` field is removed, not kept alongside

**Decision**: Remove `Sold` from `TicketTypeAdminView` and `PackageAdminDTO`; the breakdown
replaces it.

**Rationale**: FR-001 forbids presenting a single undifferentiated total on any admin surface.
Keeping the field "for compatibility" leaves the misleading number one careless render away
from returning, and the only consumer is this repository's own admin frontend, updated in the
same change. A field that must never be displayed should not be sent.

**Alternatives considered**: Keeping `sold` as an alias for the settled bucket. Rejected —
same name, different meaning, silently changing value is worse than removing it, because
nothing would fail loudly.

---

## R-008 — Which buckets hold inventory (FR-007)

**Decision**: The event domain classifies each status as holding inventory or not — PENDING and
PAID hold, CANCELLED and EXPIRED do not — and exposes that as a boolean per bucket. An
unrecognised status defaults to **not holding**.

**Rationale**: FR-007 requires the surface to distinguish buckets that bear on remaining quota
from those that do not, and that is domain knowledge rather than something the master list
records: `order_statuses` stores a name and an active flag, nothing about quota semantics.
The classification mirrors the quota contract — checkout decrements, and cancel/expire/deny/
failure restore.

The default matters for FR-010. A status added to the master list must still appear, with its
units counted, so the buckets keep summing to total units ordered; it simply is not claimed to
hold inventory until someone classifies it. Defaulting the other way would have an unknown
status silently assert that seats are reserved.

The seeded id order happens to group correctly — PENDING, PAID (holding) then CANCELLED,
EXPIRED (released) — so R-003's ordering and this grouping agree today. The boolean is what
makes that robust rather than coincidental.

**Alternatives considered**: Deriving the classification from whether a restore happened.
Rejected — that is per-order history, not a property of the status.

---

## R-009 — Bundle composition drift is pre-existing and stays

**Decision**: No change. Historical bundle lines continue to expand through the package's
*current* composition.

**Rationale**: The UNION arm joins `package_tickets` live, so editing a bundle retroactively
changes what past orders are counted as containing. This is today's behaviour and correcting it
would require storing composition per order line — new stored state, outside this feature's
scope and against its grain. The spec records it as an edge case because the breakdown makes it
more visible, not because this feature introduces it.

There is a partial mitigation already in place: `HasPendingOrdersForPackage` locks a package's
composition while an open PENDING order holds it.

---

## R-011 — How the event domain reaches the order-status master list

**Decision**: Add `OrderStatuses(ctx) ([]string, error)` to the `event.OrderChecker` port,
implemented by `order.Repository` over a new `ListOrderStatuses` query. Builtin return type,
under the same structural-satisfaction constraint as R-002.

**Rationale**: R-003 requires the event domain to zero-fill the bucket set from the master
list, but `order_statuses` is order-domain data and domains never import one another. The port
is the sanctioned channel and already exists for exactly this shape of need — it is how the
event domain gets its delete guards and sold counts today.

**The query MUST NOT filter on `is_active`.** A status is retired by clearing that flag, never
by deleting the row (migration 0009 is explicit about this), so a retired status can still own
historical orders. Filtering it out would drop those units silently: the buckets would stop
summing to total units ordered, and FR-011's invariant — the thing that makes the breakdown
auditable against an independent count — would fail with no error to show for it.

**Alternatives considered**:
- *Event domain queries `order_statuses` directly.* Crosses the boundary at the SQL layer.
  `architecture_test.go` catches package imports, not stray table reads, so this would be an
  isolation break with no guardrail to catch it later.
- *`LEFT JOIN` from `order_statuses` inside the counting query.* Zero-filling a batched read
  this way needs a cross join of requested ids × statuses; more SQL complexity than the
  in-domain zero-fill it would replace, for the same result.

---

## R-010 — `isKnownOrderStatus` stays hardcoded (out of scope)

**Observation, not a decision to act on**: `backend/internal/order/admin_handler.go` validates
the admin order-list status filter against a hardcoded `switch` over the four names, rather than
the master list. That is the same class of hardcoding FR-010 forbids for the breakdown.

It is deliberately **not** changed here. It governs a different surface (the orders listing
filter), the spec's Out of Scope section excludes that surface, and widening the change would
put an unrelated behaviour change in a bugfix. Worth a follow-up issue.
