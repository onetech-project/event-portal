# Phase 0 Research: Frontend Architecture Refactor

**Feature**: [spec.md](./spec.md) · **Plan**: [plan.md](./plan.md) · **Date**: 2026-08-13

Findings from four parallel readers over the codebase plus an adversarial reviewer that
spot-checked their claims against the files. **Six claims were overturned**, two of which
change the plan rather than a number. Everything below is anchored to source; where a
figure is stated it was measured or reproduced, not estimated.

---

## R1 — Admin authentication contract

**Decision**: The login server action posts to `POST /api/v1/admin/login`, receives
`{token, expires_at}`, and writes the token into an `HttpOnly` cookie. The server API
wrapper attaches it as `Authorization: Bearer <token>` on admin calls.

**Contract, verified** (reviewer opened every file and could not break a single claim):

| Aspect | Value | Source |
|---|---|---|
| Endpoint | `POST /api/v1/admin/login` — the only `/admin/*` route mounted **without** the JWT middleware | `internal/admin/handler.go:23-28`; `cmd/api/main.go:366-370` |
| Request | `{"email": string, "password": string}` | `internal/admin/dto.go:8-11` |
| Success | `200`, envelope `{code:200000, data:{token, expires_at}}` | `dto.go:15-18`; `pkg/httpx/envelope.go:20-22` |
| Bad credentials | `401` / `401001`, one identical message for unknown email *and* wrong password | `service.go:17,47,54` |
| Unparseable body | `400` / `400001` | `handler.go:32-34` |
| Scheme | `Authorization`, prefix `"bearer "` matched **case-insensitively**, remainder trimmed | `middleware.go:16,24,28` |
| Token | HS256 JWT; claims `sub`/`email`/`iat`/`exp`; algorithm pinned | `jwt.go:35-40,52-58` |
| TTL | `JWT_TTL`, **default 12h** | `pkg/config/config.go:205-206` |
| Revocation | **None** — no logout or refresh endpoint; stateless until `exp` | — |

**Rationale**: the contract is already exactly what a cookie-based session needs. No API
change is required for the migration itself.

**Trap — `expires_at` has no timezone normalisation.** `jwt.go:32-33` computes
`time.Now().Add(ttl)` with **no `.UTC()` call**, unlike `order/public_service.go:183`
which does normalise. The value is serialised in the API host's *local* offset. The cookie
`Max-Age` must be derived by parsing that instant and differencing against the current
time, never by string manipulation or by assuming UTC. A container whose clock is set to a
non-UTC zone would otherwise produce a cookie lifetime hours wrong in either direction.

**Alternatives considered**: adding a session-introspection endpoint so the gatekeeper
could validate server-side. Rejected — the JWT is self-validating with a pinned algorithm
and required `exp`, so the gatekeeper can check expiry without a round trip, and adding an
endpoint would be an API change this refactor promised not to make.

---

## R2 — Query hook inventory (the migration backbone)

**Decision**: 44 hooks classified. This table drives task decomposition.

| Class | Count | Destination |
|---|---|---|
| `ONE_SHOT_READ` | **14** | Disappear entirely into a server-component fetch. No client hook survives. |
| `MUTATION` | **23** | Become server actions under `services/<operation>/`. |
| `INTERACTIVE_READ` | **6** | The only hooks that stay in `hooks/queries/`, calling this app's own endpoints. |
| `DEAD` | **1** | `useAdminTicketTypes` — delete. Verified: one hit repo-wide, its own definition at `queries.ts:399`. |

**The six survivors**, each with a reason it cannot be a plain server fetch:

- `useEventTerms` — refetched imperatively on a `409002` terms-changed conflict
- `useCheckAvailability` — the pre-book availability gate, `POST /ticket/availability`
- `useOrderDetail` — the order-page read the payment stream writes into
- `useValidateTicket` — a read issued by an admin action, not by navigation
- `useOrderNotifications`, `useOrderHolds` — gated on `open ? orderId : ""`, i.e. fetched
  only when a panel is expanded (`order-payment-panel.tsx:51-52`)

**Corrected by the reviewer**: the importer count is **24, not 23**. The 24th is
`lib/checkout-status.ts`, which imports via the relative specifier `./queries` and so is
missed by a grep for the `@/lib/queries` alias. It is also the most load-bearing consumer
in the file — it is what writes payment-stream frames into `queryKeys.order()`
(`checkout-status.ts:143-150`). **A migration driven by grepping the alias will miss the
one file that matters most.**

**Rationale for the classification rule**: admin list filtering currently held in
`useState` is *not* grounds for `INTERACTIVE_READ`. Moving those filters to URL search
parameters (FR-032d) makes the pages server components and removes the hooks entirely.
This is why the surviving set is 6 rather than the ~10 a naive reading produces.

---

## R3 — Live payment status and the QR image

**Decision**: both become read-only route handlers in this application (FR-006d-i), which
is a **third category** the original directory contract had no home for.

**Payment status is Server-Sent Events, not polling.** There is no `refetchInterval`
anywhere in the frontend.

| Aspect | Value | Source |
|---|---|---|
| Endpoint | `GET /api/v1/ticket/checkout/:order_id/status` (`:order_id` is the order **number**) | `internal/payment/stream.go:139`; `main.go:318` |
| Auth | **None** — guest surface | `main.go:318` (unthrottled group) |
| Frames | unnamed `data:` with `{order_id,status,expires_at?}`; plus a **named** `keep-alive` event every 25s that deliberately does not reach `onmessage` | `stream.go:24-29,126,242-247` |
| First frame | a snapshot, always written immediately | `stream.go:171-175` |
| Drift re-read | every 15s, emits only if the database status diverged | `stream.go:127,207-224` |
| Terminates | on `PAID`/`EXPIRED`/`CANCELLED`, client disconnect, or write error | `stream.go:33-35,176-200` |
| Per-address cap | **10 concurrent**, keyed on `c.RealIP()`; over cap returns a JSON `429`/`429001` **before** any SSE framing | `stream.go:129,145-148` |

**QR image**: `GET /api/v1/ticket/order/:order_id/qris.png`, `image/png`,
`Cache-Control: private, max-age=60`, rendered per request from
`orders.payment_qr_string` — nothing stored, consistent with the Constitution's
"no object storage" rule. No auth, no rate limit. The browser currently builds
`apiOrigin() + payment.qr_image_path` (`qris-panel.tsx:161`).

**Rationale**: neither a server component nor a server action can host a long-lived
streaming response or a binary image response. Proxying both through this application is
the only way FR-001 (browser never addresses the API) holds.

**Consequence for FR-005c**: the per-address cap is keyed on the *caller's* address. Once
the app server proxies the stream, all guests share one address unless the client address
is forwarded — the failure being the 11th concurrent guest refused. This is the defect
FR-005c exists to prevent, and it is now confirmed to have two distinct victims: the five
rate-limited routes and this stream cap.

---

## R4 — Rate limiting and the forwarded address

**Decision**: forward the client address from the app server (FR-005c) and narrow which
callers may assert it (FR-005d).

Five throttled surfaces, all in-memory per process, **all keyed on `c.RealIP()`**:

| Route | Limit | Source |
|---|---|---|
| `POST /ticket/book` | 0.33 rps, burst 5 | `main.go:58-59,322-324` |
| `POST /ticket/availability` | 1.0 rps, burst 10 | `main.go:68-69,328-330` |
| `GET /tickets/:code` | 5 rps, burst 10 (configurable) | `main.go:334-336` |
| `POST /ticket/checkout/:order_id` | 0.2 rps, burst 3 | `main.go:43-44,344-346` |
| `POST /ticket/resend-email` | **not per-address** — a cooldown keyed on the body's `order_id`, 1/60 rps | `main.go:52-53`; `notification/handler.go:69-89` |

No `IPExtractor` is configured, so `RealIP()` falls back to the first `X-Forwarded-For`
value, then `X-Real-IP`, then the socket address. Everything else — all `/admin/*`, the
public reads, `qris.png`, the stream endpoint, and the gateway callback — is unlimited.

**Note**: the resend cooldown is keyed on order id, so it is the one throttle the address
collapse does *not* break. It is listed because a plan that "fixes rate limiting" without
knowing this would waste effort on it.

---

## R5 — Envelope and error codes

**Decision**: the server API wrapper preserves the existing numeric envelope exactly
(FR-003), and **two missing codes are added** while it is being written.

`frontend/lib/api-client.ts:17-36` is correct on all 16 codes it lists but is **missing
`400004` (UNKNOWN_ICON) and `409006` (PAYMENT_SESSION_DUPLICATE)** — both reachable from
frontend flows. The source of truth is `pkg/apperr/apperr.go:97-158`. Unregistered codes
fall through to `status*1000`, which the frontend's fallback happens to match
(`api-client.ts:150`).

Three documented exceptions to the envelope: SSE frames, binary blobs, and `HEAD`.

---

## R6 — Lint enforceability (six rules, three are not free)

**Decision**: three rules land on installed tooling; three need a custom rule. No new
plugin is required for any of them — `eslint-plugin-import` 2.32.0 and
`eslint-plugin-react` 7.37.5 are already present via `eslint-config-next`.

| Rule | Verdict | Mechanism |
|---|---|---|
| admin ↔ public cross-imports | **Built-in** | `import/no-restricted-paths` zones. Resolves the `@/*` alias. Reproduced. |
| Max 500 lines | **Built-in** | `max-lines`, then a second block turning it off for `components/ui/**` and `**/*-data.ts`. Reproduced: **exactly 3 violations**, with the 8,785-line generated icon data correctly skipped. |
| Ban the API address outside `lib/server/**` | **Built-in** | `no-restricted-imports` with `importNames`, plus two more mechanisms to cover evasions. |
| Ban `lib/server/**` from client components | **Custom (~20 lines)** | The client boundary is a **directive, not a directory**, so no installed rule can express it. Prototyped; fires 23 times. |
| One exported component per file | **Custom** | `react/no-multi-comp` is the tempting answer and is the **wrong rule** — it counts *declarations*, not *exports*. Verified: **84 errors** on the current tree, versus the 14 files that actually violate FR-033a. |
| Test colocation | **Custom** | ESLint is a partial fit; a filename-to-subject existence check covers the half that matters. |

**Reviewer correction — one mechanism is oversold and cannot ship yet.** The
`import/no-restricted-paths` backstop for the API-address rule produces a **false
positive** on `qris-instructions.tsx`, because `lib/env.ts` mixes two unrelated concerns:
`apiBaseUrl`/`apiOrigin` (which must be banned from client code) and five QRIS
merchant-identity getters (which legitimately belong there — FR-005j). The rule is
file-granular, so **`lib/env.ts` must be split before that backstop can be enabled**. This
is a task ordering constraint, not a configuration detail.

---

## R7 — Acceptance suite: risk and relocation

**Decision on risk**:

| Spec | Risk | Why |
|---|---|---|
| `guest-purchase.spec.ts` | **High** | 13 scenarios; owns all of the suite's client-navigation coupling. |
| `admin-console.spec.ts` | **High** | 11 scenarios; risk concentrated in auth. The suite drives the **real login form** and never seeds a token — so the cookie migration does not break its arrangement, but the guard redirect assertion changes. |
| `cache-refresh.spec.ts` | **Low** | 8 scenarios, 5 of which never open a page. |

**Reviewer corrections**: there are **5** `waitForURL` calls in `support/journey.ts`, not
6. The sixth lives in `admin-console.spec.ts:62` and is the unauthenticated-guard
redirect — a different mechanism, outside the page object, and precisely the one the
cookie migration changes. The claim that UI coupling is "concentrated in one file" is
therefore true of navigation waits but false of the auth wait.

**Decision on relocation scope**: roughly **double** what was first scoped. Moving:
`playwright.uat.config.ts` with its own `testDir`/`outputFolder`, the entire `uat/`
directory (`preflight.spec.ts`, `purchase.spec.ts`), six `test:uat*`/`report:uat` scripts,
the `.env.uat` path resolved in the same call as `.env`, `e2e/.gitignore`'s **eight**
artifact patterns (none of which exist in `frontend/.gitignore`), `e2e/README.md` which
`AGENTS.md` links as the suite's documentation, and two `AGENTS.md` references naming
`e2e/` by path.

---

## R8 — The move breaks the production image, via a latent type error

**Decision**: `.dockerignore` and `tsconfig` exclusions must land in the **same commit**
as the move, and the type error must be fixed first.

`frontend/.dockerignore` excludes `**/*.test.ts` and `**/*.test.tsx` but says **nothing
about `*.spec.ts`**. `Dockerfile:20` is `COPY . .` and `:29` runs `npm run build`, and
`tsconfig.json` includes `**/*.ts`. So after the move the entire Playwright suite enters
the build context and `next build` type-checks it.

**And it does not compile.** `e2e/support/payment.ts:112` declares
`settleOrder(orderNumber: string)` while `e2e/specs/guest-purchase.spec.ts:736` calls
`settleOrder(orderNumber, grossAmount)`. This is latent today because the suite has no
`tsconfig` of its own and nothing type-checks it. **The move converts a dormant type error
into a broken production container build**, with an error message naming neither the suite
nor the move.

