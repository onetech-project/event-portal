# Feature Specification: Sold Count Status Breakdown

**Feature Branch**: `025-sold-status-breakdown`

**Created**: 2026-08-27

**Status**: Draft

**Input**: User description: "admin ticket-type and package listings currently show a single \"Sold\" figure derived with no order-status filter, counting PENDING, PAID, CANCELLED and EXPIRED alike. Replace it with a per-status breakdown so operators can tell settled sales from holds and dead orders."

## Context

The admin event page shows, for each ticket type, its remaining quota and a single
`N sold` figure; each package row shows `Available: N bundle(s) · N sold`. The
ticket-type editor repeats the same number as `N sold so far`.

That figure is *derived* — as the constitution's quota-semantics rule requires — but it
is derived from an **unfiltered** sum over order lines. Every line counts, whatever
state the order it belongs to is in. A guest who opened a booking and walked away, an
order that expired unpaid, an order an operator cancelled, and a genuinely settled
purchase all raise the same counter by the same amount.

So the number only ever goes up. It overstates settled sales, and it does so silently —
nothing on the page tells an operator the total includes holds and dead orders. This is
already recorded in the codebase as known: two separate comments in the payment domain
warn that the ticket-type editor's sold count "counts released orders and therefore
overstates what has actually been sold," and steer callers to remaining-quota reads
instead.

The cost is operational, and it compounds with the quota contract. Because `quota` is the
**remaining** counter, an expired order has already handed its seats back — yet those
seats still show as "sold". An operator sizing a venue, deciding whether to release more
inventory, or reconciling what actually settled has no way to separate money that arrived
from money that never will, and the one number they are given points the wrong way.

This feature replaces the single merged figure with a breakdown by order status, on every
admin surface that shows it. Nothing about how quota is deducted, restored, or stored
changes; this is a reporting-truth fix.

## Clarifications

### Session 2026-08-27

- Q: Should orders that ended without payment be reported as one bucket, or split into
  separately expired and operator-cancelled buckets? → A: Four buckets, one per order status —
  Settled / Pending / Expired / Cancelled, none merged into another.
- Q: Should units from registration-only ticket types be counted in the settled bucket
  alongside paid sales, or reported separately so that "settled" means money actually moved?
  → A: Counted in the settled bucket, with the ticket type row marked registration-only. A
  type is wholly purchasable or wholly registration-only, so a separate bucket would be empty
  on every other row.

### Session 2026-08-27 (post-implementation)

- Q: When the English label for the awaiting-payment bucket becomes "Pending", what should
  the Indonesian half of the pair say? → A: "Menunggu / Pending". "Ditahan" reads as
  *held/detained*, which says something different from the English half and implies the
  system did something to the order rather than simply waiting on payment. The bucket is
  now called **pending** throughout, matching the `PENDING` status name the API carries.
  The group heading "Memakai kuota / Holds quota" is unchanged: its "holds" describes quota
  reservation, which the settled bucket does too, not an order's status.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An operator separates settled sales from holds and dead orders (Priority: P1)

An operator opens an event's admin page to answer a plain question: how many of these
tickets have actually been paid for? Today the ticket-type row gives one number that
silently blends four different realities. After this change the row reports each
separately, so the operator can read settled sales directly, see how many seats are
currently pending against unpaid bookings in flight, and see how many units died by expiry and how
many an operator cancelled — without any of the three inflating the first.

**Why this priority**: This is the defect. The ticket-type listing is the surface
operators use most, and it is the one whose number is most consequential — it drives
decisions about releasing inventory and about whether an event is performing. Delivering
this story alone makes the admin console honest and is independently shippable.

**Independent Test**: Create a ticket type, then drive four orders against it through the
real purchase flow — one settled, one left pending, one expired, one cancelled — and
confirm the row reports each in its own bucket rather than a single total of four.

**Acceptance Scenarios**:

1. **Given** a ticket type with no orders against it, **When** an operator views the
   event's ticket-type listing, **Then** every bucket reads zero and no bucket is hidden
   or omitted.
