# Contract: Admin Document Download

**Feature**: 026-admin-document-download | **Date**: 2026-08-31

Admin-only, JWT-authenticated. **No guest-facing contract changes.** No existing endpoint
changes shape — this contract is purely additive, so no client breaks.

## The envelope exception

Every other endpoint in this API answers in the `{code, message, data}` envelope
([`pkg/httpx/envelope.go`](../../../backend/pkg/httpx/envelope.go)). **These two do not, on
success.** A successful download returns raw `application/pdf` bytes.

This is deliberate and it is the API's first such exception (research R-002). Base64-ing a
PDF into a JSON field would inflate it ~33% and force the client to decode before saving,
buying nothing: a successful file response has no outcome to report beyond the bytes.

**Errors keep the envelope**, without exception — the client branches on `code` for session
expiry (FR-014) and for failure reporting (FR-017), and
[`toApiError`](../../../frontend/lib/api-client.ts) already parses exactly that shape.

Anything asserting on these endpoints must therefore branch on the response's
`Content-Type`, not assume JSON.

## Endpoints

| Method | Path | Auth | Success body |
|---|---|---|---|
| `GET` | `/api/v1/admin/orders/:id/receipt` | Admin JWT | `application/pdf` |
| `GET` | `/api/v1/admin/orders/:id/tickets` | Admin JWT | `application/pdf` |

`:id` is the order's UUID — the same identifier the sibling
`POST /api/v1/admin/orders/:id/resend-email` takes. Both mount on the JWT-protected
`adminAPI` group in [`cmd/api/main.go`](../../../backend/cmd/api/main.go).

`GET`, not `POST`: these are pure reads (FR-010, FR-011). A `POST` would misrepresent the
operation and foreclose future caching.

### Success response

```
HTTP/1.1 200 OK
Content-Type: application/pdf
Content-Disposition: attachment; filename="receipt-ORD-20260831-0007.pdf"
Content-Length: <bytes>

%PDF-1.3...
```

- **`Content-Disposition: attachment`** is required by FR-009: the operator must end up
  with a file to forward or print, not a document rendered in the tab.
- **Filename** is `receipt-<order_number>.pdf` / `tickets-<order_number>.pdf` — byte-for-byte
  the strings the email attachments already carry (FR-008), so a file saved from the console
  and one saved from the email are recognizably the same artifact and sort together.
  Order numbers are filesystem-safe by construction, so no buyer or event name can produce
  an unsaveable filename.

### Error responses

Standard envelope. `data` is `null` throughout.

| Condition | Status | `error_code` | Numeric | Applies to |
|---|---|---|---|---|
| No/invalid/expired session | 401 | `UNAUTHORIZED` | `401001` | both |
| Order does not exist | 404 | `ORDER_NOT_FOUND` | `404001` | both |
| Order not settled | 400 | `ORDER_NOT_PAID` | `400011`* | both |
| Order is a free registration | 400 | **`REGISTRATION_HAS_NO_RECEIPT`** | `400007` | receipt only |
| Settled order holds no tickets | 404 | `TICKET_NOT_FOUND` | `404001` | tickets only |
| Render failed | 500 | `INTERNAL_ERROR` | `500000` | both |

\* `ORDER_NOT_PAID` reuses the existing code and its existing numeric mapping — the same
one the resend endpoint returns for the same condition. **Corrected 2026-09-17 (spec 026
FR-019a):** this table said `400001`, but the code was never registered and rendered
`400000`; it is registered at `400011` now.

```json
{
  "code": 400007,
  "message": "This order is a free registration and has no payment receipt.",
  "data": null
}
```

**One new code**, `REGISTRATION_HAS_NO_RECEIPT` → `400007`, registered in *both* the
constant block and the `Numeric` switch of
[`pkg/apperr/apperr.go`](../../../backend/pkg/apperr/apperr.go). Registering only the
constant renders it `400000` and loses the sub-code — the file names `CodeSlugNotUnique` as
the standing example of that mistake, and the contract test asserts the numeric value
precisely to catch it.

## Gate order

Both endpoints evaluate in this order, and the order is part of the contract: a caller must
not be able to distinguish "exists but unsettled" from "does not exist" by probing.

1. Session invalid → 401 (no document bytes returned, ever — FR-013)
2. Order not found → 404
3. Not settled → 400 `ORDER_NOT_PAID`
4. *Receipt only:* registration → 400 `REGISTRATION_HAS_NO_RECEIPT`
5. *Tickets only:* no tickets → 404 `TICKET_NOT_FOUND`
6. Render → 200, or 500 with **no partial body** (FR-017)

Gates 1–3 are shared (`settledOrder`); 4 and 5 are not, and the asymmetry at 5 is
load-bearing. **The receipt endpoint never reads the order's tickets.** A settled order
whose tickets failed to issue still has a payment, and that anomaly is exactly when an
operator needs the proof of it — refusing the receipt there would withhold the document for
the one order whose money is hardest to account for.

## Guarantees

- **Read-only.** Neither endpoint sends mail, writes `email_sent`, changes order or ticket
  status, touches quota, or alters payment state (FR-010, FR-011, SC-005).
- **Repeatable.** Unlimited calls; each returns the same rendered document for an unchanged
  order (FR-012). No throttle applies (research R-005).
- **Same renderer as the email.** Both documents come from the same `buildDocuments` step
  the send path uses, over the same order projection — no admin-only variant exists
  (FR-006, FR-007).
- **No cache participation.** Neither reads nor invalidates any Principle VII key, so
  behaviour is identical under `E2E_CACHE_ENABLED=false` (research R-006).
- **Credential never in the URL.** The token travels in the `Authorization` header; no
  query parameter authenticates these routes, so a copied address is not a working link
  (FR-016).

## Client contract

`adminFetchBlob(path)` in [`lib/api-client.ts`](../../../frontend/lib/api-client.ts):
attaches the same bearer header as `adminFetch`, returns a `Blob` on 200, and on failure
parses the error envelope through the existing `toApiError` and clears the token on 401 —
reused, not reimplemented, so the two cannot drift.

The saved filename is read from `Content-Disposition`; the client falls back to a name
derived from the order number if the header is absent, so a proxy stripping it degrades to
a correct filename rather than to `download.pdf`.