**Alternatives considered**: giving the relocated suite its own `tsconfig` and excluding
it from the app's. That is required anyway, but it does not remove the need to fix the
call — a suite that does not type-check is a suite whose refactors are unverified.

---

## R9 — The deployment inverts, and the frontend service has no runtime config at all

**Decision**: FR-005i is larger than "change a variable".

`docker-compose.yml:128-139` defines the frontend service with
`build.args.NEXT_PUBLIC_API_BASE_URL` (defaulting to `http://localhost:8080/api/v1`) and
**no `environment:` key whatsoever**. Once the browser stops calling the API, the Next
server process *inside that container* becomes the caller — and from inside the container,
`localhost:8080` is the frontend itself. **Every upstream fetch 502s on first deploy.**

Required together: a runtime variable pointing at the service name (`http://api:8080/...`),
a new compose `environment:` block, retirement of the `ARG`/`ENV` pair at
`Dockerfile:24-25` and the comment at `:22-23` explaining why it was a build arg, the
deploy script's guard, and the README.

**Bonus this unlocks**: `playwright.config.ts:143-144` runs `next dev` rather than a
production build *specifically because* the address was baked at build time. Removing that
constraint lets the acceptance gate finally test what actually ships.

### The complete reference inventory

`NEXT_PUBLIC_API_BASE_URL` appears in **8 tracked files**. Every one must change, and they
do not all change the same way:

| Location | Change |
|---|---|
| `frontend/lib/env.ts:10` | Becomes the server-side variable. The `apiOrigin()` helper at `:19-25` is **deleted**, not renamed — its only caller becomes a proxied endpoint. |
| `frontend/Dockerfile:24-25` | `ARG`/`ENV` pair retired, plus the comment at `:22-23` explaining why it was a build arg |
| `docker-compose.yml:133` | Moves from `build.args` to a new `environment:` block — the frontend service has **none today** |
| `frontend/vitest.setup.ts:16` | The unit tier sets it |
| `e2e/playwright.config.ts:153` | The acceptance suite passes it to the app server — **inside the file that is also relocating** |
| `frontend/.env`, `.env.example` | Local defaults; both point at `localhost` and both need a new **value**, not just a name |
| `frontend/.env.uat:8` | Already a real external host (`https://uat-api-jive.manjo.co.id/api/v1`), reachable from both sides — **rename only** |
| `README.md:119` | Documents the build-time constraint; becomes wrong |

**Three call sites, three different fates** — `apiBaseUrl()`/`apiOrigin()` are referenced
in exactly three places:

- `lib/api-client.ts:88` → moves into the server API wrapper
- `lib/checkout-status.ts:97` → the SSE `EventSource`; the browser-side use disappears and
  the route handler proxy takes it over
- `qris-panel.tsx:161` → `apiOrigin() + payment.qr_image_path`; becomes a proxied path, so
  the helper has no remaining caller

**The values must diverge during the transition.** Until every read has moved, the browser
needs a host-reachable address and the server needs a network-internal one. These are
different values, not two names for one — which is why FR-005i-ii admits both variables
temporarily rather than treating this as a single atomic rename.

---

## R10 — Landing sequence (the reviewer rejected the first proposal)

**Decision**: move → auth → admin → public → order journey.

The originally proposed order put admin server components **before** the cookie migration.
That is not merely risky, it is **impossible**: a server component rendering
`/admin/attendees` has nothing to authenticate its upstream fetch with, because the token
exists only in `localStorage` and `readSession()` returns `{status:"loading"}` when
`typeof window === "undefined"` (`lib/auth.ts:60-76`). The cookie migration is a hard
prerequisite for *every* admin server component.

| # | Landing | Gate |
|---|---|---|
| 0 | Fix the `settleOrder` arity error; split `lib/env.ts` | Both unblock later steps (R8, R6) |
| 1 | Formatter baseline, one commit, nothing else (FR-048) | Formatter re-run produces zero changes |
| 2 | Relocate the suite + all exclusions + `.gitignore` + docs | Suite green from new home, **both cache modes**, `next build` green, image builds |
| 3 | Deployment inversion (R9) + address forwarding (FR-005c/d) | SC-021 shown **red first**, then green |
| 4 | Session → cookie; gatekeeper; login server action | `admin-console.spec.ts:62` still green; SC-002/032/034 |
| 5 | Admin pages → server components; filters → search params | Admin console suite green |
| 6 | Public reads → server components; route handlers for stream + QR | Guest journey green |
| 7 | Order-step redirects → server-side (FR-010d–f) | SC-039/040 |
| 8 | Domain regrouping, file splits, lint rules, commit hook | SC-008/014–016 |

**Rationale for the move landing early (step 2)**: it is mechanically self-contained and
touches no application code, so it is the one large change whose failure mode is
unambiguous. Landing it late means every intermediate red run has two candidate causes.

**Caveat on step 6**: `/events/[slug]/tickets` is **irreducibly client** — it owns the
quantity stepper, the pre-book availability gate, and the terms dialog with its imperative
refetch, and it carries the densest markup contract in the suite. That step converts the
shell and the initial ticket-type/package fetch and nothing else.

---

## R11 — Two collisions the plan must resolve

**`npm test` is contested.** `e2e/package.json` defines `"test": "playwright test"` and
`AGENTS.md` documents `cd e2e && npm test` as the acceptance gate's invocation. The
frontend has **no** `test` script today. After the move both suites live under `frontend/`
and only one can own the name. **Decision**: name them explicitly — `test:unit` and
`test:e2e` — and update `AGENTS.md` in the same commit. Leaving it implicit produces the
worst outcome: `npm test` silently runs only the unit suite while the acceptance gate
*looks* co-located and is never invoked.

**The login page is more than a form.** `app/(admin)/admin/login/page.tsx` carries four
behaviours a server action plus gatekeeper must re-implement, none covered by the
acceptance suite: a `next` parameter with an **open-redirect guard** (`safeDestination()`
at `:34-39`, allowing only `/admin/`-prefixed same-origin paths and folding
`/admin/login` back to the default); a `reason=expired` parameter rendering a distinct
alert, suppressed when a real error is present; a Suspense boundary required by
`useSearchParams`; and client-side schema validation whose field errors render inline. The
producer of the first two is `admin/layout.tsx:37-45` — the very component the gatekeeper
replaces. **The parameter contract must be rebuilt server-side or the login screen
silently loses both its destination memory and its expiry message.**

---

## R12 — Cookie attributes, and a false green waiting to happen

**Decision**: `HttpOnly`, `SameSite=Lax` (FR-006b), `Path=/`, `Secure` in deployed
environments only, `Max-Age` derived from `expires_at` per R1's timezone trap.

**The acceptance suite cannot be trusted to catch a `Secure` mistake.** The local profile
drives `http://localhost:3100`, and Chromium **exempts localhost from the `Secure`
requirement** — so a wrongly-unconditional `Secure` cookie passes locally and fails only
on a real hostname. The UAT profile does drive a real deployment, which makes it the only
profile where these attributes are load-bearing. Whichever mechanism decides `Secure`, the
UAT profile is where it must be proven.

---

## R13 — Server-side observability

**Decision**: **split.** This refactor adds only the seam (FR-005l–q) — structured logs to
standard output, trace-context propagation in the server API wrapper, correlation
identifiers under the API's existing field names, a no-personal-data rule, and a startup
registration point. Collection, shipping, dashboards, retention and alerting are a separate
specification.

**Rationale**: the seam is nearly free while the wrapper is being written from scratch and
expensive afterwards — retrofitting propagation means revisiting every call site a second
time. The infrastructure is genuinely separate work whose retention, cost and personal-data
decisions deserve their own attention rather than being made in passing inside a
behaviour-preserving refactor.

**Alternatives considered**: everything in this specification (inflates a
behaviour-preserving refactor with infrastructure and delays it); nothing in this
specification (guarantees a second pass over every server-side call site); logging without
tracing (discards a correlation the backend is already built for, and leaves "why was this
checkout slow" unanswerable across the service boundary).

The backend is already fully instrumented: `otelecho` on Echo, `otelpgx` on the Postgres
pool, an OTLP gRPC exporter, and `slog` injecting `trace_id`/`span_id` into every log
record (`pkg/logger/logger.go:35-45`). Two details make the frontend's participation
nearly free:

- The propagator is registered **unconditionally**, with the comment *"still honoured (and
  forwarded) even when this service is not exporting"* (`pkg/observability/tracing.go:55-58`).
  The API accepts W3C trace context today, with no collector running.
- The sampler is `ParentBased`: *"once an upstream service samples a request, every
  downstream span for it is kept too"* (`tracing.go:88-91`). The backend was written
  expecting an upstream service to become the trace root.

`OTEL_EXPORTER_OTLP_ENDPOINT` defaults empty in compose, so tracing is currently a no-op
with the plumbing deliberately in place.

**Two facts that constrain any answer**: Next's `logging` config is **development-only**
and does not affect production builds, so it cannot solve VPS logging; and in this major
version the gatekeeper file defaults to the **server runtime**, so a Node logger works
inside it — under the previous edge default it would not have.

**Emitter choice**: a JSON-first Node logger writing to standard output, with no worker-
thread transport — transports bundle badly under this framework, and shipping is the
container runtime's job, not the application's. The alternatives are a heavier logger with
no benefit here, an effectively unmaintained one, or hand-rolled JSON that would reimplement
the trace correlation for free elsewhere.

**Personal-data constraint**: FR-005p exists because the failure mode is silent. The guest
journey carries buyer and holder names, emails and phone numbers, and the natural instinct
once calls move server-side is to log request and response bodies — writing personal data
into logs on a self-hosted host with no retention policy, discovered later by someone who
did not cause it.

---

---

# Phase 0 Research — addendum, 2026-08-26

Covering the clarifications recorded in spec Session 2026-08-26: server prefetch with
browser hydration (FR-005r–u), the `not-found.tsx` mechanism (FR-026c), and
`components/ui/` becoming components-only (FR-028f). Library behaviour below was checked
against the current TanStack Query documentation, not recalled.

## R14 — What hydration actually guarantees, and the one API choice that matters

**Decision**: one `getQueryClient()` factory shared by both sides — on the server a **new
client per request**, in the browser a **singleton**. Server components prefetch into that
client and wrap their subtree in `HydrationBoundary state={dehydrate(queryClient)}`.

**The finding that changes the design**: `prefetchQuery` returns `Promise<void>`, **never
throws**, and `dehydrate()` **excludes errored queries by default**. A failed server
prefetch therefore ships an *empty* cache silently, and the browser re-fetches — painting a
loading state exactly where the page renders a server-side error today. That is a
behaviour regression FR-026 forbids, and it arrives without an error message.

So the two functions divide by responsibility, and this is the rule the plan carries:

| The page must… | Use | Why |
|---|---|---|
| branch on the outcome — 404 → `notFound()` (FR-026c), failure → error state (FR-026) | **`fetchQuery`** | it returns data and **throws**, so the page can distinguish missing from failed |
| merely seed a value it does not branch on (the gender list, an admin filter list) | **`prefetchQuery`** | graceful degradation is correct here: the browser retries through the query's own handler |

The library's SSR guide states this directly: prefetching never throws and dehydration
includes only successful queries, and "for critical data where failures should trigger
specific HTTP responses like 404 or 500, standard query fetching can be used". **This
resolves the item the clarification session left outstanding** — what a failed server
prefetch does — without a further decision from the user.

**Second finding**: `staleTime` and `refetchOnWindowFocus` are **one** setting, not two. A
focus refetch fires only when the entry is already stale, so FR-005t's 30-second window is
what makes the focus refetch observable at all, and `Infinity` would silently disable it.
The existing provider's `staleTime: 0` is the opposite failure: every hydrated query would
be stale on arrival and refetch on mount.

**Alternatives considered**:
- *Ship errors in the dehydrated state* (`shouldDehydrateQuery: () => true`) — rejected.
  Errors are not JSON-serialisable without custom serialisation on both sides, and the
  framework deliberately redacts server errors.
- *Non-awaited prefetch with pending queries dehydrated* (the streaming variant) —
  rejected **for now**. It changes what the route's shell covers and needs
  `shouldDehydrateQuery` configured; behaviour preservation is this refactor's bar, and
  awaiting keeps the existing suspend-to-`loading.tsx` behaviour (FR-024) unchanged.
- *Creating the client inline in each server component* — rejected: the defaults would
  drift from the browser client's, and FR-005t's freshness windows are exactly the kind of
  default that must not.

## R15 — What converts, and what it costs in endpoints

Sixteen server fetch sites exist today. Classified against FR-005r:

| Read | Sites | Verdict | Refetch handler (FR-005r-i) |
|---|---|---|---|
| Event listing | `events/(list)/page.tsx` | **hydrate** | new — `/api/events` |
| Ticket types + packages (quota) | `events/(journey)/[slug]/tickets/page.tsx` | **hydrate** | new — two handlers, one per key |
| Order detail / status | order + success pages | **hydrate** | exists — `/api/order/[orderNumber]` |
| Gender master list | order page | **hydrate**, session-long | new — `/api/ticket/genders` |
| Admin lists (events, orders, attendees, fees, social media) | 5 admin pages | **hydrate** | new — five, session-authorised |
| Event detail (journey chrome) | layout, `[slug]/page.tsx` | **props** — chrome, not live | none |
| Registration prereqs | register + its success page | **props** — fixed for the visit | none |
| Ticket lookup by code | `tickets/[code]/page.tsx` | **props** — see R16 | none |
| Admin event detail, admin event options | `admin/events/[id]`, filter dropdowns | **props** — single record / fixed list | none |