2. **Given** a ticket type with one settled order for 2 tickets and one pending order for
   3 tickets, **When** an operator views the listing, **Then** the settled figure reads 2
   and the pending figure reads 3, and no figure reads 5.
3. **Given** a pending order for 3 tickets against a ticket type, **When** that order's
   payment window elapses and the order expires, **Then** the pending figure drops by 3 and
   the expired figure rises by 3, with the settled figure unchanged.
4. **Given** a settled order for 2 tickets, **When** an operator views the listing,
   **Then** the settled figure equals the number of tickets actually issued for that
   ticket type.
5. **Given** an order containing a bundle that includes 2 tickets of a given type,
   **When** that order settles, **Then** that ticket type's settled figure includes those
   2 tickets.
6. **Given** an order for 2 tickets that an operator cancelled and a separate order for 3
   tickets that expired unpaid, **When** an operator views the listing, **Then** the
   cancelled figure reads 2 and the expired figure reads 3, each in its own bucket and
   neither merged with the other.
7. **Given** a registration-only ticket type with 4 units registered, **When** an operator
   views the listing, **Then** the settled figure reads 4 and the row is marked
   registration-only.

---

### User Story 2 - The same truth on package rows (Priority: P2)

An operator scanning an event's packages sees, per bundle, how many units settled versus
how many are merely pending or dead. The package figure is derived by the same unfiltered
sum today and misleads in exactly the same way.

**Why this priority**: Same defect, smaller surface. It is separated from P1 because
packages are a distinct listing with its own count and can be corrected independently —
but leaving it merged while ticket types are broken down would put two contradictory
accounting rules on the same page.

**Independent Test**: Drive orders for a bundle through the real purchase flow in each of
the four states and confirm the package row reports them separately.

**Acceptance Scenarios**:

1. **Given** a package with one settled order for 1 unit and one expired order for 1
   unit, **When** an operator views the package listing, **Then** the settled figure reads
   1 and the expired figure reads 1, and no figure reads 2.
2. **Given** a package row, **When** an operator reads it, **Then** the bucket labels and
   their meanings match those used on the ticket-type listing.

---

### User Story 3 - An operator can tell which figures still hold inventory (Priority: P3)

The breakdown sits next to remaining quota, and the two interact in a way that is not
self-evident: pending bookings have already taken seats out of remaining quota, settled
orders have taken theirs permanently, and expired or cancelled orders have handed theirs
back and now consume nothing. An operator reading four numbers beside a remaining-quota
figure needs to know which of them still bear on availability, or the breakdown trades
one misleading number for four confusing ones.

**Why this priority**: This is presentation on top of P1 and P2 rather than a correctness
fix, but without it the breakdown invites a new wrong inference — that the buckets should
sum against quota.

**Independent Test**: Show the surface to an operator who has not seen it before and
confirm they can correctly state which figures still reserve inventory, without consulting
documentation.

**Acceptance Scenarios**:

1. **Given** the breakdown displayed beside a remaining-quota figure, **When** an operator
   reads it, **Then** the surface distinguishes the buckets that currently hold inventory
   from those that do not.
2. **Given** a ticket type where seats were released by expiry, **When** an operator
   compares remaining quota before and after, **Then** the released seats appear in the
   expired bucket and are also back in remaining quota, and the surface does not present
   this as double counting.

---

### Edge Cases

- **A status is added to the order-status master list.** The set of statuses is data, not
  a fixed constant. A newly added status must not silently vanish from the breakdown or be
  folded into an unrelated bucket, leaving totals that no longer account for every line.
- **A package's composition changes after an order was placed.** Historical bundle lines
  expand by the package's *current* composition, so a ticket type's figures can move
  because a bundle was edited, not because anything was bought. This is pre-existing
  behaviour of the derived count and is not introduced here, but the breakdown makes it
  more visible.
- **A ticket type reachable only by registration** (not purchasable, obtained by
  registering). Such orders settle at zero amount and issue real tickets, so their units count
  as settled; the row's registration-only marker is what stops a non-zero settled figure being
  read as revenue.
