# The AI MUST enforce the Modular Monolith pattern strictly.

**3.1. Directory Structure Rule**

All business logic MUST strictly follow this domain-driven directory structure. Do not use MVC layer-first grouping.
Plaintext

```
backend/
├── cmd/
│   └── api/
│       └── main.go                 # App entry point, Router setup, DI setup
├── internal/
│   ├── admin/                      # Domain: JWT Auth, Admin Management
│   ├── event/                      # Domain: Events & Ticket Types
│   ├── order/                      # Domain: Checkout, Order Items, Attendees
│   ├── payment/                    # Domain: Gateway interfaces, Webhooks
│   ├── ticket/                     # Domain: QR Code, Validation, Ticket Gen
│   └── notification/               # Domain: SMTP Email, PDF Maroto Gen
├── pkg/                            # Shared utilities (DB connection, config, logger)
└── migrations/                     # golang-migrate up/down pairs (also the sqlc source)
```

**3.2. Cross-Domain Communication (Strict Rule)**

Rule: Domains MUST NOT import repositories from other domains.

Rule: Domains MUST NOT execute SQL JOINs across tables belonging to different domains for Write/Update operations.

Solution: Use Interfaces. For example, if the order domain needs to check event quota, it must do so by calling an interface injected into OrderService.


```
Go

// Example inside internal/order/service.go
type EventProvider interface {
    CheckAndDeductQuota(ctx context.Context, tx pgx.Tx, ticketTypeID uuid.UUID, qty int) error
}
```

**Worked example — the event's brand mark on a buyer's documents (spec 031).**
`notification` renders the ticket email and the e-ticket, and needs the event's
uploaded logo. The `uploads` row belongs to `points` and the object to the store,
so `notification` declares `EventLogos` and `cmd/api` satisfies it from
`pointsRepo` and `proofStore`. Two details are worth copying:

- **The port has TWO methods, not one.** `LogoRef` resolves the object key (one
  indexed read); `LogoBytes` fetches the content, and runs only on a cache miss.
  A single bytes-returning call would have pulled up to 5MB out of the store on
  every send.
- **No `objectstore` type crosses the boundary.** The key is an opaque string, so
  the domain gains no storage vocabulary it would then have to keep in step.

The adapter is a SIBLING of the existing `eventBrandAssetsAdapter`, not a
widening of it: that one serves the event domain's own port and discards the
content type, and making one interface answer two unrelated requirements is how
a boundary rots. Neither the frontend build nor the route layout changed to
deliver this.

**Worked example — every image a browser shows is a signed link (spec 032).** No
folder of the bucket is public. Four pieces carry that, and each sits where the rules
above already put it:

- **One signing point, `objectstore.BrandLinks`** (`pkg/objectstore/links.go`). It is the
  only code that produces a brand link. It composes the signer, the `brand_links` cache
  (§3.6a), the lifetime and the reuse window, and it refuses any key outside a brand
  folder, so a proof or story key that reaches it yields no link. The event domain
  receives it through `WithBrandAssets` and reaches it from
  `event.Service.BrandAssetURL`, which the detail page, the leaderboard and the brand
  reads all resolve through; the guest listing signs its page of banners with one batched
  `Links` call from the same service. `PublicURL` is gone from `objectstore.Proofs`, so
  the compiler, not a review, proves nothing builds an unsigned address.
- **`BrandAssets.CurrentMany`, a batch method on the existing port.** The listing needs
  every card's uploaded banner and `uploads` belongs to `points`, so the event domain's
  own `BrandAssets` port gains `CurrentMany(ctx, kind, eventIDs)`, satisfied by the same
  `eventBrandAssetsAdapter` over one indexed query. Widening is right here where spec
  031 declined it: this answers the port's own requirement for many events instead of
  one. It runs inside the listing's cached loader, so the banner KEY rides in the cached
  entry and a hit costs no database read. The signed LINK is attached after the cache
  read and never stored in the list.
- **The folder layout** (`specs/032-private-object-store/contracts/object-layout.md`).
  Files live under `tenant/`, `visitor/` and `event/`, each with one UTC date folder.
  Only the top-level folder means anything to the application: it alone decides whether
  a key is evidence, signed per read, or brand, signed and reused. `objectstore.KeyFor`
  is the one builder of those paths, for a new upload and for the move alike. The legacy
  `proofs/`, `stories/` and `brand/` folders are still read and signed, and never
  written, until the move reports nothing left.
- **The move is a command, not a route.** `cmd/objectmove` relocates existing files once,
  and ships in the backend image beside `seedadmin`. Its logic lives in
  `internal/points/move.go`, on a small `points.Mover` built from the repository and a
  logger. It is not a `points.Service` method, which would make the command build a
  tickets dependency and a ranking cache it never uses. `points` owns `uploads`,
  `tenant_transactions` and `story_submissions`, so resolving a file's owner is a join
  within one domain and needs no port. The event lists are cleared through `pkg/cache`
  scopes in an `OnBrandMoved` callback the command wires, never by importing `event`.

Rule: where a port is satisfied **structurally** rather than through an adapter, its method
signatures MUST use builtin types only. `order.Repository` satisfies `event.OrderChecker` this
way — `cmd/api/main.go` wires it in directly — so naming a struct owned by either domain in
those signatures would force one to import the other and invert the dependency. Derived
cross-domain reads therefore travel as plain maps and slices (for example, a per-status sold
count as `map[uuid.UUID]map[string]int`) and are mapped into the consuming domain's DTO
immediately. `cmd/api/architecture_test.go` fails the build if this regresses.

**3.3. DTO Isolation**

Rule: sqlc generated database structs MUST NOT be leaked to the HTTP response. Every domain must have a dto.go defining the exact JSON shape.

**3.4. Critical Data Flows & Mitigations**

DB Transactions (Booking, spec 008): POST /api/v1/ticket/book MUST wrap the creation of orders, order_items, empty attendee slots, and atomic deduction of quota in a single SQL Transaction (BEGIN ... COMMIT). Pass pgx.Tx via context or explicitly to queries. POST /api/v1/ticket/checkout/:order_id saves the visitor forms in its own transaction and calls the payment gateway only after it commits.

Quota Restoration (Abandoned Cart): The webhook handler MUST listen for expire, cancel, or deny statuses. Upon receipt, update order status to Expired/Cancelled and atomically restore the quota in the ticket_types table.