**Nine new route handlers** is the real cost of the change, and five of them are admin. That
is the number to weigh if the work is ever staged: the visitor half needs four.

**The admin trap**: admin lists are **search-param driven** (`lib/admin/list-params.ts`
feeds page, size, sort and filters). The query key MUST carry those params and the handler
MUST accept the same ones. A key that omits them serves page 1's rows for page 2 — a cache
hit that looks like a working list.

## R16 — Where a `not-found.tsx` can and cannot render

**Decision**: two boundaries in the visitor journey, not one — and the reason is the same
nesting rule that produced FR-024c for shells.

A `not-found.tsx` at segment X renders **inside** X's layout. The journey layout itself
raises `notFound()` when the event does not exist (`[slug]/layout.tsx:34`), so that raise
**cannot** be caught by a boundary at `[slug]/`: the layout that would frame it is the
layout that failed. It is caught above.

- `events/(journey)/[slug]/not-found.tsx` — for dead ends raised **below** the layout: a
  missing order, a missing registration. Renders inside the event chrome, so it can offer
  "back to this event" rather than a generic way out.
- The group boundary above — for a **missing event itself**.

**Inline dead ends to convert** (all render inside a 200 today): the order page and the
confirmation page (`OrderUnavailable`, both branches), and the register page
(`RegistrationUnavailable`). `WrongEvent` is raised too, per FR-026c.

