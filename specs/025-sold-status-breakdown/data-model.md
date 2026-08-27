# Phase 1 Data Model: Sold Count Status Breakdown

**Feature**: 025-sold-status-breakdown | **Date**: 2026-08-27

## Schema impact: none

No migration. No new table, column, index or constraint. `SCHEMA.md` is unchanged, and this
feature must not touch it — the AGENTS.md rule pairing schema edits with migrations does not
apply because there is no schema edit.

Everything below is a **read model**: derived at query time, never stored, per the
constitution's quota-semantics rule.

## Existing tables read

| Table | Role in this feature | Columns used |
|-------|---------------------|--------------|
| `order_items` | The unit-bearing lines being counted | `order_id`, `ticket_type_id`, `package_id`, `quantity` |
| `orders` | Supplies the status each line inherits | `id`, `status_id`, `event_id` |
| `order_statuses` | The master list the bucket set comes from | `id`, `name` |
| `package_tickets` | Expands a bundle line into constituent ticket types | `package_id`, `ticket_type_id`, `quantity` |
| `ticket_types` | The row the breakdown attaches to | `id`, `quota`, `is_visible` |
| `packages` | The row the package breakdown attaches to | `id` |

`orders.event_id` is newly *read* by the payment domain to resolve a cache scope (research
R-004); the column already exists.

## Derived entities

### SoldBucket

One status's share of the units ordered against a ticket type or package.

| Field | Type | Notes |
|-------|------|-------|
| `status` | string | The status **name** from `order_statuses`, e.g. `PENDING`. Never an id — the name is what every interface already exchanges. |
| `units` | integer | Units attributed to this status. Zero-filled when the grouped query returns no row (FR-009). Never negative. |
| `holds_inventory` | boolean | Whether units in this bucket currently reserve quota. `true` for `PENDING` and `PAID`; `false` otherwise, including any unrecognised status (research R-008). |

### SoldBreakdown

The ordered set of buckets attached to one ticket type or package.

- Exactly one bucket per row in `order_statuses` — no status omitted, none invented.
- Ordered by `order_statuses.id`, whose seeded values (1 PENDING, 2 PAID, 3 CANCELLED,
  4 EXPIRED) are a fixed part of the schema contract from migration 0013.
- **Invariant (FR-011)**: the sum of `units` across all buckets equals the total units ever
  ordered against that ticket type or package — every line counted once, none dropped. This is
  what makes the breakdown auditable against an independent count of `order_items`.

## Modified transport shapes

### `event.TicketTypeAdminView`

| Change | Field | Type |
|--------|-------|------|
| **removed** | `Sold` / `sold` | `int` — the merged figure (research R-007) |
| **added** | `SoldByStatus` / `sold_by_status` | `[]SoldBucket` |
| unchanged | `Quota` / `quota` | `int32` — still the **remaining** counter, still labelled as such |
| unchanged | `IsVisible` / `is_visible` | `bool` — already present; carries the registration-only marker (research R-005) |

### `event.PackageAdminDTO`

| Change | Field | Type |
|--------|-------|------|
| **removed** | `Sold` / `sold` | `int32` |
| **added** | `SoldByStatus` / `sold_by_status` | `[]SoldBucket` |
| unchanged | `AvailableUnits` / `available_units` | `int32` — derived floor across constituents |

A package holds no inventory of its own, so its buckets describe units of the bundle ordered,
not seats reserved. `holds_inventory` still applies: a pending bundle reserves quota in its
constituent ticket types.

## Cross-domain port

`event.OrderChecker` — consumer-declared in `internal/event`, satisfied structurally by
`order.Repository`. **Builtin types only**; naming a shared struct would force `internal/order`
to import `internal/event` and fail `cmd/api/architecture_test.go` (research R-002).

| Method | Before | After |
|--------|--------|-------|
| `SoldCountByTicketType` | `(map[uuid.UUID]int, error)` | `(map[uuid.UUID]map[string]int, error)` |
| `SoldCountByPackage` | `(map[uuid.UUID]int, error)` | `(map[uuid.UUID]map[string]int, error)` |
| `OrderStatuses` | _(new method)_ | `([]string, error)` — status names in master-list id order |

Outer key: ticket type or package id. Inner key: status name. Value: units.

The inner map contains only statuses the query actually returned. Zero-filling and ordering
happen in the event domain, which is where the master list is turned into a `SoldBreakdown`.
`OrderStatuses` is what lets the event domain zero-fill without reaching into order-domain
tables directly (research R-011). The four delete-guard methods are unchanged.

## State transitions that move units between buckets

A unit never changes ticket type; it changes bucket when its **order** changes status.

```text
                    checkout / registration
                             │
                             ▼
                        [ PENDING ]  ── holds inventory
                         │       │
              settle ────┘       └──── expire / cancel / deny / fail
                 │                              │
                 ▼                              ▼
             [ PAID ]                  [ EXPIRED | CANCELLED ]
          holds inventory                 releases inventory
                                          (quota restored)
```

- **Into PENDING**: quota decremented; `cache.Event(eventID)` already invalidated by
  `order/service.go` and `registration_service.go`.
- **PENDING → PAID**: quota unchanged, units move pending → settled. **This transition currently
  does not invalidate `cache.Event(eventID)`** — the gap this feature closes (research R-004).
- **PENDING → EXPIRED/CANCELLED**: quota restored; `cache.Event(eventID)` already invalidated,
  because a restore is what triggers the existing conditional.

**Quota reconciliation (SC-004)**: for a ticket type whose allocation was not edited,
`remaining quota + PENDING units + PAID units` is constant. Expired and cancelled units are
excluded — their seats went back to the pool, which is exactly why `holds_inventory` exists as
a field rather than an assumption the reader is expected to make.

## Validation rules

| Rule | Source | Enforced where |
|------|--------|----------------|
| Every status in the master list yields a bucket | FR-010 | Event domain, zero-filling from the master list |
| A zero bucket is rendered, not omitted | FR-009 | Event domain (zero-fill) + frontend render |
| Buckets sum to total units ordered | FR-011 | Query shape — `GROUP BY` with no `WHERE` on status |
| Bundle units attribute to constituents | FR-004 | The UNION arm through `package_tickets` |
| No figure labelled as money | FR-015 | DTO carries no monetary type; frontend renders counts |
| `quota` still labelled remaining | Constitution | Existing label "Sisa Kuota / Remaining Quota" retained |
| Registration-only types marked at row level | FR-017 | Existing `is_visible` marker |