- **An order line whose package or ticket type was subsequently deleted.** Delete guards
  exist, but the breakdown must not fail to render for a line it cannot resolve.
- **A ticket type whose only orders are all dead.** Settled and pending both read zero while
  the expired and cancelled buckets are non-zero — the row must not read as though nothing
  ever happened.
- **Listings with many ticket types or packages on one page.** The breakdown is derived per
  row; a page must not become slower in proportion to the number of rows on it.
- **An order transitions status while an operator is reading the page.** The figures are a
  point-in-time read; a stale cached figure must not survive a status transition.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST report a ticket type's sold count broken down by the status
  of the order each counted line belongs to, and MUST NOT present a single undifferentiated
  total on any admin surface.
- **FR-002**: The breakdown MUST report exactly one bucket per order status, with no status
  folded into another: units on settled orders, units on orders still awaiting payment, units
  on orders that expired unpaid, and units on orders an operator cancelled.
- **FR-003**: Every figure in the breakdown MUST be derived from order lines at read time
  and MUST NOT be stored, per the constitution's quota-semantics rule.
- **FR-004**: The breakdown MUST account for tickets obtained through bundles. A bundle line
  names no ticket type directly, so its units MUST be expanded by the bundle's composition
  and attributed to the constituent ticket types, within the correct status bucket.
- **FR-005**: The package listing MUST report the same breakdown for bundle units, using the
  same bucket definitions and labels as the ticket-type listing.
- **FR-006**: The ticket-type editing surface MUST show the same breakdown it shows today as
  a single figure, so that no admin surface contradicts another.
- **FR-007**: The surface MUST make clear which buckets currently hold inventory against
  remaining quota and which do not.
- **FR-008**: The unqualified word "Sold" MUST NOT be used for any figure that includes
  orders which have not settled.
- **FR-009**: A bucket with a value of zero MUST be displayed as zero rather than omitted, so
  that a missing bucket is never ambiguous with an empty one.
- **FR-010**: The statuses the breakdown reports over MUST be sourced from the order-status
  master list rather than a hardcoded set, so that adding a status does not silently drop
  lines from the accounting.
- **FR-011**: For any ticket type, the sum of all buckets MUST equal the total units ever
  ordered for that type — no line may be counted twice, and no line may be dropped.
- **FR-012**: Bucket labels MUST follow the existing admin convention of pairing the
  Indonesian and English label on the same control.
- **FR-013**: Producing the breakdown for a page of ticket types or packages MUST NOT issue
  work proportional to the number of rows on the page.
- **FR-014**: Any cached representation of these figures MUST be invalidated when an order
  changes status — including expiry, cancellation, denial and payment failure — so that a
  transition is reflected on the next read.
- **FR-015**: The breakdown is a count of units, not a statement of revenue. No figure in it
  may be labelled or presented as an amount of money.
- **FR-016**: Units from ticket types obtained by registration rather than purchase MUST be
  counted in the settled bucket on the same footing as purchased units. The settled bucket
  counts tickets issued and inventory permanently consumed — not money received.
- **FR-017**: A ticket type obtained by registration MUST be marked as such at the row level,
  so that an operator reading a non-zero settled figure can tell whether money was involved.
  This marker MUST NOT be expressed as an additional bucket: a ticket type is wholly
  purchasable or wholly registration-only and can never carry both kinds of unit, so a bucket
  would read as either zero or the entire row on every ticket type.

### Key Entities

- **Order Status**: The state of an order, drawn from a master list that is data rather than a
  fixed constant. Currently seeded as awaiting payment, settled, cancelled, and expired — each
  of which gets its own bucket.
- **Order Line**: A unit-bearing line on an order, naming either a ticket type directly or a
  bundle. Carries the quantity that the breakdown counts, and inherits its bucket from its
  parent order's status.
- **Ticket Type**: The sellable unit an operator manages, carrying a remaining-quota counter
  and, as of this feature, a status breakdown of units ordered against it. Is either
  purchasable or registration-only, never both — a distinction the row must surface.