**Measured afterwards, and it changes what the requirement can promise**: a dead end
raised from a **page** cannot set a 404 status once an ancestor layout has resolved — the
shell is already flushed. Three variants were built and run against the acceptance suite
(raise in the page; raise in `generateMetadata`; the route's own `loading.tsx` removed)
and all three answered **200** with the correct screen. A raise from a **layout** answers
404, which is why the missing-event scenario still asserts one. Recorded in FR-026c so the
next person does not spend the same three builds discovering it.

**Explicitly not in the inventory**: `/tickets/[code]`. That address is reached by *entering
a code*, so "no ticket with that code" is an answer to a query, not a broken link — a 404
would be wrong, and the inline result is correct. Recorded so a later contributor does not
"fix" it into a dead end.

## R17 — The `components/ui/` cleanup is a move plus one bundling trap

Four files leave `components/ui/`: `icons-data.ts` (8,787 lines), `brand-icons-data.ts` and
`brand-icons.tsx` (a `Record<string, IconType>`, no JSX) to **`lib/icons/`**;
`icon-picker.tsx` to **`components/icons/`** (FR-028f).

**The trap**: `icon-picker.tsx` imports the two data modules **both** statically and
through dynamic `import()`. The dynamic form is what keeps 285KB of icon data out of the
initial bundle. A move that rewrites those specifiers carelessly — or collapses them to one
static import — lands the whole file in the admin bundle, with no error and no test
failure. Bundle size before and after is the check.

**Second edge**: `components/ui` is named in FR-030's rule as the one shared layer both
audiences may import. `components/icons/` must be in that shared zone too, or the picker
becomes unreachable from the audience that uses it.

**Only importer outside the directory**: `components/icons/content-icon.tsx` takes
`BRAND_ICONS` — one specifier to repoint.

**The consequence nobody would predict from the request**: `icon-picker.tsx` is **550
lines** and exports **two** components (`IconPicker`, `Icon`) plus a type. It passes lint
today only because `eslint.config` turns `max-lines` and the one-component rule off for
`components/ui/**` — an exemption written for vendor-generated primitives. FR-028f's own
reasoning is that the picker is **not** one of those, so the move **takes the exemption
with it**: `components/icons/icon-picker.tsx` fails FR-033a and FR-033b on arrival, and the
commit gate refuses it.

Moving it therefore means splitting it, and the split is already legible in the file:
`IconPicker`, `Icon` and the internal `IconsColumnSkeleton` become three files, and
`useIconsData` becomes `hooks/useIconsData.ts` — cross-cutting, camelCase, matching its
export (FR-033e-vi, FR-033e-vii). Extending the `ui/**` exemption to `components/icons/**`
instead is the alternative, and it is rejected: it would re-grant a vendor-code exemption to
authored code, which is the reasoning FR-028f exists to correct.

**Order matters**: the data files must move **before or with** the picker. `*-data.ts` is
exempt from the ceiling by filename pattern rather than by directory, so those two travel
without a lint consequence — but the picker's dynamic `import()` specifiers point at them,
and a split picker that still imports `./icons-data` will not resolve.

## Summary of overturned claims

| Claim | Reality |
|---|---|
| Admin pages can convert before the cookie migration | Impossible — a server component has no `localStorage` to read (R10) |
| 6 client-redirect waits, all in one file | 5 in the page object; the 6th is the auth guard, in a spec file (R7) |
| The API-address lint backstop is ready | False-positives until `lib/env.ts` is split (R6) |
| The move re-roots 4 paths, 3 dependencies | Roughly double: UAT config, `uat/`, 6 scripts, 8 ignore patterns, 2 docs (R7) |
| 23 importers of the query module | 24 — the 24th uses a relative specifier and is the most load-bearing (R2) |
| Step-1 verification is playwright + vitest + tsc + eslint | Missing the one that fails: `next build` / the image (R8) |

# Phase 0 Research — addendum, 2026-08-27 (rebase onto `main`)

`main` gained one commit after this branch diverged: `8aac975`, implementing specification
`025-sold-status-breakdown`. It replaces the single derived `sold` figure on admin ticket
types and packages with one bucket per order status. Five clarifications were recorded on
2026-08-27 against the collision it creates; R18–R22 are what was verified before writing
them into the plan.

## R18 — The collision is two identifiers and four files, not a merge conflict

`main..HEAD` is 30 commits; `HEAD..main` is one. That one commit touches 41 files, and its
frontend half lands on paths this refactor abolished.

| What `main` adds | Where it lands here | Why it cannot merge as written |
|---|---|---|
| `frontend/components/admin/sold-breakdown.tsx` | `components/admin/ticket/sold-breakdown.tsx` | The contract is `components/<audience>/<domain>/`; an undomained file fails the directory gate (FR-031a) |
| `SoldBucket` in `frontend/lib/types.ts` (+30) | `types/ticket/` | `lib/types.ts` no longer exists — it was split into `types/<domain>/` at T-phase 7 |
| Edits inside `app/(admin)/admin/events/[id]/page.tsx` (+15) | `components/admin/ticket/ticket-types-section.tsx`, `packages-section.tsx` | That file was 489 lines and four components; the two sections it edits are now separate modules |
| `e2e/specs/*` (+424), `e2e/support/{api,db}.ts` (+43) | `frontend/__test__/` | The suite relocated at step 2 |
| `frontend/components/admin/{package,ticket-type}-form.test.tsx` | `components/admin/ticket/` | Colocation rule, already applied |

Two identifier collisions are the part that no rebase resolves mechanically:

- **Specification number.** Both sides claim `025` — `.specify/feature.json` disagrees
  across the two branches. `main`'s is merged, so this one yields (FR-054).
- **Constitution version.** Both sides minted **6.2.0** for different amendments. `main`'s
  6.2.0 is spec 024's; this branch's 6.2.0 begins a stack that now runs to 6.5.0.

**Verified read-only.** `e2e/support/db.ts`'s new `ticketsIssuedFor` is a `SELECT`, and its
own comment states the no-back-door rule. AGENTS.md's prohibition is not breached by the
scenarios being ported.

## R19 — 266 in-code citations point at the wrong document, and it has happened twice

Counted across `frontend/`, `backend/`, `.specify/` and `specs/`:

| Citation form | Files | Hits | Resolves to |
|---|---|---|---|
| `spec 023` | 202 | 266 | **`specs/023-master-data-cache/`** — a real, merged, unrelated specification |
| `spec 025` | 17 | 19 | Ambiguous after the rebase: two directories claim 025 |
| `spec 019` | 5 | 6 | Mixed — some mean `019-buyer-form-expiry-redirect`, some mean this refactor |

These are not stale, they are **wrong**. `frontend/eslint.config.mjs` alone carries 9, and
they are the strings the commit gate quotes back at a contributor when it refuses a commit:
"An admin component may not import a visitor one … (spec 023 FR-030)" sends the reader to
the master-data-cache specification. `specs/019-buyer-form-expiry-redirect/plan.md:218`
carries the same defect from the renumber before it — it describes "a parallel refactor
branch (`refractor/fe`, spec 019)", meaning this one.

**The pattern:** a merged specification's number is stable forever; an in-flight one's is
not, and this branch has now been renumbered three times (018→019, 019→023, 023→025, and
now 025→026). Every renumber silently invalidates every citation and nothing catches it.

**Decision:** cite this specification by **slug**, `frontend-architecture-refactor FR-0xx`,
which is the one part of its identity that has survived all four numbers (FR-054, SC-050).
Other specifications keep their numbers, because theirs do not move.

## R20 — The admin inventory read has two clean upstreams, so FR-005r-ii costs two handlers

FR-005r-ii hydrates the admin event-detail's *inventory* and leaves the editable record a
prop. What that costs depends on whether the inventory can be read without the event.

It can. Both endpoints already exist, and both already require the event:

- `GET /admin/ticket-types?event_id=<uuid>` — `backend/internal/event/admin_handler.go:30`,
  400 `CodeValidation` when `event_id` is absent
- `GET /admin/packages?event_id=<uuid>` — `backend/internal/event/package_handler.go:29`

Both carry the buckets. `ListTicketTypes` routes through `withSoldCounts`, which calls
`buildSoldBreakdown` per row (`admin_service.go:508`); the package list does the same at
`package_service.go:476`.

**The finding that removes the obvious objection:** `GetEventDetail` does not read ticket
types itself — it *delegates to `ListTicketTypes`* (`admin_service.go:77`). The embedded
`event.ticket_types` array and the list endpoint are therefore the same value from the same
code path. Reading the list directly introduces **no new upstream, no second accounting
rule, and no new staleness**; it removes the second source FR-005r forbids.

**Cost: two handlers and two query keys**, not one composite. `/api/admin/events/[id]/ticket-types`
and `/api/admin/events/[id]/packages`, both session-authorised and answering 401 without one
(FR-005r-i). A composite handler was considered and rejected: it would fan out to two
upstreams behind one key, so a change to either invalidates both, and the packages section
would refetch because a ticket type moved.

## R21 — The Redis layer under that refetch is invalidated by exactly the events FR-005u-i cares about

Both admin lists are cached: `cache.Through(ctx, s.cache, cache.TicketTypesAdminKey(eventID), …)`
at `admin_service.go:243`, and `PackagesAdminKey` at `package_service.go:52`. A 30-second
browser window stacked on an unbounded server cache would make FR-005u-i's promise empty —
the screen would announce a change it could not actually observe.

It does not stack, because both keys are scoped `cache.Event(eventID)` and every quota
movement invalidates that scope:

| Event | Invalidation | Site |
|---|---|---|
| A guest books (quota taken, order PENDING) | `InvalidateAfterCommit(ctx, s.cache, cache.Orders(), cache.Event(req.EventID))` | `order/service.go:282` |
| A free registration | same, on the target event | `order/registration_service.go:275` |
| Settlement, expiry or cancellation (quota returned) | `cache.Event(eventID)` per touched ticket type, then `s.cache.Invalidate(ctx, scopes...)` | `payment/service.go:825-840` |

The cache's own contract agrees: "Freshness comes from invalidating on commit, never from
expiry. The TTL is a backstop" (`pkg/cache/cache.go:9`).

**One degraded path to know about.** When `EventIDsForTicketTypes` fails, `payment/service.go`
logs and falls through to the TTL backstop — the admin lists are then stale for up to
`CACHE_TTL`. It is logged, not silent, and it is pre-existing rather than introduced here.

**Consequence:** the browser's 30-second window (FR-005t) is the only staleness layer that
governs, and a focus refetch genuinely observes a hold, a settlement or an expiry that
landed since the page opened. FR-005u-i is implementable as written.

## R22 — `main` amended the Constitution without versioning it

Commit `8aac975` rewrote the Critical Data Flow rule on derived sold counts at
`.specify/memory/constitution.md:1208` (+8 −3): a derived count must now be attributed by
the status of the order each counted line belongs to, reported per status and never merged.
That is binding text, materially narrowed.

It carries **no version bump and no Sync Impact Report**. `main`'s constitution still opens
at "Version change: 6.1.0 -> 6.2.0", which is spec 024's social-media amendment.

The rest of the Governance obligation *was* met — `ARCHITECTURE.md` (+8), `PRD.md` (+1) and
`SCHEMA.md` (+2) all moved in the same commit, as the clause requires. Only the version and
the report are missing, so the repair is additive: bump **6.5.0 → 6.6.0**, write the report,
adopt `main`'s rule text verbatim (FR-042a). MINOR is the right branch — an existing
requirement is tightened, no principle is removed.

## Summary of overturned claims — 2026-08-27 addendum

| Claim | Reality |
|---|---|
| The rebase is a merge-conflict exercise | Two identifier collisions (spec number, constitution version) that no merge resolves, plus four refilings (R18) |
| Renumbering is bookkeeping | 266 citations currently name a different, merged specification; it has already happened twice (R19) |
| Hydrating the admin inventory means re-plumbing the event payload | The event detail already delegates to the same list endpoint; reading it directly adds no upstream (R20) |
| A browser freshness window over a Redis cache stacks two staleness layers | Both admin keys are invalidated on commit by book, register and settle; TTL is only a backstop (R21) |
| `main` amended the Constitution | `main` changed binding text and did not record it (R22) |

---

## R23 — The flag inverts the default, so the target state is `◐`, not `○`

`cacheComponents` does not add a mode alongside static and dynamic; it makes **partial
prerendering the default rendering model**. A route then reports `◐` — "prerendered as
static HTML with dynamic server-streamed content" — and reports `ƒ` only where *nothing*
can be prerendered, which the documentation names as request-dependent route handlers and
dynamic metadata.

This corrects the shape of what the work is aiming at. The build listing that opened this
session shows 38 `ƒ`; the target is not 38 `○`, which was never reachable, nor 4 `○` and 34
`ƒ`. It is **4 `○`, the 17 route handlers `ƒ`, and the remaining pages `◐`** — each page
contributing whatever it can build once.

It also means FR-024f's benefit is measurable per route rather than in aggregate: a page
that reports `ƒ` after the flag is on is a page whose boundary is in the wrong place
(FR-024, FR-024g), and the mode is the evidence.

## R24 — The flag makes 17 files fail the build, and it is the flag that fails them

Every one of the 17 handlers under `app/api/**` exports `dynamic = "force-dynamic"`.

Under `cacheComponents`, a route segment that continues to export the legacy `dynamic`,
`revalidate` or `fetchCache` configuration **triggers a validation error**. The
documentation is explicit that this is intended as a guide rather than an obstacle — the
errors enumerate the segments needing migration — but the practical consequence for this
work is that **the flag cannot land in the same commit as nothing else**. Turning it on
breaks the build until all 17 exports are deleted.

Deleting them is correct rather than a workaround: pages and handlers are uncached by
default under the flag, so `force-dynamic` asserts what is already true. This is the same
reasoning FR-006f applied to the origin allowlist — a setting that names the default is not
protection, and its removal changes no behaviour.

## R25 — `no-store` stops being a per-call obligation and becomes the default

`lib/server/api.ts:251` sets `cache: "no-store"` on every request, and FR-004 exists
because forgetting it on one call site would silently serve stale inventory.

Under `cacheComponents` the fetch-level `cache` and `next` options are **replaced** by the
`"use cache"` directive: nothing is cached unless a scope opts in. FR-004's prohibition
therefore stops depending on every call site remembering an option and becomes a property
of the configuration — the failure mode it guards is no longer reachable by omission, only
by someone writing `"use cache"` over an inventory read.

This is a **strengthening**, and worth stating because it looks like a weakening: the
single `no-store` line becoming vestigial reads as protection being removed. FR-024f
already forbids `"use cache"` over the reads FR-004 names; that requirement is what carries
the rule once the option no longer does.

## R26 — The build already emits the machine-readable evidence FR-024h needs

`.next/prerender-manifest.json` exists in every build and carries `routes`,
`dynamicRoutes` and `notFoundRoutes`.

In the current build it contains exactly two entries — `/_global-error` and `/favicon.ico`.
**That emptiness is the defect, stated in a file, and it has been committed to disk on
every build for months.** Nothing read it.

So FR-024h's committed list does not need a new mechanism, only a reader. Two sources are
available and they are not equivalent: the manifest is stable and machine-shaped but does
not by itself distinguish `◐` from `○`, while the build's own stdout carries the exact
per-route glyph and is formatted for humans rather than parsers. Which to assert against is
an implementation choice this research does not settle; what it settles is that **the
evidence exists without instrumenting anything**.

## R27 — One interaction remains unverified, and it is deliberately left so

Whether enabling `cacheComponents` supersedes the development-only fetch cache — the layer
`serverComponentsHmrCache` governs, whose setting FR-024f removes — is **not documented in
either direction**.

It is left unresolved rather than guessed because the cost of being wrong is bounded and
visible: a developer reads a stale inventory figure after a hot refresh, which clears on
navigation or reload. FR-024f already names reinstating the setting as the stated fallback
rather than a reversal. Verify at landing 25 by editing a file after a purchase and
observing whether the figure moves.

## R28 — A custom build directory works with the standalone output, and rewrites `tsconfig.json`

**Verified by running it, not read from documentation.** `distDir` is a `next.config.ts`
field with no command-line flag, so it is driven from the environment
(`distDir: process.env.<VAR> ?? ".next"`) and both `next build` and `next start` read the
same configuration with the same variable set.

Three findings from the experiment:

- **`output: "standalone"` is unaffected.** The build produced `<distDir>/standalone/` with
  `server.js`, `package.json` and `.env` exactly as it does under `.next`. `next start`
  then served `/events` with **200** from the custom directory.
- **The application's `.next` is genuinely untouched** — its modification time did not move
  across the whole experiment. That is the property FR-038g-iii is for, and it is now
  measured rather than assumed.
- **The framework rewrites the application's `tsconfig.json`**, appending
  `<distDir>/types/**/*.ts` and `<distDir>/dev/types/**/*.ts` to `include` and reformatting
  the file's arrays. This was **not** anticipated and is the finding that decided where the
  directory goes.

## R29 — The output directory belongs inside `__test__/`, and the reason is R28's third finding

At the frontend root, the include entry R28 discovered is **live**: it would carry the
suite's generated route types into the program `next build` type-checks, which is the exact
exposure FR-038b and FR-038b-iii exist to close. Inside `__test__/`, the application's
existing `"exclude": ["node_modules", "__test__", …]` neutralises it, because TypeScript's
`exclude` filters `include`.

Two further checks confirm the placement costs nothing:

- **The suite's own compiler configuration does not sweep the directory.** Its `include`
  enumerates `__test__/specs/**`, `__test__/uat/**` and `__test__/support/**` plus the two
  Playwright configurations by name (FR-038b-ii), so a build directory beside them is not
  collected and needs no new exclusion.
- **The ignore rule has an established form to join.** The labelled suite section of
  `frontend/.gitignore` is already unanchored — `test-results/`, `blob-report/`,
  `.playwright/`, `node_modules/` — so one more entry there matches FR-038b-i's rule
  exactly.

The `tsconfig.json` edit still happens once. It is **landed deliberately** rather than left
to surface as an unexplained dirty file after every run.

## R30 — Per-spec-file client identity has a working precedent in the suite

The mechanism FR-038g-i needs is already in the suite, used once. `guest-purchase.spec.ts`
gives eleven guests eleven addresses with
`browser.newContext({ extraHTTPHeaders: { "X-Forwarded-For": … } })`, which works because
the frontend under test runs with `TRUST_PROXY_HEADERS: "true"` and the API with
`TRUSTED_PROXY_CIDRS` covering loopback — the pair the runner's own configuration calls
"the two halves of the address rule, and they only work as a pair."

Generalising it from one scenario to every spec file is a file-level declaration of the
same header rather than a new mechanism. **Address allocation must be deliberate**: the
`203.0.113.0/24` block is in use by the eleven-guest scenario and `10.0.0.0/24` by the
throttle rig's rotation scenarios, so per-file identities must not overlap either, or two
scenarios will silently share a bucket again — the failure this requirement exists to end.

The separate throttle rig on its own port is untouched; its isolation is by process, not by
identity.

## R31 — What the deleted runner script actually carries

`scripts/run-local.sh` does four things. Three move into the Playwright configuration
unchanged: build the frontend, start it on the suite's port, wait for it to answer. The
fourth is the one that matters — it holds a **hand-copied duplicate of the configuration's
frontend environment block**, with a comment requiring it to stay in step, including the
five payment sentinels whose absence makes spec 020's "the card shows none of this"
assertion pass vacuously.

Deleting the script removes the duplicate rather than the environment: the configuration's
own `webServer` entry already declares all of it. The script's remaining behaviour —
defaulting throttling off — is **not** carried over; FR-038g-i replaces it with per-file
identity, so the default run keeps the shipped thresholds in force.

**`reuseExistingServer` already supplies the deliberate skip.** Outside CI it is true, and
Playwright probes the URL before running a web-server command at all — so a server started
by hand on the suite's port means the build command never runs. The escape hatch FR-038g
promises therefore needs no new mechanism. The frontend entry's start-up timeout must
nonetheless be reviewed: it now has to cover a build as well as a boot.

## Summary of overturned claims — 2026-08-27, acceptance runner

| Claim | Reality |
|---|---|
| The suite runs a development server because that is a reasonable default | It ran one because the API address was baked at build time; that constraint lapsed with FR-005j-i and the comment in the configuration already conceded it (spec FR-005k) |
| A production build makes the shipped rate limits trip | The limits were always trippable; the development server hid it by being slow. The cause is one client identity shared by every scenario (R30) |
| Switching throttling off is the fix for that | The Constitution requires every non-refusal scenario to run in **both** modes; a default with it off exercises the shipped thresholds nowhere (spec FR-038g-i) |
| A custom build directory is a one-line configuration field | It also rewrites the application's `tsconfig.json`, which is what decides where the directory may safely live (R28, R29) |
| Where the build output sits is a matter of taste | At the frontend root it re-opens the type-check exposure FR-038b closes; under `__test__/` an existing exclusion neutralises it (R29) |
| Deleting the runner script loses the environment it sets | The configuration already declares all of it; the script holds a duplicate kept in step by a comment (R31) |

## Summary of overturned claims — 2026-08-27, rendering strategy

| Claim | Reality |
|---|---|
| The application is dynamic because its pages fetch data | One `connection()` in the root layout decided it for all 38 routes; the four that read nothing are dynamic too (R23, spec FR-023a) |
| Enabling the flag is a configuration one-liner | It fails the build until 17 legacy `force-dynamic` exports are deleted (R24) |
| The target state is a static application | Partial prerender is the flag's default; the target is 4 `○`, 17 `ƒ` handlers, the rest `◐` (R23) |
| Removing `no-store` weakens FR-004 | Uncached becomes the default; the prohibition stops depending on per-call-site memory (R25) |
| Pinning rendering mode needs new instrumentation | `prerender-manifest.json` has carried the evidence on every build; nothing read it (R26) |
| The allowlist protects deployed admin writes | It has been empty in every environment; the framework checks `x-forwarded-host` first (spec FR-006f) |

## R32 — The toolchain is already half-migrated, and the lockfiles prove it

**Decision**: FR-062 is treated as *finishing* a migration this repository has already
started by accident, not as starting one. That changes the risk profile of the landing
order, so it is recorded first.

**Evidence**, all from the working tree rather than inference:

| Fact | Where |
|---|---|
| `bun.lock` **and** `package-lock.json` are both committed | `frontend/` |
| Bun 1.4.0 is installed and on the default path; `bunx` resolves, `npx` does not | this machine |
| Node is installed but **only under nvm**, off the default path | `~/.nvm/versions/node/v26.5.1/bin` |
| The unit runner's configuration already carries a **Bun-runtime workaround** — zod 4's CJS entry is inlined because "`import { z }` arrives undefined under the bun runtime" | `frontend/vitest.config.mts` |

**Rationale**: the tests are already executed by Bun; what has not moved is the *framework*
they are executed under, the package manager the image uses, and the documentation. So
FR-063's risk is concentrated in the `vi.*` surface (R34, FR-064) rather than in whether
Bun can run this code at all — that question is already answered in the affirmative by a
suite that passes today.

**Alternatives considered**: treating the migration as greenfield and validating Bun against
the codebase first. Rejected as work already done: the workaround comment is the validation,
and it is dated.

**One consequence for sequencing**: because both lockfiles are live, `bun install` and
`npm ci` can currently produce different trees. The project already has a defect from
exactly this — `scripts/generate-icon-keys.test.ts` compares a checked-in catalogue against
the *installed* `lucide-react`, and fails as "2006 vs 2033 keys" when the tree drifts from
what the lockfile pins. Landing 33 removes the second lockfile before anything else moves,
so no later landing has to ask which tree it ran against.

## R33 — FR-058 fails 138 of 228 modules on the day it lands

**This is the finding that most changes the work.** Measured against the tree, applying
FR-057's exemption list:

| | Count |
|---|---|
| Modules in scope (`app`, `components`, `hooks`, `lib`, `providers`, `schema`, `services`, `store`, minus shells and `.d.ts`) | **228** |
| Of those, with **no colocated test at all** | **138 (61%)** |

By directory: `components` 70 · `app` 24 · `hooks` 22 · `lib` 16 · `schema` 3 · `services` 2
· `providers` 1.

**Decision**: FR-058's rule lands with a **committed baseline exemption list** naming those
138 files, and errors only outside it. The list may shrink and MUST NOT grow.

**Rationale**: FR-059 already made exactly this decision for coverage thresholds — pin to the
measured baseline so the gate catches a *regression* rather than the pre-existing state — and
the argument transfers without modification. Landing FR-058 as a plain `error` would make
`bun run lint` report 138 errors on its first run, which does not describe a repository in
violation so much as a rule introduced without a baseline. The failure mode is the one FR-059
names by name: a gate that refuses everything on day one is a gate contributors route around
with `--no-verify`.

**A subtlety worth stating, because it decides how the rule is verified**: the commit hook
runs ESLint through `lint-staged`, which passes **only staged files**. A pre-existing untested
module is therefore invisible to the hook until someone touches it — so the baseline is doing
less work at commit time than it appears to. It is `bun run lint` over the whole tree where
the 138 would surface, and that is the invocation the baseline exists for.

**Alternatives considered**:
- *Land the rule as a warning.* Rejected: FR-053's other five rules are errors, and a warning
  in a repository that runs `--max-warnings=0` is either an error with extra steps or ignored.
- *Backfill 138 tests first.* Rejected as a different project. It would also produce exactly
  the tests FR-034's own rule was written to distrust — written to satisfy a counter.

## R34 — Bun's documented Testing Library setup is the file this repo already wrote

**Decision**: `vitest.setup.ts` becomes the Bun preload with three changes and no
restructuring.

Bun's own guide prescribes registering happy-dom's `GlobalRegistrator` first and then loading
Testing Library **dynamically**, because "static imports are evaluated before the DOM
environment initializes, causing queries on the `screen` object to throw." That is precisely
what `frontend/vitest.setup.ts` does today, for the reason its own comment gives: "Install
window/document/localStorage before anything else imports React or the testing library, both
of which capture globals at module load."

What actually changes:

| Today | Under `bun test` |
|---|---|
| `await import("@testing-library/jest-dom/vitest")` | `expect.extend(matchers)` with `matchers` from `@testing-library/jest-dom/matchers` |
| `const { afterEach, beforeEach, vi } = await import("vitest")` | the same three from `bun:test`, with `vi.restoreAllMocks()` becoming `mock.restore()` |
| `setupFiles` in `vitest.config.mts` | `preload` in `bunfig.toml` |

**Rationale**: the DOM half of this migration is close to free, and saying so early keeps the
estimate honest — the cost is concentrated entirely in the 452 `vi.*` call sites (FR-064),
not in the environment.

## R35 — Turbopack is already in force; the React Compiler is the only real half of FR-067

**Decision**: FR-067's "adopt Turbopack" is a **verification**, not a change; only
`reactCompiler: true` is work.

Next.js 16 made Turbopack the default for `dev` **and** `build`, and its own upgrade guide
shows `package.json` with flagless `dev`/`build`/`start` scripts, "eliminating the need for
explicit CLI flags." This repository's build script is already a bare `next build`. So it is
already building with Turbopack, and the landing's obligation is to confirm that rather than
to add a flag.

**The React Compiler carries a cost this plan states rather than discovers.** Next's docs are
explicit that the stable `reactCompiler` option "may increase development and build compile
times due to its dependency on Babel." There is a Babel-free path —
`experimental.turbopackRustReactCompiler` — and it is **rejected**, on this specification's own
precedent: FR-006f and FR-024g removed both `experimental` blocks from `next.config.ts` after
arguing each one's case, and re-adding one to save build time in a self-hosted deployment with
no content-delivery layer would reverse that reasoning for a smaller prize than the one it was
applied to.

**Alternatives considered**: skipping the React Compiler entirely and taking only the version
bump. Rejected because the maintainer's answer named it explicitly; but note that it is the
one part of FR-067 that could be dropped later without touching anything else, since it is a
single config field.

## R36 — Next 16.3.3 is the current release

**Decision**: pin **16.3.3**, not `^16.3`. Confirmed against the npm registry's `latest`
dist-tag for `next`.

**Rationale**: this repository pins its framework exactly today (`"next": "16.2.12"`), and
FR-006's CSRF requirements were written against the **installed** documentation in
`node_modules/next/dist/docs/` per `frontend/AGENTS.md`. A caret range would let that
documentation drift out from under requirements that cite it.

**Obligation this creates**: the three framework behaviours FR-006 pinned — the
origin-versus-host check on server actions, that it does **not** extend to route handlers, and
the need for a stable action-encryption key on self-hosted standalone builds — MUST be
re-read in 16.3.3's own bundled docs during landing 38. They were verified against 16.2.12 and
are not assumed to carry across a minor.

## R37 — The Bun image does not run as a non-root user, and the current one relies on that

**Decision**: FR-066's unprivileged-user line is rewritten explicitly, not translated.

The current Dockerfile's comment says "node:alpine already provides uid 1000 `node`", and it
uses `USER node` with `COPY --chown=node:node`. Bun's official images **create** a `bun` user
at uid 1000 but do **not** switch to it — the Dockerhub image definition sets `WORKDIR
/home/bun/app` and leaves the container running as root. A literal port of the current file
would therefore silently start the production frontend as root.

What the landing must carry: an explicit `USER bun`, `COPY --chown=bun:bun` on all three
copies, and a `WORKDIR` decision — either keep `/app` and accept that it differs from the
image's convention, or adopt `/home/bun/app`.

**Open item for the landing, not resolved here**: whether `oven/bun:1.4-alpine` exists as a
tag and whether Bun's musl build is the right choice for this deployment. The specification
names the alpine variant; the plan requires it **verified before it is pinned**, with the
Debian slim variant as the fallback. This is a tag lookup, not a design question, and it is
cheap — but it is also the kind of thing that fails at image build time in someone else's
pipeline rather than here.

## R38 — What Bun coverage can and cannot express, consolidated

Everything FR-055–FR-060 depends on, in one place, from Bun's own configuration reference:

| Requirement | Expressible? | Key |
|---|---|---|
| Fail below threshold (FR-055) | Yes | `coverageThreshold` in `[test]` |
| Same run instruments (FR-056) | Yes | `--coverage` on the same invocation |
| Exclusion list (FR-057) | Yes | `coveragePathIgnorePatterns`, plus `coverageSkipTestFiles` |
| Untested files in the denominator (FR-057) | **No** | Coverage tracks only files that are **loaded**; there is no equivalent of an all-files option. This is what FR-058 exists to cover |
| Baseline thresholds (FR-059) | Yes, **two metrics** | `coverageThreshold = { lines, functions }`; no branch or statement coverage exists |
| lcov default, text on demand (FR-060) | Yes | `coverageReporter = ["lcov"]`, `coverageDir`, with `text` added by the human-facing script |

## R39 — `bun test` would collect the Playwright suite, and the current config predicted it

**Decision**: `bunfig.toml` MUST set `pathIgnorePatterns` covering `__test__/`, and this is a
required part of landing 34 rather than a tidy-up.

Bun's default discovery matches **`*.spec.{ts,tsx,…}`** as well as `*.test.*`. The acceptance
suite's ~20 files under `frontend/__test__/specs/` are named `*.spec.ts`. Left alone,
`bun test` would collect and attempt to execute the entire Playwright suite as unit tests.

The current `vitest.config.mts` describes this exact exposure and says the boundary should not
rest on the naming convention: its `exclude` entry keeps the suite out, and its comment notes
the specs "are `.spec.ts` rather than `.test.ts` so they do not match `include` today, but
relying on that leaves the boundary resting on a filename convention instead of a stated
rule." Under Vitest the convention held anyway. Under Bun it does not — the prediction becomes
a defect on the day the runner changes.

**One guard becomes unnecessary in the same move.** The other half of that `exclude` entry
exists because Vitest's root-anchored `node_modules/**` did not match a nested
`__test__/node_modules/`, and the runner collected `pg-protocol`'s vendored tests — 38 files
instead of 36. Bun's discovery "automatically ignores `node_modules` directories" without
being told to, so that guard is native and does not need porting. Recorded so nobody
reintroduces it as a mystery pattern.

## R40 — Playwright runs under Bun; the blocker was `Module._extensions`, not the shebang

> **Rewritten 2026-09-01.** The original R40 concluded that Node had to be retained and that
> "there is no upgrade available that changes this, so it is not a wait-and-retry." Both
> claims were wrong, and the second was the more expensive: it told future readers not to
> re-test. The corrected finding and the reasoning error are both recorded below.

**Decision**: FR-065 is met with **Node absent from `PATH` entirely**. Three changes are
required, and the original investigation reached only the first.

**The failure.** With Node absent, `bun run test:e2e` dies parsing its own configuration:

```
50 | const scaled = (ms: number) => Math.round(ms * slowFactor);
                       ^ error: Expected ")" but found ":"
    at frontend/playwright.config.ts:50:19
```

TypeScript annotations in a `.ts` file — syntax Bun parses natively every day. The parse
error is a symptom, and the original investigation stopped one step too early in tracing it.

**Actual mechanism**, established by isolated repro. Playwright 1.62.1 *does* detect Bun and
correctly skips registering its own ESM loader — `playwright/lib/common/index.js`:

```js
function installTransformIfNeeded() {
  registerESMLoader();                                  // returns early: if ("Bun" in globalThis) return
  if (loaderChannel) { installCJSHooks(); return; }     // loaderChannel undefined under Bun
  const extensions = Module._extensions;
  for (const ext of [".ts", ".cts", ".tsx", ".jsx"])
    extensions[ext] = extensions[".js"];                // ← clobbers Bun's native TS loader
}
```

Having handed TypeScript off to Bun, it then falls through and points `.ts` at the
plain-JavaScript loader. Bun honours `Module._extensions`, so the raw TypeScript is compiled
as JavaScript. Two-line repro, no Playwright involved:

| Under `bun -e` | Result |
|---|---|
| `require("./playwright.config.ts")` | loads fine |
| `Module._extensions[".ts"] = Module._extensions[".js"]` first | the identical 3-error output |

**Why the shebang story looked right.** `#!/usr/bin/env node` is real, and Node-on-`PATH` does
fix the symptom — but by routing around the clobber rather than by supplying a transform Bun
lacks. Two observations that seemed to confirm the shebang are equally consistent with the
clobber, so neither discriminated: `bun --bun playwright test` fails identically (the clobber
happens whoever spawns it), and stripping the annotation "fixes" it (a JS file has nothing to
mis-parse). The lesson is procedural: *the fix working does not confirm the mechanism.*

**The fix.** `frontend/package.json` had no `"type"` field, so `requireOrImport` took its CJS
branch into the clobbered loader. `"type": "module"` routes config and specs through
`import()`, which never consults `_extensions`. Renaming only the config to `.mts` is **not**
sufficient — the config then loads but all 9 spec files still fail. Pinning `_extensions[".ts"]`
with a no-op setter does not work either: Bun disengages its native loader as soon as the entry
is touched, even when the assignment is blocked.

**Two further blockers the original never reached**, because the loader failure masked them —
the run died before server start-up. Both are un-migrated leftovers from this very refactor:

- `webServer` gateway-stub ran `node --experimental-strip-types __test__/support/gateway-stub.ts`.
- `webServer` frontend ran `npm run build && npm run start`. With Node gone, `npm` goes too, and
  the run fails at `Exit code: 127` — nothing to do with TypeScript.

**Measured result**, Node not on `PATH`: **153 passed cache-on, 139 cache-off, both exiting 0**,
5.4 minutes each — identical to the Node baseline re-measured the same day, and marginally
faster.

**A false regression worth recording.** An intermediate run showed 5 failures in
`rate-limit.spec.ts` and briefly looked like a Bun defect under load. It was a stale
`api-throttle` process on port **8102** left by an earlier run: `reuseExistingServer` adopts a
live listener instead of spawning one, an adopted process pipes no output, and it died
mid-run. Diagnostic tell — `[api-throttle]` appears **0 times** in an adopted run and ~104
times in a healthy one. See the hazard note in `AGENTS.md`.

**What this means for the release note.** Bun 1.4's "Playwright now runs on Bun" holds. The
obstacle was a Playwright bug, so unlike the original conclusion this **is** a wait-and-retry
candidate: a future Playwright that skips the `_extensions` assignment under Bun would remove
the `"type": "module"` dependency.

**Alternatives considered**:
- *Strip TypeScript from the configuration and specs.* Rejected — it would de-type an entire
  test tier to satisfy a runtime preference, and `tsconfig.e2e.json` exists to type-check it
  (FR-038b-ii). No longer necessary in any case.
- *Rename the config to `.mts`.* Insufficient; verified — fixes the config, not the specs.
- *Pin `Module._extensions[".ts"]`.* Does not work; verified.
- *Retain Node.* Rejected — it was only ever load-bearing through the clobber.

**Consequence for the image (FR-066): none, and the case is stronger.** The container never
ran Playwright, and Node is now not a developer or CI prerequisite either.

## R41 — `vi.resetModules()` has no equivalent, but a query suffix does the job

**Decision**: the five `resetModules` sites become `importFresh()`, one helper in
`frontend/lib/test/globals.ts`, which appends a unique query suffix to the specifier.

`bun test` has no module-registry reset. It does cache modules **by resolved specifier**, and
a query string makes a different specifier — so the module is evaluated from scratch with its
module-scope state reinitialised.

**Verified by probe rather than assumed**, because "it probably re-evaluates" is exactly the
kind of belief that produces a test asserting nothing:

| Import | Result |
|---|---|
| the same specifier twice | shared state — a module counter returns 1 then 2 |
| suffixed twice (`?fresh=1`, `?fresh=2`) | **fresh each time** — the counter returns 1 and 1 |

**One trap, and it decides the helper's signature.** A dynamic import inside the helper
resolves relative to **the helper**, not to the caller — so `importFresh("./query-client")`
from `lib/query-client.test.ts` would resolve to `lib/test/query-client` and fail, or worse,
silently find something else. Callers therefore pass the `@/` alias, which Bun resolves
through `tsconfig.json` paths. Confirmed working, including that two suffixed imports of
`@/lib/query-client` really do produce different `getQueryClient` singletons.

**Alternatives considered**: restructuring the module so its singleton is injectable rather
than module-scoped. Rejected for this migration — it changes application code to suit a test
runner, and the singleton is deliberate (FR-005r).

## R42 — `mock.module` is process-global, and `--isolate` is therefore mandatory

**This is the most dangerous difference between the two runners, and the pilot found it only
because three files ran together.**

`vi.mock` was scoped per test file: each file got its own module graph. **`mock.module` is
global to the test process and persists across files.** Bun's own documentation states that
`mock.restore()` deliberately does *not* undo a `mock.module` override.

**How it surfaced.** Three migrated files, each green **alone**. Run together:

```
SyntaxError: Export named 'useRouter' not found in module 'next/navigation.js'
```

`logout.test.ts` replaces `next/navigation` with `{ redirect }`; `verify-card.test.tsx` needs
`useRouter` from the same module. Last registration wins, and which one that is depends on
**file order**.

**Decision**: `bun test` MUST be invoked with **`--isolate`** — "run each test file in a fresh
global object". With it, the same three files report **10 pass / 0 fail**; without it, 8 pass
/ 1 fail / 1 error.

**Note the count moved too — 9 tests without, 10 with.** The broken file aborted before its
tests ran, so the failing run also *under-reported the total*. That is the shape this whole
migration is most exposed to: a suite that quietly runs fewer tests and still looks like a
result.

**Why this matters beyond the pilot**: 73 `mock.module` sites across 64 files, and
`next/navigation` is mocked with a different shape in many of them. Without `--isolate` the
suite's outcome depends on file ordering — which is the definition of a flaky gate, and it
would have been discovered somewhere far less convenient than a three-file pilot.

**`--parallel` implies `--isolate`**, so adopting parallelism later does not silently undo
this. `--no-isolate` must never be combined with it here.

## R43 — `mock.module` reaches already-imported modules, and self-importing inside a factory deadlocks

Two findings from the rewrite itself, both established by probe. The first **corrects the
reasoning recorded in FR-064**; the second cost an afternoon and is not documented anywhere.

### The hoisting fear was largely unfounded

FR-064 rejected a compatibility shim because "a shim cannot reproduce hoisting, so all 73
mock sites would register **after** the module under test was already imported — tests that
pass while mocking nothing." Measured, that is not what happens:

| Shape | Mocked? |
|---|---|
| dependency used at **call time**, static import placed *before* `mock.module` | **yes** — Bun rewires the live binding |
| value **captured at import time** (computed during module evaluation) | **no** — it holds the real value |

So registration order rarely matters, and the 73 sites needed no restructuring on this
account. **FR-064's decision still stands** — one toolchain, and no permanently-frozen fake
`vi` API — but it stands on those grounds, not on the hoisting argument, and the requirement
should say so rather than rest on a claim the evidence contradicts.

The narrow case is real and worth keeping in mind: a module that computes something from a
mocked dependency *at import time* will see the real one.

### Self-importing inside the factory deadlocks — silently

Vitest's factory receives an `importOriginal` helper for the common "keep the real module,
replace one export" shape. Bun supplies no such argument, and the obvious translation is a
trap:

```ts
import { ApiError } from "@/lib/server/api";          // statically imported…
mock.module("@/lib/server/api", async () => ({
  ...(await import("@/lib/server/api")),              // …then imported again in its own factory
  apiFetch: (...args) => apiFetch(...args),
}));
```

**This hangs forever.** Not an error, not a timeout — the process produces its banner and
stops, so a CI run would sit there until something killed it. All **ten** `app/api/**/route.test.ts`
files did exactly this, and every one of them hung; every page test passed, which is what made
the pattern visible.

**The condition is specific**, and getting it wrong wasted a hypothesis: a self-import inside
a factory for a module that is **not** otherwise imported does *not* hang — it fails cleanly.
It is the combination of a **static import at the top** and a **self-import in the factory**
that deadlocks. Verified both ways, in isolation.

**The fix**: spread the namespace that is already imported, and drop the `async`.

```ts
import * as actualLibServerApi from "@/lib/server/api";
mock.module("@/lib/server/api", () => ({
  ...actualLibServerApi,
  apiFetch: (...args) => apiFetch(...args),
}));
```

Applied to 24 files. The module is loaded once, the factory is synchronous, and there is no
re-entry into the registry it is currently writing to.

## R44 — Three real behaviour differences the rewrite exposed, none of them a code defect

After the mechanical rewrite, 840 of 843 passed. All three failures were the runner behaving
differently from the one it replaced, and all three are worth knowing before the next surprise.

### The timezone is UTC, where the previous runner inherited the machine's

`bun test` resolves `Intl.DateTimeFormat().resolvedOptions().timeZone` to **UTC**; the machine
is WIB (+0700). `toDateTimeLocal` formats in local time, so a fixture of `2026-09-02T02:00:00Z`
rendered `02:00` instead of the expected `09:00`.

**Decision: pin `process.env.TZ = "Asia/Jakarta"` in the preload** — which is *stricter* than
what came before. Inheriting the machine's zone is the worse behaviour: it made these
assertions pass here and fail for any contributor in another zone, and nobody could see which
zone the suite depended on. Pinning makes the assumption explicit. Bun honours a runtime
assignment to `process.env.TZ`, verified.

### A stub ledger unwound in `afterEach` cannot be asserted mid-test

`session.test.ts` stubbed `NODE_ENV` twice and asserted in a `finally` that the variable had
returned to its original value. The helper unwinds in the preload's `afterEach`, which runs
*after* the `finally`. The test now calls `restoreAll()` itself before asserting — the intent
("this test leaks no NODE_ENV") is unchanged and is now actually tested.

### `waitFor` starves the timer queue

The sharpest of the three, and it would have been very hard to guess. A component re-arms a
button through `setTimeout(…, 1000)`; the test waited for it inside
`waitFor(…, { timeout: 3000 })` and the button never re-enabled.

**Measured, not inferred**: a `setInterval(700)` placed inside that wait fired **exactly once,
at t = 13939ms**. While `waitFor` polls, this runner does not interleave the timer queue, so
the countdown the test is waiting for cannot advance. Raising the timeout does not help — it
starves for longer.

Two fixes were tried and rejected on evidence before the third worked:

| Attempt | Outcome |
|---|---|
| Raise the `waitFor` timeout | Still fails; also hit Bun's **default 5s per-test timeout**, which is separate from the `waitFor` budget |
| `jest.useFakeTimers()` + `advanceTimersByTime` after the click | No effect — the `setTimeout` was already scheduled with the real timer before the fake ones were installed |
| **Await the delay directly, outside `waitFor`** | **Works.** Timers are prompt when nothing is polling over them |

The assertion is unchanged; only the waiting is. Note the general shape for anyone porting a
similar test: `waitFor` is safe for anything driven by a **promise**, and unsafe for anything
driven by a **timer**.

## R45 — `bunfig.toml`'s `coverageReporter` silently overrides the command line

**Decision**: do NOT set `coverageReporter` in `bunfig.toml`. Choose the reporters per
invocation, in `package.json`.

FR-060 wants two behaviours from one runner: `lcov` at every commit (a 200-row table is
output contributors learn to skip past) and the human-readable table **on demand** from the
named coverage script. The obvious encoding — `coverageReporter = ["lcov"]` in the config,
`--coverage-reporter=text` on the script — does not work.

**When `bunfig.toml` sets `coverageReporter`, the CLI flag is ignored.** Not merged, not
overridden — ignored, with no warning. Measured:

| Configuration | `--coverage-reporter=text` on the CLI |
|---|---|
| `coverageReporter = ["lcov"]` in bunfig | **no table printed** — silently dropped |
| key absent from bunfig | table printed as asked |

This inverts the usual precedence, where a command-line flag beats a config file, and it is
the kind of difference that produces a "we have coverage" belief with no way to read it.
`coverageDir`, `coverageSkipTestFiles` and `coveragePathIgnorePatterns` stay in the config —
they are policy and belong there; only the reporter selection moves out.

**One exclusion found by reading the first report rather than by predicting it**: the
preload, `bun-test.setup.ts`, was measuring itself and appearing in its own output. It is
harness, not subject, and is now on the ignore list beside `lib/test/**`.

## R46 — `coverageThreshold` is per-file and silent, so the global floor is enforced elsewhere

**Decision**: do not use the runner's `coverageThreshold`. Enforce FR-059's global floor in
`frontend/scripts/check-coverage.mjs`, against the lcov artifact the run already writes.

**Two defects in the built-in option, and the second is worse than the first.**

*It is applied per file.* Measured on `services/`: the directory aggregates **78.14%** of
lines and still fails a `0.50` threshold, because one file in it sits at **16.67%**. A
per-file floor set low enough for the least-covered file is not a floor; set high enough to
mean anything, it refuses every commit. FR-059 pins a **global** baseline, deliberately.

*It reports nothing when it trips.* The run prints a green test summary — `843 pass, 0 fail`
— and exits 1 with no message naming a metric, a file, or a number. That took a while to
diagnose precisely because the failure looks like success with a bad exit code.

**The replacement** sums `LF`/`LH` and `FNF`/`FNH` across `coverage/lcov.info`, compares the
two ratios against `scripts/coverage-baseline.json`, and names what failed:

```
coverage: lines 91.58% is below the floor 93.00% (15701/17144). Add tests, or raise
the floor deliberately in scripts/coverage-baseline.json and say why.
```

### The two reporters disagree, over the same files

The text table and the lcov artifact cover **the same 163 files** — the exclusion list is
honoured by both — and still report different figures:

| Source | Lines | Functions |
|---|---|---|
| text table | 90.68% | 92.12% |
| lcov | 94.06% | 87.03% |

No attempt is made here to say which is "right". What matters is that **the floor is derived
from the source the gate actually reads** — lcov — because a baseline taken from one and
enforced against the other is a gate calibrated against a number nothing checks.

### The measurement drifts, so the floor sits below it

Three consecutive runs: lines **94.08 / 94.06 / 94.06**, functions **87.18 / 87.03 / 86.88**.
The function metric moves ~0.3pt with parallel worker scheduling. Floors are pinned at
**0.93 lines / 0.86 functions** — below the lowest observed run, not at the measurement. A
floor set at the exact figure would fail intermittently, which is a flaky gate rather than a
strict one, and flaky gates get bypassed.

**One consequence worth stating**: with ~1pt of headroom, small regressions do not trip the
gate. Removing 18 tests from one file cost 0.37pt and passed. That is the price of not being
flaky, and it is why FR-058's structural rule — which has no tolerance at all — is the other
half of the mechanism rather than a nicety.

## R47 — The React Compiler found a real bug, and the build could not

**This is the landing that justified FR-067's separability rule, and it justified it by
failing.**

Enabling `reactCompiler: true` turned the acceptance suite red: **six scenarios, all in
`free-registration.spec.ts`, identical in both cache modes**. Deterministic, not flaky.
Everything else was green — build exit 0, `tsc` 0 errors, lint 0, 846 unit tests passing,
route modes unchanged. **Not one of those gates could see it.**

The symptom was user-visible and serious. The registration review dialog rendered every
field LABEL — "Full Name", "Email", "Phone Number" — and **no values**. A guest would
confirm a free registration without seeing a word of what they had typed.

### The cause was ours, not the compiler's

`components/visitor/order/registration-form.tsx` read its values with
`form.getValues()` **during render**. That reads react-hook-form's mutable internal store;
it is not a tracked dependency, so nothing tells React the output is stale when the guest
types. It is a Rules of React violation, and it was already in the tree.

Under plain React it worked **by accident**: the component re-rendered for unrelated reasons
and happened to re-read the store on the way past. The compiler removed the accident —
memoising on the dependencies it can legitimately see, it reused output computed while the
fields were still empty.

So the compiler did not break the form. **It stopped the form from being accidentally
correct**, which is what a compiler that assumes the Rules of React is supposed to do.

### The fix splits the read by context

| Context | Read | Why |
|---|---|---|
| render | `useWatch({ control })` | a subscription, so the value is a real dependency — correct with or without the compiler |
| submit handler | `getValues()` | inside an event handler the synchronous read of the authoritative store is exactly right, and there is no render to invalidate |

That split is deliberate and is commented as such, because it looks like an inconsistency
and will otherwise be "tidied" into one or the other. `useWatch` returns a deep-partial, so
the four review rows take `?? ""` — honest rather than a cast: a field the guest has not
filled genuinely has no value.

**It was the only such violation in the codebase.** Three other forms already read
reactively; this one was the outlier. Verified by search, which is why the blast radius was
one spec file rather than the whole suite.

### The sequence mattered as much as the fix

FR-067 requires the compiler to land alone. Applied here, that meant four steps rather than
one:

| Step | Result |
|---|---|
| compiler ON, no fix | **6 failed** — the bug, isolated |
| compiler OFF, fix applied | **17 passed** — the fix is correct on its own merits |
| compiler ON, fix applied | **17 passed** — the compiler is clean once the violation is gone |
| full suite, both cache modes | the gate |

Had the fix and the re-enable landed together and gone green, the combination would be known
to work and **nothing would be known about why**. Had it gone red, there would have been two
suspects — exactly the situation the separability rule exists to prevent.

### What this says about the trade

FR-067's cost was measured at **+34% build time** (16.5s → 22.1s compile). Against that, on
its first run it surfaced a shipping defect in a guest-facing flow that four test tiers, a
type checker and a linter had all missed. That is not an argument that the compiler is worth
it in general — but it is the concrete return on this particular bill, and it belongs beside
the cost.

**One dependency the plan did not anticipate**: `reactCompiler: true` fails hard until
`babel-plugin-react-compiler` is installed explicitly — `Failed to resolve package
babel-plugin-react-compiler while attempting to resolve React Compiler`. Next does not bundle
it. R35 recorded the abstract "depends on Babel"; this is what that means. It is a
devDependency, which the image's build stage installs — but a build stage that installed only
production dependencies would fail here, far from any clue.

## R48 — The Bun image runs as root unless told otherwise, and the tag exists

Two of Landing 41's open items, settled by running them rather than by reading about them.

**`oven/bun:1.4-alpine` exists.** It pulls. The Debian-slim fallback R37 held in reserve is
not needed, and the specification's named tag stands.

**The image runs as root**, which is the half that would have shipped quietly:

| Question | `oven/bun:1.4-alpine` |
|---|---|
| default user | **`uid=0(root)`** |
| does a `bun` user exist? | yes — `uid=1000(bun) gid=1000(bun)`, unused |
| WORKDIR | `/home/bun/app` |

The base being replaced, `node:24-alpine`, both provided uid 1000 `node` **and** the previous
Dockerfile switched to it. These images create the user and then **do not switch**. Porting
the old line by swapping one name for the other — the obvious edit, and the one a reviewer
would wave through — would have put the production frontend back on root with nothing
anywhere to notice it.

Hence `USER bun` is written as a deliberate line with its reasoning attached, the three
copies take `--chown=bun:bun`, and the smoke check asserts `id -u` is not 0 rather than
trusting the Dockerfile says so. A `USER` line is easy to lose in a rebase; an assertion is
not.

**WORKDIR stays `/app`** rather than adopting the image's `/home/bun/app`. Nothing outside
the Dockerfile references either path — `docker-compose.yml` builds from context with no
mounts — so this is the smaller diff, and the standalone copy paths are unchanged.

# Phase 0 Research — addendum, 2026-09-17 (refusals that reach the reader)

Five clarifications were recorded on 2026-09-17 after a ticket-type save showed nothing at
all. R49–R57 are what was verified before planning them. Nothing here was run in a browser;
every claim below was read from the tree, and the three that could only be inferred say so.

## R49 — The silence is two faults meeting, and neither is visible alone

**Decision**: fix both halves (FR-016a, FR-016b), as clarified.

The API half: `checkEventWindowWithin` and `checkSalesWindowWithin`
(`backend/internal/event/admin_service.go:596-628`) raise `INVALID_DATE_RANGE`, which
`Numeric` files under `400001` beside `VALIDATION_ERROR` (`backend/pkg/apperr/apperr.go:208`),
and attach the **parent event's dates** as `data`. `time.Time` serialises as a string.

The frontend half: `actionFailure` treats every string in a `400001`'s `data` as a field
message (`frontend/lib/server/action-result.ts:167-190`) and, having found any, returns
`fieldErrors` **instead of** `message` (`:72-74`). The ticket dialog then calls `setError`
on `event_start_date`/`event_end_date`, names no input carries
(`components/shared/event-detail/ticket-form-dialog.tsx:137-140`).

Each half is defensible in isolation — context in `data` is a reasonable API habit, and
"field errors replace the banner" is a reasonable form habit — which is why neither review
caught it. The audit found the same meeting on five more surfaces (R55).

**Alternatives considered**: backend-only and frontend-only, both rejected in the
clarification itself.

## R50 — "Its own number" means registered, not unique

**Decision**: FR-019a's test enforces **no fall-through**: every declared `Code*` constant
appears in a `case` of `Numeric`. Codes that share a number on purpose keep sharing it.

62 codes are declared. Four have no case and render the status-only default:

| Code | Raised as | Renders today | Registered as |
|---|---|---|---|
| `SLUG_NOT_UNIQUE` | 400 (`event/admin_service.go:675`) | 400000 | **400010** |
| `ORDER_NOT_PAID` | 400 (`notification/service.go:305, 338`) | 400000 | **400011** |
| `EVENT_HAS_ORDERS` | **400** (`admin_service.go:185, 199`) — its comment at `apperr.go:238` says 409, which is false | 400000 | **400008**, joining `TICKET_TYPE_HAS_ORDERS` and `PACKAGE_HAS_ORDERS` |
| `PACKAGE_COMPOSITION_LOCKED` | 409 (`event/package_service.go:275`, `admin_service.go:411`) | 409000 | **409022** |

Plus two numbers FR-019b needs: `LEADERBOARD_ACCOUNT_TAKEN` (new) at **409023**, and
`INVALID_CREDENTIALS` moved out of the `401001` group to **401003** (R54).

`EVENT_HAS_ORDERS` joins `400008` rather than taking a number of its own because the
comment block above that case is literally about "something already depends on this", and
excluded this code only on the false belief that it was a 409. It stays a 400:
`order/admin_handler_test.go:476` and `frontend/__test__/specs/admin-console.spec.ts:579`
both pin the status. `apperr_test.go:108` pins the wrong number and changes.

**Why not unique numbers.** Read literally, "its own number" splits the `400001`, `401001`,
`404001` and `400008` groups, and the frontend branches on every one of them:
`lib/api-error.ts:25` (not found), `components/gate-keeper/admission-panel.tsx:22`
(`400001` window refusal), `lib/server/action-result.ts:58` (the field map itself),
`services/auth/sign-in.ts:129`. Splitting `400001` would also take `TICKET_TYPE_NOT_ON_SALE`
out from under the booking flow's deliberate "someone was a bit faster" copy
(`lib/ticket/availability.ts:124-138`). The fault the clarification named is the fall-through
to a number no client knows; uniqueness is a different property with a large blast radius
and no reported defect. The specification's wording is aligned to this reading.

**Not fixed here, recorded**: codes whose number disagrees with the status they are raised
with — `CodeValidation` as 409/404 (`order/admin_service.go:460-565`,
`auth/organisation.go:627`, `auth/lifecycle.go:462`), `INVALID_DATE_RANGE` as 409
(`ticket/service.go:290, 401`), `FORBIDDEN` as 409 (`points/service.go:619`). None of them
is silent, `admission-panel.tsx:18-22` relies on one, and a test that failed on them would
refuse this change on day one. The exception is `CodeInternal` raised as **503** when the
object store is off (`event/assets.go:86, 115, 150`, and — found by `/speckit-analyze` —
`points/handler.go:261` and `points/ledger.go:558`, the tenant sale's document upload and the
proof viewer's read): each reaches the reader as the generic line while
`OBJECTSTORE_UNAVAILABLE` (503003) exists and is already speakable, so those five sites
switch codes.

**Alternatives considered**: unique numbers everywhere (rejected above); registering only
the four found, with no test (rejected in clarification — this is the third drift).

## R51 — The registry test reads the source, not a list

**Decision**: a `go/ast` test in `backend/pkg/apperr` that collects every `Code*` identifier
from `apperr.go`'s const declarations and every identifier in `Numeric`'s case clauses, and
fails naming each declared code missing from the cases.

A hand-kept slice is the mechanism that has already failed: `TestBadRequestCodesAreDistinct`
(`apperr_test.go:146-155`) lists 7 codes and misses `400008`, `400009` and the `400001` group;
`TestNumericRegistry` misses `409008`–`409010`, `403001` and `503001`. The ast approach is
the repository's existing idiom — `cmd/api/architecture_test.go:37-80` walks the tree with
`go/parser` — and it is structural, so `CodeInternal`'s explicit `500000` (equal to the
default) and `TERMS_MISSING`'s status-dependent case both pass, where a value test
(`!= status*1000`) would flag the first and cannot know the second's status.

**What it cannot see**: codes passed as string literals. Two exist, `"DATABASE_UNAVAILABLE"`
and `"CACHE_UNAVAILABLE"` (`cmd/api/ops.go:55, 110`), on operational endpoints no reader
sees, pinned at 503000 by `ops_test.go:190`. They are left as they are and named in the
test's doc comment, rather than widening this change into the ops surface.

**Shown red first**: delete one case from `Numeric` and watch the test name it.

## R52 — The field map's keys and values, site by site

**Decision**: every `400001` `data` value becomes a sentence; context leaves `data`. Keys
already equal the request's JSON names everywhere except one deliberate case, kept.

Already conforming: `event/admin_dto.go:443`, `event/admin_event_scope.go:271`,
`order/dto.go:619, 631`, `order/service.go:733, 793, 831`,
`points/visitor_service.go:342, 349, 466`, `points/story.go:138`.

**The kept exception**: `gender` and `attendees[i].gender`, where the request field is
`gender_id` (`order/dto.go:320-322`, `registration_dto.go:101-104`, `service.go:852`). The
comment there is right — the guest sees a gender select, and the identifier is a submission
detail — and the frontend's field is `gender` (`visitor-form.tsx:207`). Five Go tests pin it.
The specification names it as the documented exception rather than forcing a rename and a
mapping to arrive back where it started.

**What changes** — the house voice is the one already used where these are good ("Date of
birth cannot be in the future.", "Use 1–20 letters, digits, hyphens or underscores."):

| Site | Today | Becomes |
|---|---|---|
| `event/admin_service.go:600` (sales) | `event_end_date`: a time | `sales_end`: "Sales must end by the time the event ends." |
| `admin_service.go:622` (admission) | `event_start_date`, `event_end_date`: times | `event_start` and/or `event_end` — only the offending bound: "Must fall within the event's own dates." |
| `event/brand.go:49` | "must be #RRGGBB or #RRGGBBAA" | "Enter a colour as #RRGGBB or #RRGGBBAA." |
| `auth/organisation.go:539-577` | "must be zero or more", "not applicable…", "must be at least 1", "must be INHERIT, UNLIMITED or FIXED", "must be LIFETIME, DAY…" | a sentence each, in the reader's terms (not the enum's) |
| `organisation.go:587-608`, `auth/lifecycle.go:416, 431`, `lifecycle_handler.go:147` | "required" | "A name is required." / "A code is required." / "A username is required." — the message each site already carries |
| `lifecycle.go:441` | "too_short" | "A password must be at least %d characters." |
| `lifecycle.go:464` | "already taken" | "That username is already taken. Usernames are unique across every event." — identical to `username-field.tsx:129` |
| `lifecycle_handler.go:282`, `points/handler.go:1262` | "required" | the site's own message, already a sentence |
| `points/handler.go:522, 602, 776` | "must be a number" | "Enter a valid {label}." / "Enter an amount of points." |
| `points/handler.go:550, 555` | "is required" on `tenant_rule` paths | **no data** — a whole-document contract failure no input owns |
| `points/settings.go:168` | a separate `detail` fragment | the refusal's message, which is already a sentence; the `detail` parameter goes |
| `points/ledger.go:185, 197, 220` | "required", "must not be zero" | "Name the visitor's email address." / "An adjustment of zero changes nothing." / "Say why this adjustment was made." |
| `ledger.go:233` | "no ticket at this event" | "That address holds no ticket at this event, so it has no balance to adjust." |
| `ledger.go:291` | "exceeds the current balance" | `delta`: "Deduct no more than the visitor's current total." — the message names the figure |
| `points/ranking.go:418, 489, 494` | "must be after the start", "must fall inside the event's dates" | "The leaderboard must end after it starts." / "The leaderboard must start (end) inside the event's own dates." |

**Who breaks**: `points/ledger_test.go:435` asserts `{"reason":"required"}`;
`event/admin_service_test.go:567` asserts only `NotNil` and is tightened to the new keys. No
acceptance scenario asserts a raw value: `event-admin.spec.ts:1221` matches "event" in the
body and survives, `:1686` matches the `delta` key, which does not move. Frontend unit mocks
carrying old values (`services/admin/brand.test.ts:49, 56`, `brand-form.test.tsx:112, 120`,
`services/admin/leaderboard.test.ts:65, 74`, `services/admin/staff.test.ts:122`,
`lib/server/action-result.test.ts:31-44`) do not fail, and are updated so they stop
documenting a shape that no longer exists.

**Alternatives considered**: moving context into the message as RFC3339 text, as
`ticket/service.go:292` does. Rejected for these sites — it is exactly the "raw" SC-064
forbids — and the date sentence is instead the form's to write (R56).

## R53 — `actionFailure` keeps the message, and filters what is not a sentence

**Decision**: the validation branch always returns `message` beside `fieldErrors`; and
`mapFieldErrors` drops a value that contains no letter or parses as an RFC3339 timestamp.

No test asserts `message` is absent (`action-result.test.ts:59` checks `fieldErrors`
undefined in the no-field case, unaffected; the service tests `toEqual` on `fieldErrors`
only). But **shipping the change alone is visible**: the RHF loops' `if (result.message)`
would add a banner above correct inline errors, and tenant, booth and edit-user would add
one behind their dialogs. It lands with the shared piece (R55), whose display rule decides
when the message shows.

The filter is defence, not the fix. FR-016a removes the one known producer, but the failure
it guards is the one this whole addendum is about — a context value rendered as though it
were a message — and the message is always kept, so dropping a non-sentence loses nothing.

**Bypasses**: `services/auth/change-password.ts:33-63` and
`services/points/visitor/change-username.ts:32-35, 57-71` build their own failures, and every
action's local zod branch returns `fieldErrors` with no message (e.g.
`save-ticket-type.ts:54-62`). The first two are rewritten under FR-019b; the zod branches need
nothing, because a client-validated field is by construction one the form renders.

