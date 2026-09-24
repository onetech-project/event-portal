# Master System Specification: Event Ticketing MVP
**Target Delivery:** 5 Days  
**Status:** 🔒 LOCKED

This document serves as the absolute source of truth for the AI coding agent. It contains the Product Requirements, Database Schema, and Architectural Guidelines.

---

## PART 1: Product Requirement Document (PRD)

### 1.1. Objective
Build an MVP web application that allows users to purchase event tickets as guest users, complete payment through a payment gateway, receive QR Code tickets via email, and provide a simple admin interface to manage events and orders. 

The goal of this MVP is validation, not scalability. High availability, microservices, Kafka, Kubernetes, Redis Cluster, and other enterprise components are intentionally out of scope. However, the backend must be built using a **Modular Monolith** architecture to ensure a seamless transition to microservices in the future.

### 1.2. Tech Stack
*   **Frontend:** Next.js (App Router), TypeScript, TailwindCSS, TanStack Query, React Hook Form, Zod. Data access is server-side — the browser does not address the Go API; mutations are server actions; route protection is decided before rendering; route entry points are server-rendered. The layout is a published contract grouped by the same domain names the backend uses, enforced by the linter and a commit-time gate. See Constitution Principle IX.
*   **Backend:** Golang 1.24+, **Echo v4**, PostgreSQL, **sqlc** (for type-safe SQL queries)
*   **Infrastructure:** Docker, Docker Compose (PostgreSQL, Redis)
*   **Cache:** Redis (single node) — read cache for the event list, ticket_type list, order lists, the gender master list, and the social platform master list, refreshed on every committed write; plus the non-list surfaces the constitution admits by name — the staff session record, the visitor point totals and ranking, and (spec 032) the signed brand-image links, which are keyed by object key and never invalidated, a link being re-signed once it nears expiry. The social platform master has administrator CRUD, so it refreshes on every committed write; the gender master list has no write path and refreshes on service start instead, which the platform list also keeps as a backstop for changes arriving by migration. Both are admitted **by name** and neither puts master data as a category in scope — fee and order-status lists stay out, and the per-event social links stay out because they are read on the uncached event detail path. See Constitution Principle VII.
*   **Payment:** Payment Gateway Abstraction (concrete: Manjo gateway over plain HTTP REST, wire shapes from the shared `cdtc` contract module — no vendor SDK)
*   **Email & PDF:** SMTP (`go-mail/mail` or `net/smtp`), PDF Generator (`maroto` or `gofpdf`), QR Generator (`go-qrcode`).
*   **Testing:** Go unit + database-backed tests, a frontend unit and component suite (colocated beside the files it targets; under `app/`, **client** components only — a server component's coverage belongs to the acceptance suite, while route handlers keep their unit tests, per Constitution Principle VIII as of 6.13.0), and a Playwright end-to-end acceptance suite that drives a real browser through the whole purchase journey. That suite is the acceptance gate for the §1.4 requirements below — see Constitution Principle VIII. It lives at `frontend/__test__/`, relocated from the repository root by frontend-architecture-refactor; Principle VIII binds it by role rather than by path, so the move changed where it sits and nothing about what it demands.

### 1.3. User Roles
*   **Guest:** Browse events, purchase tickets, checkout without login, pay, receive tickets by email.
*   **Admin:** Login (JWT Auth), create/edit/delete events, manage ticket types, view orders/attendees, validate tickets, resend ticket emails.
*   **Staff session refresh (spec 030, optional per deployment):** a staff sign-in is a **sliding session** — using it pushes its end forward, so staff who keep working are never asked for their password again, and a session ends only when it goes unused for a whole lifetime or is revoked. There is deliberately **no absolute ceiling**. Four values are deployment configuration: the switch, the session lifetime (7 days by default), the update age that throttles refresh (24 hours), and the stateless token's lifetime (15 minutes). It is OFF unless a deployment turns it on.
*   **Two carriers, and they revoke differently (Constitution Principle XIII as amended in 10.0.0).** The console uses a **session cookie** the API resolves on every request, so a sign-out, password change, administrative reset, deactivation, role revocation or organisation switch-off refuses it on the very next request. An API consumer — the planned mobile app — may instead hold a **stateless token**, accepted on its signature and expiry alone; a revoked staff member keeps API access until it expires, which is what the short, operator-controlled lifetime bounds. That exposure is fenced by the amendment: never the browser's credential, never self-renewing, minted only against a live session. **The visitor leaderboard identity is excluded**: Principle XII makes it an assertion rather than an account, it holds no session, and nothing here reaches it.

### 1.4. Functional Requirements
**Event & Ticket Types:**
*   Admin can CRUD events (Name, Slug, Description, Venue, Address, Start/End Date, Banner, Status).
*   Admin can create multiple ticket types per event (Name, Price, Quota, Sales Start/End, Event Start/End).
*   Admin ticket-type and package listings report units ordered **broken down by order status** — settled, awaiting payment, expired, cancelled — never as a single merged "sold" figure. A merged figure counts holds and released orders as sales and only ever rises.
*   A ticket type's **Sales** window says when it can be bought; its **Event** window says when it admits its holder, and the two are independent (spec 015). The Event window must sit inside the parent event's dates, is what every guest-facing surface names for that ticket, and is enforced at the door: a ticket presented outside it is refused as `Not yet valid` or `Expired`, with no grace period either side.
*   *Deletion Constraint:* Admin is strictly prohibited from deleting an `Event` or `Ticket Type` if there is at least one associated `Order`. API must return `400 Bad Request`.

**Checkout & Order:**
*   Guest selects quantities for multiple ticket types.
*   Guest enters **Dynamic Attendee Info** only — one holder form per standalone ticket and one per bundle unit (Name, Email, Phone, Gender, Date of Birth); there is no separate Buyer Info form. The topmost form's holder is the order's primary contact (spec 011).
*   System creates a unique `Order Number`, deducts quota safely, and returns a Payment URL.

**Payment & Delivery:**
*   Webhook updates Order status (`Pending` -> `Paid` / `Cancelled` / `Expired`).
*   On `Paid`: Backend generates 1 Ticket per Attendee (with unique Ticket Code + QR Code) and sends **exactly one email to the buyer** — the address on the first ticket holder form — carrying **two document attachments** — a Payment Receipt document and one E-Ticket document holding every ticket in the order (one page per ticket, no prices; the receipt is also itemized in the body). The other holders' emails are identity, not delivery addresses (spec 011 FR-012 / constitution v3.0.0).
*   A **free registration** (spec 022) is the one order that reaches `Paid` without a payment: it sends **one attachment**, the E-Ticket alone, with no receipt in the body or attached and no monetary amount anywhere. Everything else about delivery is identical.

**Free Registration (spec 022):**
*   A ticket type can be marked **registration-only**. Such a type is hidden from every guest purchase surface, cannot be added to a package, and is refused by booking, checkout and availability. It remains fully visible and editable in the admin console.
*   A guest reaches it at `/events/{slug}/register/{ticketId}`, fills one holder form (Name, Email, Phone, Gender, Date of Birth), reads the event's Terms & Conditions **through to the end** and accepts them, confirms in a review dialog, and is emailed a free E-Ticket. No payment, no fee, no receipt, no price shown at any point.
*   The same read-to-the-end gate applies to the booking flow's Terms & Conditions dialog, so agreeing means the same thing on both surfaces.
*   An email address that already holds an issued ticket for that event is refused. Abandoned, cancelled and expired orders do not block.
*   Recovery for undelivered registration mail is **operator-assisted**: the confirmation page shows no address and no reference, so an admin resends after locating the registration by name or partial email.

**Admin QR Validation:**
*   Admin validator accepts manual `Ticket Code` input as primary, or Camera QR scan as secondary.
*   Status lookup: `Valid`, `Already Used`, `Invalid`, `Not yet valid`, `Expired`. The last two are the admission-window outcomes (spec 015): a ticket admits only between its ticket type's Event Start and Event End, inclusive, with no grace period. `Already Used` takes precedence over the window. An out-of-window ticket names the window it does apply to and cannot be marked Used.
*   Admin can mark `Valid` tickets as `Used`.
*   Admin can manually trigger "Resend Ticket Email".

### 1.5. API Specification
**Public APIs** (spec 008 — every response wrapped in `{code, message, data}`)
*   `GET /api/v1/event`
*   `GET /api/v1/event/:slug` (content-only detail: description, activities, guest stars, guidelines)
*   `GET /api/v1/ticket/:event_slug` (sellable ticket types, live quota)
*   `GET /api/v1/packages/:event_slug`
*   `GET /api/v1/ticket/terms-condition/:event_slug`
*   `POST /api/v1/ticket/availability` (spec 013 — confirms the selection is still buyable before the T&C gate opens; advisory, reserves nothing)
*   `POST /api/v1/ticket/book` (creates the PENDING order + 1h hold)
*   `POST /api/v1/ticket/terms-condition/:order_id` (records the T&C agreement)
*   `POST /api/v1/ticket/checkout/:order_id` (saves visitor forms, opens the QRIS charge)
*   `GET /api/v1/ticket/checkout/:order_id/status` (SSE)
*   `GET /api/v1/ticket/order/:order_id` (+ `/qris.png`)
*   `POST /api/v1/ticket/resend-email` (`{order_id}` body)
*   `POST /v1.0/callback/exec` (gateway notification; mounted at the root, not under `/api/v1` — the path is fixed by the gateway)
*   `GET /api/v1/tickets/:code`

**Admin APIs (JWT Protected)**
*   `POST /api/v1/admin/login`
*   `CRUD /api/v1/admin/events`
*   `GET /api/v1/admin/events/options`
*   `CRUD /api/v1/admin/ticket-types`
*   `CRUD /api/v1/admin/packages`
*   `GET /api/v1/admin/packages/:id/availability`
*   `GET /api/v1/admin/orders`
*   `POST /api/v1/admin/orders/:id/resend-email`
*   `GET /api/v1/admin/attendees`
*   `POST /api/v1/admin/tickets/validate`

The four admin **list** reads — `GET /api/v1/admin/events`, `/admin/orders`, `/admin/attendees` and `/admin/fees` — are paginated: they take `page` and `page_size` and return one page plus the total matching the current filters, rather than the whole table. Paging parameters are corrected rather than refused, so no address a person can type produces an error; the filters keep their existing validation. `GET /api/v1/admin/events/options` exists precisely because that pagination would otherwise truncate the event filter on the order and attendee lists to one page of events — it returns every event as an id/name pair and is deliberately not paginated.

`GET /api/v1/packages/:event_slug` returns packages whose `available_units` and `purchasable` are both derived per request from the remaining quota of their constituent ticket types — a package stores no inventory of its own, so neither field is ever cached or persisted. `POST /api/v1/ticket/book` accepts a line referencing **either** a `ticket_type_id` or a `package_id`, never both.

A package request that carries any quota-like field (`quota`, `stock`, `inventory`, `remaining`, `capacity`) is **rejected**, not silently ignored: ignoring it would teach clients that packages hold stock.

### 1.6. Out of Scope
Microservices (deployment), Kafka/RabbitMQ, Kubernetes, CQRS, Event Sourcing, Refunds, Coupons, Promotions, Waiting Room, Queue System, Seat Selection, Multi-Currency, Multi-Language.

**Loyalty Points, Leaderboard and Multi-Organizer left this list in Constitution v6.8.0**, admitted as a bounded carve-out rather than an open door. In scope: visitor point balances, an operator population scoped per event, and a ranking over those balances — all governed by Constitution Principle XI. **Since Constitution v9.0.0 the ranking's members are also the visitors the gate has admitted**, on zero points until they earn, ordered among equal totals by when they were admitted; admission still moves no points. **A ranking is always one event's — there is no cross-event ranking.** An event Admin runs their own event's board; the Super Admin console runs any event's, one at a time through an event picker that lists every event and opens on the published event that starts last (spec 028 FR-277 to FR-285).

**Constitution v8.0.0 permits the transaction amount to be stored AND shown in one place.**
A tenant sale records what the visitor spent on the transaction row. An event Admin opening a
single tenant sees that tenant's own sales, one row per sale, each showing its amount beside
the points it awarded and the receipt it was backed by — which is the point of showing it at
all: an amount can be checked against its receipt.

A merchant's TAKINGS remain invisible: no revenue figure, no total, no average and no roll-up
is offered anywhere, so seeing what a tenant earned means adding the rows up by hand.

This is the second deliberate weakening in three days, and the trend is recorded here rather
than only in the constitution. v6.8.0 discarded the figure in flight, so its absence from the
schema made the invisibility unbreakable. v7.0.0 stored it and held the guarantee at the API
surface. v8.0.0 holds it at the shape of one response. A future screen showing revenue is no
longer prevented by anything structural — only by a rule someone has to keep applying.

**Constitution v6.10.0 additionally admits a visitor-facing surface**: a public ranking, a visitor-set display name, and visitor self-service point earning (a fourth point source alongside tenant sale, booth award and admin adjustment). It is admitted as an **asserted identity, explicitly not an account** — there is no password and no proof of possession, so anyone who knows an attendee's email can act as them. That weakness was accepted deliberately; Constitution Principle XII records the exposure, the remedies declined, and the trigger that voids the acceptance (a point acquiring any value). Submissions are not verified, so the per-visitor submission cap is the only control on that source and must be enforced atomically by the database.

Still out of scope, and still needing a further amendment: points that can be spent, redeemed, transferred or expired; any monetary or monetary-equivalent value attaching to a point; a visitor identity trusted for anything beyond the points subsystem; and a second organiser **tenancy** — "Multi-Organizer" means many operator populations inside one deployment, never many isolated customers sharing one. The guest purchase journey is unaffected by design: Principle XI forbids it from moving points at all.

Redis is in scope **only** as the single-node read cache described in §1.2 (Constitution Principle VII). Redis as a primary or sole store, and Redis-backed queues, sessions, distributed locks, and pub/sub, remain out of scope. The leaderboard does **not** relax this. Constitution v6.9.0 adds per-email point totals and the ranking over them to Principle VII's enumerated cacheable surfaces, and admits updating them incrementally as interactions commit — as a **cache**, not a second store. The ledger in PostgreSQL stays authoritative: every total is rebuildable from it, a flush costs only latency, a cache outage never blocks awarding points, and a reconciliation must exist that recomputes from the ledger and reports drift. A total that existed only in Redis, or a ranking PostgreSQL could not reproduce from the ledger and the gate's admission record (Constitution v9.0.0; "the ledger" alone until then), remains out of scope.

Object storage is in scope as a single-node, S3-compatible store for **two** purposes (Constitution v6.11.0): evidence the database deliberately does not hold — payment proofs and visitor submissions, on a **private** prefix reached only by server-minted, time-limited, single-purpose credentials — and an event's **brand assets**, its banner and logo. Since spec 032 (Constitution v11.0.0) **no folder is public**: the bucket carries no anonymous grant, so there is no policy left to misconfigure, and every image a browser shows arrives through a server-signed link. A brand image's link is valid for **7 days** and reused for **6**, so a returning browser hits its own cache; evidence links are still signed per read for 5 minutes and never reused. Files live under `tenant/` (payment proofs), `visitor/` (story screenshots) and `event/` (banners and logos), each keyed by event with **one** date folder and a random file name. Uploads stay server-mediated and no CDN is admitted. QR images are still generated on demand from `ticket_code` and `tickets.qr_code_url` is still left empty. An uploaded banner reaches the guest listing, the event detail page and the venue guidelines card, and `events.banner_url` survives as a fallback so no event needs re-uploading. A guest-facing page may **reference** a brand asset but must not **fail** without it — the purchase journey completes with the store down. Since spec 031 the logo is also carried by the **ticket email and the e-ticket PDF**, fetched server-side at send time and embedded in the message rather than linked: a transactional document must not depend on a remote fetch, which mainstream clients block and which is shaped exactly like a tracking pixel. That path degrades the same way — a store that cannot answer leaves the platform mark on the documents and the tickets are delivered regardless.

Request throttling does **not** extend that scope. Throttle state stays in each instance's process memory and is discarded on restart, so every instance limits independently (Constitution Principle IX). Shared or distributed rate limiting is out of scope for the MVP; the thresholds themselves are deployment configuration and can be retuned without a rebuild.

**Packages (bundles) are in scope and are not "Promotions".** A promotion is a rule that alters the price of a purchase; a package is a sellable product with its own identity, price, and sales window that draws down the quota of the ticket types it contains. The out-of-scope ban on promotions still stands: there are no discount codes, percentage-off rules, or price-modifying engines.

---