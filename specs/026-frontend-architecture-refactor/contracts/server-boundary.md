# Contract: The Server Boundary

**Feature**: [spec.md](../spec.md) — FR-001 to FR-005q, FR-014 to FR-022
**Research**: [R1, R3, R4, R5, R13](../research.md)

Three server-side categories replace the browser's direct access to the ticketing API.
Every one of them is a reachable endpoint, and each must authorize itself.

---

## 1. Server API wrapper — `lib/server/api.ts`

**The only place in the codebase that addresses the ticketing API.** Enforced by lint rule
3 of the [directory contract](./directory-contract.md).

### Responsibilities

| Obligation | Requirement |
|---|---|
| Preserve the envelope | Return the numeric `code`, `message` and unwrapped `data` unchanged (FR-003) |
| Never cache live inventory | Event, ticket-type, package and quota reads bypass any reusable render cache (FR-004) |
| Attach admin credentials | `Authorization: Bearer <token>`, read from the session cookie |
| Forward the client address | **Required** (FR-005c) — see below |
| Propagate trace context | W3C trace context on every call (FR-005n) |
| Log the call | Route, outcome, envelope code, duration (FR-005m) — never personal data (FR-005p) |

### The forwarded address is not optional

Once this wrapper is the only caller, **every guest arrives at the API from one address**.
Five rate-limited routes and the payment stream's 10-concurrent-per-address cap all key on
`c.RealIP()`, which falls back to the first `X-Forwarded-For` value. Without forwarding,
the observable failure is a guest refused checkout because ten *other* guests are
mid-payment — under load, in production only.

Paired obligation (FR-005d): the API must stop honouring that header from arbitrary
callers, or the same change that makes the limits necessary makes them spoofable.

### Error codes

Preserve the existing registry and **add the two missing entries** — `400004` (unknown
icon) and `409006` (duplicate payment session). Both are reachable from frontend flows and
absent from today's client. Source of truth: `pkg/apperr/apperr.go` — the constants and
`Numeric`.

**Amended 2026-09-17.** The registry is now enforced rather than preserved: every declared
code has a registered number, six numbers were added or moved, and the validation field map's
shape is fixed. See [refusals.md](refusals.md) §1.

### Three responses that do not carry the envelope

SSE frames, binary blobs, and `HEAD`. Each needs its own path through the wrapper or
around it.

---

## 2. Server actions — `services/<operation>/`

**23 of 44 hooks become server actions.** Every write, without exception (FR-014).

### Contract

```
typed values → schema validation (the same Zod schema the form's resolver uses)
             → authorize (independently — FR-006e)
             → call the server API wrapper
             → revalidate affected paths / query keys
output       → { status, fieldErrors?, message?, code?, data?, invalidates? }
```

On a refusal, `message` is carried **beside** `fieldErrors`, never instead of them
(FR-016b, amended 2026-09-17). What a form does with the pair is [refusals.md](refusals.md) §3.

### Rules

- **A named operation over specific data, never a channel to the API** (FR-014a). An action
  MUST NOT take an API path from its caller, and a **read MUST NOT pass through an action
  at all**. The contract above is what an action is for; a pass-through satisfies none of
  it — nothing to validate, nothing to invalidate, and authorisation reduced to "a session
  exists" — while looking, from the outside, exactly like the migration being finished.
- **Called as a typed function from React Hook Form's submit handler** (FR-015) — not bound
  through the framework's form-action state. The library owns values, validation display and
  submitting state; the action receives parsed values.
- **The action re-validates anyway** (FR-015a). It is reachable by direct POST, so its
  argument is input, not something the client already checked.
- **Field errors key to submitted field names** (FR-016) and are surfaced through the
  library's own error API, so a server-reported error renders exactly like a client one.
  Values survive a failure because the library never cleared them (FR-017).
- **A submission in flight blocks a second** (FR-018) — a double-click must not create two
  orders.
- **Business errors surface their own message** (FR-019), not a generic failure.
- **Authorize inside the action.** Being rendered onto an authenticated page authorizes
  nothing. The framework's own guidance is explicit: render-time gating is not a security
  boundary.

### What protects them from forgery

The framework compares each action request's `Origin` against its `Host`, rejecting
mismatches. Because FR-014 admits **no other write path**, this covers every mutation by
construction — a forged request fails before the action body runs.

Two configuration obligations follow:
- Where a proxy fronts the deployment, the permitted origins must name the externally
  visible host (FR-006f). Unconfigured it fails closed — **admin writes break in
  production while working locally**.
- The action-encryption key must be set explicitly and be stable across replicas and
  redeploys (FR-005g/FR-006g). This deployment is self-hosted and built standalone, so the
  default per-build key would differ between deploys.

---

## 3. Read-only route handlers — `app/api/`

A **third category**. Neither a page nor an action can host a streaming response or a
binary one, and the original directory contract had nowhere to put either.

**Both are read-only, and that is a hard rule (FR-006d).** Route handlers receive **no**
framework origin check. A mutating one would be precisely the hole the action origin check
closes everywhere else.

### 3a. Payment status stream

Proxies `GET /api/v1/ticket/checkout/:order_number/status`.

| Property | Value |
|---|---|
| Transport | Server-Sent Events — **not polling**. There is no refetch interval anywhere in the frontend. |
| First frame | A snapshot, written immediately |
| Frames | Unnamed `data:` with `{order_id, status, expires_at?}` |
| Keep-alive | A **named** `keep-alive` event every 25s that deliberately does not reach `onmessage` — the proxy must preserve the distinction |
| Drift re-read | Every 15s, emitted only if the stored status diverged |
| Terminates | On `PAID`/`EXPIRED`/`CANCELLED`, client disconnect, or write error |
| Over cap | A JSON `429`/`429001` **before** any SSE framing — the proxy must pass this through as a normal response, not as a stream |