## R54 — The wrong messages, one cause each

**Decision per bullet of FR-019b:**

| Case | Cause | Fix |
|---|---|---|
| Expired session reported as a wrong password | `INVALID_CREDENTIALS` (`auth/service.go:190`) and `UNAUTHORIZED` (`auth/middleware.go:79, 97`) are both `401001`; `change-password.ts:54-58` maps every `401001` to the password field, including `requireAdminSession`'s own throw | `INVALID_CREDENTIALS` → **401003**. `sign-in.ts:129` adds it to the codes whose message it shows; `change-password.ts` maps only `401003` to the field and lets `401001` through `actionFailure`. The status stays 401, so the login lockout, which counts 401s on `/auth/login` only (`signin_guard.go:109`), is unchanged; `ARCHITECTURE.md` names the status, not the number, and does not move |
| Gate read failure reported as "Ticket not recognised" | bare `catch {}` (`app/(gate-keeper)/gate-keeper/(workspace)/[code]/page.tsx:56-60`), and no `error.tsx` in the operator route groups | a shared mapping in `lib/server/scan-refusal.ts`: `404001` → not recognised, `401001` → login with the expiry stated, anything else rethrown to a new `error.tsx`. `scan-refusal.ts:23-32` records the same gap on the till and booth scan pages for the same missing boundary, so all three take the mapping |
| Expired visitor identity shown a generic line | `change-username.ts:40, 53` returns `identify: true` with no message; the dialog ignores it. The story mission form's redirect (`mission-form.tsx:120-125`) cannot be copied: the dialog is already on that page, and `leaderboard-experience.tsx:85` seeds `openIdentify` once | an `onIdentify` prop; the page closes the rename dialog and opens identification |
| Rate limiter's own text | `pkg/httpx/rate_limit.go:49-62` sets no deny handler, so echo answers "rate limit exceeded", which `429001` being speakable passes straight through | a deny handler raising `RATE_LIMITED` with the sentence booking already uses, "Too many attempts. Please wait a moment and try again." (`lib/ticket/availability.ts:51-61`). It fixes every limiter mount at once — booking, availability, registration, checkout, staff login, and the three visitor limiters (`cmd/api/main.go:549-791`). The lockout, stream caps and resend keep their own sentences. Nothing asserts the old text (`rate-limit.spec.ts:104, 247` and `rate_limit_test.go:54, 77` check codes) |
| Fee value `1,5` reported as "Invalid request body." | `pkg/money/money.go:57` returns a plain error, so `encoding/json` cannot attach a field; the four fee handlers discard the bind error (`order/admin_handler.go:176, 194, 246, 272`) | `Money.UnmarshalJSON` returns `*json.UnmarshalTypeError`, whose `Field` the decoder fills; a small `httpx` helper turns that into `400001 {value: "Enter a number, like 1.5."}` at the four sites. **Not a frontend schema**: `save-fee.ts:13-18` records that the fee form deliberately has none, because the API owns fee rules |
| Leaderboard-link clash names the wrong reason | `leaderboardAccountTakenError` (`event/social.go:521-524`) reuses `SOCIAL_PLATFORM_ALREADY_LINKED`, and `social-links-card.tsx:42-47` overrides by code | new `LEADERBOARD_ACCOUNT_TAKEN` → 409023, its own copy in the card. The genuine 409008 path and its tests (`social_test.go:146`, `event-social.spec.ts:336`) are unchanged |