- **Package**: A bundle of ticket types sold as one unit, holding no inventory of its own and
  carrying its own status breakdown of units ordered.
- **Sold Breakdown**: The derived, never-stored set of per-status unit counts attached to a
  ticket type or package for display.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For any ticket type, the settled figure equals the number of tickets actually
  issued for that ticket type — exactly, with no drift.
- **SC-002**: An operator can state how many of a ticket type's units are paid for without
  opening the orders list or running a query.
- **SC-003**: Expiring or cancelling an order changes no figure other than moving that
  order's units out of the pending bucket and into the corresponding ended bucket; the settled
  figure is unaffected.
- **SC-004**: Across any sequence of bookings, expiries and settlements, remaining quota plus
  pending units plus settled units stays constant for a ticket type whose allocation was not
  edited.
- **SC-005**: 100% of admin surfaces that previously displayed the merged figure display the
  breakdown instead; none continues to display the merged figure.
- **SC-006**: For every ticket type, the buckets sum to the total units ever ordered against
  it, verified against an independent count of order lines.
- **SC-007**: Rendering a full page of ticket types or packages with the breakdown is no
  slower for an operator than the same page is today.
- **SC-008**: An operator can tell from the row alone whether a non-zero settled figure
  represents purchases or registrations, without opening the ticket type.

## Out of Scope

- **Guest-facing surfaces.** Guests see availability, which is driven by remaining quota, not
  by any sold count. Nothing a guest sees changes.
- **Revenue and financial reporting.** This feature corrects a count. Reporting amounts of
  money per status is a separate concern with its own rules about which orders represent money
  received.
- **Quota mechanics.** How quota is deducted at booking and restored on expiry, cancellation,
  denial and failure is unchanged.
- **The orders listing and its filters.** Operators can already filter orders by status there;
  this feature does not alter that surface.
- **Historical backfill.** The figures are derived at read time and nothing is stored, so there
  is no historical data to migrate or correct.
- **Changing the set of order statuses.** The master list is read as it stands.

## Assumptions

- The four seeded statuses — awaiting payment, settled, cancelled, expired — are the complete
  current set, and any addition is handled by FR-010 rather than by this specification naming it.
- Sold counts remain derived rather than stored, as the constitution requires; this feature
  scopes the derivation by order status and introduces no new stored column.
- The breakdown is an admin-only concern; no guest-facing contract changes.
- The existing admin convention of dual Indonesian/English labelling applies to the new labels.
- The ticket-type editor's remaining-quota input keeps its current absolute-set behaviour; only
  the contextual figure shown beside it changes.
- Bundle lines continue to expand by the bundle's current composition, as they do today. This
  specification does not change that rule, though it makes its effects more visible.
- A ticket type is wholly purchasable or wholly registration-only. Containment guarantees a
  registration-only type can never be bought or bundled, which is what makes a row-level marker
  sufficient in place of a fifth bucket.

## Dependencies & Constraints

- **Constitution — quota semantics.** The rule requires that any sold count shown beside the
  remaining-quota field be derived and never stored, and phrases the derivation as a sum over
  order line quantities without naming a status filter. This feature keeps the derived-never-
  stored requirement intact while scoping that sum by order status. If the existing phrasing is
  read as prescribing an unfiltered sum, the constitution text must be updated in the same
  change, together with the other governance documents, as the repository's amendment rule
  requires.
- **Constitution — cache as a disposable read accelerator.** Any cached form of these figures is
  subject to the coherence rule, which already requires invalidation on quota restoration at
  expiry, cancellation, denial and failure. FR-014 restates that obligation for this surface.
- **Constitution — end-to-end acceptance coverage.** The ticket-type and package admin listings
  are covered flows. Scenarios must be added in the same change, and a regression scenario for
  the merged-count defect must be confirmed failing against the unfixed code before the fix
  lands.
- **Order status is master data.** The status set lives in a master table rather than a schema
  constraint, which is what makes FR-010 enforceable rather than aspirational.
- **Transaction discipline.** No cache or gateway call may be made inside an order-writing
  transaction, which constrains where the invalidation required by FR-014 can be performed.