Quota Re-deduction (Settle after expiry, spec 012): The one webhook outcome that takes quota rather than restoring it. A completed-payment notification for an order this system itself expired MUST settle it — the gateway can be asked to redeliver a notification, so a callback lost to an outage is recovered by replaying it rather than by a person recording the payment by hand. Settling re-deducts every ticket type the order holds inside the same transaction as the status change, all-or-nothing: if any type is short, nothing moves, the order stays EXPIRED, and the handler still answers 200 with a body naming the shortfall (a non-200 would burn the gateway's retry budget on an attempt guaranteed to fail identically). Because that 200 shares its status line with every ordinary acknowledgement, the refusal is carried by the envelope's numeric code — `200001` / `TICKETS_UNAVAILABLE` against `200000` — and not by the status; anything asserting on this endpoint must read the code. An order the *gateway* rejected or cancelled MUST NOT be settled this way — only this system's own expiry verdict is reversible. **No order that has a payment session may reach PAID by any path other than a gateway webhook** — that rule is absolute and unchanged.

Free Registration (spec 022): the one write path that reaches PAID without a gateway. `POST /api/v1/ticket/register/:ticket_type_id` wraps the creation of a zero-total `orders` row at PAID, one `order_items` line, one fully-filled `attendees` row, and the atomic quota deduction in a single transaction — the same shape booking uses, under the same no-network-call and no-cache-call rules. It opens no payment session, calls no gateway, writes no `payments` row and no `order_fees`, and sets `payment_expires_at` NULL so no sweeper and no countdown ever sees it. Nothing marks the order as a registration: the two origins of PAID are kept distinguishable by DERIVATION (Principle IV v6.0.0) — an order is registration-originated exactly when it carries a line for a ticket type with `is_visible = FALSE`, which containment guarantees can only have come from this path. Any surface reporting revenue applies that derivation and never reads the status alone. The accepted cost is that the value is not stable over time: making an invitation ticket type purchasable again retroactively reclassifies every historical order that used it. Ticket issuance and email delivery then run off the request path in a goroutine mirroring the webhook's `fulfillAsync`, and the delivery carries one attachment (the E-Ticket) with no receipt and no monetary figure.

Terms agreement staleness (spec 022): `event_terms.event_id` is UNIQUE and `UpsertEventTerms` is `ON CONFLICT ... DO UPDATE`, so an edit **overwrites in place and preserves the row id**. The version token is therefore `event_terms.updated_at`, never the id — a check comparing ids can never detect an edit. This governs both the booking agreement and the registration submit, so agreeing means one thing on both surfaces.

Next.js Caching: Frontend fetch requests for Event Lists and Quotas MUST disable Next.js aggressive caching (e.g., cache: 'no-store').

Webhook Idempotency: Webhook handlers MUST check order status. If status == "PAID", immediately return 200 OK.

Async Processing & Visibility: Post-payment processing (PDF generation, QR creation, SMTP dispatch) MUST run in a non-blocking Go Goroutine. Update the email_sent = true flag upon successful email delivery. The webhook must return 200 OK instantly to the payment provider.

**3.5. Payment Gateway Abstraction**

The internal/payment domain must define an interface to allow swapping gateways without touching the order domain:

```
Go

type Gateway interface {
    CreateTransaction(order *dto.OrderInfo) (url string, err error)
    VerifyWebhook(payload []byte, signature string) (*dto.WebhookResult, error)
}
```

**3.6. Schema Migrations**

Rule: the schema is owned by `golang-migrate`, not by the application. The API
binary MUST NOT migrate on startup, and the runtime image does not ship the
migration files.

Every version is a pair — `{version}_{name}.up.sql` and `{version}_{name}.down.sql`
— and the `down` must genuinely reverse the `up`. Applied versions are recorded in
`schema_migrations`, which is what makes a migration run exactly once and lets a
database report the version it is on.

`docker compose up` runs a one-shot `migrate` service that the API `depends_on`
with `service_completed_successfully`, so the binary never serves against a schema
it was not generated for. `sqlc.yaml` points `schema:` at the directory: sqlc
replays the `up` files in order and ignores the `down` ones.

**3.6a. Read Cache (Redis)**

Rule: Redis is a disposable read accelerator in front of the list endpoints and of
the few non-list surfaces the constitution admits by name — the session record, the
point totals and ranking, and the signed-link surface below — and nothing else
(Constitution Principle VII).
PostgreSQL remains the single source of truth; nothing exists only in Redis, and
`FLUSHDB` costs latency and nothing else. Redis MUST NOT be used for writes, sessions,
locks, queues, or pub/sub.

*What is cached* — a closed set of eleven list reads. Nine in both their public and
admin projections: the event catalogue, per-event ticket-type and package lists,
and the admin order and attendee lists including their filtered variants. The
tenth, admitted by constitution v6.1.0, is the **gender master list** in both its
projections — the active-only list a holder form offers, and the all-known list
checkout resolves a retired value through, which must stay separately correct. The
eleventh, admitted by constitution v6.2.0, is the **social platform master list**
(`master_social_media`), read on every guest page that renders a footer and
changeable only by migration. It has exactly **one** projection because it is served
by one query — a second MUST NOT be added for symmetry with the gender list, which
has two only because its two queries return different columns.

Both master lists are admitted by name and neither admits master data as a
category: `fees` is read inside the order-writing transaction where a cache call is
refused outright, and `order_statuses` is never read as a list. Note that spec 024
adds two tables and only one of them is cached — the **per-event social links**
(`event_social_media`) are ordinary event-owned rows read on the single-record event
detail path, which is not a cacheable surface. That is deliberate: leaving them
uncached is what means a link edit needs no invalidation at all. Nothing else: not
detail reads, not ticket lookup by code, not payment status, not the QRIS image. The
set is enforced by the key-constructor registry in `pkg/cache/surfaces.go`, and
extending it requires a constitution amendment.

*The signed-link surface* — **`brand_links`**, admitted by constitution v11.0.0
(spec 032). It holds the signed link to one brand object, keyed
`link:<signerIdentity>:<objectKey>` with the value `{url, expires_at}`, so every viewer of an
event image gets the byte-identical address and the browser downloads it once per reuse
window. The signer identity (`objectstore.MinIO.Identity`) is a short hash of everything a
link depends on: browser-facing host and scheme, bucket, region, credentials. A rotated
credential or corrected public address therefore never serves a link the old configuration
signed. It is a single-record surface whose
correctness ends by TIME rather than by a write, which is the sentence Principle VII
otherwise forbids, so it is fenced by name:

- **Checked on every read.** An entry is served only while `expires_at − now` is at least
  the minimum remaining life (`OBJECTSTORE_BRAND_LINK_TTL − OBJECTSTORE_BRAND_LINK_REUSE`,
  1 day by default). Below that it is a miss, and a fresh link is signed and put. The Redis
  TTL evicts at that same point and only removes entries nobody reads again; it is never
  what keeps a served link valid.
- **Never invalidated, and in no scope.** Object keys are unique per upload, so a replaced
  or moved asset is a new key and the old entry is simply never asked for again. A new
  signer identity is a new key in the same way. `Trusted()`
  does not apply to it, because it goes false only after a failed invalidation.
- **Never inside another payload.** The link is attached to a response after the list it
  belongs to has been read. The cached event list may carry WHICH object is a card's
  banner, which a brand write already invalidates, but never the link.
- **Brand objects only.** Proof and story links are signed per read for one staff member
  and are never reused or cached. `objectstore.BrandLinks` is the only writer and refuses
  any other key.
- **Shared infrastructure's value, not a domain DTO.** `cache.SignedLink` is written by
  `pkg/objectstore` with no domain involved. The DTO rule's purpose, keeping storage
  schemas out of the cache, still holds.

It uses the read-cache connection behind its own interface, `cache.Links`, not
`cache.Lists`: one `MGET` serves a listing page, and concurrent misses on different
instances converge on one link through `SET NX`. It fails open, since any Redis error is a
miss and the link is signed fresh. It is refused inside a transaction like every other
cache call. `CACHE_ENABLED=false` substitutes a `NoOp` that signs per read, so reuse is the
only thing lost. Its hits, misses and bypasses appear on the existing counters under
`FamilyBrandLinks` in `pkg/cache/surfaces.go`.

*How it stays fresh* — refresh-on-event, never expiry. Each scope owns a
generation counter in Redis and cache keys embed its current value, so a write
invalidates every entry derived from that scope with a single `INCR`. For every
surface with a write path that event is the commit — including the **social
platform master**, which gained administrator CRUD in spec 024 and is therefore
invalidated on every committed create, rename, re-icon, retirement and restore.
For a surface with **no** write path — the **gender master list**, which only a
migration changes — the event is **service start**, which ties freshness to the
deployment that carries the migration; that invalidation is scoped to master data
alone and never prevents startup if Redis is unreachable, in which case the TTL
backstop bounds the window. Because both master surfaces share the `master` scope,
the single existing `Invalidate(Master())` at startup covers both — a second call,
or a second scope, would discard the event catalogue and every admin order list on
every boot. The platform list keeps that startup invalidation as a BACKSTOP, for a
change that arrives by migration rather than through the console; it is no longer
the mechanism.
Four scopes exist:

| Scope | Counter | Covers |
|---|---|---|
| `events` | `gen:events` | Catalogue + admin event list |
| `event:{id}` | `gen:event:{id}` | That event's ticket-type and package lists |
| `orders` | `gen:orders` | Every admin order and attendee variant |
| `master` | `gen:master` | Gender master (both projections) + social platform master |

The platform master is held as ONE entry covering every platform, retired rows
included: a link saved against a withdrawn platform must still render its mark, and
the active-only view the authoring dropdown wants is derived above the cache rather
than held as a second key. The guest read resolves each link's platform name and
icon from that entry rather than joining to the table, which is what makes this
surface genuinely read on every event page — the grounds on which it was admitted.

The single shared `orders` counter is what lets one order change reach every warm
filter combination without the writer knowing which are warm. The TTL
(`CACHE_TTL`, default 10m) is a backstop bounding a missed invalidation — it is
never how the system becomes correct.

*When invalidation runs* — after the writing transaction commits, and outside it.
`db.InTx` stamps its context with a transaction marker and collects
`db.AfterCommit` hooks, firing them only on the success path; a rollback discards
them. `cache.InvalidateAfterCommit` registers through that, so a domain writes the
same line whether or not it is inside a transaction.

This timing is not stylistic. The quota-deducting `UPDATE` in booking holds a row
lock until `COMMIT`, so a Redis round-trip inside it would serialise every
concurrent buyer of the same ticket type behind network latency — the same
collapse §3.4 and Principle IV ban gateway calls to prevent. The cache client
therefore refuses outright when `db.InTransaction(ctx)` is true, returning
`ErrInTransaction`. It is a runtime invariant with a test behind it, not a review
convention.

*Cross-instance* — no broadcast and no pub/sub. The generation counter lives in
the shared Redis, so an `INCR` from any instance is immediately visible to all of
them.

*Failure behaviour* — fail open. Redis unreachable means reads fall back to
PostgreSQL and succeed, writes still commit, and no endpoint returns an error
because of the cache. `/healthz` reports `degraded` (200), never 503: pulling a
working instance out of rotation over a performance problem would turn a slowdown
into an outage. If an invalidation fails *after* its write committed — the one
case where entries are provably wrong — the process enters a 30-second distrust
window during which reads bypass the cache entirely, then self-clears.

*Controls* — `CACHE_ENABLED=false` (or an empty `REDIS_URL`) substitutes
`cache.NoOp{}` and returns the system to a direct database read per request, with
no other behavioural difference. `POST /api/v1/admin/cache/refresh` flushes
everything for an operator. Counters are exported on `/metrics` with labels
bounded to family, scope, and operation — never an event or order id.

*Throttle controls* — every throttle threshold is deployment configuration with the
shipped value as its default (Constitution Principle IX). `RATE_LIMIT_ENABLED=false`
substitutes a pass-through on every throttled surface and returns the system to
unthrottled serving with no other behavioural difference; each surface also carries its
own switch, with the master switch taking precedence. Six surfaces are covered: booking,
the availability check, the public ticket lookup, checkout, the guest ticket-email resend
cooldown, and the live payment-status connection cap. Throttle state is process-local and
discarded on restart — it is never persisted and never shared between instances.
`TRUSTED_PROXY_CIDRS` is empty by default, which means the client address comes from the
connection and `X-Forwarded-For` is ignored; a deployment genuinely behind a proxy names
that proxy there rather than trusting the header from everyone.

*Quota is never cached authoritatively.* A cached availability figure is a display
value. Every sale is decided by the row-locked `UPDATE` in the booking
transaction, so a stale figure can mislead a guest's screen for one request but can
never oversell.

**3.7. Guest Flow**

The guest never authenticates. Everything below is reachable with an order number
or a ticket code alone, which is why the public reads are deliberately narrower
than the admin ones and the ticket lookup is rate limited per client (Constitution
Principle IX — configurable, individually disableable, and only genuinely per-client
once the client identity is derived from the connection rather than a caller-supplied
header).

*Journey and decision points*

```mermaid
flowchart TD
    A["Guest opens the event grid at /"] --> B["GET /api/v1/event, then the detail<br/>at /event/:slug; the selection page reads<br/>GET /ticket/:slug + /packages/:slug —<br/>cache: no-store, so quota is never stale"]
    B --> C["Pick ticket types and bundles"]
    C --> C2["Press Buy Ticket →<br/>POST /api/v1/ticket/availability<br/>(spec 013: advisory, locks nothing)"]

    C2 --> C3{"available?"}
    C3 -- no --> C4["200 available:false, every offending<br/>line named — the T&C never opens"]
    C4 --> C

    C3 -- yes --> D["Agree to the T&C in the booking dialog<br/>(GET /ticket/terms-condition/:slug)"]
    D --> E["POST /api/v1/ticket/book, then<br/>POST /ticket/terms-condition/:order_id"]

    E --> F{"Terms authored, on sale,<br/>and enough quota?"}
    F -- no --> G["409001 no authored terms,<br/>400 not-on-sale or insufficient quota.<br/>Still reachable: the check reserves nothing,<br/>so the seats can go between the two calls"]
    G --> C
    F -- yes --> H["TX-B commits: quota deducted,<br/>order + items + EMPTY attendee slots,<br/>status = PENDING, 1-hour hold"]

    H --> I{"Forms submitted<br/>(POST /ticket/checkout/:order_id)<br/>and gateway created a QRIS session?"}
    I -- no --> J["No compensation: the hold and the<br/>saved forms are kept"]
    J --> K["502001 PAYMENT_INITIATION_FAILED —<br/>the guest retries from the same order"]
    K --> I
    I -- yes --> L["TX-P stamps qr_string and the<br/>14-minute payment_expires_at"]

    L --> M["Same order page flips to the QR phase.<br/>No redirect off-site: the QR is rendered<br/>from qr_string on demand"]
    M --> N["Poll GET /api/v1/ticket/order/:order_id every 3s<br/>+ SSE /ticket/checkout/:order_id/status,<br/>even while the tab is backgrounded"]

    N --> O{"Order status"}
    O -- "PENDING" --> P{"Past payment_expires_at?"}
    P -- no --> N
    P -- yes --> Q["Sweeper expires it: status → EXPIRED,<br/>quota returned to the pool"]
    Q --> R["QR hidden, guest can start a new order"]
    R --> C
    Q -.->|"callback was lost and the guest did pay —<br/>ops tops up quota and asks the gateway to RESEND,<br/>moving EXPIRED to PAID and re-taking the seats"| S
    O -- "PAID" --> S["Tickets issued and emailed<br/>off the request path"]
    S --> T["Guest can look up GET /api/v1/tickets/:code<br/>— rate limited, and answers with far less<br/>than the admin view"]
```

*Checkout — the reservation sequence*

The gateway round-trip sits deliberately **outside** TX1: the quota-deducting
`UPDATE` holds its row lock until commit, so a 200–500 ms provider call inside the
transaction would serialize every concurrent buyer of the same ticket type.

```mermaid
sequenceDiagram
    autonumber
    actor G as Guest
    participant FE as Next.js
    participant API as Echo router
    participant OS as order.Service
    participant EV as event.Service
    participant DB as PostgreSQL
    participant MJ as Manjo gateway

    G->>FE: Choose tickets, press Buy Ticket

    rect rgb(245, 240, 250)
    Note over FE,DB: The availability gate (spec 013) — in FRONT of the T&C.<br/>Read-only: no UPDATE, no FOR UPDATE, no order. It takes no<br/>row lock, so it can never serialize concurrent buyers.
    FE->>API: POST /api/v1/ticket/availability
    API->>OS: EvaluateAvailability(req)
    OS->>EV: TicketTypeForCheckout / PackageForCheckout (snapshot tx)
    EV->>DB: SELECT price, sales window, quota
    OS->>OS: Reuse expandItem per line, COLLECTING refusals<br/>rather than failing fast, then aggregate demand<br/>per ticket type and compare against quota
    OS->>EV: CurrentTerms(eventID) — order-level TERMS_MISSING
    OS-->>FE: 200 { available, reasons[] } — a refusal is a 200
    end

    Note over FE,G: Only available:true opens the dialog. The answer is<br/>ADVISORY and binds nothing: the seats can still go<br/>before Agree lands, which is why every check below stays.

    G->>FE: Agree to the T&C
    FE->>API: POST /api/v1/ticket/book
    API->>OS: Book(req)
    OS->>OS: req.Validate() — reject before any I/O opens a transaction
    OS->>EV: CurrentTerms(eventID) — 409001 if none authored

    rect rgb(238, 244, 255)
    Note over OS,DB: TX-B — one transaction (§3.4)
    OS->>EV: TicketTypeForCheckout(tx, id)
    EV->>DB: SELECT price, name, sales window
    OS->>OS: Reject if outside the sales window
    OS->>EV: CheckAndDeductQuota(tx, id, qty)
    EV->>DB: UPDATE ticket_types SET quota = quota - qty WHERE quota >= qty
    Note right of DB: The guard is in the WHERE clause, not in Go.<br/>Zero rows means someone else took the last seat.<br/>The row lock is held to COMMIT.
    OS->>DB: INSERT orders (1-hour hold), order_items,<br/>EMPTY attendee slots
    Note over OS,DB: Total is recomputed from server-side prices —<br/>the client never sends one
    DB-->>OS: COMMIT
    end

    OS-->>FE: order_id, PENDING, expires_at
    FE->>API: POST /api/v1/ticket/terms-condition/:order_id
    FE->>G: Route in-app to /events/:slug/orders/:order_id

    G->>FE: Fill one holder form per ticket / bundle unit,<br/>Continue to Payment (no buyer form — spec 011)
    FE->>API: POST /api/v1/ticket/checkout/:order_id
    API->>OS: CheckoutOrder(orderID, forms)
    Note right of OS: The TOPMOST form's holder (first slot in<br/>canonical order) is the primary contact
    OS->>DB: TX-D — fill attendee slots (gender_id FK) +<br/>snapshot the primary contact into orders.buyer_*
    OS->>MJ: CreateTransaction — outside any TX, no lock held<br/>six fields, no requested expiry, reference = order number

    alt Gateway call fails transiently
        Note right of OS: Retried at most twice under the SAME reference —<br/>the gateway refuses a reference it has already<br/>issued a code for, so a retry can never create<br/>a second live code
        OS-->>FE: 502001 PAYMENT_INITIATION_FAILED
        Note right of OS: No compensation: the hold and the saved forms<br/>are kept, and the guest retries from the same order
    else Duplicate reference
        MJ-->>OS: error — a code exists that we will never hold
        OS->>DB: Release quota NOW + SESSION_DUPLICATE marker
        OS-->>FE: 409006 PAYMENT_SESSION_DUPLICATE — start again
        Note right of OS: Terminal. No call returns an existing code, so<br/>holding the seats to a deadline that cannot end<br/>in a payment would help nobody
    else QRIS session created
        MJ-->>OS: qr_r (payload), eri, qr_ea (the gateway's own expiry)
        OS->>DB: TX-P — UPDATE orders SET payment_qr_string,<br/>payment_expires_at = qr_ea (adopted verbatim)<br/>WHERE payment_qr_string IS NULL
        OS-->>FE: qr_string, expires_at, qr_image_url
    end
```

*Settlement — three paths racing for the same order*

A gateway notification and the expiry sweeper can reach the same order at once. They converge on one guarded transition — `UPDATE orders SET
status_id … WHERE status_id = <PENDING>` — which is what makes quota restoration
and ticket generation happen exactly once no matter who wins. (Migration 0013
made the column a reference to the `order_statuses` master list; callers still
pass and read the status NAME, which the SQL resolves. Still one atomic
statement, so the guarantee is unchanged.)

```mermaid
sequenceDiagram
    autonumber
    actor G as Guest
    participant FE as Next.js
    participant API as Echo router
    participant PS as payment.Service
    participant DB as PostgreSQL
    participant MJ as Manjo gateway
    participant TS as ticket.Service
    participant NS as notification.Service
    participant SW as Expiry sweeper

    par Guest watches the page
        FE->>API: GET /api/v1/ticket/checkout/:order_id/status (SSE)
        API-->>FE: snapshot, then a named keep-alive every 25s
        Note right of FE: No interval poll. The client watches the beat and<br/>falls back to periodic reads ONLY while the stream<br/>is failing — a proxy that accepts the connection and<br/>forwards nothing produces onopen and no error, so<br/>connection state alone reports health that is not there
    and Gateway notifies
        MJ->>API: POST /v1.0/callback/exec
        Note right of API: Mounted at the root, not under /api/v1:<br/>the path is fixed by the gateway's dispatch code
        API->>PS: HandleNotification
        PS->>PS: VerifyWebhook — bearer token compared in constant time
        Note right of PS: Only a bad token answers non-2xx.<br/>The gateway retries ANY other answer 3 times,<br/>10s apart, with a 5s timeout and no dead-letter —<br/>so unknown references, withdrawals, and<br/>unrecognised statuses are all recorded and 200'd
        PS->>DB: INSERT payments — the audit row is written first,<br/>even for answers that change nothing
        alt Order is already PAID
            PS-->>MJ: 200 OK — idempotent no-op, no second email
        else Still PENDING
            PS->>DB: TX — UPDATE orders SET status_id WHERE status_id = PENDING
            PS-->>MJ: 200 OK — returned before fulfillment runs
            PS->>TS: IssueTicketsForOrder — goroutine
            TS->>DB: INSERT tickets, one per attendee, idempotent
            PS->>NS: SendTicketEmail — goroutine
            NS->>NS: One email to orders.buyer_email (spec 011 FR-012):<br/>two attachments — the receipt PDF and one e-ticket PDF<br/>holding every ticket (spec 016). Either failing sends neither.<br/>Holder emails are identity, never delivery targets
            NS->>NS: Render PDF and QRs from ticket_code, nothing stored on disk
            NS->>DB: UPDATE orders SET email_sent = true —<br/>only after that send succeeded
            Note right of NS: A failed send leaves the tickets valid and<br/>email_sent false — resend repeats the same<br/>single delivery to the buyer
        end
    and Nobody pays
        SW->>DB: DueForExpiry(now) — PENDING orders past their deadline
        SW->>DB: TX — status → EXPIRED, quota restored
        Note right of SW: Not the provider's expire notification alone:<br/>an abandoned cart nobody reopens would<br/>otherwise hold its seats forever
    end
```

**3.8. Admin Flow**

Every `/admin/*` route except login sits behind the JWT middleware. The frontend's
route gatekeeper is a convenience redirect only — the API rejects an unauthenticated
request whatever the browser chose to render.

**The credential is an HttpOnly cookie, not browser storage** (frontend-architecture-refactor). Page script
cannot read it, which removes the whole class of token-exfiltration that `localStorage`
exposed, and costs a CSRF surface in exchange — closed by `SameSite=Lax` plus the
framework's own origin check on every action. The consequence for this diagram: the
browser never attaches a bearer token, because it does not have one. The application
server reads the cookie and attaches it upstream.

**The sign-in SLIDES, and using it is what refreshes it** (spec 030; constitution 10.0.0). Where
the deployment enables refresh, a staff session lasts a configured lifetime and every
authenticated request pushes that end forward — throttled by an update age, so the write
happens at most once per interval rather than once per request. There is no absolute ceiling: a
session ends when it goes unused for a whole lifetime, or when it is revoked. This is Better
Auth's session model, adopted deliberately on 2026-09-18.

**Two carriers, and they do not revoke alike.** The console holds a **session cookie** the API
resolves against the session row on every request, so a revocation lands on the very next one.
An API consumer — the planned mobile app — may instead hold a **stateless token**, accepted on
its signature and expiry alone with no lookup. That is the one place in this system where a
revoked staff member keeps access, for as long as that token's short configured lifetime.
Principle XIII admits it under a fence: never the browser's credential, never self-renewing,
minted only against a live session, and the window documented where the setting lives.

Four values are deployment configuration, read at startup: the switch, the session lifetime,
the update age, and the stateless token's lifetime.

**An Admin's event comes from the credential; a Super Admin's comes from the path** (spec 028
FR-030, FR-043, FR-283). An `/admin/*` route takes no event id: it acts on the event the Admin's
role is held on. A Super Admin's role is held on no event, so those routes reach nothing for it even
where it holds their permissions. Where it needs the same capability on one event, it gets a sibling
under `/super-admin/events/:id/…` that names the event in the PATH and otherwise answers as the
Admin's route does. **Such a route is granted to the Super Admin only, never the Admin**: the event
is whatever the URL says, so an Admin holding one could address every event there is. The per-event
leaderboard is the latest set — `GET/PUT /api/v1/super-admin/events/:id/leaderboard`,
`GET /api/v1/super-admin/events/:id/leaderboard/stream` and
`POST /api/v1/super-admin/events/:id/points/adjust` mirror `/admin/leaderboard`, its stream and
`/admin/points/adjust` (migration `000061`). They check that the named event exists, in any status,
before anything else runs, and refuse a malformed or unknown id with `404 EVENT_NOT_FOUND`; the
stream does it before writing its `200`, after which no refusal can reach the browser. The console
follows the same rule from its side: a Super Admin event screen reads its event from the `[id]`
segment of its own address (spec 030 FR-031), which is why the board lives at
`/super-admin/leaderboard/[id]`.

*Journey and decision points*

```mermaid
flowchart TD
    A["Admin opens /admin/*"] --> B{"Session cookie present<br/>and unexpired?"}
    B -- no --> C["Redirect to /admin/login?next=…"]
    C --> D["POST /api/v1/admin/login"]
    D --> E{"Credentials valid?"}
    E -- no --> F["401 INVALID_CREDENTIALS —<br/>identical for unknown email and wrong password"]
    F --> C
    E -- yes --> G["Set-Cookie: HttpOnly session;<br/>admin returns to where they were headed"]
    B -- yes --> V{"Refresh on and<br/>update age passed?"}
    V -- yes --> W["Session end pushed to<br/>now + lifetime (one write)"]
    V -- no --> H
    W --> H
    H["Server presents the session cookie;<br/>the API resolves it every request"]
    G --> H

    H --> I{"What are they doing?"}

    I -- "Catalog" --> J["Events and ticket types CRUD"]
    J --> K{"Delete requested?"}
    K -- "has orders" --> L["409 — the order domain vetoes it<br/>through an interface, not a JOIN"]
    K -- "no orders" --> M["Deleted"]

    I -- "Sales" --> N["GET /admin/orders, /admin/attendees"]
    N --> O{"Email never arrived?"}
    O -- yes --> P["POST /admin/orders/:id/resend-email"]

    I -- "At the door" --> Q["Scan QR → POST /admin/tickets/validate"]
    Q --> R{"Result"}
    R -- "INVALID" --> S["Unknown or revoked code — refuse entry"]
    R -- "ALREADY_USED" --> T["Show when it was admitted — refuse entry"]
    R -- "VALID" --> U["Show attendee and event, admit"]
    U --> V["POST /admin/tickets/:code/use"]
    V --> W{"Guarded UPDATE applied?"}
    W -- yes --> X["Ticket → USED"]
    W -- no --> Y["409 ALREADY_USED —<br/>another door scanner won the race"]
```

*Login and door validation*

```mermaid
sequenceDiagram
    autonumber
    actor A as Admin
    participant FE as Next.js /admin
    participant API as Echo router
    participant AS as admin.Service
    participant TS as ticket.Service
    participant DB as PostgreSQL

    A->>FE: Submit email and password
    FE->>API: POST /api/v1/admin/login
    API->>AS: Login(req)
    AS->>DB: SELECT id, email, password_hash FROM admins WHERE email = $1

    alt No such admin
        AS->>AS: bcrypt against a fixed dummy hash
        Note right of AS: Burns the same work a real comparison would,<br/>so the response cannot be used to enumerate accounts
        AS-->>FE: 401 INVALID_CREDENTIALS
    else Password mismatch
        AS-->>FE: 401 INVALID_CREDENTIALS — byte-identical message
    else Valid
        AS->>AS: Open a session whose end SLIDES as it is used (spec 030)
        Note right of AS: Its credential is high-entropy and stored in a form<br/>nobody reading the row can present. A machine client<br/>may exchange a LIVE session for a short stateless<br/>token; the console never does.
        AS-->>FE: session credential, expires_at
        FE->>FE: Set-Cookie — HttpOnly, SameSite=Lax, Secure in production
        Note over FE: Read on the SERVER, on every request, so there is no<br/>after-mount effect and no first render to bounce.<br/>A second marker cookie carries no credential and<br/>outlives the session, so an expiry can still be<br/>explained after the browser drops the real one
    end

    Note over FE,API: Every later /admin/* call is made by the APPLICATION SERVER,<br/>which presents the session cookie. The browser makes no call<br/>to the API at all. Each call refreshes the session once the<br/>update age has passed; a session that has ENDED redirects<br/>back to login, with reason=expired only when it really<br/>expired — a revocation is not an expiry

    Note over API: A held-open staff stream re-asks about its session on every<br/>heartbeat, so a sign-out or revocation closes it rather than<br/>feeding a browser whose access has ended (spec 030)

    A->>FE: Scan a ticket QR at the door
    FE->>API: POST /api/v1/admin/tickets/validate
    API->>TS: Validate(code)
    TS->>TS: NormalizeCode — trim and upper-case
    TS->>DB: SELECT ticket + attendee + event by ticket_code

    alt Unknown code
        TS-->>FE: INVALID — a normal answer at a door, not a 500
    else Status REVOKED
        TS-->>FE: INVALID — no separate door action exists for it
    else Status USED
        TS-->>FE: ALREADY_USED, with when it was admitted
    else Status ACTIVE
        TS-->>FE: VALID, with attendee and event details
        A->>FE: Confirm entry
        FE->>API: POST /api/v1/admin/tickets/:code/use
        API->>TS: MarkUsed(code)
        TS->>DB: UPDATE tickets SET status = 'USED' WHERE ticket_code = $1 AND status = 'ACTIVE'
        Note right of DB: Single guarded UPDATE — two scanners hitting<br/>the same code cannot both be told "admitted"
        alt One row updated
            TS-->>FE: USED
        else Zero rows
            TS->>DB: Re-read the status to say why
            TS-->>FE: 409 ALREADY_USED, or 404 if the code is unknown
        end
    end
```

**3.9. End-to-End Acceptance Suite (UAT)**

Rule: the Playwright acceptance suite is the gate for every change touching a covered
flow (Constitution Principle VIII). It is not an optional extra tier — a PR that changes
the guest purchase journey, the admin console, or cache coherence without a
corresponding diff to that suite is incomplete.

The suite lives at `frontend/__test__/`, relocated from the repository root by frontend-architecture-refactor.
Its configuration does not. A tool's configuration belongs where the tool is invoked
from, and the suite is invoked from `frontend/` — so both Playwright configs,
`tsconfig.e2e.json` and the `.env.e2e*` files sit at the frontend root, while `__test__/`
holds the specs, the support modules, the UAT profile and generated output (frontend-architecture-refactor
FR-028g). The suite already shares the frontend's `package.json` and dependency tree; a
directory holding both the suite and its own tooling would read as a second project
nested inside the first.

**The suite runs against a production build, which it makes itself on every run**
(frontend-architecture-refactor FR-005k, FR-038g). It served `next dev` only because the API address used
to be compiled into the bundle and could not be pointed at the suite's own API port;
that constraint is gone, and a gate that tests a development server is not testing what
ships. The build is repeated every run rather than reused, for the reason the API is
started with `go run` — a reused artifact lets the gate pass against source that has
since changed. Output goes to `__test__/.next-e2e/`, never the application's `.next`. A
development-server run remains available as a named opt-in for iteration, is never a
default, and is not evidence for the gate.
Principle VIII identifies it by role rather than by path precisely so that a directory
move can never read as weakening a gate; wherever it sits, its dependencies, type-checking
and artifacts stay out of the application's production build and image, and the
application's own unit runner does not collect its specs.

*Topology* — the suite assembles the real system and substitutes exactly one thing:

```
Playwright (Chromium)  ──▶  Next.js build :3100 ──▶  Go API :8100  ──▶  PostgreSQL :5433
                                                          │                Redis :6380
                                                          ▼
                                                Manjo gateway stub :8101
```

Ports are offset from the dev ones (3000/8080) so a run never collides with a stack
already open. The runner starts the stub, the API (`go run ./cmd/api`, so it always
tests the working tree), and `next dev` itself, and shuts them down afterwards.
PostgreSQL and Redis are deliberately NOT owned by the runner — they are containers,
and managing their lifecycle from a test process makes failures much harder to read.

*Why the gateway is stubbed at the network boundary, not at the interface* — replacing
the `Gateway` implementation (§3.5) would skip the code that matters most. The stub
speaks the Manjo REST wire protocol instead, so `internal/payment/manjo.go` does its
real parsing — including the shared contract module's shapes and its integer enums —
and settlement arrives as a genuine notification carrying the bearer token that the
production verifier compares in constant time. Rejection of a bad token and
idempotency under a replayed settlement are asserted the same way.

Rule: no spec may write order status, issue tickets, or mutate payment state directly
in the database. Arrangement goes through the real admin API — those writes are also
what invalidate the cache (§3.6a), so arranging through them keeps the setup honest.

*Cache coverage* — `cache-refresh.spec.ts` asserts that the Principle VII cache stays
invisible from outside: newly published events appear immediately, unpublish removes
them, booking moves the quota a reader sees, invalidation is scoped per event, and the
operator flush and health reporting behave. The suite MUST also pass with the cache
disabled (`E2E_CACHE_ENABLED=false`), which is how the kill-switch requirement is
verified rather than merely asserted.

*Safety* — the suite TRUNCATEs every application table before each test and refuses to
start if its database URL is non-local or production-shaped. `genders` and
`order_statuses` are preserved: they are migration-seeded master data the visitor form
and order queries depend on.

See `frontend/__test__/README.md` for prerequisites, the per-spec coverage table, environment
variables, and `E2E_SLOW_MO` for watching a headed run at human speed.


**3.10. Frontend Topology (frontend-architecture-refactor)**

The frontend was restructured so that a file's location states what it is allowed to do,
and the lint step refuses a commit that disagrees. Three things changed shape.

*The deployment inverted.* The browser used to hold the API's address and call it
directly. It no longer knows the address exists: `NEXT_PUBLIC_API_BASE_URL` was **deleted**,
not renamed, and the value now lives in `API_BASE_URL`, read only on the server. In the
compose network the application server addresses the API by its service name, which the
old host-local default could not have resolved from inside a container.

```mermaid
flowchart LR
    subgraph Browser
        P["Pages, already rendered"]
        Q["Interactive + hydrated reads<br/>(TanStack Query)"]
    end
    subgraph "Application server (Next.js)"
        SC["Server components"]
        RH["Route handlers<br/>app/api/** — GET only"]
        SA["Server actions<br/>services/** — mutations only"]
        W["lib/server/api.ts<br/>the ONLY module that knows the address"]
    end
    API["Go API"]

    P -.->|"no request"| API
    Q -->|"same-origin"| RH
    SC --> W
    RH --> W
    SA --> W
    W --> API
```

Only three callers may reach the wrapper, and the division is not stylistic:

| Caller | Serves |
|---|---|
| Server component | The reads that render a page |
| Route handler, **GET only** | Reads the browser must repeat — a payment stream, a re-check, or the refetch path for a read the server prefetched and dehydrated into the page — where neither a page nor an action can host the response |
| Server action | Mutations, **and nothing else** |

A read never travels through an action. An action that only fetches is a read wearing an
action's clothes: it skips the render the data was for, and it defeats the caching and
revalidation model both halves depend on.

*Reads that can change while a page is open are prefetched on the server and hydrated in
the browser.* The server fetches them through the wrapper and dehydrates them into the
query cache the page ships with, so the first paint costs no browser request; the browser
then owns them and refreshes on window focus once its freshness window has passed. Every
such read has a `GET` handler of its own as that refetch path — a hydrated query with
nowhere to refetch from is stuck with data it cannot refresh. Master reference data (the
gender list) is the deliberate exception in the other direction: the browser fetches it
once and holds it for the session, because seeding a list that cannot change would cost a
round trip on every navigation that renders a form.

*The route handler is a new category and a narrow one.* It exists because a browser
sometimes has to ask again — a payment status stream, an availability re-check, the refetch
path for a hydrated read — and the
credential or the address it would need is server-side. Each handler is a same-origin
GET that holds the credential and forwards upstream. There are seven, and the GET
restriction is a hard rule rather than a convention: a handler that mutated would be a
server action with a URL, reachable cross-origin, outside the framework's action-origin
check.

*The public leaderboard's live feed is a single-process FAN-OUT, and it is the one stream that
is not per-subscriber* (spec 029, research R9). The checkout status stream and the staff
leaderboard streams — the Admin's, and since 2026-09-23 the Super Admin's per-event one (spec 028
FR-283) — do one read per subscriber per signal, which is correct for a handful of
watchers and wrong for a venue full of phones: the public board is open on every visitor's
screen at once. So `internal/points` runs one goroutine per event that has at least one public
subscriber, subscribes to the live hub once, re-reads the Top 20 at most once per second per
event, and fans the SAME encoded frame out to everyone; it stops when the last subscriber
leaves. What differs per subscriber is one field — `changed` carries that visitor's own entry id
and nobody else's — because a public frame may not name a participant ranked below 20. Redis
pub/sub stays out (Principle VI): the hub lives in one process, so a second API instance would
serve its own subscribers from its own reads and a change made on instance A would not wake a
watcher on instance B. That limit is INHERITED from spec 028's live hub, not widened by this
feature, and it is what the deployment must respect until an amendment says otherwise.

*The tree states ownership.* Components are filed by audience and then by domain, and the
domain names are the **same closed set the Go backend uses** — `admin`, `event`, `order`,
`payment`, `ticket`, `notification`, `auth`, `points` — so one vocabulary describes both
halves and a contributor moving between them learns no second set. `auth` and `points`
joined the set in Constitution v6.8.0 (`auth` was named `identity` until v6.11.0 renamed it):
`auth` owns authentication, sessions, users, roles, permissions and role assignments, and stays
ONE domain because the per-request resolve query touches all of them; `points` owns visitor balances, the append-only ledger of
Principle XI, and any ranking derived from it. *(Constitution v9.0.0)* A ranking's membership
also derives from the gate's admission record in `tickets`, which `points` READS and never
writes; the signal that tells a cached ranking about an admission is optional to `ticket`, so
removing `points` leaves admission exactly as it was. The set remains closed — a further domain
needs a further amendment.

**Where the transaction amount lives (Constitution v8.0.0).** `tenant_transactions.amount`
holds the figure a visitor spent, and nothing else does. It is not copied to the ledger, which
is a points record; and it may not reach a log, a metric or a trace. Those two prohibitions are
absolute.

**Exactly one read path returns it** *(v8.0.0)*: an event Admin's view of one tenant's own
sales, one row per sale, so an amount can be checked against the receipt attached to it. What
keeps merchant revenue invisible is now only the SHAPE of that response — per-sale rows, never
a sum. No aggregate over amounts is returned anywhere: no revenue figure, no total, no average,
no roll-up, on that surface or any other; no other tenant's amounts; and nothing to an actor who
is not an Admin of that event.

**The guarantee has been weakened twice and the trend matters.** Until v7.0.0 there was no
column at all, and that absence was structural — an organiser could not see revenue even with
database access. v7.0.0 moved the protection to "no DTO carries the field". v8.0.0 moves it
again, to "the one DTO that carries it never aggregates". Widening a transaction or ledger
response, or adding a total to that endpoint, is now enough to undo it.
`backend/internal/points/no_amount_test.go` is what holds the line: it marshals every response
shape and fails if the figure appears, and it sweeps the domain's source for a log call naming
an amount. **It MUST be narrowed rather than deleted** — the one permitted response is excluded
by name, every other shape stays asserted, and the log sweep is untouched.

```text
components/<audience>/<domain>/ one directory per AUDIENCE, then per domain
components/shared/              used by MORE THAN ONE audience
components/{ui,icons,layout}/   cross-cutting; belong to no domain
                                ui/ = shadcn ONLY, added with
                                `bunx --bun shadcn@latest add <component>`
hooks/<domain>/                 one file per hook
lib/server/                     server-only, unreachable from a client component
lib/client/                     browser-side, never addresses the API
lib/<domain>/ + lib/*.ts        domain helpers; the root is for what owns no domain
schema/<domain>/  types/<domain>/  services/<operation>/
store/                          empty — a placement rule, not a container
proxy.ts                        the route gatekeeper, ENTRY POINT ONLY
```

**The audience set is five roles plus the guest, not `{admin, public}`** (spec 027). It was
two — `components/admin/` and `components/public/` — when there was one staff account and one
visitor. RBAC replaced that with five roles whose workspaces are separate route groups, and
the component tree follows them:

```text
components/super-admin/   the relocated console: events, orders, fees, validation
  super-admin/leaderboard/  the per-event board's event picker; the board itself is
                          admin/leaderboard/'s, rendered for a named event (spec 028 FR-277)
components/admin/         one event: its organisations, staff, rules and brand
  admin/story/            staff review of visitors' story submissions (spec 029)
components/tenant/        the merchant till
components/game-master/   the booth award panel
components/gate-keeper/   the admission scanner
components/visitor/       the guest journey — what `public/` was
  visitor/points/         the public leaderboard, the recognised visitor's
                          standing, and the Instagram Story mission (spec 029)
components/auth/          sign-in, shared by every staff workspace
components/shared/        used by more than one audience, and ONLY then
```

**The visitor leaderboard is its own ROUTE GROUP, `app/(leaderboard)/`** (spec 029, research R1),
and it is the first group that is not an audience. The audience is still the guest — its components
live in `components/visitor/points/` — but a route group is **chrome**, and this surface has its
own: an event logo and either "COME JOIN US!" or the visitor's chip, with no site header, no
footer, no sales countdown and no booking steps. Everything under `app/(visitor)/` gets
`SiteHeader` and `SiteFooter` from its layout, and everything under
`(visitor)/events/(journey)/[slug]/` also gets `EventFrame`'s countdown and booking rail — which
`event-frame.tsx` states a page may not opt out of. A sibling group is the only placement with no
chrome to fight; the alternative was a pathname regex inside two client components, which is
precisely what that file warns against. The address is unaffected: a route group adds no segment,
so the page is still `/events/{slug}/leaderboard`.

`shared/` is the rule that keeps this honest. The tenant, booth and gate workspaces all scan a
ticket, and three near-copies of a camera-permission flow is precisely how three of them end up
behaving differently under a denied permission. One `TicketScanner` lives in `shared/`, and a
second scanner anywhere else is the defect that directory exists to prevent. A component used
by exactly one audience does NOT belong there: `shared/` earns its name by being shared, and a
staging ground for "might be reused" would grow into a second `ui/` with none of its rules.

Six rules enforce it at commit time; three needed custom ESLint rules because no installed
rule expresses them. The one worth knowing here: `lib/server/**` is unreachable from any
client component, and that cannot be a path rule — the client boundary is a **directive**,
not a directory, so `"use client"` can appear anywhere in the tree.

***