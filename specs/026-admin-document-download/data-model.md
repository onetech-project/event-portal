# Data Model: Admin Receipt & E-Ticket Download

**Feature**: 026-admin-document-download | **Date**: 2026-08-31

## Database changes

**None.** No table, column, index, constraint, or migration. `SCHEMA.md` is unchanged,
which is why no schema edit accompanies this feature's commits — the AGENTS.md rule
("`SCHEMA.md` changes in the same commit as any migration") is satisfied vacuously because
there is no migration.

Every byte this feature serves is rendered on demand from data that already exists. No
document is stored, so no stored copy can drift from the order it describes.

## Entities read (all pre-existing, all read-only)

The feature reuses the notification domain's existing delivery projection without adding a
field to it.

### `OrderDelivery` — [`internal/notification/dto.go`](../../backend/internal/notification/dto.go)

Already assembled by `OrderForDelivery(ctx, orderID)` for the email path. Fields this
feature depends on:

| Field | Used for |
|---|---|
| `OrderNumber` | Both filenames (FR-008); the receipt's "Order No." |
| `Status` | The settled-order gate (FR-003) — same check `SendTicketEmail` performs |
| `IsRegistration` | The receipt refusal (FR-004). Read from `orders.is_registration`, **never inferred** — a zero total and an absent payment row are both things an abandoned purchase also shows |
| `Items`, `Fees`, `Subtotal`, `TotalAmount` | The receipt's itemized totals |
| `Payment` | The receipt's Transaction Details block |
| `Event`, `BuyerName`, `BuyerEmail`, `BuyerPhone`, `CreatedAt`, `UpdatedAt` | Document headers and contact block, masked by the existing rules |

### `TicketDetail` — [`internal/notification/pdf.go`](../../backend/internal/notification/pdf.go)

Already assembled by `TicketDetailsForOrder(ctx, orderID)`. One per ticket in the order;
supplies the ticket code, holder, ticket type and admission window that each e-ticket page
prints, and its count drives the "Ticket N of M" pagination.

## New in-process types

### `Document` (new, in `internal/notification/dto.go`)

The pair a render produces. It exists so the handler does not reassemble a filename the
service already knows — the filename is part of the document's identity (FR-008), not a
transport detail.

| Field | Type | Notes |
|---|---|---|
| `Filename` | `string` | `receipt-<order_number>.pdf` / `tickets-<order_number>.pdf` — the **same** strings the email attachments carry today, built in one place so the two routes cannot disagree |
| `ContentType` | `string` | Always `application/pdf` |
| `Content` | `[]byte` | The rendered document |

Not a wire DTO: it never appears in a JSON body. Principle III is about `sqlc` structs
reaching HTTP responses; this is a domain value type built from a domain projection, and
the response body is the raw `Content` with `Filename` in a header.

## Service surface

### Extracted: `buildDocuments(order, tickets, brand) (receipt *Document, tickets *Document, err error)`

The document-building step that [`SendTicketEmail`](../../backend/internal/notification/service.go#L174)
performs today, lifted out unchanged and called by both paths. This extraction **is** the
mechanism that delivers FR-006/FR-007 — two independent call sites would satisfy them the
day they were written and then quietly diverge.

It preserves the two rules already encoded at that call site:

- **Registration has no receipt** (spec 022 FR-036, constitution v5.0.0): the receipt is
  `nil` when `IsRegistration` is true.
- **Build before send**: every document is rendered before anything is dispatched, so a
  render failure sends nothing. The email path's behaviour here must not change.

### New: `ReceiptDocument(ctx, orderID)` and `TicketsDocument(ctx, orderID)`

Each loads the order (and, for tickets, the ticket details), applies the gates, and returns
one `Document`. Neither writes: no `MarkEmailSent`, no status change, no mail (FR-010,
FR-011).

**Gate order**, identical in both, and it matters — a caller must not be able to distinguish
"exists but unsettled" from "does not exist" by probing:

1. Order not found → `ORDER_NOT_FOUND` / 404 (FR-015)
2. Not settled → `ORDER_NOT_PAID` / 400 (FR-003) — the same existing code the resend path
   returns for the same condition, so operators and clients learn one rule
3. Receipt only: `IsRegistration` → **`REGISTRATION_HAS_NO_RECEIPT`** / 400 (FR-004) — the
   one new code this feature introduces
4. Tickets only: zero tickets → `TICKET_NOT_FOUND` / 404 (FR-018), rather than an empty
   document that looks valid until someone presents it at a gate
5. Render failure → 500, no body bytes (FR-017)

## Error code registration

One new code, and it must be added in **two** places in
[`pkg/apperr/apperr.go`](../../backend/pkg/apperr/apperr.go):

| Constant | String | Status | Numeric |
|---|---|---|---|
| `CodeRegistrationHasNoReceipt` | `REGISTRATION_HAS_NO_RECEIPT` | 400 | `400007` |

Adding the constant **without** registering it in the `Numeric` switch makes it render as
`400000`, silently losing the sub-code the contract promises. That file carries an explicit
warning about this, naming `CodeSlugNotUnique` as the standing example of the mistake. The
contract test asserts the numeric value, not merely the string, so the omission fails a
test rather than reaching a client.

`400007` is the next free sub-code in the 400 band. The band was already denser than this
document first assumed: `400001` validation, `400002` quota, `400003` terms-not-accepted,
`400004` unknown-icon, `400005` invalid-social-URL, `400006` unknown-social-platform. The
plan originally reserved `400004`, which would have collided with `CodeUnknownIcon` and
made two unrelated refusals indistinguishable to any client branching on the number.
Note `409007` is **retired, not reassigned** — the same discipline applies here: never
reuse a number a client may still be keyed on.

## State transitions

**None.** This feature introduces no state and changes none. Order status, ticket status,
`email_sent`, quota, and payment state are all untouched by every path added here — which
is precisely what SC-005 verifies.
