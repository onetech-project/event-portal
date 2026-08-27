# Contract: Admin Sold Breakdown

**Feature**: 025-sold-status-breakdown | **Date**: 2026-08-27

Admin-only, session-authenticated. No guest-facing contract changes — guests read remaining
quota and never receive a sold count.

## Breaking change

Every endpoint below **removes** the `sold` field and **adds** `sold_by_status`. This is a
deliberate break, not an addition (research R-007): keeping `sold` alongside the breakdown
leaves the misleading figure one render away from returning, and its only consumer is this
repository's own admin frontend, updated in the same change.

## Affected endpoints

| Method | Path | Payload carrying the change |
|--------|------|-----------------------------|
| GET | `/admin/events/:id` | `ticket_types[]` inside `EventAdminDetail` |
| GET | `/admin/ticket-types?event_id=…` | each item |
| GET | `/admin/ticket-types/:id` | the item |
| GET | `/admin/packages?event_id=…` | each item |
| GET | `/admin/packages/:id` | the item |

`POST` and `PUT` bodies are unchanged. The breakdown is derived and read-only; a client that
sends it back has it ignored, exactly as `sold` was ignored before.

`GET /admin/packages/:id/availability` is unchanged — it answers a different question (why a
package is or is not offered) and carries no sold figure.

## `sold_by_status`

An array, one element per row in the `order_statuses` master list, ordered by
`order_statuses.id`.

```jsonc
"sold_by_status": [
  { "status": "PENDING",   "units": 3, "holds_inventory": true  },
  { "status": "PAID",      "units": 2, "holds_inventory": true  },
  { "status": "CANCELLED", "units": 0, "holds_inventory": false },
  { "status": "EXPIRED",   "units": 5, "holds_inventory": false }
]
```

| Field | Type | Contract |
|-------|------|----------|
| `status` | string | Status **name**, never an id. Matches `order_statuses.name` exactly. |
| `units` | integer | ≥ 0. Present and zero when the status has no units — never omitted (FR-009). |
| `holds_inventory` | boolean | Whether these units currently reserve quota. `true` for `PENDING` and `PAID`; `false` for everything else, including a status the server does not recognise (research R-008). |

### Guarantees

- **Complete**: exactly one element per status in the master list. A status added to
  `order_statuses` appears here with no code change (FR-010).
- **Exhaustive**: `sum(units)` equals total units ever ordered against that ticket type or
  package — no line counted twice, none dropped (FR-011). A client may assert this.
- **Ordered**: by `order_statuses.id`. The seeded ids are a fixed schema contract (migration
  0013), so the order is stable across responses.
- **Bundle-inclusive**: for a ticket type, `units` includes tickets obtained through bundles,
  expanded by the bundle's current composition (FR-004).
- **Counts, not money**: no element carries a monetary value, and none may be rendered as one
  (FR-015). Registration units — free, zero-amount, ticket-issuing — are counted under `PAID`
  like any other settled unit.

### What a client must not do

- Must not sum `units` across `holds_inventory: false` buckets and subtract from `quota`.
  Those seats were already returned to the pool; `quota` reflects them.
- Must not hardcode the status list. Render what the array contains.
- Must not label any bucket "Sold" unqualified unless it is the settled bucket (FR-008).

## Unchanged neighbours worth stating

| Field | Meaning | Why it matters here |
|-------|---------|--------------------|
| `quota` | **Remaining** quota, not an allocation | Must stay labelled "Sisa Kuota / Remaining Quota". `quota + PENDING units + PAID units` is the constant, not `quota + sum(units)`. |
| `is_visible` | `false` = obtained by registering, not buying | Carries the registration-only row marker (FR-017). Already present and already rendered. |
| `available_units` (packages) | Whole sets the constituents can still cover | Independent of the breakdown; still the floor across constituent remaining quota. |

## Cache behaviour

Both listings are cached under `cache.Event(eventID)` — `TicketTypesAdminKey` and
`PackagesAdminKey`. The contract adds one obligation to the write side: **every** order status
transition must invalidate that scope, settlement included. Before this feature the settle path
invalidated only `cache.Orders()`, which was correct for an unfiltered count and is wrong for
this one (research R-004).

Responses are identical with the cache disabled; only staleness differs.