## R55 — One piece, told what the form renders

**Decision**: a pure `splitFormErrors`, a `useFormErrors` hook over it, and a
`FormErrorAlert` over `StatusAlert` (`components/ui/feedback.tsx:19-49`). **The form passes
the names it renders**, matched exactly or as a path prefix (`attendees` covers
`attendees.0.email`).

The inventory: 58 non-test files import `@/services/`; 51 import values. Classified, they
fall into six handling styles — the RHF `setError` loop (5), a `useState` map with the
message routed **outside** the dialog (4), key chains that read chosen keys then the message
then a fallback (9), message-only (5, including the free registration form), code branching
(7), and non-form row actions (14). The styles are why the failures are scattered: each one
loses errors in a different way.

**Why an explicit list.** Deriving it from a zod schema's `.shape` fails on the ground
floor — only 5 forms have one, none of the `useState` forms do, and the keys are not the
error slots: `isVisible` is a switch with no slot, and a range renders
`salesStart ?? salesEnd`, hiding the second. RHF's `control._names.mount` is internal and 13
forms are not RHF. An explicit list is also the only one that works for the create-user
wizard, which passes the **current step's** names — and on a refusal naming an earlier step,
returns to that step rather than printing a field error on Confirm.

**Display rule**: the message shows when anything is unplaced or nothing was placed; when
every field error landed on an input, the message is left out, so "Some fields are missing
or invalid." never sits above errors that already say which fields.