Must not hold a server render open (FR-005g), and must preserve the per-address cap's
ability to tell guests apart — which depends on §1's address forwarding.

**Consumer**: `lib/checkout-status.ts` writes frames into the order query key. Research R2
flagged this file as the one a migration is most likely to miss, because it imports the
query module by a relative specifier rather than the alias.

### 3b. Payment QR image

Proxies `GET /api/v1/ticket/order/:order_number/qris.png`.

- `image/png`, `Cache-Control: private, max-age=60`
- Rendered on demand from the stored payload — **nothing is stored**, consistent with the
  Constitution's no-object-storage rule
- The browser must load it without knowing the API's address (FR-005h)

### 3c. Hydrated-read handlers (added 2026-08-26)

The refetch path for every hydrated read (FR-005r-i). Same category, same hard rule: **read
only**.

| Property | Value |
|---|---|
| Method | `GET` only |
| Destination | Fixed in the module. Never a path, address or credential from the caller (FR-003a) |
| Upstream | The server wrapper (§1) — still the only caller of the ticketing API |
| Response shape | Identical to what the server dehydrated under that key, or a refetch and a hydration disagree |
| Public reads | No session evaluated (FR-010a) |
| Admin reads | Session cookie checked **before** proxying; **401** without it. Hydration must not become a way to read admin data without a session |

**The nine handlers this work adds:**

| Handler | Key it serves | Auth |
|---|---|---|
| `GET /api/events` | Event listing | none |
| `GET /api/events/[slug]/ticket-types` | Ticket types + quota | none |
| `GET /api/events/[slug]/packages` | Packages | none |
| `GET /api/ticket/genders` | Gender master list (FR-005a-i) | none |
| `GET /api/admin/events` | Admin event list | session |
| `GET /api/admin/orders` | Admin order list | session |
| `GET /api/admin/attendees` | Admin attendee list | session |
| `GET /api/admin/fees` | Admin fee list | session |
| `GET /api/admin/social-media` | Admin social platform list | session |

**Admin handlers accept the list parameters** — page, size, sort, filters — and those same
parameters are part of the query key (`lib/admin/list-params.ts`, research R15). A key that
omits them serves page 1's rows for page 2, which reads as a working list.

**Existing handlers already serving this role**: `/api/order/[orderNumber]` (order detail
and status). The stream (§3a) and the QR image (§3b) stay outside it — neither is a
hydrated query, and the stream is deliberately the *only* source of settlement (FR-005u).

### 3d. Admin inventory handlers (added 2026-08-27)

Two more, bringing the total this work adds to **eleven**. They serve the hydrated half of
the admin event-detail screen (FR-005r-ii). Same category and same hard rules as §3c.

| Handler | Key it serves | Upstream | Auth |
|---|---|---|---|
| `GET /api/admin/events/[id]/ticket-types` | That event's ticket types — quota and sold buckets | `GET /admin/ticket-types?event_id=` | session |
| `GET /api/admin/events/[id]/packages` | That event's packages — availability and sold buckets | `GET /admin/packages?event_id=` | session |

**Two handlers, not one composite.** A composite would fan out to both upstreams behind a
single key, so a change to either invalidates both and the packages section refetches
because a ticket type moved. The two upstreams are already independent and already
event-filtered (research R20).

**The event id comes from the route segment, not from a query parameter supplied by the
caller.** It is then passed to the upstream as `event_id`. This is the one caller-derived
value these handlers carry, and it is the same one the page's own address already carries —
it selects a row, it does not select a destination (FR-003a).

**Both upstreams require `event_id`** and answer 400 `CodeValidation` without it
(`admin_handler.go:114-118`), so a handler that fails to pass it fails loudly rather than
returning every event's inventory.

**No new accounting rule.** `GetEventDetail` does not read ticket types itself — it
delegates to the same `ListTicketTypes` these handlers reach (`admin_service.go:77`). The
embedded `event.ticket_types` array and this endpoint are one value from one code path, so
switching the sections to the query removes a source rather than adding one.

**Freshness is genuine, not nominal.** Both admin cache keys are scoped `cache.Event(eventID)`
and invalidated on commit by booking, free registration, settlement, expiry and cancellation
(research R21). A focus refetch inside the 30-second window observes real movement.

---

## 4. Observability seam

The seam only — collection, shipping, dashboards, retention and alerting belong to a
separate specification.

| Requirement | Contract |
|---|---|
| FR-005l | Structured, machine-parseable records to standard output. The container runtime collects them; the application does not know where they go. |
| FR-005n | W3C trace context propagated on every API call |
| FR-005o | Trace and span identifiers under the **same field names the API already uses**, so the two services' records join on one key |
| FR-005p | **No personal data.** No buyer or holder names, emails, phone numbers, payment credentials or session tokens |
| FR-005q | A startup registration point that requires no collector — the application starts and serves normally with none configured |

**Why this is nearly free.** The API already registers its trace propagator
*unconditionally*, with a source comment noting it is honoured and forwarded even when the
service is not exporting. Its sampler is parent-based: once an upstream service samples a
request, every downstream span is kept. The backend was written expecting an upstream
service to become the trace root.

**No transport worker threads.** They bundle badly under this framework. Write to standard
output and let the runtime ship it.
