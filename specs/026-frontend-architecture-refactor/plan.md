# Implementation Plan: Frontend Architecture Refactor

**Branch**: `refractor/fe` | **Date**: 2026-08-13 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/025-frontend-architecture-refactor/spec.md`

## Summary

Move the frontend's data boundary from the browser to the application server, and give the
codebase a directory contract that a build can enforce.

Today the browser calls the Go API directly for every read and every write, the admin's
bearer token sits in `localStorage`, and the admin area is guarded by a React effect that
runs after the page has already been delivered. 14 of 21 route files are client
components. This work makes `page.tsx` server-rendered throughout, moves every write into
a server action, replaces the effect-based guard with a request-time gatekeeper, and puts
the admin credential in an `HttpOnly` cookie — closing the cross-site request forgery
exposure that cookie introduces, rather than inheriting it.

Alongside that, the tree regroups by domain (`components/<audience>/<domain>/`,
`lib/<domain>/`, `types/<domain>/`, `schema/<domain>/`), files are capped at one exported
component and 500 lines, the acceptance suite relocates from `e2e/` to
`frontend/__test__/`, and a commit-time gate keeps all of it true.

**No user-visible behaviour changes.** Success is measured by what stays identical.

Two consequences reach outside `frontend/` and are the most likely to be discovered late:
the Go API must stop trusting a forwarded-address header from arbitrary callers while the
application server starts sending one (FR-005c/d), and the API address stops being a
build-time value baked into the image, which changes the compose file, the Dockerfile, the
deploy script and the README together (FR-005i).

## Technical Context

**Language/Version**: TypeScript 5 · React 19.2.4 · Next.js 16.2.12 (App Router).
Backend unchanged: Go 1.24+ / Echo v4.

**Primary Dependencies**: TanStack Query 5.101.4 (retained, but only against this
application's own endpoints — **6** of 44 hooks survive), React Hook Form 7.83, Zod 4.4.3,
Tailwind CSS 4, Base UI 1.6 / shadcn primitives. The state-management library was
considered and declined (FR-032). New dependencies: a commit-hook manager, a staged-file
runner and a formatter (development only), plus a structured logger and trace-context
propagation for the observability seam (FR-005l–q) — the only addition that reaches the
running server.

**Route gatekeeper**: `proxy.ts` is the framework's own convention in this major version
(`middleware.ts` is deprecated and renamed), and it **defaults to the Node.js runtime**.
That is what makes cookie handling, address forwarding and server-side logging possible
inside it at all; under the previous edge default none of the three would work.

**Storage**: PostgreSQL and Redis, both reached only by the Go API. The frontend gains one
piece of client-visible state it did not have: an `HttpOnly`, `SameSite=Lax` session
cookie replacing the `localStorage` token.

**Testing**: three tiers, unchanged in number (Constitution, Technology Stack — Testing).
**`bun test` for unit and component tests** (Vitest removed at landing 36), colocated
beside their subjects — **843 tests across 97 files in ~21 s**, which is what makes running
the full suite on every commit affordable. That figure depends on `--parallel`: with
`--isolate` alone, which is mandatory, the same suite takes **131 s**. Playwright 1.62.1 for the acceptance gate, relocating to `frontend/__test__/`.
Go unit and database-backed tests unaffected.

**Target Platform**: server-rendered web application, self-hosted via Docker Compose,
built as a standalone output.

**Project Type**: web application — Next.js frontend plus Go API, in one repository.

**Performance Goals**: meaningful content on the event list, event detail and admin order
list appears sooner than today on a throttled connection (SC-013), measured against a
baseline taken before work starts. A guest request to a public route performs **zero**
session reads (SC-037). An order-page view issues **one** fetch of that order, not two
(SC-041).

**Constraints**:
- Event, ticket-type and quota reads must not be served from any reusable render cache —
  live inventory (Constitution, Technology Stack — Frontend; Principle VII).
- A prerendered shell may contain no availability figure, price, order status or ticket
  state (FR-025).
- No cache call and no gateway call inside an order-writing transaction (Principles IV,
  VII) — unchanged by this work, but the acceptance suite verifies it either way.
- The acceptance suite must pass with the cache enabled **and** disabled.
- Behaviour preservation is the acceptance bar, including the fee-presentation rule, the
  five ticket-validation outcomes with their precedence, and ticket-vs-event dates
  (FR-040).

**Scale/Scope**: 131 TypeScript files today across 21 route files, 56 client components,
36 test files. The refactor touches essentially all of them. Known aggregate modules to
decompose: `lib/queries.ts` (635 lines, 47 exports), `lib/types.ts` (496),
`visitor-form.tsx` (673 lines, 6 components), `app/(admin)/admin/events/[id]/page.tsx`
(489 lines, 4 components).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

**Constitution version at time of planning**: 4.1.0.

| Principle | Applies? | Assessment |
|---|---|---|
| I. Modular Monolith | Indirectly | Backend untouched. The frontend adopts the **same domain vocabulary** (`event`, `order`, `payment`, `ticket`, `admin`) so one set of names spans both halves (FR-033e-ii). |
| II. Domain Isolation | Indirectly | No backend change. The frontend gains an analogous boundary — `components/admin/**` and `components/public/**` may not import each other (FR-030), enforced mechanically like `cmd/api/architecture_test.go` does for Go. |
| III. DTO Isolation | No | No wire contract changes. The server API wrapper preserves the existing numeric envelope (FR-003). |
| IV. Transactional Integrity & Idempotency | No | No change to booking, checkout or webhook handling. Settlement remains something only a gateway webhook can cause. |
| V. Payment Gateway Abstraction | No | Untouched. |
| VI. Guest-First MVP Scope | **Yes** | Guest journey must work with no account and no session (FR-010, SC-038) — and now **stronger**: public routes evaluate no session at all (FR-010a). No out-of-scope feature is introduced; the declined state library is recorded rather than adopted. |
| VII. Cache as Disposable Read Accelerator | **Yes** | The API's server-side cache is unaffected. The frontend must not introduce a *second* cache over live inventory: `no-store` semantics move from the browser fetch to the server fetch (FR-004), and prerendered shells carry no inventory (FR-025). |
| VIII. End-to-End Acceptance Coverage | **Yes — heaviest gate** | See below. |

**End-to-end acceptance (Principle VIII) — always applicable, never omit this row:**

- [x] **Does this feature touch a flow covered by `e2e/`?** Yes — **all three** spec files.
  - `e2e/specs/guest-purchase.spec.ts` — order-step redirects move from client-side
    `router.replace` to server-side redirects issued before render (FR-010d–f). Any
    assertion that waits for a client-side hop or a loading state changes.
  - `e2e/specs/admin-console.spec.ts` — admin login moves from a `localStorage` token to
    an `HttpOnly` cookie (FR-006), and the route guard moves from a React effect to a
    request-time gatekeeper (FR-007).
  - `e2e/specs/cache-refresh.spec.ts` — reads move from browser to server, so *what
    observes* invalidation changes even though the invalidation itself does not.
- [x] **New user-visible flow?** None. This is behaviour-preserving by construction
  (FR-039). New *scenarios* are still required, because several new requirements are
  defined by things that must **not** happen and no existing test would notice losing
  them: a cross-origin forged write is rejected (SC-032), an `EXPIRED`/`CANCELLED` order
  is not forwarded to confirmation (SC-040), a guest journey completes with no session
  cookie ever present (SC-038), and the admin credential is unreadable by page script
  (SC-002).
- [x] **Bugfix in a covered flow?** Not a bugfix — but FR-005c fixes a defect this
  refactor would otherwise *introduce* (per-address rate limits and the 10-per-address
  payment-stream cap collapsing onto one address). SC-021 must be shown failing against
  the naive implementation before the forwarding is added, per the same discipline
  Principle VIII applies to bugfixes.
- [x] **Behaviour change under `E2E_CACHE_ENABLED=false`?** No behavioural difference is
  intended, and the suite must pass in both modes at every landing — including the landing
  that relocates the suite itself, where a green run is the only evidence the move
  preserved it (FR-038e, SC-009).

**Gate result at Phase 0: PASS.** One item requires an amendment rather than a deviation,
and it is scheduled rather than waived: Principle VIII names `e2e/` by path and the
Technology Stack testing bullet names `e2e/package.json`, so relocating the suite requires
the Constitution amendment enumerated in FR-042. Per Governance that amendment carries
`ARCHITECTURE.md`, `PRD.md` and `SCHEMA.md` with it. It is authored after this plan, so it
records what shipped rather than what was intended.

## Constitution Check — post-design re-evaluation

*Re-run after Phase 1. Design did not introduce a new violation; it surfaced two things the
Phase 0 gate could not have known.*

**Result: PASS**, with the same single scheduled amendment.

| Finding from design | Effect on the gate |
|---|---|
| A **third runtime category** was needed — read-only route handlers for the payment stream and QR image (FR-006d-i). Neither a server component nor a server action can host a streaming or binary response. | No principle affected. It strengthens Principle VII compliance: proxying the QR image keeps "generated on demand, nothing stored" true while removing the API's address from the browser. |
| The **middle test tier** was absent from the original spec (FR-034a/b). Three existing unit tests cover the mechanism being deleted; ~25 more render client components that become server components. | **Principle VIII adjacency.** The Constitution says the acceptance suite "does not replace" the lower tiers. Migrating coverage upward into `__test__/` would have violated that quietly. Now explicit: tests move with their subjects or state where the behaviour is covered instead. |
| The **observability seam** was admitted (FR-005l–q) and its infrastructure excluded. | Principle VI scope discipline respected — the seam is additive and removable; the collector, retention and alerting are deferred to their own specification rather than smuggled in. |
| `lib/env.ts` must be **split before** the API-address lint rule can be enabled. | No principle affected; a task-ordering constraint, now step 0. |
| The move converts a **dormant type error into a broken container build**. | Principle VIII: the acceptance gate must be green at every landing. Step 0 fixes it before the move, so no landing is red for a reason unrelated to its own change. |

**Principle VIII, re-answered post-design.** All three spec files still change, and the new
scenario list is now concrete rather than aspirational — Scenarios 2, 4, 5 and 8 in
[quickstart.md](./quickstart.md) cover the four requirements defined by absence. The
sequencing table places the suite's relocation at step 2, so every later landing is
verified by a suite already living in its final home.

**Complexity**: unchanged — the three entries below remain, and design added none.

## Project Structure

### Documentation (this feature)

```text
specs/025-frontend-architecture-refactor/   # → 026 at landing 19 (FR-054)
├── plan.md                          # This file
├── research.md                      # Phase 0 — 22 findings, 11 overturned claims
├── data-model.md                    # Phase 1 — 12 runtime + structural entities
├── quickstart.md                    # Phase 1 — 14 validation scenarios
├── contracts/                       # Phase 1
│   ├── directory-contract.md        #   the tree, import rules, lint enforceability
│   ├── server-boundary.md           #   API wrapper, server actions, 11 route handlers
│   ├── session-and-gatekeeper.md    #   cookie, proxy.ts scope, CSRF, login contract
│   └── refusals.md                  #   added 2026-09-17: field map, registry, form errors, lint gate
├── checklists/
│   └── requirements.md              # Spec quality checklist (21/21)
└── tasks.md                         # Phase 2 (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

The target tree below **is** the deliverable of FR-028 — it is the contract the lint step
enforces (FR-029, FR-030, FR-033b), not an illustration.

```text
frontend/
├── __test__/                   # Acceptance suite, relocated from repo-root e2e/.
│                               # Shares frontend/package.json (revised 2026-08-18)
│   ├── playwright.config.ts    # cwd paths corrected: ../../backend and ..
│   ├── .gitignore              # Moved verbatim — NOT folded into frontend/.gitignore
│   ├── specs/                  # Local profile
│   ├── uat/                    # UAT profile
│   └── support/                # Shared fixtures, gateway stub, API arrangement
├── app/
│   ├── (admin)/                # page.tsx server components throughout
│   ├── (visitor)/              # + loading.tsx / prerendered shells
│   │                           # + not-found.tsx where the inherited one misfits (FR-026c)
│   └── api/                    # THIRD CATEGORY (FR-006d-i): read-only route handlers.
│       ├── .../status/         #   proxies the SSE payment stream (FR-005g)
│       ├── .../qris.png/       #   proxies the QR image (FR-005h)
│       └── <hydrated reads>/   #   the refetch path for every hydrated query (FR-005r-i)
│                               #   Neither a page nor an action can host these.
├── instrumentation.ts          # Startup registration point (FR-005q)
├── components/
│   ├── ui/                     # Vendor-shaped primitives ONLY — EXEMPT from the
│   │                           # one-component rule. Components, never data (FR-028f)
│   ├── icons/                  # Shared icon components, incl. the picker — NOT exempt
│   ├── layout/                 # Page chrome — cross-cutting, not a domain (FR-028c)
│   ├── admin/<domain>/         # event | order | ticket | payment | admin
│   └── visitor/<domain>/       # event | order | ticket | payment
├── providers/
├── schema/<domain>/            # Zod schemas, shared by server action + client pre-check
├── lib/
│   ├── server/                 # Server-only. Unreachable from client components (FR-029)
│   │   └── api.ts              # The ONLY caller of the Go API
│   ├── client/
│   │   └── api.ts              # Same name, same signature; THIS app's endpoints only
│   ├── icons/                  # Generated icon data + BRAND_ICONS map (FR-028f)
│   ├── <domain>/               # Domain helpers, grouped (FR-033e-i)
│   ├── query-key.ts            # One definition, shared by actions and hooks (FR-005b)
│   ├── constant.ts
│   └── <shared>.ts             # format, env, utils — no domain, stay at root (FR-033e-iii)
├── hooks/                      # Cross-cutting hooks at the root (camelCase files)
│   └── <domain>/               # Interactive reads + hydrated queries, one per file
├── services/<operation>/       # Server actions
├── types/<domain>/
├── store/                      # ARRIVES EMPTY — a placement rule (FR-032)
└── proxy.ts                    # Route gatekeeper; scope declared, not defaulted (FR-010b)
```

Unit tests sit beside their subject throughout (FR-034) — already the practice for all 36
existing test files; this makes it enforced rather than customary.

**Structure Decision**: Web application, existing `frontend/` + `backend/` split retained.
The frontend's internal layout is replaced wholesale by the contract above. The backend
keeps its structure; it receives exactly one change (FR-005d, narrowing which callers may
assert a forwarded address). The repository-root `e2e/` directory ceases to exist.

## Implementation Sequence

Derived in [research.md R10](./research.md). The order matters more than usual here,
because the acceptance gate must stay green at every landing **and the gate itself moves**.

An earlier proposed order put admin server components before the cookie migration. The
review rejected it as **impossible**, not merely risky: a server component rendering an
admin page has nothing to authenticate its upstream fetch with, because the token exists
only in browser storage and the session reader returns `loading` when there is no window
(`lib/auth.ts:60-76`). The cookie migration is a hard prerequisite for every admin server
component.

| # | Landing | Verification gate |
|---|---|---|
| **0** | Fix the latent `settleOrder` arity error; split `lib/env.ts` | Both are blockers, not cleanups — see below |
| **1** | Formatter baseline, one commit, nothing else (FR-048) | Re-running the formatter produces zero changes (SC-020) |
| **2** | Relocate the acceptance suite + every exclusion + ignore rules + docs | Suite green from its new home in **both cache modes**; `next build` green; image builds (SC-009, SC-029) |
| **3** | Deployment inversion (FR-005i) + address forwarding (FR-005c/d). **Adds** the server-side variable; does **not** remove the published one — see below | SC-021 shown **red first**, then green |
| **4** | Session → cookie; gatekeeper; login server action | SC-002, SC-032, SC-034; the existing guard-redirect assertion still green |
| **5** | Admin pages → server components; list filters → search params (FR-032d) | Admin console suite green |
| **6** | Public reads → server components; route handlers for stream and QR | Guest journey green |
| **7** | Order-step redirects → server-side (FR-010d–f) | SC-039, SC-040 |
| **8** | Domain regrouping, file splits, lint rules, commit gate | SC-008, SC-014–016, SC-036 |

**Why step 0 exists.** Two latent defects block later steps and are invisible today:

- `e2e/support/payment.ts:112` declares `settleOrder(orderNumber)` while
  `e2e/specs/guest-purchase.spec.ts:736` calls it with two arguments. Nothing type-checks
  the suite today, so this is dormant. After step 2 the suite lands inside the application's
  build context and `next build` type-checks it — **converting a dormant type error into a
  broken production container build**, reported with a message naming neither the suite nor
  the move.
- `lib/env.ts` mixes the API-address helpers with five QRIS merchant-identity getters that
  legitimately belong in client code (FR-005j). The lint rule banning the API address
  outside `lib/server/**` is file-granular, so it **false-positives until that module is
  split**. Verified by running the real linter.

**Why the move lands early (step 2).** It touches no application code, so its failure mode
is unambiguous. Landing it late means every intermediate red run has two candidate causes.

**Why step 3 adds rather than replaces.** The two API-address variables must coexist
through steps 3–6, holding **different values** (FR-005i-ii). Until every read has moved,
some pages still fetch from the browser and need a host-reachable address, while the server
needs a network-internal one — from inside the frontend container, the current
`localhost`-based default resolves to the frontend itself. Treating this as one atomic
rename would force every page to convert in a single commit, which is exactly what this
sequence exists to avoid. The published variable is deleted at the end of step 6, and
**its deletion is what proves FR-001** rather than merely asserting it.

**Caveat on step 6.** `/events/[slug]/tickets` is irreducibly client — it owns the quantity
stepper, the pre-book availability gate and the terms dialog with its imperative refetch,
and it carries the densest markup contract in the suite. That step converts the shell and
the initial ticket-type and package fetch, and nothing else.

## Addendum — Session 2026-08-26 clarifications

The eight landings above are complete (146 of 148 tasks). Three clarifications recorded on
2026-08-26 add work that did not exist when that sequence was written, and one of them
inverts a rule the sequence implemented.

**What changed**

| Clarification | Requirement | Effect |
|---|---|---|
| Server reads that can change while the page is open become **prefetch + hydrate**, read through `useQuery`, refetching on window focus | FR-005r, FR-005r-i, FR-005t, FR-005u | The largest of the three. Nine new read-only route handlers, a shared query-client factory, and a freshness policy replacing `staleTime: 0` |
| A dead end is raised with `notFound()` and rendered by a **`not-found.tsx`** boundary | FR-026c | Three inline dead ends converted; two boundaries added to the visitor journey |
| `components/ui/` holds **components only** | FR-028f | Four files move; the picker loses a lint exemption and must be split |

**Mutations are untouched.** Writes remain Next.js server actions (FR-013, FR-014); nothing
in this addendum introduces a client-side mutation path.

### Technical Context — delta

**New module**: `lib/query-client.ts` — one factory, a new client per request on the server
and a singleton in the browser. The existing `providers/query-providers.tsx` builds its
client inline in `useState`; it must take it from the factory instead, or the two sides'
defaults drift and FR-005t's freshness windows are exactly the default that must not.

**Changed defaults**: `staleTime: 0` → `live` 30 s / `master` session-long (FR-005t).
`refetchOnWindowFocus` stays enabled and becomes observable rather than constant, because a
focus refetch only fires on a stale entry (research R14).

**No new dependency.** TanStack Query 5.101.4 already provides `HydrationBoundary`,
`dehydrate`, `prefetchQuery` and `fetchQuery`.

### Constitution Check — re-evaluation for this addendum

Against Constitution **6.4.0** (the version in force now; the original gate above was run
against 4.1.0).

| Principle | Assessment |
|---|---|
| VI. Guest-First MVP Scope | **Unaffected.** The visitor handlers evaluate no session (FR-010a); the guest journey still completes with no cookie |
| VII. Cache as Disposable Read Accelerator | **Examined, passes.** The browser's query cache is per-viewer, dies with the tab, and is never shared between requests or people — not the "reusable render cache" FR-004 forbids. The decisive point is that a hydrated quota figure is a *display* value: the API re-checks quota inside the order-writing transaction, so a 30-second-old number can disappoint a guest but cannot oversell. Recorded in spec FR-004 and FR-005t so it is not re-litigated |
| VIII. End-to-End Acceptance Coverage | **The gate, again.** Every one of these changes is visible to a visitor: data refreshing without a navigation, a sold-out notice, a 404 where a 200 used to render. Quickstart Scenarios 10–12 and SC-048/SC-049 are the coverage, and they belong in `frontend/__test__/` |
| IX. Frontend Rendering and Data Boundary | **Strengthened, not weakened.** The nine handlers are read-only, address the ticketing API only through the server wrapper, and take no path or address from their caller. The browser still never learns the API's address; SC-001 stays at zero |

**Gate result: PASS.** No amendment is required — 6.4.0's caller taxonomy already admits
read-only route handlers as the third caller, which is precisely what a refetch path is.

### Implementation Sequence — steps 9 to 12

| # | Landing | Verification gate |
|---|---|---|
| **9** | `lib/query-client.ts` factory + provider takes its client from it + freshness classes (FR-005t). No page converted yet | Unit suite green; no behaviour change observable — this landing is inert by design |
| **10** | Visitor hydration: listing, ticket types and packages, order detail/status, gender list. **Four** handlers, four pages | Scenario 10 (zero duplicate fetches) and Scenario 11 steps 1–6. SC-001 still zero |
| **11** | `not-found.tsx` boundaries + `notFound()` raises (FR-026c). Independent of 9–10 and may land first | Scenario 12, **shown red first** on the order and confirmation pages — both answer 200 today, and a test that never saw that is not evidence |
| **12** | Admin hydration: five list handlers with session authorisation and list parameters in the key | Scenario 11 step 7 (401 signed out); admin console suite green in both cache modes |
| **13** | `components/ui/` cleanup: move four files, split the picker, repoint the two specifiers | `npm run lint` green **without** a new exemption; bundle size unchanged (see below) |

Steps 11 and 13 are independent of the hydration work and of each other. Step 12 depends on
9. Step 10 depends on 9 and nothing else.

### Three findings that change the work

**1. `prefetchQuery` never throws, and `dehydrate()` drops errored queries** (research R14).
A failed server prefetch silently ships an empty cache and the browser re-fetches — turning
today's server-rendered error state into a loading state, with no error anywhere. The rule:
a page that **branches** on the outcome (404 → `notFound()`, failure → error state) uses
**`fetchQuery`**, which throws; a page that merely **seeds** a value uses `prefetchQuery`.
This also settles the open question the clarification session deferred.

**2. Moving `icon-picker.tsx` costs a split** (research R17). It is 550 lines exporting two
components, and it passes lint today only because `eslint.config` disables `max-lines` and
the one-component rule for `components/ui/**`. FR-028f's own reasoning — it is authored
code, not a generated primitive — is what removes that relief. `IconPicker`, `Icon` and
`IconsColumnSkeleton` become three files; `useIconsData` becomes `hooks/useIconsData.ts`.
Its **dynamic** `import()` of the 285KB data file must stay dynamic, or the move lands the
whole catalogue in the admin bundle with no error and no failing test.

**3. Admin list keys must carry their list parameters** (research R15). The admin lists are
search-param driven; a key that omits page, size, sort and filters serves page 1's rows for
page 2 — a cache hit that reads as a working list.

### Nine handlers is the cost, and five of them are admin

If this work is ever staged, that is the line to stage on: steps 9–11 deliver the visitor
half and the boundaries with four handlers; step 12 is the other five. Nothing in steps
9–11 depends on step 12.

## Addendum — Session 2026-08-27, the rebase onto `main`

Landings 9–18 are complete (220 of 223 tasks) — steps 9–13 from the 2026-08-26 addendum,
and 14–18, the configuration hoist that tasks.md Phase 12 records but this plan never did. `main` then gained one commit, `8aac975`,
implementing specification `025-sold-status-breakdown`: the single derived `sold` figure on
admin ticket types and packages becomes one bucket per order status.

It is one commit, and none of what it costs is a merge conflict. Two **identifiers**
collide, and the rest is refiling (research R18).

**What changed**

| Clarification | Requirement | Effect |
|---|---|---|
| A value derived from one domain but shown on another's surface is filed by **what it describes** | FR-031a | `SoldBreakdown` → `components/admin/ticket/`, `SoldBucket` → `types/ticket/` |
| The admin event-detail's **inventory** hydrates; its editable record stays a prop | FR-005r-ii | Two new handlers, two query keys, sections stop reading `event.ticket_types` |
| A refetch that moves a figure under an **open form** must say so | FR-005u-i | The first admin screen where hydration meets a form |
| `main` amended the Constitution without versioning it | FR-042a | 6.5.0 → 6.6.0 plus a Sync Impact Report |
| This specification renumbers to 026 and is cited by **slug** | FR-054 | 285 citations repaired; 266 of them currently name a different, merged specification |

**Nothing a visitor can see changes.** All five land on admin surfaces or on documents.

### Technical Context — delta

**Two new route handlers**, bringing this work's total to **eleven**:
`/api/admin/events/[id]/ticket-types` and `/api/admin/events/[id]/packages`. Both
session-authorised, both 401 without a session, both reaching the ticketing API only through
the server wrapper.

**No new dependency, no new upstream, no new accounting rule.** Both handlers proxy
endpoints that already exist and already require `event_id`
(`admin_handler.go:30`, `package_handler.go:29`), and `GetEventDetail` already delegates to
the same `ListTicketTypes` one of them calls (research R20). The frontend gains a source it
did not have; the system does not.

**Two files `main` adds do not exist at their written paths.**
`frontend/components/admin/sold-breakdown.tsx` and `frontend/lib/types.ts` were both
abolished by phase 7. `sold-breakdown.tsx` imports `@/lib/types`, so it does not resolve
here until refiled.

**Scale of the citation repair**: 266 `spec 023` occurrences across 202 files, 19 `spec 025`
occurrences across 17, plus `.specify/feature.json`, the directory itself, and the
acceptance suite's README, environment templates and `run-local.sh`.

### Constitution Check — re-evaluation for this addendum

Against **6.5.0** in force, becoming **6.6.0** by this addendum's own FR-042a.

| Principle | Assessment |
|---|---|
| VI. Guest-First MVP Scope | **Unaffected.** Every change lands on admin surfaces. The guest journey completes with no cookie, exactly as before |
| VII. Cache as Disposable Read Accelerator | **Examined, passes — and the examination mattered.** Stacking a 30-second browser window on an unbounded server cache would make FR-005u-i announce a change it could not observe. It does not stack: both admin keys are scoped `cache.Event(eventID)` and invalidated on commit by book, register, settle, expire and cancel (research R21). A hydrated quota figure remains a **display** value — the API re-checks quota inside the order-writing transaction |
| VIII. End-to-End Acceptance Coverage | **The gate.** `main`'s scenarios arrive under the root `e2e/` this suite no longer occupies and are ported to `frontend/__test__/`, not merged in place. Quickstart Scenarios 13–14 and SC-051 are the new coverage. `main`'s `ticketsIssuedFor` helper was checked and is a `SELECT` — the no-back-door rule is not breached by porting it |
| IX. Frontend Rendering and Data Boundary | **Strengthened.** The two handlers are read-only, take no address or path from their caller, and reach the API only through the wrapper. The event id comes from the route segment — it selects a row, not a destination. SC-001 stays at zero |
| Critical Data Flow Rules (`ticket_types.quota` is REMAINING) | **Directly engaged, and the reason FR-005u-i exists.** The quota field is written absolutely; an admin computing from a figure that silently moved writes a wrong absolute number. The rule as `main` narrowed it — per-status, never merged — is adopted verbatim and versioned (FR-042a) |

**Gate result: PASS, with one amendment required** — and the amendment is a repair of
`main`'s omission, not a new licence for this work (FR-042a). No principle is redefined; an
existing requirement is tightened, which is the MINOR branch of the versioning policy.

### Implementation Sequence — landings 19 to 22

Landings 14–18 are Phase 12's configuration hoist, already complete. This addendum
continues at **19**; the rebase itself is landing 19 and everything else depends on it.

| # | Landing | Verification gate |
|---|---|---|
| **19** | Rebase onto `main`. Renumber 025 → 026, repair 285 citations, `.specify/feature.json`. Constitution 6.5.0 → 6.6.0 with its Sync Impact Report | SC-050: zero citations name a specification number that resolves elsewhere. `npm run lint` green — 9 of the repaired strings are lint messages |
| **20** | Refile `main`'s frontend surface: `sold-breakdown.tsx` → `components/admin/ticket/`, `SoldBucket` → `types/ticket/`, its tests beside it, and the section edits onto `ticket-types-section.tsx` / `packages-section.tsx`. Delete the three merged `sold` renders | Unit suite green; directory gate green **without** a new exemption; no merged sold figure on any admin surface |
| **21** | Port `main`'s acceptance scenarios into `frontend/__test__/` — `admin-console`, `cache-refresh`, `free-registration`, plus the two support helpers | Suite green from `frontend/__test__/` in **both** cache modes |
| **22** | The two admin inventory handlers, their keys, the prefetch/dehydrate on the detail page, and FR-005u-i's open-form announcement | Scenario 13 (cold load issues no request; 401 signed out) and Scenario 14, **its step 4 shown red first** — nothing announces anything today |

**Why the renumber goes first.** Every later landing writes new citations. Landing it last
means writing them twice, and the second pass is the one that gets forgotten — which is how
266 of them came to name the wrong specification (research R19).

**Why landing 20 precedes landing 22.** Landing 22 hydrates the sections that 20 rewrites.
In the other order the sections are edited twice, and the second edit is a conflict against
work that is only two days old.

**Landing 21 has no dependency on 22** and may land alongside it. `main`'s scenarios assert
on the rendered buckets, which landing 20 delivers; they do not know whether the data arrived as a
prop or through a query.

### Two things worth stating before the work starts

**1. The renumber is not bookkeeping.** It is the fourth, and the previous three each left
citations pointing at real but unrelated specifications. Slug citation (FR-054) is what
stops the fifth from doing it again — the slug has survived all four numbers.

**2. FR-005u-i's announcement is the only genuinely new behaviour in this addendum**, and it
is the one thing no existing test can catch by accident. Every other change here is a move,
a rename or a source swap whose success is measured by nothing changing. Scenario 14 step 4
must be shown red against the unfixed code, or it proves nothing (Principle VIII).

## Addendum — Session 2026-08-27, the rendering strategy

Landings 19–22 are complete. This addendum comes from a question with no requirement behind
it: **why is every route in the build listing `ƒ`?**

The answer was one line. `app/layout.tsx` renders `RuntimeConfigScript`, which calls
`connection()`; a request-time API in the **root layout** opts the whole application out of
prerendering, every route at once. That is why the 404, ticket lookup and the admin
validation screen — which read nothing at all — are dynamic. And the reason for the call had
evaporated: the browser-visible configuration payload is now empty, so the application was
re-rendering every page per request to keep `{}` fresh.

The defect is small. What it exposes is not: **it passed the Go architecture test, four lint
rules and the entire acceptance suite, and sat in the build output for months.** No gate in
this project can see a route's rendering mode, and the acceptance suite structurally cannot
— a prerendered shell and a per-request render are the same markup in the same browser.

**What changed**

| Clarification | Requirement | Effect |
|---|---|---|
| The root layout may not reach for a request-time API | FR-023a, FR-023b | `RuntimeConfigScript` leaves the root layout; a fifth lint rule enforces it |
| Partial prerendering is enabled | FR-024f | `cacheComponents`; 17 legacy `force-dynamic` exports deleted with it |
| A request-time read is isolated behind `<Suspense>` | FR-024g | Boundaries move **down** into pages and layouts, where the gain is |
| `loading.tsx` vs inline boundary is decided by the page's static content | FR-024, FR-024c | The false choice in FR-024's earlier wording is corrected |
| Rendering mode is asserted against a committed list | FR-024h, SC-052 | The gate the project does not otherwise have |
| The server-action origin allowlist is **removed** | FR-006f (reversed) | Also `SERVER_ACTIONS_ALLOWED_ORIGINS` out of `docker-compose.yml` |
| Both `experimental` blocks leave the framework configuration | FR-006f, FR-024f | Neither was doing anything; one was inert in every environment |

**Nothing a visitor can see changes**, and that is precisely the hazard: every gain here is
invisible to every existing test, which is why landing 26 exists.

### Technical Context — delta

**The target state is not a static application, and was never reachable as one** (research
R23). `cacheComponents` makes partial prerendering the *default* model: a route reports `◐`
where it can build part of itself, and `ƒ` only where nothing can be prerendered. The
target is **4 `○`** (not-found, ticket lookup, the admin landing redirect, admin validate),
**17 `ƒ`** (the `app/api/**` handlers, correctly), and **the remaining pages `◐`**.

**The flag breaks the build until 17 files change** (R24). Every handler under `app/api/**`
exports `dynamic = "force-dynamic"`; under `cacheComponents` a segment exporting the legacy
`dynamic`, `revalidate` or `fetchCache` configuration is a **validation error**. Deleting
them is correct rather than a workaround — uncached is the default under the flag, so the
export asserts what is already true.

**FR-004 stops depending on per-call-site memory** (R25). The fetch-level `cache` and `next`
options are replaced by `"use cache"`: nothing is cached unless a scope opts in. The single
`cache: "no-store"` in `lib/server/api.ts` becomes vestigial, which reads as protection being
removed and is the opposite — the omission failure mode is no longer reachable. FR-024f's
prohibition on `"use cache"` over inventory reads is what carries the rule afterwards.

**No new dependency, no new endpoint, no new runtime component.** Two configuration keys
leave, one arrives, one component stops being rendered, and boundaries move.

**The evidence FR-024h needs is already on disk** (R26). `.next/prerender-manifest.json` is
written by every build; today it holds exactly two entries. That emptiness has been the
defect, in a committed file, unread.

**One interaction is unverified and deliberately so** (R27): whether `cacheComponents`
supersedes the development fetch cache whose setting FR-024f removes. Bounded cost, visible
symptom, stated fallback.

### Constitution Check — re-evaluation for this addendum

Against **6.6.0**, in force. **No amendment is required by this addendum.**

| Principle | Assessment |
|---|---|
| VI. Guest-First MVP Scope | **Unaffected, marginally helped.** No route gains a session read. Four routes stop being rendered per request, three of them on guest-reachable paths |
| VII. Cache as Disposable Read Accelerator | **Examined closely, passes — and the examination is the point.** Enabling a flag whose name contains "cache" over live-inventory reads demands it. `cacheComponents` caches **rendered markup**, not API responses, and only where a scope opts in via `"use cache"`, which FR-024f forbids over the reads FR-004 names. FR-025 already bars inventory, price, order status and ticket state from a prerendered shell, and FR-024g places every such read inside a boundary — on the dynamic side of the split by construction. The `E2E_CACHE_ENABLED=false` kill switch is untouched: it governs the API's Redis layer, which this does not reach |
| VIII. End-to-End Acceptance Coverage | **The gate, and this addendum states a carve-out from it in writing.** Rendering mode cannot be proven by the acceptance suite — the two modes deliver identical markup. FR-024h supplies a different gate rather than an approximated scenario, which is what AGENTS.md requires of a flow that arrives without suite coverage. Every *behavioural* change here is nil, so the existing suite remains the regression net it already is, in both cache modes |
| X. Frontend Rendering and Data Boundary | **Strengthened on both clauses it touches, and one of them looks like a violation.** "Route entry points are server-rendered, with a streamed shell or loading boundary" — FR-024g moves boundaries to where a shell can actually be prebuilt, and FR-025's bar on inventory in a shell is unchanged. The clause that needs reading twice is **"origin verification on every write"**: removing the allowlist does **not** remove origin verification. The allowlist only ever *widened* the framework's same-origin check — it names origins permitted in addition to same-origin and cannot restrict. Absent, the check is at its **strictest**. The counterpart Principle X demands of the cookie move is intact and tighter |

**Gate result: PASS.** No principle is redefined, no amendment is owed, and no complexity
row is added for a waiver — the one row below records a reversal, not an exemption.

### Implementation Sequence — landings 23 to 26

The order is forced by one fact: **the flag cannot land first.** It fails the build until
every request-time read sits behind a boundary and all 17 legacy exports are gone. Boundaries
are harmless without the flag, so they go first and the flag becomes the proof they are
complete.

| # | Landing | Verification gate |
|---|---|---|
| **23** | Write the lint rule (FR-023b) **against the unfixed root layout**, and watch it fail — the defect is its own red test. Then remove `RuntimeConfigScript` from `app/layout.tsx`, keeping `lib/runtime-config.ts` unrendered as the documented seam. Remove both `experimental` blocks and `SERVER_ACTIONS_ALLOWED_ORIGINS` from `docker-compose.yml` | Rule shown **red first**, then green. `prerender-manifest.json` gains the four no-read routes. Acceptance suite green in **both** cache modes — an admin write proves FR-006f's reversal costs nothing |
| **24** | Move boundaries down (FR-024, FR-024g). The journey layout splits: `EventFrame` becomes a static frame with the event banner behind its own `<Suspense>` — the read **stays in the layout**, so FR-024e's countdown constraint is untouched. Then pages with prerenderable content push their await into an inline boundary; pages that are only their data keep `loading.tsx` | Unit suite green. FR-024d's correspondence scenarios still pass — the content-column box must not move, which is the whole risk of relocating a boundary |
| **25** | Flip `cacheComponents: true` and delete all 17 `force-dynamic` exports in the same change (R24). Verify R27's open question while here | Build **passes** — which is the assertion that landing 24 is complete, since any missed boundary is a build error. Modes read 4 `○`, 17 `ƒ`, the rest `◐` |
| **26** | The build-mode assertion and its committed list (FR-024h) | SC-052. Both gates **shown red first**: introduce a request-time API into the root layout and watch lint fail; change a route's mode and watch the assertion fail |

**Why the lint rule is written before the fix, not after.** It is the one chance to
demonstrate it red against a real defect rather than a manufactured one. After landing 23
the violation no longer exists, and a rule first exercised against a mistake someone had to
invent is a weaker rule.

**Why landing 25 is the gate for landing 24 rather than its own verification step.** There is
no way to assert "every request-time read is behind a boundary" by inspection — the framework
computes it. Turning the flag on *is* the assertion, which is why the two are adjacent and
why 24 must not be declared done on review alone.

**Landing 26 does not depend on 25** and could precede it, pinning the current modes first.
It is placed last so the committed list is written once, against the final state, rather than
written at landing 23 and rewritten at 25.

### What this addendum does not do

**It does not chase `◐` on every page.** A page that is nothing but its data has no shell
worth prebuilding, and FR-024 says so. Reporting `ƒ` after landing 25 is a finding to
examine, not a defect to fix by reflex — the 17 route handlers are supposed to report it.

**It does not touch `FR-006g`.** The action encryption key sits two lines from the allowlist
in `docker-compose.yml`, is also unset by default, and is genuinely load-bearing: unset, the
framework generates one per build, which breaks silently across replicas and rolling
restarts. The resemblance to the allowlist is superficial and the spec now says so
explicitly.

## Addendum — Session 2026-08-27, the acceptance runner

Landings 27–28 are complete. This addendum comes from a question about the gate itself
rather than the product: **why does the acceptance suite test a development server?**

It did so because the API address was compiled into the bundle and could not be pointed at
the suite's own API port. FR-005j-i removed that constraint months of work ago, and the
runner's own comment already conceded it — "a production build could equally be pointed
here" — while the requirement that should have followed, FR-005k, was left as a SHOULD and
never acted on. A separate script, `run-local.sh`, did the right thing for anyone who knew
to invoke it.

**What changed**

| Clarification | Requirement | Effect |
|---|---|---|
| The gate runs against a production build, by default | FR-005k (SHOULD → MUST), FR-038g | The configuration builds and starts the frontend; no script to know about |
| Built fresh every run, never reused | FR-038g | Matches `go run ./cmd/api`, one entry above it, for the same stated reason |
| Throttling stays on; identity stops the pooling | FR-038g-i | Shipped thresholds keep their force; per-spec-file `X-Forwarded-For` |
| A development-server run survives as a named opt-in | FR-038g-ii | Never a default; the mode is printed at start-up |
| The build writes inside `__test__/`, ignored | FR-038g-iii | Not the application's `.next`, and not the frontend root either (R28, R29) |
| `run-local.sh` and `test:e2e:built` are removed | FR-038g-iv | Supersedes FR-038f's placement clause; one definition of the environment |
| The measurable outcome | SC-055 | An edited string is seen by a plain run; `.next` untouched |

**The gate gets slower per invocation and more honest.** That is the trade, stated plainly:
every run now pays a build it did not pay before, in exchange for testing the artifact that
ships instead of one that never leaves a developer's machine.

### Technical Context — delta

**No application behaviour changes, and no application code changes** — with exactly one
exception, forced and verified: `next.config.ts` gains an environment-driven `distDir`
(R28). Everything else in this addendum is suite configuration, npm scripts, ignore rules
and documentation.

**A custom build directory is not a one-line field** (R28). It works with
`output: "standalone"` — verified by building and serving from one — but it also rewrites
the application's `tsconfig.json`, appending the directory's generated types to `include`.
That was not anticipated, and it is what decides the directory's location.

**The directory therefore sits inside `__test__/`** (R29), where the application's existing
`"exclude": ["__test__"]` neutralises the injected entry. At the frontend root the entry is
live and re-opens the exposure FR-038b-iii closes. The suite's own compiler configuration
enumerates its source directories rather than sweeping them, so nothing else collects it.

**The throttling collision is not new and is not caused by the build** (R30). Throttle state
is per-client and every scenario has presented the same client. The suite already solves
this once, for eleven guests in one scenario, with `extraHTTPHeaders`; this generalises it
per spec file. Address allocation must avoid `203.0.113.0/24` and `10.0.0.0/24`, both in use.

**The deliberate skip already exists** (R31). `reuseExistingServer` is true outside CI and
Playwright probes the URL before running any web-server command, so a hand-started server
means the build never runs. The frontend entry's start-up timeout must be raised to cover a
build as well as a boot.

**One unknown is carried forward, not resolved** — the intermittent admin client navigation
that fetches its destination, receives 200, logs nothing and never commits. Recorded in the
specification's Assumptions with both sightings and everything eliminated. It is **not** a
blocker for this addendum and MUST NOT be papered over with a retry in the sign-in helper.

### Constitution Check — re-evaluation for this addendum

Against **6.6.0**, in force. **No amendment is required by this addendum.**

| Principle | Assessment |
|---|---|
| VII. Cache as Disposable Read Accelerator | **Unaffected.** `E2E_CACHE_ENABLED` governs the API's Redis layer and is untouched; the suite must still pass in both cache modes, and the built frontend changes neither mode's meaning |
| VIII. End-to-End Acceptance Coverage | **Directly strengthened, on the bullet that names it.** The gate stops testing a development server and starts testing the artifact that ships — the Constitution's own words are that a gate which "ships inside the thing it is gating is a gate that changes what it measures." The "Both throttling modes" bullet is honoured **more** than before, not less: `run-local.sh` defaults throttling off, and this addendum keeps it on by removing the reason it was switched off. The isolation clause — "draining one scenario's allowance cannot refuse an unrelated one" — is satisfied literally for the first time |
| IX. Request Throttling | **Held at shipped values, which is the point.** FR-022's reason for the main API keeping shipped thresholds is preserved; what changes is that scenarios stop sharing a bucket. The separate rig on :8102 keeps its own small limits and its process isolation |
| X. Frontend Rendering and Data Boundary | **Unaffected.** No route, boundary, rendering mode or data path is touched. The build the suite serves is the same build the image ships |

**Gate result: PASS.** One complexity row is added below, and it records a reversal of this
specification's own FR-038f rather than a waiver.

### Implementation Sequence — landings 29 to 32

The order is forced by one fact: **the throttling fix must land before the build becomes the
default.** A production frontend with every scenario sharing one client identity is the
failing configuration `run-local.sh` avoids by switching throttling off — so making the
build default first would knowingly introduce the failure this addendum exists to prevent.

| # | Landing | Verification gate |
|---|---|---|
| **29** | Per-spec-file client identity (FR-038g-i). Allocate a distinct address per spec file, avoiding the two blocks already in use, and declare it file-wide | Shown red first: run the suite against a production frontend with throttling **on** and identities shared, and watch a guest scenario be refused with "Too many attempts." Then green with identities distinct. `rate-limit.spec.ts` unaffected — it drives :8102 |
| **30** | `next.config.ts` gains the environment-driven `distDir`; the ignore rule joins the labelled suite section unanchored; the `tsconfig.json` include entry is landed **deliberately** in this commit with a comment saying what wrote it (R28, R29, FR-038g-iii) | A suite build leaves `frontend/.next`'s modification time unmoved. `git status` is clean after a run. The application's own `next build` and `npm run build:check` still pass |
| **31** | The configuration builds and starts the frontend (FR-038g); the development-server path becomes a named opt-in that prints its mode (FR-038g-ii); the frontend entry's timeout is raised to cover a build | SC-055's first half: edit a user-visible string, run the suite with no arguments, and a scenario sees the edit. Suite green in **both** cache modes. A hand-started server on the port is still adopted and skips the build |
| **32** | Delete `run-local.sh` and `test:e2e:built`; drop the redundant `--config=playwright.config.ts` from the six invocations that name the default configuration; update every citation — the suite README, environment templates, both `AGENTS.md`, both `README.md`, `ARCHITECTURE.md`, the Constitution's Principle VIII and Governance references, and the templates under `.specify/` (FR-038d, FR-038g-iv) | SC-055's last clause: a repository-wide search returns **zero** references to the deleted script and **one** definition of the frontend environment. `playwright test --list` reports the same count with and without the flag |

**Why landing 29 is shown red first rather than reasoned about.** The refusal is the whole
justification for FR-038g-i, and it is currently invisible — `run-local.sh` switches
throttling off, so nobody has seen it. A fix for a failure never observed is a fix for a
guess.

**Why the `tsconfig.json` edit is a landing item and not a side effect.** Left to the build,
it appears as an unexplained dirty file after every suite run, and the first person to see
it will revert it — after which the next run writes it again. Committing it once with a
comment naming its author ends that loop.

### What this addendum does not do

**It does not make the suite faster.** It makes it slower per invocation, deliberately. The
speed argument for the development server was always a speed argument for testing something
other than what ships.

**It does not resolve the intermittent navigation failure.** That is recorded as a known
risk in the specification's Assumptions, with the five hypotheses eliminated so far. This
addendum's only obligation to it is negative: do not hide it behind a retry.

**It does not touch the UAT profile.** `playwright.uat.config.ts` runs against a deployed
environment it does not build, so none of this applies to it — and its `--config` flag stays,
because its filename is not one Playwright discovers by default.

## Addendum — Session 2026-08-28, coverage and the Bun toolchain

Landings 29–32 are complete. This addendum comes from two questions asked in one session,
which turned out to be one question: **why does the unit suite report no coverage**, and
**why is the frontend still on Node?** The second constrains the answer to the first, so
they are planned together rather than in sequence.

**What changed**

| Clarification | Requirement | Effect |
|---|---|---|
| Coverage is a gate, not a report | FR-055, FR-056 | The hook's test line becomes the instrumented one — one run, not two |
| The denominator is the shipped tree, minus a stated list | FR-057 | Expressible as exclusions; **not** expressible as "all files" (R38) |
| Untested files must stay visible | FR-058 | Moves out of coverage and into a lint rule, with a 138-file baseline (R33) |
| Thresholds pinned to the measured baseline | FR-059 | Two metrics, lines and functions — no branch coverage exists |
| lcov by default, the table on demand | FR-060 | Bun offers `text` and `lcov` and no HTML |
| Frontend only | FR-061 | The Go coverage gap is recorded in Out of Scope |
| Bun 1.4 natively — manager, runner, runtime | FR-062 | One lockfile; `npx` leaves the hook and the documentation |
| `bun test` replaces Vitest | FR-063 | **Requires a Constitution amendment** — see the gate below |
| 452 `vi.*` sites rewritten, not shimmed | FR-064 | A shim cannot reproduce `vi.mock`'s hoisting |
| The acceptance suite runs under Bun | FR-065 | Gated on both cache modes, not on the release note |
| The image goes Bun throughout | FR-066 | Plus a container smoke check for the seam the suite cannot reach |
| Next 16.3 with Turbopack and the React Compiler | FR-067 | Turbopack is already the default; the compiler is the real half (R35) |

**The shape of the work is not what the request implied.** "Add coverage" is one
configuration block; the coverage *decision* costs a new lint rule and a 138-file baseline,
because the runner adopted in the same breath cannot see an untested file. Most of this
addendum is the migration, and most of the migration is 452 call sites.

### Technical Context — delta

**Language/Version**: TypeScript 5 · React 19.2.4 · **Next.js 16.3.3** (from 16.2.12) ·
**Bun 1.4** as package manager, script runner and runtime. Backend unchanged.

**Testing**: still three tiers, and still three tiers *after* this addendum — that is the
point of the amendment below, not a claim that nothing changed. **`bun test`** replaces
Vitest 4.1.10 for unit and component tests, colocated as before. Playwright 1.62.1 runs
under Bun (FR-065). Go tests unaffected, and gain no coverage here (FR-061).

**The measurement that was quoted for two years is stale and is not re-quoted.** The plan
above said "345 tests across 36 files in 8.57 s" when this addendum was written; it has
since been corrected to the measured **843 tests across 97 files in ~21 s**. The
suite's cost is re-measured in landing 37, where FR-059's baseline requires a measured run
anyway, so the number is obtained once and used twice.

**Coverage is available in the shape R38 records and no other.** Loaded files only, lines
and functions only, `text` and `lcov` only. Every requirement FR-055–FR-060 was written to
fit that shape after the fact; none of them assumes a capability that has to be built.

**The `vi.*` surface is the schedule.** 452 call sites across 64 files, of which 237 are
near-mechanical, 98 need one shared helper, and **24 need design** — 5 `resetModules` with
no equivalent, and 19 fake-timer sites against a narrower surface. Those 24 are the ones
that can stop a landing, and they are named in the sequence rather than left to be found.

**Two guards trade places** (R39). `bun test` matches `*.spec.*` by default and would
collect the entire Playwright suite; that needs an explicit `pathIgnorePatterns`. In the
same move, the nested-`node_modules` guard the current configuration needs becomes native
and MUST NOT be ported as a mystery pattern.

**The environment is ahead of the documentation** (R32). Bun 1.4.0 is on the default path
and `bunx` resolves; `npx` does not, and Node is present only under nvm. Both lockfiles are
committed. The unit runner's own configuration already carries a Bun-runtime workaround.
What is being migrated is the framework, the image and the prose — not the question of
whether Bun can run this code.

### Constitution Check — re-evaluation for this addendum

Against **6.5.0** as the file actually stands, with FR-042a's bump to 6.6.0 still pending.

**An amendment IS required by this addendum, and it is not the one already scheduled.** It
is now carried by a requirement of its own — **FR-042b**, added 2026-08-28 — rather than
living only in this plan, where an implementer working from the specification would not
meet it.

The Constitution names **Vitest by name in binding text, twice**:

| Location | Text |
|---|---|
| Principle VIII, "Not a substitute for the lower tiers" (`constitution.md:1201`) | "the frontend Vitest suite remain required where they already apply" |
| Technology Stack Requirements — Testing (`constitution.md:1388`) | "the frontend Vitest suite covers component and client logic, colocated beside the files it targets" |

`PRD.md:23` carries the same name. A third occurrence at `constitution.md:668` sits inside a
dated **Sync Impact Report** and MUST NOT be edited — it records what an earlier amendment
did, and rewriting history to match the present is how a report stops being evidence.

**The amendment MUST make both bullets tool-independent rather than swapping one product
name for another.** This is Principle VIII's own precedent, applied: that principle was
already "made path-independent — the suite is identified by its role rather than" its
location, precisely so a relocation would not need an amendment. Naming `bun test` where
`Vitest` stands today buys one migration's worth of accuracy and re-arms the same trap. The
tier is "the frontend unit and component suite, colocated beside the files it targets."

**Version**: MINOR, 6.6.0 → **6.7.0**, sequenced after FR-042a's 6.5.0 → 6.6.0. MAJOR is not
reached on the Constitution's own test — nothing is reversed, and no tier is removed; a
named tool becomes a named role, and everything that was required stays required.

**Governance obligation**: the amendment moves `PRD.md` in the same change (its §Testing
line names Vitest). `ARCHITECTURE.md` and `SCHEMA.md` MUST be checked for the same name and
moved if they carry it, per the Governance clause and `AGENTS.md`.

| Principle | Assessment |
|---|---|
| VI. Guest-First MVP Scope Discipline | **Unaffected.** No user-facing capability is added; every change here is toolchain, gate or image. The Technology Stack bullet is where frontend tooling is constrained, and it is being amended openly rather than worked around |
| VII. Cache as Disposable Read Accelerator | **Unaffected.** No cache path, key or invalidation is touched. The both-modes obligation is inherited unchanged and is the bar FR-065 is gated on |
| VIII. End-to-End Acceptance Coverage | **Engaged three ways, and strengthened on net.** (1) FR-065 puts the gate itself on a new runner, so the gate is gated: both cache modes, or Node is retained for that tier. (2) FR-066 adds a **container smoke check** for the one seam the suite structurally cannot reach — the standalone server under Bun — which is the "explicit written justification" the principle requires in place of coverage, not an exemption from it. (3) FR-057's exclusion list is the principle's own tiering applied: shells are excluded from unit coverage because the acceptance suite is their real coverage, which is the "MUST NOT be relocated up into this one" clause read in the other direction |
| IX. Request Throttling | **Unaffected.** No threshold, allowance or client identity changes. Landing 29's per-test identity holds |
| X. Frontend Rendering and Data Boundary | **Touched once, and it needs watching.** The React Compiler (FR-067) rewrites component output to memoize it. It does not move the server/client boundary and adds no data path, so the principle is not violated — but landing 40 is the one landing in this addendum that changes what executes in the browser, and its verification is the acceptance suite in both cache modes rather than a build that merely succeeds |

**Gate result: PASS, conditional on the amendment being authored.** Three complexity rows
are added below. The condition is not a formality: shipping FR-063 while the Constitution
still names Vitest would leave binding text describing a suite that does not exist.

### Implementation Sequence — landings 33 to 41

Two orderings are forced and one is forbidden:

- **The acceptance suite moves early (34), not last.** Every landing after it is verified by
  that suite. If Bun cannot carry Playwright, the fallback — Node retained for that tier —
  must be known before eight landings have been built on the assumption it can.
- **Coverage cannot be measured before the runner exists.** FR-059's baseline is a measured
  number from the runner that will enforce it, so 37 follows 36.
- **FR-067 forbids sharing.** The version bump lands alone (39) and the React Compiler lands
  alone (40), and neither shares a landing with the `vi.*` rewrite (36) — three changes to
  how components compile, run and are tested would make a red suite undiagnosable.

| # | Landing | Verification gate |
|---|---|---|
| **33** | Bun as package manager and script runner (FR-062). `npx` leaves `.husky/pre-commit` and every script; repair the citations in `AGENTS.md`, `README.md`, `frontend/AGENTS.md`, `frontend/README.md`. The unit runner is still Vitest | `bun install --frozen-lockfile` from a clean clone produces a working tree. The hook still refuses a commit with a failing test. **`package-lock.json` stays** — the "check for a second consumer" note found one: `frontend/Dockerfile` runs `npm ci` against it and is not repaired until landing 41, so deleting it here would break the image build for eight landings. Its deletion moves to 41 |
| **34** | The acceptance suite runs under Bun (FR-065) | **The bar is the suite's own**: green in both cache modes, not a release note. If it is not met, stop, retain Node for this tier, and record the failure in the specification — that is a recorded outcome, not a failed landing |
| **35** | The Bun runner stands up **alongside** Vitest. `bunfig.toml` with `preload`, `pathIgnorePatterns` for `__test__/` (R39) and the coverage block's exclusions; `vitest.setup.ts` converted per R34; a pilot batch of files migrated | `bun test` collects **zero** files from `__test__/` — checked explicitly, because the failure is silent and looks like extra passing tests. Both runners green on the pilot batch. The nested-`node_modules` pattern is **not** ported |
| **36** | The `vi.*` rewrite completes; Vitest and its configuration are removed (FR-063, FR-064). The 5 `resetModules` sites and the 19 fake-timer sites are each resolved by name | Test count matches Vitest's, or every difference is explained per file. A repository-wide search returns zero `vitest` and zero `vi.`. **Spot-check that mocks still mock**: pick three of the 73 rewritten `mock.module` sites and confirm each fails when its mock is removed — the shim hazard FR-064 rejected is exactly the failure that passes quietly |
| **37** | Coverage measured, configured and gated (FR-055–FR-057, FR-059, FR-060). Measure the baseline, pin thresholds, point the hook's test line at the instrumented invocation (FR-044a, FR-056). Re-measure suite duration while here | SC-056: remove a test, watch the commit refused; restore it, watch it accepted. SC-057: the hook runs the suite **once**. `coverage/lcov.info` is written and no per-file table is printed at commit time |
| **38** | FR-058's breadth rule: a new lint rule beside the five in `frontend/eslint-rules/`, plus the **committed 138-file baseline** (R33). It shares FR-057's exemption list | SC-058, shown **red first**: add a module with no test, watch the commit refused; add the test, watch it clear; confirm an exempt shell does not trigger it. `bun run lint` over the whole tree passes with the baseline in place, and the baseline file is ordered so it can only shrink in review |
| **39** | Next.js **16.3.3**, alone (FR-067, R36). No compiler change, no other edit | Build passes; `build:check` reports no route-mode change; suite green in both cache modes. **Re-read FR-006's three framework behaviours in 16.3.3's own bundled docs** under `node_modules/next/dist/docs/` — they were verified against 16.2.12 and are not assumed (R36) |
| **40** | `reactCompiler: true`, alone (FR-067, R35). Confirm Turbopack is already the builder rather than adding a flag. **No `experimental` block** — the Rust port is rejected on FR-006f/FR-024g's precedent | Suite green in both cache modes. Build time recorded before and after, because Next's docs say the Babel dependency costs some — a number, not an impression. This is the one landing that changes what runs in the browser (Principle X) |
| **41** | The image goes Bun (FR-066): every stage `oven/bun`, `bun install --frozen-lockfile`, `CMD ["bun", "server.js"]`, and an **explicit `USER bun`** with `--chown=bun:bun` (R37). **Delete `package-lock.json` here**, its last reader having just left (FR-062). Add the container smoke check | The smoke check MUST be **shown red against a deliberately broken image** before it is believed — a check never seen fail proves nothing, which is Principle VIII's own standard for a regression test. Confirm the image does not run as root. **Verify the `oven/bun:1.4-alpine` tag exists before pinning it**; fall back to the Debian slim variant and say so (R37) |

**Why landing 38 is shown red first, like landing 29 before it.** The rule's whole
justification is a module arriving with no test, and nobody has seen that refused — 138 of
them are in the tree right now, silently. A rule verified only by "lint still passes" is a
rule verified against its baseline rather than its purpose.

**Why the amendment is not a landing.** It is authored with the work it describes, per the
Governance clause, and it is FR-042's amendment that carries it — one amendment, one Sync
Impact Report, both bullets and `PRD.md` in the same change. Adding a tenth landing for it
would invite it being landed separately, which is the failure FR-042a is currently repairing
for someone else.

### What this addendum does not do

**It does not backfill 138 tests.** FR-058 draws a line under the present state and stops it
worsening. Crossing that line is a separate piece of work with a separate justification, and
doing it under a coverage counter would produce exactly the tests FR-034's rule already
distrusts.

**It does not give coverage a whole-tree denominator.** That capability does not exist in the
adopted runner, the substitute is a different mechanism with different properties, and the
specification says so rather than implying the number means more than it does.

**It does not add branch coverage.** Two metrics is what exists. A plan that quietly promised
four would be discovered at the first threshold failure.

**It does not touch the backend.** `go test -p 1` still runs without a coverage profile
(FR-061), and that is recorded in Out of Scope rather than half-done here.

**It does not resolve the intermittent admin navigation failure.** Carried forward from the
previous addendum, unchanged, and still not to be papered over with a retry.

## Addendum — Session 2026-09-17, refusals that reach the reader

Landings 33–41 are complete. This addendum comes from a single report — *a ticket-type save
showed nothing* — and a request to check every form. The audit read all 58 modules that call
a server action and traced each to the refusals its endpoint can raise. It found the reported
silence on six surfaces, the generic line in place of the API's reason on four more, the
right message behind a dialog's backdrop on four, and a wrong or raw message on eight.

**What changed**

| Clarification | Requirement | Effect |
|---|---|---|
| Fix both the API's shape and the forms | FR-016a, FR-016b | Validation `data` carries only field → sentence; the action keeps the message; every form shows what it could not place |
| Register every code; show the reader's messages | FR-019a | Four fall-throughs registered, two numbers moved or added, an ast test instead of a list |
| Wrong messages here; three other defects elsewhere | FR-019b, Out of Scope | Six causes, each fixed at its source (research R54) |
| One shared piece, a lint rule, scenarios for reachable paths | FR-016c, SC-064 | `useFormErrors` + `FormErrorAlert`; rule `contract/form-errors-shared` with no baseline; eighteen scenarios |
| The window refusal under its range, and the picker bounds time | FR-016d | The form writes the dates the API cannot; `min`/`max` accept a datetime |

**The shape of the work is mostly migration.** The shared piece is small and the registry test
is one file. What costs is ~40 modules that each lose errors in their own way (research R55),
migrated in three surface-grouped landings so a red scenario has one surface as a suspect.

**Three decisions made at planning, and written back into the specification**: "its own
number" means *registered*, not *unique* (R50); `gender` stays the documented exception to
request field names (R52); the window sentence's separator is the range control's " — " (R56).

### Technical Context — delta

**Backend**: Go 1.24+ / Echo v4, unchanged in version — and **changed in behaviour**, which
the refactor's Out of Scope previously excluded and now excepts for the error envelope alone.
Touched: `pkg/apperr` (registry, ast test), `pkg/httpx` (throttle deny handler, bind-error
helper), `pkg/money` (unmarshal error type), and the refusal sites in `internal/event`,
`internal/auth`, `internal/points`, `internal/order`, `internal/notification`. No migration, no
schema change, no new endpoint.

**Frontend**: no new dependency. New modules: `lib/form-errors.ts`,
`hooks/useFormErrors.ts`, `components/shared/form-error-alert.tsx`, an `error.tsx` in each of
the three operator route groups, and one lint rule with its test. `components/ui/date-picker.tsx`
widens `min`/`max`.

**Testing**: all three tiers move. Go — the ast registry test, tightened window-refusal keys,
and a message assertion on the throttle. Unit — the shared piece, `actionFailure`, the date
picker's clamp, the rule. Acceptance — **eighteen scenarios across thirteen existing spec files, no new
file and no `CLIENT_SUBNETS` entry** (research R58), every one seen failing first.

**The one arrangement with no precedent**: the free-registration scenario advances the browser
clock with `page.clock.install`. No spec uses it yet, and that the registration page behaves
under an advanced clock is unverified. It is not a back door — nothing is written around the
API — but if the page misbehaves the scenario is recorded as unreachable rather than bent.

**Unverified and load-bearing**: whether ESLint's `RuleTester` runs under `bun test`. The rule's
test is written against the `Linter` API, which needs no test framework, so the question does
not block landing 49.

### Constitution Check — re-evaluation for this addendum

Against **8.1.0**. **No amendment is required**: the Constitution, `ARCHITECTURE.md` and
`PRD.md` say nothing about the error envelope's numbers or shape. `ARCHITECTURE.md:418, 466-468`
name `INVALID_CREDENTIALS` by status, 401, which does not change.

| Principle | Assessment |
|---|---|
| II. Domain Isolation | **Unaffected.** Every new code lives in `pkg/apperr`, which domains already import; no domain gains an import of another. The bind-error helper is in `pkg/httpx` |
| III. DTO Isolation | **Unaffected.** The field map's keys are the request DTOs' own JSON names — this addendum makes that a rule rather than a habit |
| IV. Transactional Integrity | **Unaffected.** No refusal moves in or out of a transaction; only its words and number change. The has-orders guard still precedes the delete it guards |
| VII. Cache | **Unaffected.** No cache path changes. The both-modes obligation is inherited and is the maintainer's |
| VIII. Acceptance Coverage | **Engaged, and followed to the letter.** Every fix in a covered flow arrives with a scenario seen failing first (SC-064, research R58). The agent runs only the spec files each landing touches and names them; the whole suite in both cache and both throttling modes is the maintainer's. The Go and acceptance suites share `ticketing_test` and are never run at once. `admin-event.spec.ts:925-941`, which says the window rule is covered in Go alone, is rewritten because it stops being true |
| IX. Throttling | **Touched once, and only in words.** The deny handler changes what a refusal *says*; thresholds, switches, the disabled pass-through and client identity are untouched. The throttle-message scenario skips itself with throttling off, as the principle expects |
| X. Frontend Boundary | **Strengthened.** "Mutations … return field-level errors" now has a guarantee for when the field is not one the form renders. No data path, directive or boundary moves. The new `error.tsx` files are client boundaries by the framework's own rule and render no data |
| XII. Visitor Identity | **Consistent.** A missing or expired visitor token sends the visitor to identify again, which is what an assertion — not an account — calls for |
| XIII. The Session Is the Authority | **Engaged, and served.** A password change against an ended session is now reported as an ended session. Telling the reader their password was wrong when the server refused the *session* misdescribes the one mechanism this principle says ends access |

**Gate result: PASS.** Two complexity rows are added below.

### Implementation Sequence — landings 42 to 49

Three orderings are forced:

- **The registry lands first (42).** It is the only change several later scenarios cannot
  observe around — the slug and has-orders refusals are message-only, so they become right the
  moment their numbers are speakable, and nothing else is needed.
- **The API's shape (43) precedes the forms (45–47).** A form migrated against today's `data`
  would place context values; migrated against the new shape, it places sentences.
- **The message-always change rides the last migration landing (47), not the first.** Shipped
  earlier, every not-yet-migrated form grows a banner above its inline errors and the tenant,
  booth and user dialogs grow a second copy behind their backdrops (research R53). Migrated
  forms are correct with or without it, so it waits until nothing unmigrated remains.

| # | Landing | Verification gate |
|---|---|---|
| **42** | **Registry** (FR-019a, R50–R51): the four fall-throughs registered; `EVENT_HAS_ORDERS` into `400008` and its false comment corrected; `INVALID_CREDENTIALS` → 401003; new `LEADERBOARD_ACCOUNT_TAKEN` → 409023; object-store refusals → 503003; the ast test. Frontend: `api-codes.ts`, `SPEAKABLE_CODES` (+`403001`), `sign-in.ts` shows 401003, `change-password.ts` maps only 401003 to its field, `social-links-card.tsx` maps 409023. Registry and contract documents moved (refusals.md §1b) | **The ast test shown red** with one `case` deleted. `apperr_test.go:108` updated. Scenarios, each **seen failing first**: duplicate slug (`admin-event.spec.ts`), delete with orders (`admin-console.spec.ts`), password change after the session was ended (`profile.spec.ts`), leaderboard-link clash (`event-social.spec.ts`), a ticket type in a package that stops selling (`admin-event.spec.ts`). Go: `./pkg/apperr/... ./internal/event/... ./internal/auth/...` — never while an acceptance spec runs |
| **43** | **The API's shape** (FR-016a, R52, R54): every `400001` value a sentence; window refusals keyed `event_start`/`event_end`/`sales_end` with no dates; `tenant_rule` data dropped; `settings.go`'s `detail` removed; throttle deny handler; `Money` unmarshal error type and the bind helper at the four fee sites and the point settings bind; `bindBooth` names its failing numeric field. The object-store-off refusals in `points/handler.go:261` and `points/ledger.go:558` join landing 42's switch to 503003. Contract documents for 400001 and the throttle text moved | Go: `ledger_test.go:435` rewritten; `admin_service_test.go:567` asserts keys. Scenarios **seen failing first**: `1,5` refused under Value (`event-fees.spec.ts`); a stranded ticket window shows a field error under "Event Start - End" (`admin-event.spec.ts`) — today it shows nothing, and after this landing the ticket form's existing field mapping already places the API's sentence; the throttle rig's refusal carries the sentence (`rate-limit.spec.ts`); a blank tenant name and a blank booth points-per-visitor (`booth-management.spec.ts`) |
| **44** | **The shared piece** (FR-016b, FR-016c, R55): `splitFormErrors`, `useFormErrors`, `FormErrorAlert`; the non-sentence filter in `mapFieldErrors`; `useAction` and `useBlockAction` derive `error` through the split. No form changes | Unit only, and **no visible change** — a hosted form's error is identical while `actionFailure` still omits the message beside field errors. Tests cover: unmatched name → unplaced; prefix match; display rule both ways; RFC3339 value dropped with message kept |
| **45** | **Event and ticket surfaces migrated**: ticket, package, event, fee (both), prefix, brand, content cards, social links, social platforms, terms, delete event, tickets and packages panels, fee tab and manager | Component tests updated to assert placement. Scenarios: `admin-event.spec.ts`, `event-fees.spec.ts`, `event-social.spec.ts` stay green |
| **46** | **Admin workspace surfaces migrated**: tenant and booth forms (alert moves inside; `onFailed` for failures removed), tenant and booth headers, users (wizard returns to the owning step), point settings (alert beside Apply), both leaderboard dialogs, the tenant sales, booth activity, story and leaderboard tables, transaction form, award panel, sign-in, change password | Scenarios **seen failing first**: leaderboard start outside the event, deduction over a moved balance (`event-admin.spec.ts`); a username taken before Create and a user deleted while being edited (`user-management.spec.ts`); a decimal in a whole-number setting (`point-settings.spec.ts`), whose client check `wholeNumberProblem` accepted two decimals. `booth-management.spec.ts`, `profile.spec.ts` stay green |
| **47** | **Visitor and operator surfaces migrated, and the message always carried** (FR-016b, FR-019b): registration, holder forms, terms dialog, resend row, identify, change-username (`onIdentify`), mission form, ticket gate; the scan-refusal mapping and an `error.tsx` in the gate-keeper, till and booth route groups; `actionFailure` returns the message beside field errors | Scenarios **seen failing first**: free registration refused on date of birth (`free-registration.spec.ts`); a gate read refused for a reason other than an unknown ticket (`gate-keeper.spec.ts`); a rename after the visitor cookie is cleared opens identification (`visitor-leaderboard.spec.ts`). `guest-purchase.spec.ts` stays green — the holder forms are on the purchase journey |
| **48** | **The window sentence and the datetime bound** (FR-016d, R56–R57): the ticket form renders *"Must fall within the event: {start} — {end}"*; `date-picker.tsx` accepts `YYYY-MM-DDTHH:mm` and clamps on the bound's day, its "deliberately day-granular" note rewritten; only the ticket form's call sites change | The stranded-window scenario **tightened** to the full sentence, seen failing on landing 47's tree (which shows the API's sentence). Picker unit tests: day bound unchanged; datetime bound clamps both from the calendar and from the time columns. By hand: the first day's hours stop at the event's start |
| **49** | **The gate** (FR-016c): `contract/form-errors-shared` at `error`, **no baseline**, with a `Linter`-API test beside it | **Shown red first**: the rule's test fails with its check removed; a staged client module reading `result.message` from an action without the hook is refused by the commit hook. Whole-tree `bun run lint` passes — and that it passes with no baseline is the evidence landings 45–47 were complete |

**Why the scenario for the reported case changes twice.** It is authored at 43, where the tree
before shows nothing and the tree after shows the API's sentence under the range — that pair
pins the defect the user hit. It is tightened at 48 to the sentence FR-016d asks for. Writing it
once at 48 would never have been red against the bug; writing it once at 43 would never pin
the words.

**Why the lint rule is last and has no baseline.** Landing 38 needed 138 entries because
backfilling tests is a separate project. Migrating a form to the shared piece is not: it is the
work this addendum already does, file by file. A baseline here would be a list of forms known to
lose errors, committed.

### What this addendum does not do

**It does not fix the three defects the audit found that are not about display** — Admin
content cards calling Super Admin routes, event delete blocked by a foreign key, package sales
end unchecked. They are in the specification's Out of Scope, each for its own change.

**It does not make error numbers unique.** Shared groups stay (R50). Nor does it correct codes
raised with a status their number disagrees with; none of them is silent.

**It does not fix the date-of-birth "today" disagreement** between the browser and the API. A
scenario depends on it; a separate change should fix it and move that scenario's arrangement.

**It does not give gender an admin API**, which is why that half of the registration refusal
has no scenario.

**It does not re-word refusals that already reach the reader correctly.** The audit's "fine"
lists stand as they are.

## Complexity Tracking

> Filled only where the Constitution Check needs justification.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Relocating the `e2e/` suite, which Principle VIII names by path | Requested directory contract places the acceptance suite at `frontend/__test__/` | Leaving it at the root was offered and declined. Requires a Constitution amendment (FR-042), scheduled — not waived. The suite's authority, substitution rule, back-door prohibition and both-cache-modes rule all transfer verbatim; only its location changes. |
| Reversing FR-006f, a requirement this specification itself authored | The original reasoning was factually wrong: it held that any fronting proxy makes `Origin` and `Host` disagree. The framework checks `x-forwarded-host` **before** `host`, so a normally-configured proxy passes with no allowlist at all | Leaving the requirement in place was considered and rejected. It mandated configuring a setting that was empty in every environment, on a premise that does not hold — and a requirement nobody can satisfy meaningfully teaches readers to skip requirements. The mismatch it guarded is real but arises only where a proxy rewrites `Host` and sets no `x-forwarded-host`, and is correctly repaired at the proxy |
| A backend change (FR-005d) inside a frontend refactor | Once the app server is the only caller, a forwarded-address header honoured from anyone lets any client evade per-address limits | Leaving it is not neutral: FR-005c makes the app server send that header, so without FR-005d the limits become trivially spoofable by the same change that makes them necessary. |
| ~~A second dependency manifest inside `frontend/`~~ | **Superseded 2026-08-18.** The suite shares `frontend/package.json`: one manifest, one lockfile, one install, with Playwright and the database driver as frontend development dependencies. Of the three objections recorded here, only the module-system one survived re-examination, and it was addressed rather than accommodated. See spec FR-038c-i. |
| Reversing FR-038f's placement of the built-stack runner script under `frontend/scripts/` | FR-038g moves the build and start into the Playwright configuration, leaving the script as a second copy of the frontend environment block — including the five payment sentinels whose absence makes spec 020's assertion pass vacuously | Keeping the script as a thin wrapper was considered and rejected: it would still need a reason to exist, and the duplication is the whole hazard. FR-038f's rule was right for a script that had to exist; this removes the reason it had to, so the rule is superseded rather than broken |
| A Constitution amendment for a rule this specification did not author (FR-042a) | `main` narrowed the derived-sold-count rule at `constitution.md:1208` and left the version at 6.2.0 with no Sync Impact Report. After the rebase the file carries binding text no version covers | Taking the text verbatim and leaving the version alone was considered. Rejected: an amendment no version covers cannot be dated, and the rebase is the moment both sides are actually in front of someone. The repair is additive — `ARCHITECTURE.md`, `PRD.md` and `SCHEMA.md` already moved in the same commit, so only the bump and the report are missing |
| Dropping Vitest, which the Constitution names in binding text twice | FR-063 adopts `bun test`; the Constitution's Principle VIII and Technology Stack bullets both name Vitest by product | Keeping Vitest purely to avoid an amendment was considered and rejected: it leaves two test frameworks in a repository whose stated direction is one toolchain. Requires an amendment (6.6.0 → 6.7.0), scheduled with FR-042's — not waived. The bullets become **tool-independent** rather than renamed, which is Principle VIII's own precedent and means the next runner change needs no amendment |
| A lint rule carrying a committed 138-file exemption list (FR-058) | The adopted runner cannot report a file no test imports, so coverage structurally cannot see the 61% of modules with no test. The breadth guarantee has to live somewhere else | Landing the rule with no baseline was considered and rejected: `bun run lint` would report 138 errors on its first run, which is FR-059's own stated failure mode — a gate that refuses everything on day one is one contributors bypass. Backfilling 138 tests first was rejected as a different project, and one that would produce tests written to satisfy a counter |
| A container smoke check, a fourth verification mechanism alongside three test tiers (FR-066) | The acceptance suite builds and serves a production build but never reaches the **container**. `bun server.js` against Next's standalone output is therefore exercised only in deployment, on the payment path | Extending the acceptance suite to cover it was considered and is not possible: the suite drives a browser against a locally-started server, and the container's entrypoint is precisely what that bypasses. Accepting the gap was rejected because the deployment is self-hosted and the first observation of a failure would be a live outage |
| Changing the Go API's error envelope inside a frontend refactor (FR-016a, FR-019a, FR-019b), which this specification's Out of Scope excluded until 2026-09-17 | The reported silence has a cause on each side: the API put context values where a client reads messages, and the client dropped the message when it found any. A frontend-only fix would still render those values as if they were messages | Frontend-only was offered and declined in clarification. A separate backend specification was considered: the two halves cannot be verified apart — every acceptance scenario for this defect crosses both — so splitting them buys two reviews of half a fix. The exception is scoped to the error envelope and written into Out of Scope; endpoints, DTOs and the schema stay excluded. Precedent: FR-005d, the forwarded-address change, above |
| A lint rule landing with no baseline, requiring ~40 modules to migrate first (FR-016c) | A form that handles a server action's result without the shared piece is exactly the defect being fixed. A baseline would commit the list of forms known to lose errors | A baseline like landing 38's was considered and rejected: that one excused missing tests, which is a separate project; this one would excuse the migration this addendum already performs. Landing the rule at `warn` was rejected for FR-059's reason — a warning nobody is refused for is one nobody reads |