**Hosts**: `hooks/useAction.ts` (the FR-015c non-form hook) and `hooks/useBlockAction.ts`
derive their `error` through `splitFormErrors(result, [])`. The piece is **not** hosted inside
`useAction`: that would push forms back onto an action-calling hook, which FR-015b forbids.

## R56 — The window sentence is the form's to write

**Decision**: the API keys the refusal to `event_start`/`event_end`/`sales_end` with a
sentence carrying no dates (R52). The ticket form's placement for those three names renders
FR-016d's sentence from the event it already holds, **when the values it holds are outside
that event**; otherwise it shows the API's sentence.

The API cannot write the dates: it does not know the reader's display zone, and the
frontend formats in the browser's (`lib/format/date-time-local.ts:46-50`, no pinned zone).
The "otherwise" is not decoration — if the event was moved in another tab after the dialog
opened, the dates the form holds are stale, the form's own check passes, and the only honest
sentence is the API's.

**Format**: the range trigger's, `DD/MM/YYYY, HH.mm`, joined with **" — "**
(`components/ui/date-picker.tsx:326-330`). The specification's example used an en dash; it is
aligned to the control the sentence sits under.

**No client pre-check before submit.** It would show the sentence earlier, but the
acceptance scenario would then exercise the client check and never the server path this
defect actually travelled. The picker bound (R57) is the prevention; the server refusal is the
thing pinned.

**Alternatives considered**: a new code for this refusal carrying the dates as data
(rejected — a second channel for a field error the field map already carries, and it
reintroduces context in `data` under another number); the API formatting dates in
`APP_TIMEZONE` (rejected — wrong for any reader whose browser is elsewhere).

## R57 — The date picker is day-granular on purpose, and the purpose was already broken

**Decision**: `min`/`max` accept `YYYY-MM-DDTHH:mm` as well as `YYYY-MM-DD`. The day part
keeps driving the calendar; on the bound's day the merged value is clamped, in both the
calendar's and the time columns' `onChange`. Day-only strings behave exactly as today. Only
the ticket form's call sites pass datetimes.

The props documentation says day granularity is deliberate, and gives the condition:
"any server rule that pairs with this has to be day-granular too, or it refuses what this
control invited the reader to choose" (`date-picker.tsx:62-70`). `checkEventWindowWithin`
compares exact times, so the condition was never met — which is how the reported refusal was
reachable at all: picking the event's first day keeps the previous time through
`mergeDateAndTime` (`date-time-local.ts:59`), and 00:00 precedes a 09:00 start. The comment
changes with the behaviour.

Blast radius: `package-form-dialog.tsx:228`, `leaderboard/event-time-dialog.tsx:157, 170`,
`event-form.tsx:341` and `shared/date-range-filter.tsx:88` keep day-only bounds.
`ranking.go:478-480` checks the leaderboard in whole days, so its dialog is the case where
day-granular is correct and stays.

## R58 — Six scenarios arranged through the API, and one arranged through the clock

**Decision**: every SC-064 scenario extends a spec file that already has a client identity;
no `CLIENT_SUBNETS` entry is added.

| Scenario | File | Arrangement |
|---|---|---|
| Ticket window stranded | `admin-event.spec.ts`, beside "one dialog creates and edits a ticket" (:909) | `createSellableEvent` (`support/api.ts:148`), then `updateEvent` (`:230`) moving the event **later** — +40d/+41d — because sales are checked before admission on update (`admin_service.go:385-390`); edit only the name. The comment at `:925-941` saying this rule is Go-only is rewritten |
| Free registration refused | `free-registration.spec.ts` | **the gender route cannot be arranged**: genders are migration-seeded master data with no admin write (`order/handler.go:45`, `SCHEMA.md:145-148`), and cached. The date of birth can: `page.clock.install` three days ahead, enter a date of birth two days ahead in UTC — the browser accepts it, the API refuses "Date of birth cannot be in the future." `page.clock` has no prior use in the suite; that nothing else on the page misbehaves under an advanced clock is **unverified** |
| Leaderboard start outside | `event-admin.spec.ts`, "The leaderboard duration" (:1187) | `setLeaderboardWindow` (`support/staff.ts:423`), then `updateEvent` moving the event later by at least two days (the check is whole days). Pressing Save unchanged reaches the refusal: the dialog re-sends both stored values |
| Deduction over a moved balance | `event-admin.spec.ts`, "An admin adjusts points from the leaderboard" (:1514) | open the dialog at balance N; `adjustPoints(…, -k)` (`support/points.ts:19`); deduct d with N−k < d ≤ N. That the live push leaves the dialog open is **unverified** in a browser, so the scenario asserts it |
| Duplicate slug | `admin-event.spec.ts`, beside `:1402` | `createEvent` twice; type A's slug into B's form |
| Delete with orders | `admin-console.spec.ts`, beside `:562` (which asserts only the API) | `bookAsAnotherGuest` (`api.ts:444`). No package — that guard runs first with different words. Deterministic: the has-orders check precedes the `event_point_settings` foreign key that likely breaks every other delete |

FR-019b's covered-flow fixes add four more, in files that already exist: change-password
under an ended session (`profile.spec.ts`), a gate read refused for a reason other than an
unknown ticket (`gate-keeper.spec.ts`), a leaderboard-link clash (`event-social.spec.ts`), and
a fee value of `1,5` (`event-fees.spec.ts`). Their arrangements are named in the plan and are
**not yet verified**; each is confirmed when authored, and one that cannot be arranged
through the API is recorded in the specification with its reason, not approximated.

**Added after `/speckit-analyze`** — six more reachable audited paths, because Principle VIII
requires a failing-first scenario for each fix in a covered flow and the clarification promised
one per reachable path: a ticket type in a package that stops selling (`admin-event.spec.ts`,
`createPackage` at `support/api.ts:309`); a blank tenant name and a blank booth
points-per-visitor (`booth-management.spec.ts`); a username taken between the check and Create
and a user deleted while being edited (`user-management.spec.ts`, `createTenantUser` at
`support/staff.ts:234`); a decimal in a whole-number point setting (`point-settings.spec.ts`).
Two of them are the fee `1,5` defect again: `bindBooth` cannot name the numeric field that
failed, and `wholeNumberProblem` (`schema/points/settings.ts:145`) accepts `2.5` for a
whole-number field the server then cannot decode. All three files already have client
identities.

**Selectors**: never a bare `getByRole("alert")` — Next's route announcer is always present
(`admin-event.spec.ts:886-888`). A field error is the `role="alert"` span inside the `<label>`
that wraps the control (`components/ui/field.tsx:34-66`); a form-level one is scoped to its
dialog or form. Every scenario asserts `toHaveText` on the words.

**Found, and not fixed here**: the date-of-birth check disagrees with the browser about
"today" — the API compares midnight UTC with `time.Now()` (`registration_dto.go:96-100`), so
a guest east of UTC entering today's date early in their morning is refused. The scenario
uses the disagreement; it does not endorse it.
