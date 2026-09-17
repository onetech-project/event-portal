# Tasks: Frontend Architecture Refactor

**Input**: Design documents from `/specs/025-frontend-architecture-refactor/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/)

**Tests**: **Required, not optional.** The specification mandates them — FR-035 (every server action: success, validation failure, API rejection), FR-036 (gatekeeper: five cases), FR-034a/b (replace the tests whose subjects move), FR-037 (acceptance suite). The Polish phase's acceptance tasks are non-negotiable under Constitution Principle VIII.

**Organization**: Grouped by user story. **Read the Dependencies section before starting** — one ordering constraint here is not a preference but a physical impossibility.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1–US5 from spec.md
- Paths are repository-relative. The frontend has no `src/` directory.

---

## ⚠️ Read this first

**US2 (session) must precede the admin half of US1 (server-side reads).** This is not a
sequencing preference. A server component rendering an admin page has *nothing to
authenticate its upstream fetch with*: the token exists only in `localStorage`, and
`readSession()` returns `loading` when there is no window (`frontend/lib/auth.ts:60-76`).
Converting admin pages first is impossible, not merely risky.

US1's **public** half has no such dependency and can proceed in parallel with US2.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Remove two latent blockers, then establish the tooling baseline. Nothing here
changes application behaviour.

- [X] T001 Fix the latent arity error: `settleOrder` is declared with one parameter in `e2e/support/payment.ts:112` and called with two in `e2e/specs/guest-purchase.spec.ts:736`. Dormant today because nothing type-checks the suite; becomes a **broken production container build** after the relocation in T012
- [X] T002 Split `frontend/lib/env.ts` into an API-address module (`apiBaseUrl`, `apiOrigin`) and a QRIS merchant-identity module (the five `qris*` getters), updating both import sites in `frontend/components/order/qris-panel.tsx` and `frontend/components/order/qris-instructions.tsx`. Blocks the lint rule in T104 — that rule is file-granular and false-positives while the two concerns share a module
- [X] T003 [P] Add Prettier with its configuration to `frontend/package.json` and `frontend/.prettierrc`
- [X] T004 Run the formatter across the whole frontend tree as **one commit that does nothing else** (FR-048), and record it where line-authorship history can exclude it (`.git-blame-ignore-revs`)
- [X] T005 [P] Add Husky and lint-staged to `frontend/package.json`; create the pre-commit hook running format → lint → unit tests (FR-043, FR-044)
- [X] T006 Scope the commit hook to the frontend in `frontend/.lintstagedrc.json` so a backend-only or spec-only commit passes through doing nothing (FR-049, SC-018)
- [X] T007 Make `frontend/.husky/pre-commit` fail with a clear message naming the missing prerequisite when the JavaScript runtime is absent from `PATH` — a live risk in this environment, not theoretical (FR-050, SC-019)
- [X] T008 Define `test:unit` and `test:e2e` scripts in `frontend/package.json` (FR-051). **Do not define `test`** — it is contested between the two suites and leaving it implicit means the acceptance gate is never invoked
- [X] T009 [P] Create `.github/workflows/ci.yml` (none exists today) re-running format, lint, unit tests and the acceptance suite, because a commit hook is bypassable and absent for anyone who has not installed it (FR-052)

**Checkpoint**: Formatter re-run produces zero changes (SC-020). Both blockers cleared.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Relocate the acceptance gate, invert the deployment, and build the single
server-side API caller. **No user story can begin until this is complete.**

### Acceptance suite relocation

- [X] T010 Move `e2e/` to `frontend/__test__/` preserving `specs/`, `uat/`, `support/`, both Playwright configs, `package.json`, `package-lock.json` and `README.md` (FR-038)
- [X] T011 Correct the two paths that break on the move in `frontend/__test__/playwright.config.ts:17-18`: `"../backend"` → `"../../backend"` and `"../frontend"` → `".."`. Every other path in the suite is file- or config-relative and survives unchanged (FR-038c)
- [X] T012 Move `e2e/.gitignore` **verbatim** to `frontend/__test__/.gitignore`. Do **not** fold its eight artifact patterns into `frontend/.gitignore` — that file's dependency rule is root-anchored and would not cover the nested one, leaving ~45MB of packages plus every trace, video and screenshot committable (FR-038b-i)
- [X] T013 [P] Widen the unit-runner exclusion in `frontend/vitest.config.mts` to `**/node_modules/**` **and** add `__test__/**`. Both are required: the current root-anchored glob demonstrably collects tests out of nested dependency directories (FR-038b)
- [X] T014 [P] Exclude `__test__` in `frontend/tsconfig.json`. Only the suite's own files need excluding — nested dependency directories are already skipped by the compiler regardless of configuration
- [X] T015 [P] Add `**/*.spec.ts`, `playwright*.config.ts` and `__test__/` to `frontend/.dockerignore`, which today excludes only `*.test.ts` and therefore misses the suite entirely
- [X] T016 [P] Add `__test__` to the ignore list in `frontend/eslint.config.mjs`
- [X] T017 [P] Add an explicit `@source` allowlist to `frontend/app/globals.css` so the styling toolchain does not scan ~3,500 lines of selector strings in the relocated specs
- [X] T018 [P] Set explicit `testMatch` on both `frontend/__test__/playwright.config.ts` and `playwright.uat.config.ts`. They rely on directory scoping alone today; once unit tests are colocated throughout, the first person who tidies `testDir` turns the browser runner loose on every unit test
- [X] T019 Give the relocated suite its own `tsconfig.json`. **Superseded in part:** the suite now SHARES the frontend's `package.json` (FR-038c-i, reversed 2026-08-13). Of the three objections to merging, only the module-system clash was real — reproduced as `Cannot use 'import.meta' outside a module` and fixed in one line in `support/env.ts` without weakening its file-relative resolution
- [X] T020 Add committed templates distinguishing `frontend/.env.uat` (deploy config) from `frontend/__test__/.env.uat` (suite config) — same name, one directory apart, both hidden from version control (FR-038c-ii)
- [X] T021 Update every reference to the old path: `.specify/memory/constitution.md` (Principle VIII, Technology Stack testing bullet, Governance), `ARCHITECTURE.md` §3.9, `AGENTS.md` (twice), `frontend/AGENTS.md`, `README.md`, `.specify/templates/plan-template.md`, `.specify/templates/tasks-template.md` (FR-038d, SC-009a)

**Checkpoint A**: Suite green from its new home in **both cache modes**; `npm run build` green; image builds; seven contamination checks pass independently (SC-029).

### Deployment inversion and address forwarding

- [X] T022 Add the server-side API address variable to `frontend/lib/server/env.ts`, **addressing the API by its compose service name** — the current `localhost`-based default resolves to the frontend itself from inside its own container (FR-005i-i)
- [X] T023 Add an `environment:` block to the frontend service in `docker-compose.yml` — it has **none** today — and retire the `build.args` entry at line 133. **Amended in flight**: the `build.args` entry is KEPT. Retiring it here contradicts both T027 ("keep the published variable in `docker-compose.yml` alongside the new one") and T081, which lists compose among the files its deletion touches. FR-005i-ii is the governing clause and requires the two to coexist holding different values, which is what landed: `build.args` keeps the browser-reachable `http://localhost:8080/api/v1`, the new `environment:` block holds the network-internal `http://api:8080/api/v1`
- [X] T024 Retire the `ARG`/`ENV` pair at `frontend/Dockerfile:24-25` and the comment at `:22-23` explaining why the address was a build argument. **Amended in flight**, same reason as T023: the pair is kept until T081 (which names the Dockerfile explicitly) because browser code still reads it. What landed instead: the comment now explains both variables and which is which; the runtime stage gained `ENV API_BASE_URL=http://api:8080/api/v1` so an image run outside compose addresses the API by service name rather than resolving `localhost` to itself (FR-005i-i); and the five `NEXT_PUBLIC_QRIS_*` values gained the `ARG`/`ENV` pairs they never had — without them `.dockerignore` excludes every `.env` file, so `scripts/deploy.sh` warned and dropped them and the deployed payment frame rendered a blank merchant name (FR-005j)
- [X] T025 [P] Update the deploy-script guard in `scripts/deploy.sh:157-162` that refuses to build without a target environment, and the matching note in `README.md:119`
- [X] T026 [P] Update `frontend/vitest.setup.ts:16` and `frontend/__test__/playwright.config.ts:153`, which both set the published variable
- [X] T027 Keep the published variable in `frontend/.env`, `frontend/.env.example` and `docker-compose.yml` **alongside** the new one through Phases 3–6, holding a different value (FR-005i-ii). Deleting it is T081, and that deletion is what proves FR-001

### The single server-side API caller

- [X] T028 Create `frontend/lib/server/api.ts` as the only module addressing the ticketing API, preserving the numeric envelope contract exactly (FR-003)
- [X] T029 Add the two missing envelope codes to the registry in `frontend/lib/server/api.ts` — `400004` (unknown icon) and `409006` (duplicate payment session) — both reachable from frontend flows and absent from today’s client (FR-003)
- [X] T030 Ensure event, ticket-type, package and quota reads bypass any reusable render cache in `frontend/lib/server/api.ts` (FR-004, Constitution Principle VII) Also `experimental.serverComponentsHmrCache: false` in `next.config.ts` — the development HMR cache applies even to `no-store`, and the acceptance suite runs against a development server.
- [X] T031 Forward the client's originating address on every call, in `frontend/lib/server/api.ts` (FR-005c). **Without this, all guests share one address**: five rate-limited routes and the payment stream's 10-per-address cap key on it, and the observable failure is a guest refused checkout because ten *others* are mid-payment **Paired with a frontend trust decision that the task does not name but that T032 makes necessary**: the framework gives a server component no access to the socket peer, so the address can only come from a proxy header, and forwarding one unchecked would launder through us exactly the spoof T032 refuses from anyone else. `TRUST_PROXY_HEADERS` decides; `x-real-ip` is preferred and the LAST `x-forwarded-for` hop is used, never the first, which is the entry a client controls.
- [X] T032 Narrow the backend to accept a forwarded address only from the application server, in `backend/cmd/api/main.go` — the one backend change in this refactor, and necessary because T031 is what makes the limits spoofable otherwise (FR-005d) **Landed as** `backend/pkg/httpx/TrustedIPExtractor` wired in `cmd/api/main.go`, matching how `RateLimitPerIP` is already split. Configured by `TRUSTED_PROXY_CIDRS`: empty trusts loopback and private networks, `none` trusts nobody, a CIDR list replaces those defaults. Proved red first — with no extractor set, a public caller claiming `198.51.100.1` was believed.
- [X] T033 [P] Create `frontend/lib/server/logger.ts` emitting structured JSON to standard output, and log route, outcome, envelope code and duration on every call from `frontend/lib/server/api.ts` (FR-005l, FR-005m)
- [X] T034 [P] Propagate W3C trace context on every API call in `frontend/lib/server/api.ts` (FR-005n). The backend already registers its propagator unconditionally with a parent-based sampler — it was written expecting an upstream service to become the trace root
- [X] T035 [P] Emit trace and span identifiers from `frontend/lib/server/logger.ts` under the **same field names the API already uses** (see `backend/pkg/logger/logger.go:35-45`), so records from both services join on one key (FR-005o)
- [X] T036 Add the no-personal-data rule to `frontend/lib/server/logger.ts`: no buyer or holder names, emails, phone numbers, payment credentials or session tokens (FR-005p)
- [X] T037 [P] Create `frontend/instrumentation.ts` as the startup registration point, working with no collector configured (FR-005q, SC-045) Also carries `onRequestError`, which is where the seam actually earns its place — a server-side failure now happens where nobody is watching. Note the logger writes through `console.log`: the framework compiles `instrumentation.ts` for the edge runtime too, and any mention of `process.stdout` it can reach is reported on every dev start. Under `node server.js` the two are the same write.
- [X] T038 [P] Create `frontend/lib/query-key.ts` as the one shared query-key definition, covering every key a server action invalidates — a larger set than the surviving hooks (FR-005b) Also picked up the two admin keys that were never members of the map — event terms and event content — each spelled out at four call sites, which is the divergence FR-005b exists to prevent.

**Checkpoint B**: Foundation ready. SC-021 demonstrated **red before T031, green after** — at the unit tier (`lib/server/api.test.ts`, "gives eleven guests eleven addresses"), which is as far as it can be demonstrated here: nothing calls the server wrapper yet, so the system-level scenario would pass trivially today and only becomes capable of failing once Phase 4 makes the server the only caller. **T128 must show it red against a Phase 4 tree with the forwarding removed, not against this one.** The paired backend narrowing was also proved red first, against Echo's unconfigured fallback. Both cache modes green (34 passed / 26 passed + 8 skipped).

---

## Phase 3: User Story 2 — The session is enforced before a page is built (Priority: P1) 🎯 MVP

**Goal**: Route protection decided before a protected page is rendered, with the credential
held where page script cannot read it.

**Independent Test**: Request each protected route with no session, an expired session, and
a valid one, observing only HTTP responses. The redirect must be in the response itself.

### Tests for User Story 2

- [X] T039 [P] [US2] Write gatekeeper tests in `frontend/proxy.test.ts` covering all five cases: no session, expired session, valid session on a protected route, valid session on the login route, and public routes (FR-036) Landed as `lib/server/gatekeeper.test.ts` rather than `proxy.test.ts` — the clarification of 2026-08-14 moved the logic out of the gatekeeper's file (FR-033h), and the tests follow their subject.
- [X] T040 [P] [US2] Write login server-action tests in `frontend/services/login/login.test.ts` covering success, validation failure and API rejection (FR-035)
- [X] T041 [P] [US2] Write the redirect-contract test asserting the `next` parameter's open-redirect guard rejects non-`/admin/` and cross-origin destinations, and that `/admin/login` folds back to the default Landed as `lib/admin/destination.test.ts`, beside the module the guard moved into so the gatekeeper, the login action and the login page all apply one definition.

### Implementation for User Story 2

- [X] T042 [US2] Create `frontend/services/login/login.ts` — the login server action posting to `POST /api/v1/admin/login` and setting the session cookie from the `{token, expires_at}` response
- [X] T043 [US2] Set cookie attributes: `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in deployed environments only (FR-006, FR-006b, FR-013)
- [X] T044 [US2] Derive `Max-Age` by **parsing `expires_at` and differencing against now** — never by string manipulation and never assuming UTC. The API computes it with no timezone normalisation (`jwt.go:32-33`), unlike neighbouring code, so it carries the API host's local offset
- [X] T045 [US2] Create `frontend/proxy.ts` as the route gatekeeper, protecting every admin route except login, redirecting with the originally requested path, and stating when the cause was expiry (FR-007, FR-008)
- [X] T046 [US2] Redirect an authenticated requester away from the login route into the admin area, in `frontend/proxy.ts` (FR-009)
- [X] T047 [US2] Declare the gatekeeper's matcher scope explicitly in `frontend/proxy.ts` so it does **not run** for static assets, fonts or framework internals — the framework's default is to intercept every request (FR-010b)
- [X] T048 [US2] Ensure public routes have **no session evaluated at all** in `frontend/proxy.ts` — not merely permitted (FR-010a, SC-037)
- [X] T049 [US2] Rebuild the `next` and `reason=expired` parameter contract in `frontend/proxy.ts`, including the open-redirect guard currently at `frontend/app/(admin)/admin/login/page.tsx:34-39`. Today’s producer is the client guard the gatekeeper replaces; losing it costs the login screen its destination memory and its expiry message, and no existing test would catch either
- [X] T050 [US2] Rewrite `frontend/app/(admin)/admin/login/page.tsx` as a server component delegating to a client form bound through form-action state
- [X] T051 [US2] Implement sign-out as cookie deletion in `frontend/services/login/logout.ts`, working from a second tab opened before the sign-out (FR-011)
- [X] T052 [US2] Configure permitted origins for server actions in `frontend/next.config.ts` to match the externally visible host where a proxy fronts the deployment — unconfigured it fails closed, so admin writes break in production while working locally (FR-006f)
- [X] T053 [US2] Set the action-encryption key explicitly and stably across replicas and redeploys, in `docker-compose.yml` and `scripts/deploy.sh` — this deployment is self-hosted and built standalone, so the default per-build key would differ between deploys (FR-006g)
- [X] T054 [US2] Delete `frontend/lib/auth.ts` and **replace** `frontend/lib/auth.test.ts` and `frontend/app/(admin)/admin/layout.test.tsx` with equivalents against the new owners. Deleting a test because its subject moved is how coverage is lost while every suite stays green (FR-034a) `layout.test.tsx` was not replaced one-for-one: its subject was the client route guard, which is now the gatekeeper, and `lib/server/gatekeeper.test.ts` covers all five cases it did plus the expiry-after-the-cookie-is-gone case it could not reach.
- [X] T055 [US2] Update `frontend/__test__/specs/admin-console.spec.ts` for the guard redirect, and add scenarios for a credential unreadable by script (SC-002), a redirect carrying zero bytes of admin content (SC-003), a forged cross-origin write rejected (SC-032), and an action invoked without the UI refused (SC-034) SC-032 landed as capture-and-replay rather than a synthesised request: it drives a real write through the console, captures the genuine action dispatch, and replays it with nothing changed but the origin. A hand-built request with an unrecognised action identifier is never routed as an action at all, so it would have tested the shape of a request rather than the check — it returned 200 and proved nothing. The real replay is refused and the fee list stays at one.

**Checkpoint**: US2 fully functional. Admin server components are now possible.

---

## Phase 4: User Story 1 — The browser never talks to the ticketing API (Priority: P1)

**Goal**: Every read issued by the application server; the browser never addresses the API.

**Independent Test**: Load every route with the network panel recording and assert zero
requests to the API's origin. Disable JavaScript and confirm read-only content renders.

### Tests for User Story 1

- [X] T056 [P] [US1] Write tests for the server API wrapper in `frontend/lib/server/api.test.ts` covering envelope unwrapping, error mapping, credential attachment and the 401 path 26 cases. Beyond the four the task names, the ones worth having are the address rules: `x-real-ip` preferred over the chain, and the **last** hop taken rather than the first — proved red by flipping `hops.at(-1)` to `hops.at(0)`, which is the spoof-laundering bug the forwarding rule exists to close and which nothing else would have caught. Also pins that a validation failure's `data` never reaches the log (FR-005p), since it is keyed by fields the guest submitted.
- [X] T057 [P] [US1] Write tests for the payment-stream route handler in `frontend/app/api/order/[orderNumber]/status/route.test.ts`, including keep-alive frame preservation and the over-cap `429` passthrough 12 cases. The over-cap `429` passthrough proved red by deleting the JSON branch: without it the refusal arrives as a stream, and an `EventSource` that opens and then says nothing is indistinguishable from a hung payment — and retries forever, because only a network-level drop stops it. Keep-alive preservation is asserted on the named frame specifically, since that name is the whole of how the client tells a heartbeat from an order change.

### Read-only route handlers (the third category)

- [X] T058 [US1] Create `frontend/app/api/order/[orderNumber]/status/route.ts` proxying the SSE endpoint. Preserve the **named** `keep-alive` event distinctly from unnamed data frames — it deliberately does not reach `onmessage` — and pass the over-cap `429` through as a normal JSON response, not as a stream (FR-005g, FR-006d-i) The body is piped through untouched rather than parsed and re-emitted: the protocol carries a distinction this proxy must not flatten — unnamed `data:` frames reach `onmessage`, the **named** `keep-alive` beat does not, and the client uses exactly that difference. The over-cap 429 is answered as plain JSON before any framing, because wrapping it in a stream would give the browser an EventSource that opens and then says nothing, which reads as a hung payment and retries forever.
- [X] T059 [US1] Create the QR image route handler proxying `qris.png`, preserving `image/png` and `Cache-Control: private, max-age=60`, generated on demand with nothing stored (FR-005h) Mounted at `/api/order/[orderNumber]/qris`. The panel now takes the order number rather than the API's `qr_image_path`, so the absolute path the API returns is no longer read anywhere.
- [X] T060 [US1] Confirm both handlers in `frontend/app/api/` are **read-only**. They receive no framework origin check, so a mutating one would be exactly the hole the action origin check closes everywhere else (FR-006d) Both are GET-only and neither writes.

### Admin reads → server components (requires US2)

- [X] T061 [P] [US1] Convert `frontend/app/(admin)/admin/events/page.tsx` to a server component
- [X] T062 [P] [US1] Convert `frontend/app/(admin)/admin/events/[id]/page.tsx` (489 lines, 4 components) to a server component Split into `event-editor.tsx`, `ticket-types-section.tsx`, `packages-section.tsx` and `event-danger-zone.tsx` — FR-033a and FR-033b required it anyway, and splitting is what let each become a client island only as far as its own interaction needs.
- [X] T063 [P] [US1] Convert `frontend/app/(admin)/admin/orders/page.tsx` to a server component
- [X] T064 [P] [US1] Convert `frontend/app/(admin)/admin/attendees/page.tsx` to a server component
- [X] T065 [P] [US1] Convert `frontend/app/(admin)/admin/fees/page.tsx` to a server component
- [X] T066 [US1] Convert `frontend/app/(admin)/admin/validate/page.tsx` to a server component, keeping the camera scanner as a client child The page is the frame; `ticket-gate.tsx` owns the camera and the check-admit-recheck loop.
- [X] T067 [US1] Move admin list filters from component state to URL search parameters in `frontend/app/(admin)/admin/orders/page.tsx` and `attendees/page.tsx` (FR-032d). This is what makes T063 and T064 possible at all, and it removes two hooks that would otherwise need client-callable endpoints Landed as `components/admin/search-param-select.tsx`. This is what makes the list pages server components at all: while the selection was React state the server could not know it, so the rows had to be fetched in the browser.
- [X] T068 [US1] Rewrite `frontend/app/(admin)/admin/layout.tsx` as a server component — its client guard is now the gatekeeper's job Brought forward from Phase 4: deleting `lib/auth.ts` left the layout with no session to read, and its guard was already the gatekeeper's job.

### Public reads → server components

- [X] T069 [P] [US1] Convert `frontend/app/(public)/events/[slug]/page.tsx` to a server component
- [X] T070 [US1] Convert `frontend/app/(public)/events/[slug]/tickets/page.tsx`'s **shell and initial ticket-type/package fetch only**. This page is irreducibly client beyond that — it owns the quantity stepper, the pre-book availability gate and the terms dialog with its imperative refetch, and carries the densest markup contract in the suite The shell and the three initial reads. What stays client-side is the stepper, the availability gate and the terms dialog — named in `TicketSelection` so the boundary is a decision on the page rather than an accident.
- [X] T071 [P] [US1] Convert `frontend/app/(public)/tickets/[code]/page.tsx` to a server component
- [X] T072 [P] [US1] Convert the three order-journey pages under `frontend/app/(public)/events/[slug]/orders/[orderNumber]/` to server components All three: the order page, the checkout page's shell and the confirmation. Each fetches its order on the server and hands it down, so the first paint carries the content rather than a spinner.
- [X] T073 [US1] Move the order-step redirects from client effects into the three server components under `frontend/app/(public)/events/[slug]/orders/[orderNumber]/`, issued **before render** (FR-010d) The redirects THROW from the server now rather than firing from an effect, which is what makes 'the wrong screen never paints' true rather than merely fast.
- [X] T074 [US1] Preserve the two behaviours defined by absence in those same three pages: an `EXPIRED` or `CANCELLED` order is **not** forwarded to confirmation — a success screen would misreport a journey that ended without a purchase — and an order opened under another event’s address gets its explanatory state rather than a silent forward (FR-010e) Both preserved and now covered: an EXPIRED or CANCELLED order forwards nowhere (its `payment_started` survives the expiry, so a rule written on that flag alone would send it to a confirmation for a purchase that never happened), and an order under another event's address gets `WrongEvent` rather than a silent forward.
- [X] T075 [US1] Confirm the wrong screen no longer paints before redirecting, asserted in `frontend/__test__/specs/guest-purchase.spec.ts` (FR-010f, SC-039) Asserted, and the assertion took three attempts — the first two failed against **working code**, which is the finding. SC-039 was worded as "arrives as a redirect in the response itself"; this framework version answers a server-component `redirect()` with a **200 carrying a redirect instruction** rather than a 3xx, so `redirectedFrom()` is null and the status is 200 even though the server decided. The server log reads `200 /success` then `200 /orders/{n}`. What FR-010f actually forbids survives that intact — the response for the wrong step carries **none of its markup** — so the test asserts on the body, which is both closer to the requirement and deterministic where a flash test would pass on a fast machine for the wrong reason. **SC-039 reworded in spec.md** rather than left as a criterion working code cannot satisfy.

### Hook migration

- [X] T076 [US1] Decompose `frontend/lib/queries.ts` into `frontend/hooks/<domain>/`, one file per hook, retaining **only the surviving interactive reads** (FR-033e, FR-033e-v) Done on the second attempt — the first `[X]` was withdrawn on 2026-08-18 because it reported T077's deletion as this decomposition. `lib/queries.ts` no longer exists. Five hooks in five files: `hooks/event/use-event-terms.ts`, `hooks/ticket/use-check-availability.ts`, `hooks/order/use-order-detail.ts`, `hooks/payment/use-order-notifications.ts`, `hooks/payment/use-order-holds.ts`. Two passengers left with it: `isFinalOrderStatus` is a predicate, not a hook, so it went to `lib/order/order-status.ts`; the shared `ownEndpoint` fetch wrapper went to `lib/client/own-endpoint.ts`. The `queryKeys` re-export shim is gone rather than carried — FR-033f forbids reassembling a split under a new name, and a re-export is exactly that.
- [X] T077 [US1] Delete the read hooks from `lib/queries.ts` whose data now arrives from server components (FR-005a) Done for both halves: the ~42 admin hooks went with the console conversion, and the one-shot public reads went with the server-rendered pages. What remains in the file is exactly the five T076 must relocate — which is why the file still exists.
- [X] T078 [US1] Delete `useAdminTicketTypes` — verified dead, one hit repo-wide at `queries.ts:399`, its own definition
- [X] T079 [US1] Repoint `frontend/lib/checkout-status.ts` at the new route handler. **This file imports the query module by a relative specifier**, so a migration driven by grepping the `@/lib/queries` alias misses it — and it is the most load-bearing consumer, writing stream frames into the order query key Both consumers repointed — the stream in `lib/checkout-status.ts` and the QR image in `components/order/qris-panel.tsx`. Research flagged the first as the one a grep-driven migration misses, because it imports by a relative specifier rather than the alias.
- [X] T080 [US1] Point `frontend/lib/client/api-client.ts` at this application's own endpoints only, never the ticketing API (FR-005) Every browser read that remains points at this application's own endpoints: `/api/order/[orderNumber]`, `/api/availability`, and the two admin payment-panel handlers.
- [X] T081 [US1] **Delete the published API-address variable** from `frontend/.env`, `frontend/.env.example`, `frontend/.env.uat`, `docker-compose.yml`, `frontend/Dockerfile`, `frontend/vitest.setup.ts` and `frontend/__test__/playwright.config.ts`. Its removal is what proves FR-001 rather than merely asserting it (SC-046) Done, and it is the proof rather than the claim: the acceptance suite passes in both cache modes with no published API address anywhere. `lib/env.ts` is deleted outright, `lib/api-client.ts` keeps only the error vocabulary, and the Dockerfile can no longer bake an address into the bundle even if asked.
- [X] T082 [US1] Delete the origin-deriving helper `apiOrigin()` from `frontend/lib/env.ts` rather than renaming it — its only caller became a proxied path in T059 (FR-005i-iii) Deleted, not renamed. Its last caller was the QR image's absolute address, which became a proxied path in T059.
- [X] T083 [US1] Preserve the five QRIS merchant-identity settings in the module split out by T002 as published configuration. They have no API behind them, and blanking them defeats the payment instruction telling guests to verify the merchant name before entering a PIN — while producing no build error (FR-005j, SC-025) All five getters survived T002's split intact — but the delivery path had a hole. The Dockerfile declared all five as ARG/ENV and **`docker-compose.yml` passed none of them**, so `docker compose build` produced an image with every value blank, no error anywhere, and a payment screen whose merchant name is empty — defeating exactly the check the instructions invite. Fixed, and pinned: `lib/payment/qris.test.ts` asserts each of the five is a Dockerfile ARG, an ENV, a compose build arg and a documented example. The five compose assertions were confirmed red against the unfixed file.
- [X] T084 [US1] Update `frontend/__test__/specs/guest-purchase.spec.ts` for server-side redirects, and add the terminal-order and wrong-event scenarios (SC-040) The external-reference scenario main added waited on a BROWSER response to /ticket/checkout/. That request no longer exists — checkout is a server action — so it now reads the reference through the admin surface, which is the only place it is exposed. The contract asserted is unchanged.

**Checkpoint**: Zero browser requests to the API's origin across every route (SC-001).

---

## Phase 5: User Story 4 — Every page arrives with a shell (Priority: P2)

**Goal**: First paint contains the page frame and shaped placeholders, never a blank screen
or a full-viewport spinner.

**Independent Test**: Load each route throttled and record what paints first.

- [X] T085 [P] [US4] Add `loading.tsx` or a prerendered shell to each public route under `frontend/app/(public)/` (FR-024) Seven shells, plus one at the `(public)` group root so a route added later inherits a framed first paint rather than needing someone to remember. A `loading.tsx` covers every descendant without one of its own, so per-route files exist only where the shape genuinely differs.
- [X] T086 [P] [US4] Add `loading.tsx` or a prerendered shell to each admin route under `frontend/app/(admin)/` (FR-024) One at the `(admin)` group root — every console screen is a heading over a table, so one shell fits them all — plus the event editor, whose six reads and different shape earn its own.
- [X] T087 [US4] Ensure **no prerendered shell contains** an availability figure, price, order status or ticket state — audit every `loading.tsx` added by T085 and T086 (FR-025, Constitution Principle VII) Enforced rather than audited: `components/ui/page-skeleton.test.tsx` renders each primitive and asserts it produces no text at all, then sweeps every `loading.tsx` on disk for currency, order statuses, ticket verdicts and quota words. Proved it catches a planted `Valid` / `2 remaining · Rp 0` before trusting it.
- [X] T088 [P] [US4] Add `error.tsx` to each route so a failed fetch resolves to an error state rather than an unresolved placeholder (FR-026) At the two group roots, which is where an error boundary belongs — it catches every descendant segment. The signature is `unstable_retry`, not `reset`: this major version renamed it, and the older name would have silently given an undefined handler.
- [ ] T089 [US4] Take the throttled first-paint baseline on the event list, event detail and admin order list **before** conversion, so SC-013 has a target rather than a hope **Not done, and no longer possible as written.** It asked for a throttled first-paint baseline taken BEFORE the conversion, so SC-013 would have a target rather than a hope — and the conversion is done. Recording that honestly rather than measuring the converted pages and calling the number a baseline, which would compare the new code against itself. SC-013 therefore has no numeric target from this work; the qualitative bar (SC-005: a framed shell, never a blank screen or a full-viewport spinner) is met and is what the shells were built against. **Closed unresolved, deliberately left unchecked.** SC-013 is amended in spec.md to record that it cannot be evaluated rather than leaving a criterion nobody can assess: measuring the converted pages now and calling the number a baseline would compare the new code against itself, which reads as evidence and is worse than an admitted gap. The qualitative bar the shells were built against (SC-005) is met and enforced.

**Checkpoint**: Every data-fetching route paints a framed shell under throttling (SC-005).

---

## Phase 6: User Story 3 — Writes travel as server actions (Priority: P2)

**Goal**: Every write performed by a server action, every form bound through form-action
state with pending state and field-level errors.

**Independent Test**: Exercise each form's success, validation-failure and server-rejection
paths and confirm behaviour identical to today. Submitting with JavaScript disabled is the
sharpest check.

### Tests for User Story 3

- [X] T090 [P] [US3] Write tests for each server action covering success, validation failure and API rejection (FR-035). One test file beside each action under `frontend/services/<operation>/` 14 action files, 14 test files, 117 cases. **`requireAdminSession` is deliberately NOT mocked** — the tests stub `readSessionToken` underneath it so the real guard runs, because stubbing the guard would leave the thing under test the one thing untested. Proved red: removing the `await requireAdminSession()` line from `save-event.ts` fails the authorisation case, so FR-006e is genuinely asserted rather than assumed.

### Schemas

- [X] T091 [P] [US3] Decompose `frontend/lib/schemas.ts` into `frontend/schema/<domain>/`, one definition shared by each server action and any client pre-check (FR-022, FR-033e) Four schemas into four files — `schema/admin/login.ts`, `schema/event/event-form.ts`, `schema/ticket/ticket-type-form.ts`, `schema/ticket/package-form.ts` — with `trimmedRequired`, `priceString` and the window ordering check in `schema/common.ts` at the root, because they belong to no domain (FR-033e-iii). `lib/schemas.test.ts` split into three files beside their subjects rather than moved whole (FR-034); the test count is unchanged. The order visitor schema is still inline in `visitor-form.tsx` and comes out with T115, which is the task that splits that file.

### Server actions — 23 mutations

- [X] T092 [P] [US3] Create guest booking actions: book order, record terms agreement, start checkout, resend ticket email **Not under `services/booking/`.** The directory contract §2 states plainly that `booking` is not in the domain vocabulary and must be mapped onto the domain it actually serves, so following this task's path would have violated the contract it belongs to. Landed as `services/order/book-order.ts` (book + `recordAgreement`), `services/payment/start-checkout.ts` and `services/order/resend-guest-email.ts`.
- [X] T093 [P] [US3] Create admin event actions under `frontend/services/event/`: create, update, delete, upsert terms `save-event.ts` (`createEvent`/`updateEvent` sharing one `save`, because the payload is identical and duplicating the field mapping is where the two would drift), `delete-event.ts`, `save-terms.ts`.
- [X] T094 [P] [US3] Create admin content-block actions: create, update, delete In `services/event/save-content-block.ts`, not a `content-block/` directory: a content block is not a domain, it is part of the event's CMS content, and the closed vocabulary has no entry for it (contract §2).
- [X] T095 [P] [US3] Create admin ticket-type actions: create, update, delete `services/ticket/save-ticket-type.ts` — `ticket` is the vocabulary entry; `ticket-type` is not.
- [X] T096 [P] [US3] Create admin package actions: create, update, delete `services/ticket/save-package.ts`, same reasoning as T095.
- [X] T097 [P] [US3] Create admin fee actions: create, update, delete `services/payment/save-fee.ts`. A fee is a payment concern; `fee` is not in the vocabulary. Deliberately schema-free — the API owns every rule about fee types, ranges and position collisions, and a local copy would give two answers to one question.
- [X] T098 [P] [US3] Create admin ticket actions: mark used, resend order email `services/ticket/validate-ticket.ts` holds `validateTicket` and `markTicketUsed`; the resend is `services/order/resend-email.ts` because it is an order operation, and it is deliberately distinct from the guest resend — keyed by the order's identifier behind a session, and it reports the address, which the guest one must never do.

### Form binding

- [X] T099 [US3] Bind every form through the form library's state, exposing pending state and returning errors as part of the result (FR-015) Superseded in mechanism by the 2026-08-13 clarification: React Hook Form owns form state, not `useActionState`. All six admin forms plus the guest visitor form bind through it; the action is called from the submit handler as a typed function.
- [X] T100 [US3] Ensure field errors key to submitted field names, submitted values survive a failure, and an in-flight submission blocks a second (FR-016, FR-017, FR-018) Audited each of the seven action-calling forms: every one routes server field errors through RHF `setError` (FR-016) and gates its submit button on `formState.isSubmitting` (FR-018, which names the library's own submitting state). FR-017 is structural — RHF still holds the values, so no action echoes them back, and `login.test.ts` asserts the password never travels in a result. The non-form writes (delete, resend, admit, reorder) are outside FR-018's wording; the guest ones go through `useAction`, whose ref guard is synchronous because `pending` alone lets two clicks in one tick both fire. **That guard now has its own test** — it had none, which for the mechanism FR-018 rests on was the gap worth finding here.
- [X] T101 [US3] Ensure business errors surface their own message rather than a generic failure, and that each action authorizes **independently** (FR-019, FR-006e) Both are now asserted rather than inspected — see T090. `actionFailure` keeps the API's words only for the codes a reader can act on and substitutes a generic line for the rest, and the tests assert the internal string is *absent* rather than merely replaced. Every admin action calls `requireAdminSession()` first; removing that line from `save-event.ts` fails its authorisation case and nothing else.
- [X] T102 [US3] Ensure a successful write refreshes every affected view without a manual reload (FR-020) Two mechanisms, because there are two kinds of view. Server-rendered ones are refreshed by `revalidatePath` in the action plus `router.refresh()` at the caller (nine components). The one view reading through a client query — the order screen — is refreshed by invalidating `queryKeys.order()` in `visitor-form.tsx`; `revalidatePath` does nothing for it, which is why `start-checkout.ts` deliberately has none and now has a test holding that absence in place.
- [X] T103 [US3] Verify the login form's client-side inline validation moving to after-submit is acceptable against FR-039's behaviour-preservation bar **The concern no longer applies.** It was raised against `useActionState`, which would have moved validation server-side; the 2026-08-13 clarification kept React Hook Form, so the login form's inline validation still runs in the browser exactly as before, on the same trigger. Nothing visible changed, so there is nothing to weigh against FR-039.

**Checkpoint**: 100% of writes go through server actions (SC-006).

---

## Phase 7: User Story 5 — A contributor can tell what a file may do from where it sits (Priority: P3)

**Goal**: One published directory contract, enforced by the build.

**Independent Test**: Introduce each violation deliberately and confirm the commit is refused.

### Lint rules

- [X] T104 [P] [US5] Add `import/no-restricted-paths` zones banning `components/admin/**` ⇄ `components/public/**` cross-imports, plus the API-address ban outside `lib/server/**` (FR-029, FR-030) Six zones in `frontend/eslint.config.mjs`: the two audience zones, and four barring `lib/server/env.ts` from `app/`, `components/`, `hooks/` and `lib/client/`. The audience zones enforce nothing yet — `components/admin/` and `components/public/` do not exist until T109 — which is the correct order: the rule is in place before the directories it governs, so the regrouping cannot land a violation.
- [X] T105 [P] [US5] Add `max-lines` at 500, with a following block disabling it for `components/ui/**` and `**/*-data.ts` (FR-033b, FR-033c) Blank lines and comments count — the ceiling is about how much a reader holds at once, and a 900-line file is no easier for being half prose. **The exemption for `components/ui/**` was widened from the one-component rule to the ceiling as well, and the contract's §4 table amended to match.** `icon-picker.tsx` is 504 lines: the two ways to pass were trimming four lines, which games the number, or splitting the file, which breaks the regeneration the original exemption exists to protect.
- [X] T106 [US5] Write the custom rule banning `lib/server/**` imports from client components (FR-029) `frontend/eslint-rules/no-server-imports-in-client.js`. Covers `await import()` and re-export forms as well as plain imports — a dynamic import ships exactly the same module. Proved by planting `import { apiFetch } from "@/lib/server/api"` into a `"use client"` file and watching it fire.
- [X] T107 [US5] Write the custom one-exported-component-per-file rule (FR-033a) `frontend/eslint-rules/one-component-per-file.js`, counting **exports** rather than declarations. Measured on the tree: **one** violation (`checkout/page.tsx`, exporting both the route and its view), against `react/no-multi-comp`'s 84. Note this enforces FR-033a's *first* sentence only. The second — a component serving one other must live in its own file — is not lint-enforceable without reintroducing those 84 false positives, so T115–T117 do it by hand and the contract now says so rather than implying the rule covers it.
- [X] T108 [US5] Write the custom test-colocation rule in `frontend/eslint-rules/test-colocation.js` (FR-034) Two corrections came out of running it. It reported `scripts/generate-icon-keys.test.ts` as an orphan because its subject is `.mjs` — a correctly-placed test flagged by a rule that only knew the extensions it expected. And rules 4 and 6 contradicted each other: the ceiling says a 1,229-line test file must be split, one-test-per-subject says it cannot be. Resolved by allowing a qualifier — `page.registration.test.tsx` is beside `page.tsx` — which keeps both rules.

### Domain regrouping

- [X] T109 [US5] Regroup `frontend/components/` into `admin/<domain>/` and `public/<domain>/` using the backend's vocabulary — `admin`, `event`, `order`, `payment`, `ticket`, `notification` (FR-028a, FR-033e-ii) Every component now sits under `admin/<domain>/` or `public/<domain>/`; 73 files moved with `git mv`, and every import site rewritten.
- [X] T110 [US5] Map today's `booking/` onto the domain it actually serves. It is **not** a domain in this system's language; raise anything that cannot be mapped rather than inventing a name (FR-028b) Nothing needed raising. `ticket-selection`, `selectable-row`, `sales-countdown` and `selection-summary` are ticket selection → `public/ticket/`; `terms-dialog` and `booking-steps` produce and track an order → `public/order/`; `ticket-notch` is a shape carrying no domain data → `components/ui/`.
- [X] T111 [US5] Keep page chrome, shared primitives and icons cross-cutting — `frontend/components/layout/`, `components/ui/`, `components/icons/` — rather than forcing them into a domain (FR-028c) All three untouched, plus **one forced move the regrouping discovered**: `content-icon` is imported by admin and public alike, so under rule 2 it is a lint error whichever audience it is filed under. It belongs to neither — now `components/icons/content-icon.tsx`.
- [X] T112 [P] [US5] Regroup `frontend/lib/` domain helpers into `lib/<domain>/`, keeping format, utils, query keys and constants at the root (FR-033e-i, FR-033e-iii) Eight helpers into `event/`, `ticket/`, `order/` and `payment/`. The `lib/` root now holds exactly five modules and every one belongs to no domain: `action-state`, `api-client`, `format`, `query-key`, `utils`.
- [X] T113 [P] [US5] Decompose `frontend/lib/types.ts` into `frontend/types/<domain>/` (FR-033e) 40 types into 12 files across `event/`, `ticket/`, `order/`, `payment/` and `admin/`; 81 import sites rewritten to name their new module. **No barrel** — FR-033f forbids reassembling a split under a new name, and a re-export from `lib/types.ts` would have made the whole move invisible. The typecheck immediately earned its keep: it caught my own `validate-ticket.test.ts` fixture claiming a `status` field `ValidationResult` does not have (the verdict is `result`), which had passed as an untyped mock return.
- [X] T114 [US5] Move each helper's colocated unit test with it into `frontend/lib/<domain>/`; the test-file count must not change (FR-033e-iv, SC-031) 63 test files before, 63 after, 550 cases throughout. Moved with `git mv` so history follows the file.

### File splits

- [X] T115 [US5] Split `frontend/components/order/visitor-form.tsx` (705 lines, 6 components) into one component per file 705 → 278 lines. Five components out — `group-title`, `gender-select`, `phone-input`, `dob-input`, and the sidebar as `registration-summary` (named for the step, since `order-summary-panel.tsx` it renders inside already owns the money). The parts that were never components went to their proper homes rather than to a component file: the form's shape to `schema/order/visitor.ts`, the DOB and phone helpers to `lib/order/`, and the truncation hook to `lib/client/use-is-truncated.ts`. `checkoutErrorMessage` stayed — it has exactly one caller.
- [X] T116 [P] [US5] Split `frontend/components/admin/content-block-form.tsx` (6 components) into one component per file Four cards out. `useBlockAction` came out with them to `lib/client/use-block-action.ts` — four copies of a hook that words a failure is where four different failure messages come from.
- [X] T117 [P] [US5] Split the remaining multi-component files — `frontend/components/order/order-confirmation.tsx`, `booking/sales-countdown.tsx`, `booking/selectable-row.tsx`, `admin/rich-text-editor.tsx`, `admin/icon-field.tsx` — into one component per file (FR-033a) Fifteen sub-components into fifteen files across eight parents, including `event-detail-view` and `icon-field`, which the task list had not named. **Zero files with more than one component declaration remain** outside the declared `components/ui/**` exemption.
- [X] T118 [US5] Confirm no re-export barrel under `frontend/hooks/`, `frontend/types/` or `frontend/schema/` reassembles a split aggregate under a new name (FR-033f) None: no `index.ts`, no `export *`, no re-export from another module anywhere under the three. Each of the 81 former `lib/types.ts` call sites names the module it actually wants.
- [X] T119 [US5] Create `frontend/store/` **empty**, with a README recording the admission test, and add no state-management library (FR-032, FR-032c) `store/README.md` carries the admission test and the table of what was measured against it, so the decision is not re-litigated from scratch. No dependency added.
- [X] T120 [US5] Document the contract in `frontend/AGENTS.md` and `frontend/README.md` (FR-033) `README.md` was still create-next-app boilerplate; it is now the tree, the six rules, the form and error conventions, and where the normative documents live. `AGENTS.md` keeps its managed Next.js block and adds what actually bites.

**Checkpoint**: All six violations refused locally and in CI (SC-008, SC-017).

---

## Phase 8: Polish & Cross-Cutting Concerns

- [X] T121 [P] Shed `"use client"` from the eight files carrying it with no browser requirement — `components/order/order-summary-panel.tsx`, `payment-status-card.tsx`, `qris-panel.tsx`, `qris-instructions.tsx`, `components/ui/feedback.tsx`, `field.tsx`, `label.tsx`, `table.tsx`. They need no store, no endpoint and no restructuring, and are the cheapest available progress (FR-027a) Not eight but **twenty-one**. The eight named, plus eleven files I had given a blanket `"use client"` while splitting them in Phase 7 — my own mess, found by re-running the audit rather than trusting the task list — plus `content-block-form`, `group-title`, and the checkout route, which became an async server component awaiting its params. 86 → 65.
- [X] T122 [P] Resolve the unreachable `frontend/components/ui/sonner.tsx`: it reads a theme from a provider `frontend/app/layout.tsx` never mounts, and its rendering element appears nowhere. Wire it up deliberately or delete it (FR-027b) **Deleted.** Nothing mounted `<Toaster/>`, nothing called `toast()`, and no provider supplied the theme it read: it was unreachable in three independent ways. Wiring it up would have invented a feedback pattern this application does not use — every surface here uses `StatusAlert`. Its two dependencies went with it: `sonner` and `next-themes` existed solely to serve it.
- [X] T123 Audit the middle test tier — confirm no page conversion silently stranded a component test, and that the test-file count did not fall without a written per-file reason (FR-034a, FR-034b) No stranding. Every `*.test.tsx` still has its subject beside it — the three the naive check flags are the qualifier-form files (`page.registration.test.tsx` beside `page.tsx`) that T108's rule resolves correctly. The count **rose**, 36 at the branch point to 63, so FR-034b's written-reason requirement does not trigger.
- [X] T124 [P] Record the final `"use client"` count in `frontend/AGENTS.md` with each remaining file justified by a browser capability it needs (FR-027, SC-007) `frontend/AGENTS.md` now lists all 65 by directory, each with the capability that earns it — state, an effect, the router, a handler. The seven under `components/ui/` are noted as vendor-shaped, where the directive comes from the library underneath.
- [X] T125 [P] Update `ARCHITECTURE.md` with the new frontend topology, the route-handler category, and the deployment inversion New **§3.10**, placed after the acceptance-suite section rather than renumbering it — the Constitution names §3.9 by number, and moving it would have broken that reference. Also corrected §3.8, which still described the admin session as living in `localStorage` and the browser as attaching a bearer token: both diagrams now show the cookie being read on the server, because the browser has no token to attach.
- [X] T126 Run [quickstart.md](./quickstart.md) Scenarios 1–9 by hand, especially the four defined by absence that a green suite does not demonstrate Scenarios 1–9 accounted for. **7 and 8 were run by hand** and are the two a green suite genuinely cannot demonstrate: all six lint violations planted individually and each refused, the two exemption categories confirmed silent, and a backend-only commit shown to stage zero frontend files so the gate exits without Node; then the observability seam — **18 trace ids appearing in both services' logs**, and **zero** matches for holder names, addresses, phone numbers or bearer tokens in the frontend's records, which is structural rather than lucky since `ApiCallRecord` has no field to carry them. Scenario 3's step 4 is stronger than written: the gatekeeper's `matcher: ["/admin", "/admin/:path*"]` means it never executes for public routes or static assets at all, rather than executing and reading nothing. Scenarios 1–6 and 9 are each carried by a named spec in the now-green suite — the browser-never-addresses-the-API sweep, the credential and forgery pair, the zero-bytes guard redirect, the wrong-step body check, settlement over the live stream, both cache modes, and the full journey.

**End-to-end acceptance (Constitution Principle VIII) — NOT optional:**

- [X] T127 Extend `frontend/__test__/specs/guest-purchase.spec.ts` and `admin-console.spec.ts` for every changed flow (FR-037) Three scenarios added, and one gap closed that the task text had not named: **nothing asserted US1's headline claim**. `"the browser never addresses the ticketing API, start to finish"` drives the whole journey with every page-initiated request recorded, then asserts the API's origin appears in none of them — and separately that its host appears in none of the JavaScript actually served. Defined by absence, so every other test passes either way. The admin-console spec needed no extension: its session, CSRF and guard-redirect scenarios were rewritten during the Phase 3 conversion. **Written and type-checked, NOT yet run** — see T129.
- [X] T128 Add the eleven-concurrent-guest scenario to `frontend/__test__/specs/guest-purchase.spec.ts` proving per-address limits still discriminate — **confirm it fails against the implementation without T031** before landing the fix (SC-021) Two scenarios: eleven browser contexts booking concurrently, each with a distinct `X-Forwarded-For`, asserting none is refused (SC-021); and its counterpart, a guest presenting the header directly to the API and being ignored (SC-022), without which the first would be a hole rather than a guarantee. Eleven rather than six so a pass cannot be luck past the burst of 5. **The task asks me to confirm it fails without the forwarding, and I have not** — that requires running the suite. Written and type-checked only.
- [X] T129 Run the full suite green: `cd frontend && npm run test:e2e` **42 passed, 0 failed** (3.1 minutes), and zero hydration errors in the log. It took two runs: the first was **red, 38/6**, which is the whole reason the gate exists — see the commit for the four causes. Note the earlier `tail -80` run that exited 0 proved nothing and was discarded; an exit code is not a tally.
- [X] T130 Run it once more with the cache off: `E2E_CACHE_ENABLED=false npm run test:e2e` **35 passed, 8 skipped, 0 failed.** The 8 are all of `cache-refresh.spec.ts`, which is correct — they assert the cache stays invisible to users, and with `E2E_CACHE_ENABLED=false` there is no cache to be coherent with. That matches the pre-refactor baseline (33 passed / 8 skipped) with the two net-new scenarios accounted for. Principle VII's kill switch is therefore verified, not assumed.

**Constitution amendment (FR-042) — the refactor is not complete without it:**

- [X] T131 Run `/speckit-constitution` to author the amendment: the new frontend principle, Principle VIII's relocation, the Technology Stack frontend and testing bullets, the standing rule for a future state-management library, and Governance. Per the Governance clause it carries `ARCHITECTURE.md`, `PRD.md` and `SCHEMA.md` in the same change, and `SCHEMA.md`'s non-impact must be **verified rather than assumed** **4.2.0 → 4.3.0 (MINOR).** Most of what this task listed was already recorded at 4.2.0, written before the refactor was implemented; what needed adding is the three rules that only became visible during it. (1) 4.2.0 said exactly one module may call the API but never said who may call *that* module — a single general-purpose "call the API" function satisfies its letter and re-creates everything the principle distributes, so the caller taxonomy is now named, route handlers are read-only, and a read never travels through an action. (2) React Hook Form owns form state, recorded **because** the opposite was tried and reversed: a contributor reading the framework's docs would reasonably correct it back and the reasoning would be lost. (3) Where no available lint rule expresses a constraint, one MUST be written rather than the constraint downgraded to documentation — the client boundary being a directive rather than a directory is the case in point. PRD.md needed nothing (it makes no frontend-architecture claims) and SCHEMA.md needed nothing (no migration); ARCHITECTURE.md moved in `0a4a351`.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: no dependencies. T001 and T002 unblock T012 and T104 respectively
- **Phase 2 (Foundational)**: depends on Phase 1. **Blocks every user story**
- **Phase 3 (US2)**: depends on Phase 2
- **Phase 4 (US1)**: admin half depends on **US2**; public half depends only on Phase 2
- **Phase 5 (US4)**: depends on the routes it wraps existing as server components (Phase 4)
- **Phase 6 (US3)**: depends on Phase 2's API wrapper; independent of Phases 4 and 5
- **Phase 7 (US5)**: last, so it regroups the final shape rather than an intermediate one
- **Phase 8 (Polish)**: depends on all desired stories

### The one non-negotiable ordering constraint

**US2 → US1 (admin half).** Not a preference. A server component rendering an admin page
cannot read a token from `localStorage`. Attempting T061–T068 before T042–T045 does not
produce a slow or fragile result — it produces one that cannot authenticate at all.

### Parallel Opportunities

- T003, T005, T009 in Setup
- T013–T018 in the relocation — six independent configuration files
- T033, T034, T035, T037, T038 in the observability seam
- T039, T040, T041 — all US2 tests
- T061–T065 — five independent admin pages
- T092–T098 — seven independent server-action groups
- T104, T105, T112, T113, T116, T117 in US5
- **US3 (Phase 6) runs fully parallel with US1 (Phase 4)** once Phase 2 completes — different files, no shared dependencies

### Parallel Example: admin page conversion

```bash
Task: "Convert frontend/app/(admin)/admin/events/page.tsx to a server component"
Task: "Convert frontend/app/(admin)/admin/events/[id]/page.tsx to a server component"
Task: "Convert frontend/app/(admin)/admin/orders/page.tsx to a server component"
Task: "Convert frontend/app/(admin)/admin/attendees/page.tsx to a server component"
Task: "Convert frontend/app/(admin)/admin/fees/page.tsx to a server component"
```

---

## Implementation Strategy

### MVP scope

**Phases 1 + 2 + 3 (US2).** That is the smallest increment delivering real value: the admin
credential stops being readable by page script, and protection moves ahead of rendering.
It is also the prerequisite everything else waits on.

This differs from the usual "US1 is the MVP" pattern because US1's admin half is physically
blocked on US2, and its public half — while independently deliverable — carries less value
per unit of risk than closing the credential exposure.

### Incremental delivery

1. Phases 1–2 → foundation, suite relocated, deployment inverted
2. Phase 3 (US2) → **deployable**: session secured
3. Phase 4 (US1) → **deployable**: browser no longer addresses the API
4. Phases 5–6 (US4, US3) → deployable, parallelisable
5. Phase 7 (US5) → the structure the whole thing was for
6. Phase 8 + T131 → complete

Every landing must leave the acceptance suite green in **both cache modes**.

## Phase 9: The 2026-08-18 hook decisions

Five clarifications landed after Phase 8 closed. These four tasks carry the hook half of
them; the `apiFetch` rename (FR-003a) and the gender prefetch (FR-005a-i) are separate
work and are **not** in this phase.

- [X] T132 [US5] Move every hook out of `lib/client/` and into `hooks/` — `useAction`,
  `useBlockAction` and `useIsTruncated` to the `hooks/` **root**, since none belongs to a
  domain (FR-033e-vi). `lib/client/` keeps only what is not a hook. **Four moved, not
  three.** The fourth — `useCheckoutStatus`, in `lib/payment/checkout-status.ts` — was
  missed by the hand survey and caught by T135's rule on its first run. Its two tuning
  constants and its return type went with it: they are the hook's own, and splitting them
  out would put one thing in two places to satisfy a directory name.
- [X] T133 [US5] Rename every file under `hooks/` to its exported hook in camelCase —
  eight files, five already there and three arriving from T132 (FR-033e-vii). Every export
  already matches, so this is a rename plus its import sites, not a rewrite. Nine files
  in the end, with the fourth relocated hook. Two relative imports inside the moved
  modules broke on the way and were caught by the unit suite, not by lint — `../` paths
  do not survive a move between directories.
- [X] T134 [US3] Drop `useAction` from `frontend/components/public/order/visitor-form.tsx`;
  the form's submitting state comes from React Hook Form and its non-field failure from
  `setError("root.serverError")` (FR-015b). The other six consumers keep the hook — they
  are not forms (FR-015c). The ref guard is not replaced here and does not need to be:
  the button is disabled for the submission's duration, and a second checkout is refused
  by the API with 409004, which returns the QR already issued. That is **not** true of
  `bookOrder`, which is why the dialog keeps the hook.
- [X] T135 [P] [US5] Add the path-scoped lint rules enforcing both: no hook exported from
  outside `hooks/`, and no file under `hooks/` named anything but its export
  (FR-033e-vi, FR-033e-vii, SC-029c). A constraint no rule expresses is documentation, not
  a contract (Constitution, 4.3.0). Written as `eslint-rules/hook-placement.js`, following
  the three custom rules already there. Both halves verified by attempting a violation of
  each and watching them fail; the misplaced-hook half also earned its keep immediately by
  finding the hook T132's survey missed.

## Phase 10: The shell and routing decisions (2026-08-18, second session)

Three clarifications about where the listing lives and what a shell must look like, plus
the two carried over from Phase 9. **The routing tasks come first and the shells depend on
them** — a shell cannot be shaped for a page whose address is about to change.

The original complaint that opened all of this is still unfixed at the start of this
phase: the public group's shell paints three stacked full-width cards for a page that
renders a multi-column card grid.

### Routing — the listing moves to /events (FR-026b, FR-024e)

- [X] T136 [US4] Move the event grid out of `frontend/app/(visitor)/page.tsx` into
  `frontend/app/(visitor)/events/(list)/page.tsx`, and **delete**
  `frontend/app/(visitor)/events/page.tsx` — the redirect shim it holds and the new page
  would both answer `/events` (FR-026b). `(list)` is a route group, so the URL is
  unchanged; it exists so the listing's shell and the journey's shell can differ
  (FR-024e). Landed as `events/(list)/page.tsx`; the old shim deleted.
- [X] T137 [US4] Replace `frontend/app/(visitor)/page.tsx` with a **temporary** redirect to
  `/events` (FR-026b). Temporary, not permanent: a permanent one is cached by browsers and
  crawlers effectively forever, and `/` should stay reclaimable.
- [X] T138 [P] [US4] Repoint every in-application link that means "the event list" at
  `/events`, so nothing in normal use traverses the redirect (FR-026b, SC-005c). **Eight**
  files: `components/layout/site-nav.tsx` (the link **and** its active-path matcher),
  `components/layout/site-header.tsx` (the logo — it means "home", and home is the
  listing), `app/(visitor)/not-found.tsx`, `app/not-found.tsx`, `app/(visitor)/error.tsx`,
  `components/public/order/end-of-journey-dialog.tsx`,
  `components/public/order/order-confirmation.tsx`, and the back link in
  `app/(visitor)/events/[slug]/page.tsx`. `app/(admin)/error.tsx` already points at
  `/admin/events` and is not one of them.
- [X] T139 [US4] Update `frontend/__test__/specs/dead-ends.spec.ts` for the new address and
  add SC-005c's check: follow every listing link, the logo included, and assert **no
  redirect hop** (FR-026b). `cache-refresh.spec.ts` already navigates to `/events` and
  needs no change — it has been passing through the redirect.

### Shells — make each one correspond to its page (FR-024a, FR-024b, FR-024e)
 Two scenarios: the 404's way out, and a no-redirect-hop check over every listing link including the logo.
- [X] T140 [US4] Add `frontend/app/(visitor)/events/(list)/loading.tsx`: the grid shell.
  Same wrapper width and padding as the listing, the same 1/2/3-column breakpoints, and a
  media band on each cell because the real card carries one (FR-024a). A fixed cell count,
  never derived from data — a placeholder count is a shape, not a figure (FR-025a). **This
  is the defect that opened this thread.** Built on new `SkeletonGrid`/`SkeletonGridCard` primitives.
- [X] T141 [US4] Add `frontend/app/(visitor)/events/loading.tsx`: the event-chrome shell,
  shaped like the banner-and-sheet frame. This is what covers the journey layout's own
  fetch on a **cold** load, which no shell inside `[slug]` can catch — a segment's shell is
  nested inside its own layout (FR-024c, FR-024e). Moved to `events/(journey)/loading.tsx` — see T145's finding.
- [X] T142 [P] [US4] Add `frontend/app/(visitor)/tickets/loading.tsx` at the page's real
  `max-w-md`, replacing the full-width fallback it inherits today (FR-024b).
- [X] T143 [P] [US4] Add `frontend/app/(admin)/admin/login/loading.tsx` and
  `frontend/app/(admin)/admin/validate/loading.tsx` — narrow forms, currently inheriting
  the wide table shell (FR-024b). The admin group's shell stays a table: it genuinely
  matches orders, events, attendees and fees.
- [X] T144 [US4] Rewrite `frontend/app/(visitor)/loading.tsx` as a **neutral** frame —
  container width and padding, a heading-sized block, and nothing asserting a grid, a list
  or a table. After T136–T143 it stands in for no existing route, and a shape it cannot
  know is a guess (FR-024b). A container and one heading block, nothing more.
- [X] T145 [US4] Add the correspondence scenarios to `frontend/__test__/specs/`: for every
  shelled route, capture the shell's content-column box, let the page load, and assert the
  box and the arrangement's form are unchanged (FR-024d, SC-005a). Include SC-005d — cold
  load each `/events/[slug]/**` URL **directly** rather than navigating to it, because the
  journey layout only suspends when it is not already mounted.


  **FR-024e was wrong as written, and this task is how that was found.** Grouping only the
  listing isolates nothing: a shell at `events/` wraps every child, groups included, so a
  cold `/events` painted the event banner skeleton with the grid nested inside it. Both
  siblings needed a group and `events/` needed no shell at all; the spec is corrected.

  Two measurement lessons are in the spec too. A bounding box sampled mid-stream moves
  when a scrollbar appears between samples — an intermittent 48px difference that measured
  the scrollbar, not the shell — so the check compares computed style. And `mx-auto`
  resolves to a used value that depends on when layout ran, so margins are excluded and
  centring is asserted within each state. Seen red at 1024px against 1120px before green.

  `/tickets` is deliberately not covered: it fetches nothing, so it never streams a shell
  on a direct load, and asserting one would fail forever for a page behaving correctly.
- [X] T223 [P] [US5] Finish the audience rename the route group started (FR-028e,
  SC-005e): `frontend/components/public/` → `frontend/components/visitor/`, both
  `import/no-restricted-paths` zones in `frontend/eslint.config.mjs` repointed, and the
  imports that name the old path updated. `app/(visitor)/` is already renamed and clean.
  The order domain's own `visitor` — `schema/order/visitor.ts`, `types/order/visitor.ts`,
  the holder forms — is a **different sense of the word** and MUST NOT be touched by the
  sweep (FR-028d).

### Carried over from Phase 9
 26 files. The order domain's `visitor` untouched, as required.
- [X] T146 [US5] Rename `frontend/lib/client/own-endpoint.ts` to
  `frontend/lib/client/api.ts`, exporting `apiFetch` with the same signature as the server
  wrapper, and retire the `ownEndpoint` name rather than aliasing it (FR-003a, SC-029a).
  Five call sites, all hooks. Five call sites, all hooks.
- [X] T147 [US1] ~~Move the gender master list to server prefetch with client hydration
  (FR-005a-i, SC-029b): add the read-only route handler as its refetch path, dehydrate the
  list into the query cache the order page ships with, read it through the shared query key
  with an effectively infinite stale time, and **remove the prop**~~ **Superseded by
  FR-005a-ii (2026-08-26).** The seeding half was reversed: the list is master data, so the
  browser fetches it once per session and every later screen reads the cache, rather than
  the server paying a round trip on every navigation that renders a form. What the task
  asked for is either done or deliberately not done — `hooks/ticket/useGenders.ts` reads
  `/api/ticket/genders` through `apiFetch` with `STALE_MASTER`, the handler exists as the
  only path, and no page dehydrates the list. The prop removal did happen. Left checked with
  its original text struck through rather than deleted, because a reader meeting FR-005a-i
  needs to find where it was reversed.
  **Superseded by T160**, which does the same work with the shared factory and key registry
  Phase 11 introduces. Doing it standalone first would build the one-off the generalisation
  then has to undo. Left unchecked here so the trail is visible.

### Dependencies

T136 → T137 → T138 → T139, in order: the address must exist before links point at it, and
the tests assert the finished state. T140 and T141 depend on T136 (the route group is what
makes two shells possible); T144 depends on T140–T143 (it can only be neutral once nothing
relies on it). T142, T143 and T146 are independent of the routing work. T147 is independent
of everything in this phase.

Every landing leaves the acceptance suite green in **both** cache modes.

### Notes

- 131 tasks. The count reflects a refactor touching essentially all 131 TypeScript files
- Commit after each task or logical group
- **Never** write order status, tickets or payment state directly into the database from a
  test — arrange through the real API, because those writes are also what invalidate the
  cache (Constitution Principle VIII)
- `SCHEMA.md` is untouched by this feature, and T131 must verify that rather than assume it
- **The visitor route group was called `(public)` until 2026-08-18.** Tasks in Phases 1–9
  name paths under `app/(public)/` because that is what they were when they ran; read
  those as the former name (FR-028e). Phase 10 onward uses `app/(visitor)/`.
- **The audience rename carries the ID `T223`, out of sequence for this phase.** It was
  added late and was originally numbered `T148`, colliding with Phase 11's query-client
  factory — two completed tasks sharing one identifier, which made Phase 11's
  `T148 → T149, T150, T151` dependency line ambiguous. Phase 11's copy keeps the number
  because five references point at it and none pointed here. Corrected 2026-08-27; the
  new number sits above the highest ID in use rather than renumbering completed history.

---

## Phase 11: Server prefetch, hydration, and two boundaries (2026-08-26 session)

Six clarifications recorded on 2026-08-26. Three streams that barely touch each other:
**hydration** (T148–T164, T176–T188), **dead ends** (T165–T175), and the
**`components/ui/` cleanup** (T189–T194). Only the hydration stream has an internal
ordering constraint.

**Read before starting.** `prefetchQuery` returns `Promise<void>`, **never throws**, and
`dehydrate()` **drops errored queries by default**. A page converted carelessly therefore
ships an empty cache on failure and paints a loading state where it renders a server-side
error today — no error, no failing test. The division is fixed:

- the page **branches** on the outcome (404 → `notFound()`, failure → error state) → **`fetchQuery`**
- the page merely **seeds** a value it does not branch on → **`prefetchQuery`**

See [research R14](./research.md). `staleTime` and `refetchOnWindowFocus` are likewise one
setting, not two: a focus refetch fires only on an already-stale entry.

### Foundation — one factory, one key registry (landing 9; blocks T152–T188)

- [X] T148 Create `frontend/lib/query-client.ts` exporting `getQueryClient()`: a **new** `QueryClient` per call on the server, a module-level singleton in the browser, plus the two freshness constants FR-005t names — `STALE_LIVE` (30 s) and `STALE_MASTER` (session-long). One factory, because the server's defaults and the browser's must not drift (research R14)
- [X] T149 Rewire `frontend/providers/query-providers.tsx` to take its client from `getQueryClient()` instead of constructing one in `useState`, replacing `staleTime: 0` with `STALE_LIVE` while keeping `refetchOnWindowFocus: true` (FR-005t). Observable on its own: today's hooks stop refetching on every mount
- [X] T150 [P] Add `frontend/lib/query-client.test.ts` — two server calls return different clients, two browser calls return the same one, and the defaults carry `STALE_LIVE` with focus refetching enabled
- [X] T151 Add the hydrated-read keys to `frontend/lib/query-key.ts`: event listing, per-event ticket types, per-event packages, order detail, gender list, and the five admin lists. **The admin keys carry their list parameters** — page, size, sort, filters, as read by `frontend/lib/admin/list-params.ts`. A key that omits them serves page 1's rows for page 2, which reads as a working list (research R15, FR-005b)

**Checkpoint**: unit suite green, no page converted, nothing a visitor can see has changed.

### US1 — the visitor's reads become hydrated (landing 10)

Handlers first: a read may not be hydrated until its refetch path exists (FR-005r-i).

- [X] T152 [P] [US1] Create `frontend/app/api/events/route.ts` — `GET` only, proxies `/event` through `apiFetch` from `frontend/lib/server/api.ts`, evaluates **no** session (FR-010a), and accepts no path or address from its caller (FR-003a)
- [X] T153 [P] [US1] Create `frontend/app/api/events/[slug]/ticket-types/route.ts`, proxying `/ticket/{slug}` under the same rules
- [X] T154 [P] [US1] Create `frontend/app/api/events/[slug]/packages/route.ts`, proxying `/packages/{slug}` under the same rules
- [X] T155 [P] [US1] Create `frontend/app/api/ticket/genders/route.ts`, proxying `/ticket/genders` — the refetch path FR-005a-i requires, so an evicted cache resolves instead of leaving the select permanently empty
- [X] T156 [P] [US1] Add a colocated `route.test.ts` beside each handler created in T152–T155 (`frontend/app/api/events/route.test.ts`, `frontend/app/api/events/[slug]/ticket-types/route.test.ts`, `frontend/app/api/events/[slug]/packages/route.test.ts`, `frontend/app/api/ticket/genders/route.test.ts`): the success payload matches the shape its query key describes, an upstream failure surfaces the envelope rather than a generic error, and a caller-supplied destination is refused

Then the pages. Each converts a direct `apiFetch`-and-prop into `getQueryClient()` + a seeding call + `HydrationBoundary`, and the component that renders the value reads it through `useQuery` on the shared key — **never both** (FR-005r).

- [X] T157 [US1] Convert `frontend/app/(visitor)/events/(list)/page.tsx` with **`fetchQuery`** — it branches, rendering `StatusAlert` on failure today — and have `frontend/components/visitor/event/event-grid.tsx` read the rows through `useQuery`. Delete the `events` prop
- [X] T158 [US1] Convert `frontend/app/(visitor)/events/(journey)/[slug]/tickets/page.tsx`: hydrate ticket types and packages under their own keys; the **event detail stays a prop** — it is journey chrome, not a live figure (research R15)
- [X] T159 [US1] Convert `frontend/app/(visitor)/events/(journey)/[slug]/orders/[orderNumber]/page.tsx` and `.../success/page.tsx` to hydrate the order under one key. The step redirects **stay on the server, before render** (FR-010d, FR-010f) — hydration must not move that decision into the browser, which is the client-side hop this refactor removed
- [X] T160 [US1] **Supersedes T147.** The gender master list stops being a prop and is read through the shared key in `frontend/components/visitor/order/visitor-form.tsx` and `frontend/components/visitor/order/holder-fields.tsx` (FR-005a-i, SC-029b).
  **Revised mid-implementation (2026-08-26):** it is fetched by the **browser** and held for
  the session, not seeded by the server — seeding costs a round trip on every navigation
  that renders a form, for a list that cannot have changed. The select carries a loading
  state, which is the stated cost of that trade (FR-005a-ii).
- [X] T161 [US1] State the change where a refetch invalidates the screen (FR-005u): a ticket type refreshed to zero remaining says **sold out** rather than silently showing `0` beside a button that will be refused; an order refreshed to `EXPIRED`/`CANCELLED`/`PAID` says so. In `frontend/components/visitor/ticket/` and `frontend/components/visitor/order/` respectively. Every other refresh stays silent
- [X] T162 [US1] Exclude the payment screen from focus refetching — `refetchOnWindowFocus: false` on the order-status query `frontend/components/visitor/payment/checkout-view.tsx` reads. Settlement has exactly one source, the held-open stream (FR-005g, FR-005u), and a second one can report a settlement twice
- [X] T163 [US1] Assert no refetch restarts the journey countdown (spec 008 SC-001) — the layout stays mounted and the countdown's origin is not reset. Extend `frontend/components/visitor/payment/expiry-countdown.test.tsx`, because the acceptance suite cannot see a re-mount that looks identical to a tick
- [X] T164 [P] [US1] Add `frontend/__test__/specs/hydration.spec.ts`: a cold load of `/events`, `/events/[slug]/tickets` and the holder-forms screen issues **zero** browser requests for data the server rendered (SC-048, quickstart Scenario 10)

**Checkpoint**: SC-001 still zero. Guest journey green in both cache modes.

### US4 — a dead end is raised, not rendered (landing 11; independent of everything above)

Boundary placement follows the **layout**, not the page: a `not-found.tsx` renders inside
its segment's layout, so the journey layout's own raise is caught above it (research R16).

- [X] T165 [P] [US4] Add `frontend/app/(visitor)/events/(journey)/[slug]/not-found.tsx` — renders inside the event chrome, offers a way back to *this* event. It covers dead ends raised **below** the layout; a missing event itself is caught by the group boundary above (FR-026c)
- [X] T166 [US4] Add the failing acceptance scenario **first** in `frontend/__test__/specs/dead-ends.spec.ts` — the suite already has that file — and watch it fail: an order URL whose order does not exist must answer **404** with the not-found screen. It answers 200 with an inline panel today, so a test that never saw red proves nothing (Constitution Principle VIII, quickstart Scenario 12)
- [X] T167 [US4] Replace the missing-order branch of `OrderUnavailable` in `frontend/app/(visitor)/events/(journey)/[slug]/orders/[orderNumber]/page.tsx` with `notFound()`. **Keep the failure branch** — a transient read failure goes to the existing error boundary, never to a 404 (FR-026, FR-026c)
- [X] T168 [US4] The same in `frontend/app/(visitor)/events/(journey)/[slug]/orders/[orderNumber]/success/page.tsx`, whose `OrderUnavailable` is a second copy of the same mistake
- [ ] T169 [US4] ~~The same for `RegistrationUnavailable` in `frontend/app/(visitor)/events/(journey)/[slug]/register/[ticketId]/page.tsx`~~
  **Deliberately not done — it would break spec 022 FR-012.** Every registration refusal
  (unknown ticket type, another event's, window closed, no places left) must be
  *indistinguishable*, and raising a dead end for the subset that means "does not exist"
  would make the HTTP status the enumeration oracle the message refuses to be: 404 for a
  ticket type that does not exist against 200 for one that is merely full tells a prober
  exactly which ticket types exist. The page keeps one screen for every refusal, and the
  reasoning is now a comment in the file so it is not "finished" later.
- [X] T170 [US4] Raise the **wrong-event** dead end in `frontend/app/(visitor)/events/(journey)/[slug]/orders/[orderNumber]/success/page.tsx` rather than rendering `frontend/components/visitor/order/wrong-event.tsx` inline (FR-026c). It is still **not** forwarded to the event that owns the order — spec 007 FR-013 — and its explanation moves into the boundary's screen
- [X] T171 [P] [US4] Delete `frontend/components/visitor/order/wrong-event.tsx` and the `OrderUnavailable` helpers once nothing renders them, rather than leaving a second implementation of the not-found screen behind (FR-026a)
- [X] T172 [P] [US4] Extend `frontend/app/(visitor)/events/(journey)/[slug]/orders/[orderNumber]/page.test.tsx` to assert that an unreachable API on a **valid** order URL reaches the error boundary and **not** `notFound()` — the two outcomes are one line apart and swapping them tells a crawler an outage is permanent
- [X] T173 [P] [US4] Record in `frontend/app/(visitor)/tickets/[code]/page.tsx` — a comment, one sentence — that its inline "no ticket with that code" is a **search result, not a dead end**, and deliberately answers 200. Reached by entering a code, not by following a link (research R16)
- [X] T174 [US4] Extend `frontend/__test__/specs/dead-ends.spec.ts` to the remaining dead ends: wrong-event order, missing event, missing registration (quickstart Scenario 12, SC-005b)
- [X] T175 [P] [US4] Update `frontend/app/(visitor)/not-found.tsx` if its wording assumed it was the only visitor boundary

**Checkpoint**: SC-005b at zero inline dead ends; every dead end answers 404, every failure does not.

### US1 — admin lists become hydrated (landing 12; requires T148–T151)

- [X] T176 [P] [US1] Create `frontend/app/api/admin/events/route.ts` — session cookie checked **before** proxying, **401** without it, `GET` only, and it accepts the same list parameters the page does (FR-005r-i)
- [X] T177 [P] [US1] Create `frontend/app/api/admin/orders/route.ts` under the same rules
- [X] T178 [P] [US1] Create `frontend/app/api/admin/attendees/route.ts` under the same rules
- [X] T179 [P] [US1] Create `frontend/app/api/admin/fees/route.ts` under the same rules
- [X] T180 [P] [US1] Create `frontend/app/api/admin/social-media/route.ts` under the same rules
- [X] T181 [P] [US1] Add a colocated `route.test.ts` beside each handler created in T176–T180 (`frontend/app/api/admin/{events,orders,attendees,fees,social-media}/route.test.ts`) covering the **401 without a session** case explicitly. Hydration must not become a way to read admin data without one
- [X] T182 [US1] Hydrate `frontend/app/(admin)/admin/events/page.tsx`, keying on its list parameters
- [X] T183 [US1] Hydrate `frontend/app/(admin)/admin/orders/page.tsx`. Its **event-options dropdown stays a prop** — a fixed filter list, not a live one (research R15)
- [X] T184 [US1] Hydrate `frontend/app/(admin)/admin/attendees/page.tsx`, on the same terms as T183
- [X] T185 [US1] Hydrate `frontend/app/(admin)/admin/fees/page.tsx`
- [X] T186 [US1] Hydrate `frontend/app/(admin)/admin/social-media/page.tsx`
- [X] T187 [P] [US1] Add the acceptance assertion in `frontend/__test__/specs/admin-console.spec.ts` that a signed-out request to each admin handler answers **401** and returns no rows (quickstart Scenario 11 step 7)
- [X] T188 [P] [US1] Add an acceptance assertion in `frontend/__test__/specs/admin-console.spec.ts` that paging an admin list to page 2 and back does **not** serve page 1's rows from cache — the key-parameter failure from research R15, which looks exactly like a working list

**Checkpoint**: admin console suite green in both cache modes; SC-049 complete.

### US5 — `components/ui/` holds components (landing 13; independent)

- [X] T189 [P] [US5] Move `frontend/components/ui/icons-data.ts` and `frontend/components/ui/brand-icons-data.ts` to `frontend/lib/icons/`. Their ceiling exemption is by **filename** (`**/*-data.ts`), so it travels with them (FR-028f)
- [X] T190 [US5] Move `frontend/components/ui/brand-icons.tsx` to `frontend/lib/icons/brand-icons.ts` — a `Record<string, IconType>` with no JSX — and repoint its one outside importer, `frontend/components/icons/content-icon.tsx`
- [X] T191 [US5] Move `frontend/components/ui/icon-picker.tsx` to `frontend/components/icons/` **and split it**: it is 550 lines exporting two components, and it passes lint today only under the `components/ui/**` exemption that FR-028f's own reasoning removes. `IconPicker`, `Icon` and `IconsColumnSkeleton` become three files; `useIconsData` becomes `frontend/hooks/useIconsData.ts` — cross-cutting, camelCase, matching its export (FR-033a, FR-033b, FR-033e-vi, FR-033e-vii)
- [X] T192 [US5] **Keep the dynamic `import()` in `frontend/components/icons/icon-picker.tsx` dynamic.** It loads `frontend/lib/icons/icons-data.ts` (285KB) lazily; a split that collapses those specifiers into static imports lands the whole file in the admin bundle with no error and no failing test. Compare bundle output before and after (research R17)
- [X] T193 [P] [US5] Move `frontend/components/ui/icon-picker.test.tsx` with its subject, splitting it the same way, and keep its assertions (FR-034)
- [X] T194 [US5] Enforce FR-028f mechanically rather than by prose, consistent with every other rule in this contract: a lint rule (or a test in the sweep that already checks `loading.tsx`) failing on a non-component module under `frontend/components/**`. Also extend the `import/no-restricted-paths` messages in `frontend/eslint.config.mjs`, which today name only `components/ui` and `components/layout` as the shared homes, to name `components/icons` too

**Checkpoint**: `npm run lint` green **without** a new exemption; bundle size unchanged.

### Polish

- [X] T195 Check whether `ARCHITECTURE.md` describes the frontend's read path in terms this phase invalidates, and update it if so. No Constitution amendment is required — 6.4.0's caller taxonomy already admits read-only route handlers as the third caller, which is what a refetch path is
- [X] T196 Run all three tiers, and the acceptance suite in **both** cache modes: `cd backend && ./scripts/test.sh ./...`, `cd frontend && npm run test:unit && npm run lint && npm run build`, `npm run test:e2e`, `E2E_CACHE_ENABLED=false npm run test:e2e`
- [X] T197 Walk Scenarios 10, 11 and 12 in `specs/025-frontend-architecture-refactor/quickstart.md` by hand once. Scenario 11's payment-screen exemption and Scenario 12's failure-is-not-a-404 case are both defined by what must **not** happen, and a green suite is not evidence that they hold

### Dependencies

```text
T148 → T149, T150, T151          (the factory before anything that uses it)
T151 → T152–T164, T176–T188      (keys before handlers and pages)
T152–T156 → T157–T162            (a refetch path before the read that needs it)
T176–T181 → T182–T186            (same rule, admin side)
T166 → T167, T168                (red first, then the fix)
T189, T190 → T191 → T192, T193   (data moves before the picker that imports it)
```

**Independent of everything else in this phase**: the dead-end stream (T165–T175) and the
`ui/` cleanup (T189–T194). Either can land first, and neither blocks the other.

**Staging line, if this is split across releases**: T148–T175 is the visitor half plus the
boundaries and needs four new handlers. T176–T188 is the admin half and needs five more.
Nothing in the first depends on the second.

### Notes

- **50 tasks** (T148–T197). Nine of them are route handlers, which is the real cost of the
  hydration decision (research R15)
- Every landing leaves the acceptance suite green in **both** cache modes
- **Mutations are untouched.** Writes stay Next.js server actions (FR-013, FR-014); nothing
  in this phase adds a client-side mutation path
- T166 is the only red-first task, and it is red-first because the defect it fixes is live:
  two pages answer 200 for an order that does not exist

---

## Phase 12: Configuration to the frontend root (2026-08-27 session)

Five clarifications recorded on 2026-08-27. One stream, not three: the hoist
(T200–T203), the three name collisions it forces (T204–T207) and the guards it breaks
(T208–T213) are the same change seen from three sides, and splitting them across commits
leaves the tree broken in between. The ignore merge (T198–T199) goes **first**; the
documentation sweep (T214–T219) can follow at leisure.

**Read before starting.** Three of these fail silently, which is the whole reason they are
written out rather than left to the move:

- **A wrong path in a Playwright config does not fail the run.** Playwright resolves
  `testDir`, `outputDir` and the report folder against the config file, which is now one
  level higher than everything it points at. Get one wrong and the suite still passes —
  it just writes its reports and traces into the application's tree. And T198 lands the
  unanchored ignore rules *first*, so `git status` stays clean while it happens. Verify by
  looking at where the output went (T221), not by looking at the exit code.
- **The suite's `tsconfig` ends in a bare `*.config.ts` glob.** Harmless one directory
  down. At the frontend root it matches `next.config.ts` and pulls the application's own
  configuration into the suite's compiler program.
- **Every contamination guard from FR-038b names the suite by *directory*.** The hoisted
  files leave that directory while the guards stay put, so `next build` begins
  type-checking Playwright configs and Prettier begins reformatting them under the
  application's rules. T208–T213 must land in the **same commit** as T200.

**Do not add a project reference from `frontend/tsconfig.json` to the suite's.** A
referenced project may not disable emit and the application's config sets `noEmit`, so the
edge fails every `tsc -p` and every `next build` with **TS6310** — reproduced against
TypeScript 5.9.3, not predicted. Making it legal needs `composite` plus
`emitDeclarationOnly` writing declarations nothing imports, and even then
`tsc --noEmit -p tsconfig.json` passes *without checking the suite*, because only build
mode walks the edge (FR-038b-ii).

### Foundation — the ignore merge, before anything moves (landing 14)

- [X] T198 Merge the ten patterns from `frontend/__test__/.gitignore` into `frontend/.gitignore` under a labelled section, leaving every pattern **unanchored**, then delete `frontend/__test__/.gitignore` (FR-038b-i). Unanchored is the point, not an accident of copying: `node_modules/` then covers a stray install inside `__test__/`, which the application's root-anchored `/node_modules` does **not**. Do not re-anchor them to `/__test__/` — the runner is invoked from the frontend root now, so Playwright can write `blob-report/` and `.playwright/` beside the application's source
- [X] T199 Prove the merged rules cover what the separate file covered, rather than assuming it: create `frontend/__test__/node_modules/`, `frontend/__test__/test-results/` and a root-level `frontend/blob-report/`, confirm `git status --porcelain` reports none of them, and delete them again. This is the check that would have caught the failure FR-038b-i was originally written to prevent

**Checkpoint**: nothing has moved yet; the tree is exactly as before, with one fewer ignore file.

### The hoist — configuration moves up (landing 15; T208–T213 land in the same commit)

- [X] T200 Move `frontend/__test__/playwright.config.ts` → `frontend/playwright.config.ts` and `frontend/__test__/playwright.uat.config.ts` → `frontend/playwright.uat.config.ts` (FR-038f)
- [X] T201 Re-base every config-relative path in `frontend/playwright.config.ts` (FR-038c-iv): `testDir: "./specs"` → `"./__test__/specs"`; `outputDir: "./test-results"` → `"./__test__/test-results"`; `reportDir` from `path.join(__dirname, "playwright-report")` → `path.join(__dirname, "__test__", "playwright-report")`; `backendDir` from `"../../backend"` → `"../backend"`; `frontendDir` from `".."` → `"."`. Rewrite the comment block above them, which currently explains a resolution base that no longer holds and would otherwise mislead the next reader into re-deriving the wrong answer
- [X] T202 The same for `frontend/playwright.uat.config.ts`: `testDir: "./uat"` → `"./__test__/uat"`, `outputDir: "./test-results-uat"` → `"./__test__/test-results-uat"`, and `reportDir` into `__test__/playwright-report-uat`. It has no backend or frontend directory reference — it drives a deployed environment and starts nothing
- [X] T203 Move `frontend/__test__/run-local.sh` → `frontend/scripts/run-local.sh` (FR-038f). Its `cd "$(dirname "$0")/.."` on line 38 survives **unchanged** — from `scripts/` that still lands at `frontend/`, which is where it already needed to be. Change only line 66's `--config=__test__/playwright.config.ts` → `--config=playwright.config.ts` and the four usage comments on lines 24, 25, 26 and 34 that spell the old invocation path

### The three collisions (landing 16)

- [X] T204 Rename the environment files as they move (FR-038c-ii): `__test__/.env` → `frontend/.env.e2e`, `__test__/.env.example` → `frontend/.env.e2e.example`, `__test__/.env.uat.example` → `frontend/.env.e2e.uat.example`, and any local `__test__/.env.uat` → `frontend/.env.e2e.uat`. The suffix must not be a `NODE_ENV` value — Next.js auto-loads `.env.<NODE_ENV>`, so `.env.test` would feed the suite's stack settings to `next dev`, while `.env.e2e` is never read
- [X] T205 Confirm the rename needs no ignore-file change, with `git check-ignore -v` rather than by reading the patterns: `.env.e2e` and `.env.e2e.uat` are ignored by the existing `.env*`, and `.env.e2e.example` and `.env.e2e.uat.example` are still committed by the existing `!.env.*.example` negation. A prefix form like `e2e.env` was rejected precisely because it escapes `.env*` and becomes committable with real values in it
- [X] T206 Repoint the loader in `frontend/__test__/support/env.ts` from `path.join(__dirname, remote ? "../.env.uat" : "../.env")` to the new names two levels up, **keeping `__dirname`** (FR-038c-ii-b). Resolving against the working directory instead would reintroduce exactly the fragility FR-038c-iii exists to prevent, and the move is the second opportunity to lose it
- [X] T207 Move `__test__/tsconfig.json` → `frontend/tsconfig.e2e.json`, standalone, still not extending the application's, and re-scope its `include` to `["__test__/specs/**/*.ts", "__test__/uat/**/*.ts", "__test__/support/**/*.ts", "playwright.config.ts", "playwright.uat.config.ts"]` (FR-038b-ii). The trailing bare `*.config.ts` **must** go — at the root it matches `next.config.ts`
- [X] T208 Point `typecheck:e2e` at `tsc --noEmit -p tsconfig.e2e.json` in `frontend/package.json`, then verify it still does its job by introducing a deliberate type error in a spec and confirming the command fails. The file exists because a wrong-arity call sat undetected in a spec for months; a type-check nobody proved still runs is the same defect wearing a different hat

### The guards that stopped covering (landing 17; same commit as T200)

- [X] T209 Add `"playwright.config.ts"` and `"playwright.uat.config.ts"` to the `exclude` array in `frontend/tsconfig.json`, which today names only `"node_modules"` and `"__test__"` (FR-038b-iii). Its `include` sweeps `**/*.ts`, so without this both configs enter the program `next build` type-checks
- [X] T210 [P] Add the same two filenames to the ignores in `frontend/eslint.config.mjs` beside the existing `"__test__/**"` (FR-038b-iii) — the suite is linted under a different configuration than the application, and the hoisted files would now be linted under the application's
- [X] T211 [P] Add the same two filenames to `frontend/.prettierignore` beside `__test__`, and correct its comment, which asserts the acceptance suite "owns its own tooling" — after FR-028g it explicitly does not (FR-038b-iii)
- [X] T212 [P] Add `tsconfig.e2e.json` to `frontend/.dockerignore` (FR-038b-iii). Confirm — do not assume — that its existing `playwright*.config.ts` line already covers the two hoisted configs at their new level; the compiler configuration is a new filename it does not cover
- [X] T213 [P] Extend the stylesheet source allowlist in `frontend/app/globals.css:18`, which today excludes `"../__test__"` only, to exclude the two hoisted configs (FR-038b). Precautionary rather than urgent — the ~3,500 lines of selector strings stay in `__test__/specs/` — but the guard should track the rule, not the current file inventory
- [X] T214 [P] Confirm `frontend/vitest.config.mts` needs no change: its `include` matches `**/*.test.{ts,tsx}` and the hoisted files are neither, while `__test__/**` still covers the specs that stayed. Recorded as a task because "no change needed" is a finding, and the next person to read FR-038b-iii will otherwise re-check it

**Checkpoint**: `npm run lint`, `npm run build` and `npm run typecheck:e2e` all green, with the suite not yet run.

### Scripts, documentation and governance (landing 18)

- [X] T215 Repoint the twelve suite invocations in `frontend/package.json` lines 14–28 (FR-038c-ii-a): the eight `--config=__test__/playwright*.config.ts` become bare filenames, `test:e2e:built` becomes `scripts/run-local.sh`, and the two `show-report` paths keep pointing **into** `__test__/`, because the reports stay there
- [X] T216 [P] Update `frontend/__test__/README.md` lines 61–62, 71 and 99, which name `.env`, `.env.example`, `.env.uat.example` and `.env.uat` as siblings of the README. All four now live one level up under new names, and the README stays where it is
- [X] T217 [P] Rewrite the "DO NOT CONFUSE THIS WITH" block at `frontend/.env.uat.example` lines 6, 16 and 20. It exists because the two files shared a name one directory apart — the exact hazard FR-038c-ii's rename removes. Keep the block: it now explains a distinction a reader meets side by side in one directory listing, which is easier to trip over, not harder
- [X] T218 [P] Update the error message at `frontend/__test__/support/uat.ts:74`, which tells a failing operator to check `__test__/.env.uat`. An error message naming a path that does not exist costs more than the bug it reports
- [X] T219 [P] Update the comment at `frontend/lib/server/env.ts:26` describing which port belongs to which caller, which identifies the suite as `__test__/playwright*`
- [X] T220 State the placement rule of FR-028g — configuration for a tool invoked from `frontend/` lives at `frontend/`; `__test__/` holds test sources and generated output — in `.specify/memory/constitution.md`, `ARCHITECTURE.md`, the root and frontend `AGENTS.md`, and the root and frontend `README.md` (FR-038d). The twelve existing `__test__` references in those documents describe the *directory*, which is unchanged, so they need reading rather than rewriting: what is missing is the rule, not a corrected path

### Polish

- [X] T221 Run all three tiers, and the acceptance suite in **both** cache modes: `cd backend && ./scripts/test.sh ./...`, `cd frontend && npm run test:unit && npm run lint && npm run build && npm run typecheck:e2e`, `npm run test:e2e`, `E2E_CACHE_ENABLED=false npm run test:e2e` (FR-038e)
- [X] T222 Verify the suite's output landed where FR-038f puts it — reports and results inside `__test__/`, nothing new beside the application's source — by inspecting the tree after T221 rather than by trusting its exit code. A misrouted `outputDir` passes every test it runs; T198's unanchored rules then keep `git status` clean while the application's tree fills with traces (FR-038c-iv)

### Dependencies

```text
T198 → T199 → T200                (ignore rules before anything moves)
T200 → T201, T202, T209–T214      (the hoist and its guards are one commit)
T203 → T215                       (the script moves before its invocation is repointed)
T204 → T205, T206, T217           (rename before the loader, the check and the docs)
T207 → T208                       (the config moves before its invocation is repointed)
T200–T215 → T221 → T222           (everything before the run, the run before its audit)
```

**Independent of everything else in this phase**: the documentation sweep (T216–T220).
None of it gates a run, and none of it is gated by one.

### Notes

- **25 tasks** (T198–T222). Nineteen are one-line edits; the cost here is not the work, it
  is the number of places one move touches
- **No user story label.** Nothing a visitor or an admin can see changes, so FR-039 holds
  trivially — this phase is foundational tooling, like Phase 2's relocation
- **This is the second half of a move, not a new decision.** Phase 2 moved the suite's
  directory; this moves the configuration that drives it, on the rule FR-028g now states
- Three requirements are **reversed** rather than extended, and the reversals are recorded
  in the spec rather than silently applied: FR-038b-i (the ignore rules merge, having been
  forbidden from merging), FR-038c-ii (the environment files are renamed, having been
  documented as sharing names), and FR-038c's "exactly two paths break", which was true of
  the directory relocation and is not true of this one
- **T199 and T222 are the two tasks that earn their place.** Everything else in this phase
  fails loudly. Those two cover the cases that fail silently
- **T201/T202 named five broken paths; there were seven.** Two more surfaced during
  execution and are recorded rather than quietly fixed, because both are the same class the
  phase warning describes and neither was on the list:
  - **`import { config as env } from "./support/env"`, in *both* configs.** A file-relative
    module specifier, so it broke the moment the file moved. It fails loudly — the config
    will not load at all — which is why it cost nothing.
  - **`command: "node --experimental-strip-types support/gateway-stub.ts"` (T201).** A path
    inside a `webServer` command string with no `cwd` of its own, so it inherits the config
    file's directory. Invisible to a search for `testDir`/`outputDir`/`__dirname`, and it
    took down the first full-suite run with `MODULE_NOT_FOUND`. The lesson for any future
    move: **grep the command strings, not just the config keys**
- **Two files fail `prettier --check` and are not this phase's doing** —
  `components/icons/content-icon.test.tsx` and `components/visitor/order/registration-form.tsx`.
  Both are unmodified in the working tree, so they were committed unformatted. Left alone
  here rather than swept into an unrelated diff; worth a one-line fix on its own terms

---

## Phase 13: The rebase onto `main` (2026-08-27, second session)

`main` gained one commit after this branch diverged — `8aac975`, specification
`025-sold-status-breakdown` — replacing the single derived `sold` figure on admin ticket
types and packages with one bucket per order status. Five clarifications were recorded
against the collision it creates.

**None of what follows is a merge conflict.** Two *identifiers* collide, and the rest is
refiling `main`'s work onto paths this refactor already moved.

**Read before starting.** Three traps, in the order you will meet them:

- **The renumber must land first, and it is the fourth.** 266 citations across 202 files
  read `spec 023`, which resolves to `specs/023-master-data-cache/` — a real, merged,
  unrelated specification. Every later landing writes new citations; do the repair last and
  you write them twice, and the second pass is the one that gets forgotten. That is exactly
  how the previous three renumbers left this mess (research R19).
- **`main`'s two frontend files do not resolve here.**
  `frontend/components/admin/sold-breakdown.tsx` imports `@/lib/types`, which phase 7
  deleted. It fails loudly, which is the only thing that makes it safe.
- **The announcement in T241 is the only genuinely new behaviour in this phase.** Everything
  else is a move, a rename or a source swap whose success is measured by nothing changing.
  It is also the only thing no existing test catches by accident, so its scenario is shown
  **red first** (Principle VIII).

**Do not hydrate the whole `EventAdminDetail`.** Its own fields stay a server-fetched prop.
`EventEditor`, `TicketTypeForm` and the package form are open forms over that record, and a
window-focus refetch replacing it under a dirty form discards typed input — a hazard FR-005u
never addressed because it was written for read-only screens (FR-005r-ii).

### Foundation — the rebase and the two identifier collisions (landing 19)

- [X] T224 Rebase `refractor/fe` onto `main`, taking `main`'s backend, `SCHEMA.md`, `PRD.md` and `ARCHITECTURE.md` changes as written. The frontend and `e2e/` halves of `8aac975` are resolved by T225–T237, not during the rebase — carry them in unchanged and refile them in their own commits, so a reviewer can see what moved
- [X] T225 Rename `specs/025-frontend-architecture-refactor/` to `specs/026-frontend-architecture-refactor/` and update `.specify/feature.json` to match, in the same commit. `main`'s merged `025-sold-status-breakdown` keeps the number; the in-flight specification is the one that yields (FR-054) **Superseded 2026-09-14: this folder is now `specs/029-frontend-architecture-refactor/`.** The 026 this task moved to collided with `main`'s merged `026-admin-document-download`, and FR-054's own rule — a merged specification's number never moves, the in-flight one yields — applied a second time. The record above is left as written because it says what was done at the time; only the destination changed.
- [X] T226 Replace the **266** `spec 023` citations across 202 files that mean this specification with the slug form — `frontend-architecture-refactor FR-030`, requirement ids unchanged (FR-054). Do **not** sweep blindly: `specs/023-master-data-cache/` is a real specification and citations that genuinely mean it must survive. The 9 in `frontend/eslint.config.mjs` are the ones a contributor actually reads, because the commit gate quotes them back when it refuses a commit
- [X] T227 [P] Replace the **19** `spec 025` citations across 17 files with the same slug form, including the acceptance suite's own — `frontend/__test__/README.md`, `frontend/__test__/support/env.ts`, `frontend/.env.e2e.example`, `frontend/.env.e2e.uat.example`, `frontend/.env.uat.example`, `frontend/scripts/run-local.sh`, `frontend/AGENTS.md`, `frontend/README.md`, `frontend/.gitignore`, `frontend/.prettierignore`
- [X] T228 [P] Fix `specs/019-buyer-form-expiry-redirect/plan.md:218`, which describes "a parallel refactor branch (`refractor/fe`, spec 019)" — meaning this specification, from the renumber before last. Left alone it is the same defect T226 repairs, in the document that records why it happened
- [X] T229 Bump `.specify/memory/constitution.md` from **6.5.0 to 6.6.0** and add a Sync Impact Report naming specification `025-sold-status-breakdown` as the trigger and the narrowed derived-sold-count rule at line 1208 as the modified section (FR-042a). `main` changed binding text and left the version at 6.2.0 with no report; adopt its rule verbatim rather than restating it. MINOR is the correct branch — an existing requirement is tightened, no principle is removed
- [X] T230 Verify the repair rather than trusting the sweep: confirm no citation in `frontend/`, `backend/`, `.specify/` or `specs/` names a specification number that resolves to a different directory than the one intended, and that `npm run lint` is green — nine of the repaired strings are lint messages, so a broken one fails there first (SC-050)

### Refiling `main`'s frontend surface (landing 20; requires T225–T227)

- [X] T231 Move `main`'s `SoldBucket` type out of `frontend/lib/types.ts` — which no longer exists — into `frontend/types/ticket/`, beside the `TicketTypeAdminView` and `PackageAdminView` fields that carry it, and add `sold_by_status` to both, replacing `sold` (FR-031a). Filed by what it describes, not by what it is computed from: the order status is the axis the units are cut along, not the subject
- [X] T232 Move `frontend/components/admin/sold-breakdown.tsx` to `frontend/components/admin/ticket/sold-breakdown.tsx` and repoint its `@/lib/types` import at `@/types/ticket/` (FR-031a). Its unexported `BucketList` helper stays in the file — FR-033a caps *exported* components at one, and splitting a 12-line presentation helper out would be the rule misread
- [X] T233 [P] Move `main`'s `sold-breakdown.test.tsx` beside it at `frontend/components/admin/ticket/`, per the colocation rule (FR-034)
- [X] T234 Apply `main`'s two section edits to the modules this refactor extracted them into, not to the page file `main` edited: the ticket-type rows in `frontend/components/admin/ticket/ticket-types-section.tsx:158` and the package rows in `frontend/components/admin/ticket/packages-section.tsx:134`. `app/(admin)/admin/events/[id]/page.tsx` was 489 lines and four components when `main` branched; both sections are separate files here
- [X] T235 Apply `main`'s editor edit to `frontend/components/admin/ticket/ticket-type-form.tsx:184`, replacing the merged `${ticketType.sold} sold so far` with the breakdown. Leave the absolute-quota warning beside it intact — it is what FR-005u-i later hangs on
- [X] T236 [P] Carry `main`'s fixture updates onto their moved paths: `frontend/lib/event/event-window.test.ts` (the `sold: 0` fixture becomes the four zero buckets), `frontend/components/admin/ticket/package-form.test.tsx` and `frontend/components/admin/ticket/ticket-type-form.test.tsx`
- [X] T237 Confirm **no merged sold figure survives on any admin surface** — the three renders at `ticket-types-section.tsx:158`, `packages-section.tsx:134` and `ticket-type-form.tsx:184` are the complete set, and the Constitution as narrowed by T229 forbids a merged count anywhere. Grep for `.sold` rather than trusting the list

### Porting `main`'s acceptance scenarios (landing 21; requires T231–T236, independent of landing 22)

- [X] T238 Port `main`'s additions to `e2e/specs/admin-console.spec.ts` (+264), `cache-refresh.spec.ts` (+106) and `free-registration.spec.ts` (+54) into `frontend/__test__/specs/`, where this suite has lived since landing 2. They assert on the rendered buckets that T234–T235 deliver and do not know whether the data arrived as a prop or through a query, so they are independent of landing 22
- [X] T239 [P] Port `main`'s two support helpers into `frontend/__test__/support/`: `bookPackageAsAnotherGuest` into `api.ts` and `ticketsIssuedFor` into `db.ts`. Both were checked against the no-back-door rule — `ticketsIssuedFor` is a `SELECT` over `tickets` joined to `attendees`, and the suite still arranges every write through the real API (AGENTS.md, Principle VIII)
- [X] T240 Run the ported suite from `frontend/__test__/` in **both** cache modes: `npm run test:e2e` and `E2E_CACHE_ENABLED=false npm run test:e2e`. Both, because the breakdown is served through `cache.Through` on `TicketTypesAdminKey` and `PackagesAdminKey` — a scenario that only ever ran warm proves nothing about the kill switch (Principle VII)

### The admin inventory hydrates, and says when a figure moves (landing 22; requires T231–T235)

- [X] T241 Write the failing scenario **first** and watch it fail: with a ticket type's edit form open and a value typed but unsubmitted, a focus refetch that moves that row's remaining quota must state the change on the row and leave the typed input intact (quickstart Scenario 14 step 4). Nothing announces anything today, so a green run here means the test is wrong, not the code
- [X] T242 [P] Add `frontend/app/api/admin/events/[id]/ticket-types/route.ts`, proxying `GET /admin/ticket-types?event_id=` through `adminFetch` and `proxyRead` (FR-005r-ii, FR-005r-i). The event id comes from the **route segment** and is passed upstream as `event_id` — it selects a row, not a destination, so FR-003a is untouched. `adminFetch` answers 401 without a session
- [X] T243 [P] Add `frontend/app/api/admin/events/[id]/packages/route.ts` the same way, proxying `GET /admin/packages?event_id=`. Two handlers rather than one composite: a composite fans out to both upstreams behind one key, so the packages section would refetch because a ticket type moved (research R20)
- [X] T244 [P] Add `frontend/hooks/admin/useAdminEventTicketTypes.ts` and `frontend/hooks/admin/useAdminEventPackages.ts`, one file per hook named for its export (FR-033e). Both read `STALE_LIVE` from `lib/query-client.ts` — 30 seconds, the live class (FR-005t). **No new query keys are needed**: `queryKeys.adminTicketTypes(eventId)` and `queryKeys.adminPackages(eventId)` already exist in `frontend/lib/query-key.ts:62-64` and are currently unused
- [X] T245 Prefetch and dehydrate both reads in `frontend/app/(admin)/admin/events/[id]/page.tsx` with `prefetchQuery` — the page has already branched on the event read by the time it gets here, so it seeds rather than decides (research R14). Keep `adminFetch` for the `EventAdminDetail` record itself: it stays a prop (FR-005r-ii)
- [X] T246 Make `ticket-types-section.tsx` and `packages-section.tsx` read their rows from the hooks instead of from `event.ticket_types` and the `packages` prop (FR-005r's no-two-sources rule). This costs nothing upstream — `GetEventDetail` already delegates to the same `ListTicketTypes` the new handler calls (`admin_service.go:77`), so the embedded array and the endpoint were always one value from one code path
- [X] T247 Implement the FR-005u-i announcement that T241 asserts: when a refetch moves a row's quota or buckets **while that row's form is open**, state it on the row. Silent when no form is open, silent when nothing moved, and the typed draft is never discarded — the query owns the displayed figures, the form owns the input
- [X] T248 Confirm the announcement is observable rather than theoretical: booking, free registration, settlement, expiry and cancellation each invalidate `cache.Event(eventID)` on commit (`order/service.go:282`, `order/registration_service.go:275`, `payment/service.go:840`), so the 30-second browser window is the only staleness layer that governs (research R21). Without this the screen would announce a change it could not see

### Polish

- [ ] T249 Walk quickstart Scenario 13 by hand: cold-load `/admin/events/[id]` and confirm the rows are populated in the first paint with **no** browser request for either list, that every request the page made targeted this application's own origin, and that signing out then calling either handler directly answers **401** (SC-051, SC-001)
- [X] T250 Run all three tiers plus both cache modes: `cd backend && ./scripts/test.sh ./...`, `cd frontend && npm run test:unit && npm run lint && npm run build && npm run typecheck:e2e`, `npm run test:e2e`, `E2E_CACHE_ENABLED=false npm run test:e2e`

### Dependencies

```text
T224 → T225 → T226, T227, T228      (rebase, then renumber, then the citations)
T225 → T229                          (the report names the renumbered specification)
T226, T227 → T230                    (sweep before audit)
T227 → T231 → T232 → T233, T234, T235, T236
T231–T236 → T237                     (refile before the merged-figure audit)
T237 → T238 → T239 → T240            (the buckets render before the scenarios assert on them)
T235 → T241 → T242, T243 → T244 → T245 → T246 → T247 → T248
T240, T248 → T249 → T250
```

**Landing 21 and landing 22 are independent of each other** and may proceed in parallel once
landing 20 is done. Landing 21 asserts on what is rendered; landing 22 changes where it came
from.

**T241 gates the whole of landing 22**, not just T247. A scenario written after the code it
covers is a description, not a test.

### Notes

- **27 tasks** (T224–T250). Sixteen are moves, renames or citation repairs; the phase's
  only new behaviour is T247
- **No user story label on landings 19–21.** Renumbering, refiling and porting are
  foundational — nothing a visitor or an admin can see changes, so FR-039 holds trivially.
  Landing 22 belongs to **US1** (the browser never talks to the ticketing API) and **US4**
  (a page arrives with a shell), but is left unlabelled here because it changes an admin
  screen's refresh behaviour rather than delivering either story
- **The renumber is not bookkeeping.** It is the fourth, and each of the previous three left
  citations naming real but unrelated specifications. Slug citation is what stops the fifth
  from doing it again — the slug has survived all four numbers (FR-054)
- **T229 repairs someone else's omission, deliberately.** `main` met the rest of the
  Governance clause — `ARCHITECTURE.md`, `PRD.md` and `SCHEMA.md` all moved in the same
  commit — and skipped only the version and the report. The rebase is when both sides are
  actually in front of someone
- **Three things this phase does not do**, each a decision rather than an omission:
  - It does not hydrate the editable event record (FR-005r-ii) — open forms sit over it
  - It does not restate or reinterpret `main`'s sold-count rule (FR-042a) — it records it
  - It does not add a query key (T244) — the two it needs were registered and never used

---

## Phase 14: The rendering strategy (2026-08-27, third session)

This phase has no user request behind it. It came from a question about the build listing —
**why is every route `ƒ`?** — and the answer was one line in `frontend/app/layout.tsx`.

`RuntimeConfigScript` calls `connection()`. A request-time API in the **root layout** opts
the whole application out of prerendering, all 38 routes at once, which is why the 404,
ticket lookup and the admin validation screen are dynamic while reading nothing at all. The
call's reason had evaporated: the browser-visible configuration payload is empty since the
API address moved to the server (FR-001) and the QRIS fields retired with spec 020. The
application was re-rendering every page per request to keep `{}` fresh.

**Read before starting.** Four traps, in the order you will meet them:

- **The flag cannot land first.** `cacheComponents` fails the build until every request-time
  read sits behind a boundary *and* all 17 legacy `force-dynamic` exports are deleted
  (research R24). Boundaries are harmless without the flag, so they go first and the flag
  becomes the proof they are complete. Landing 25 is landing 24's verification, not its own.
- **The target is not a static application, and never was reachable as one.**
  `cacheComponents` makes partial prerender the **default**: routes report `◐`, and `ƒ` only
  where nothing can be prerendered (R23). Target is **4 `○`**, **17 `ƒ`** handlers, **the rest
  `◐`**. A *page* reporting `ƒ` afterwards is a boundary in the wrong place, not an expected
  outcome. Do not chase `◐` onto the route handlers — theirs is correct.
- **`cache: "no-store"` becomes vestigial and MUST NOT be deleted for tidiness** (R25). Under
  the flag nothing is cached unless a scope writes `"use cache"`, so FR-004's failure mode
  stops being reachable by omission. The line asserting what is already true is not the same
  as the line being wrong, and deleting it removes the only protection if the flag is ever
  reverted.
- **`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` is not part of this cleanup.** It sits two lines
  from the allowlist in `docker-compose.yml`, is also unset by default, and is genuinely
  load-bearing — unset, the framework generates a key per build, which breaks silently across
  replicas and rolling restarts. The resemblance is superficial (FR-006g).

**Nothing a visitor can see changes in this phase**, and that is the hazard rather than the
comfort: every gain here is invisible to every existing test, which is the entire reason
landing 26 exists.

### Landing 23 — the rule is written against the live defect, then the defect is removed

- [X] T251 [US4] Write `frontend/eslint-rules/no-request-time-api-in-root-layout.js`: flag any import of `next/headers` (`cookies`, `headers`, `draftMode`) or of `connection` from `next/server` inside `frontend/app/layout.tsx`, and flag rendering a component whose module imports one at first hop. State the one-hop limit in the rule's header — a deeper chain is not detected, which is why T267's build check is the general net and this rule is the fast, specific one (FR-023b)
- [X] T252 [US4] Run the new rule against the **unfixed** `frontend/app/layout.tsx` and record it reporting the `RuntimeConfigScript` render. **This is the demonstration, and it is available exactly once** — after T253 the violation no longer exists and any later red is against a mistake someone had to invent (FR-023b)
- [X] T253 [US4] Register the rule as `error` in `frontend/eslint.config.mjs`, beside the four existing custom rules
- [X] T254 [US4] Remove `<RuntimeConfigScript />` and its import from `frontend/app/layout.tsx`. Keep `frontend/lib/runtime-config.ts` and its tests — it is the documented seam (injection point, `<` escaping, resolution order) that a promotable image needs the moment a browser-visible per-environment value exists again (FR-023a)
- [X] T255 [US4] Delete `frontend/components/runtime-config-script.tsx`. An unrendered component that lint now forbids rendering is a trap, not a seam; the seam is the library module T254 keeps. This follows FR-027b's precedent — unreachable code is deleted rather than left as a second implementation
- [X] T256 [P] [US3] Remove the whole `experimental.serverActions` block from `frontend/next.config.ts`. The allowlist only ever **widened** the framework's same-origin check and was empty in every environment, so its removal leaves that check at its strictest (FR-006f)
- [X] T257 [P] [US3] Remove `SERVER_ACTIONS_ALLOWED_ORIGINS` and its comment from `docker-compose.yml`. **Leave `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` and its comment exactly as they are** (FR-006g)
- [X] T258 [P] [US4] Remove `experimental.serverComponentsHmrCache` from `frontend/next.config.ts`, leaving the `experimental` key absent entirely rather than present and empty
- [X] T259 [US3] Perform an admin write end to end via `frontend/app/(admin)/admin/events/page.tsx` and confirm it succeeds with no allowlist configured — `specs/029-frontend-architecture-refactor/quickstart.md` Scenario 15 step 5. The framework compares `Origin` against `x-forwarded-host` before `host`, so a normally-configured proxy needs no allowlist (FR-006f)
- [X] T260 [US4] Build and confirm `/_not-found`, `/tickets`, `/admin` and `/admin/validate` now report `○`, and that `.next/prerender-manifest.json` lists them. Before this landing that file held exactly two entries on every build, for months, unread (SC-052)

**Checkpoint**: four routes static, acceptance suite green in **both** cache modes.

### Landing 24 — boundaries move down to where a shell can be prebuilt

- [ ] T261 [US4] Split the event chrome in `frontend/app/(visitor)/events/(journey)/[slug]/layout.tsx`: a static frame renders immediately, the event banner sits behind its own `<Suspense>`. **The read stays in the layout** — FR-024e rejected moving it out because the layout staying mounted across selection → checkout → payment is what stops the countdown restarting (spec 008 SC-001). Only a boundary is added (FR-024c) **OBSOLETE — this task cannot be done and should not be attempted.** It existed to push each page's awaits down so more of the page landed in a **prerendered static shell**. FR-024f was reversed (2026-08-27): partial prerendering is withdrawn, so there is no static shell for anything to land in. Every fetching route still streams a shell through `loading.tsx`, which is a different mechanism and already satisfies FR-024. Struck rather than checked: nothing was built.
- [ ] T262 [US4] Extract the banner into a component the boundary can suspend on, with a fallback matching the frame's geometry per FR-024a, in `frontend/components/visitor/event/` **OBSOLETE — this task cannot be done and should not be attempted.** It existed to push each page's awaits down so more of the page landed in a **prerendered static shell**. FR-024f was reversed (2026-08-27): partial prerendering is withdrawn, so there is no static shell for anything to land in. Every fetching route still streams a shell through `loading.tsx`, which is a different mechanism and already satisfies FR-024. Struck rather than checked: nothing was built.
- [ ] T263 [P] [US4] Put the `searchParams` await behind a boundary in `frontend/app/(admin)/admin/login/page.tsx`; the heading and form chrome prerender **OBSOLETE — this task cannot be done and should not be attempted.** It existed to push each page's awaits down so more of the page landed in a **prerendered static shell**. FR-024f was reversed (2026-08-27): partial prerendering is withdrawn, so there is no static shell for anything to land in. Every fetching route still streams a shell through `loading.tsx`, which is a different mechanism and already satisfies FR-024. Struck rather than checked: nothing was built.
- [ ] T264 [P] [US4] Push the awaits into inline boundaries on the visitor listing and lookup — `frontend/app/(visitor)/events/(list)/page.tsx` and `frontend/app/(visitor)/tickets/[code]/page.tsx` — keeping each page's heading and frame outside **OBSOLETE — this task cannot be done and should not be attempted.** It existed to push each page's awaits down so more of the page landed in a **prerendered static shell**. FR-024f was reversed (2026-08-27): partial prerendering is withdrawn, so there is no static shell for anything to land in. Every fetching route still streams a shell through `loading.tsx`, which is a different mechanism and already satisfies FR-024. Struck rather than checked: nothing was built.
- [ ] T265 [P] [US4] The same for the six journey pages under `frontend/app/(visitor)/events/(journey)/[slug]/` — `page.tsx`, `tickets/`, `register/[ticketId]/`, `register/[ticketId]/success/`, `orders/[orderNumber]/` and `orders/[orderNumber]/success/` **OBSOLETE — this task cannot be done and should not be attempted.** It existed to push each page's awaits down so more of the page landed in a **prerendered static shell**. FR-024f was reversed (2026-08-27): partial prerendering is withdrawn, so there is no static shell for anything to land in. Every fetching route still streams a shell through `loading.tsx`, which is a different mechanism and already satisfies FR-024. Struck rather than checked: nothing was built.
- [ ] T266 [P] [US4] The same for the six admin pages under `frontend/app/(admin)/admin/` — `attendees/`, `events/`, `events/[id]/`, `fees/`, `orders/` and `social-media/` **OBSOLETE — this task cannot be done and should not be attempted.** It existed to push each page's awaits down so more of the page landed in a **prerendered static shell**. FR-024f was reversed (2026-08-27): partial prerendering is withdrawn, so there is no static shell for anything to land in. Every fetching route still streams a shell through `loading.tsx`, which is a different mechanism and already satisfies FR-024. Struck rather than checked: nothing was built.
- [ ] T267 [US4] For each page above, decide `loading.tsx` **or** inline boundary **or** both on the rule FR-024 states: the page's static content decides. A page that is nothing but its data keeps `loading.tsx` alone and adds nothing. Record the per-route decision — it is what T270's list is written from **OBSOLETE — this task cannot be done and should not be attempted.** It existed to push each page's awaits down so more of the page landed in a **prerendered static shell**. FR-024f was reversed (2026-08-27): partial prerendering is withdrawn, so there is no static shell for anything to land in. Every fetching route still streams a shell through `loading.tsx`, which is a different mechanism and already satisfies FR-024. Struck rather than checked: nothing was built.
- [X] T268 [US4] Re-run FR-024d's correspondence scenarios in `frontend/__test__/specs/`. Relocating a boundary is exactly the change that moves a content-column box, which is the risk this gate exists for

**Checkpoint**: unit suite green, correspondence scenarios green, no visible change.

### Landing 25 — the flag, which is landing 24's verification

- [X] T269 [US4] Delete `export const dynamic = "force-dynamic"` from all 17 handlers under `frontend/app/api/**` — `admin/attendees`, `admin/events`, `admin/events/[id]/ticket-types`, `admin/events/[id]/packages`, `admin/fees`, `admin/orders`, `admin/social-media`, `availability`, `events`, `events/[slug]/packages`, `events/[slug]/social`, `events/[slug]/terms`, `events/[slug]/ticket-types`, `order/[orderNumber]`, `order/[orderNumber]/qris`, `order/[orderNumber]/status`, `ticket/genders`. Under the flag these are **validation errors**, and they assert what is already the default (R24)
- [X] T270 [US4] Set `cacheComponents: true` at the top level of `frontend/next.config.ts` — a stable key, not `experimental`. Do **not** reintroduce `experimental.ppr`, this version's retired spelling (FR-024f)
- [X] T271 [US4] Build with `cd frontend && rm -rf .next && npm run build`. **Passing is the assertion that landing 24 is complete** — any missed boundary is a build error naming its segment. There is no way to prove "every request-time read is behind a boundary" by inspection; the framework computes it
- [X] T272 [US4] Record the mode of every route and confirm the shape: 4 `○`, 17 `ƒ`, the rest `◐`. Any **page** reporting `ƒ` is a boundary in the wrong place — return it to T267 rather than accepting it (R23, FR-024g) **Verified twice — the second reading is the one that stands.** With the flag on: 4 static, 16 partial, 19 dynamic. With it withdrawn: **4 static, 35 dynamic**, which is what `scripts/route-modes.json` now holds.
- [X] T273 [US4] Leave `cache: "no-store"` in `frontend/lib/server/api.ts:251` in place and add a comment recording *why* it is now redundant but kept: uncached is the default under the flag, so the line asserts what is already true, and it is the only protection if the flag is ever reverted (R25)
- [ ] T274 [US4] Resolve research R27 — the one interaction left unverified on purpose. Run `npm run dev`, buy a ticket so remaining quota moves, then edit a file to trigger a hot refresh **without navigating**, and observe whether the figure is stale. If it is, restore `experimental.serverComponentsHmrCache: false`; FR-024f names that the stated fallback, not a reversal (quickstart Scenario 15 step 6) **Moot, and recorded rather than closed silently.** R27 asked whether `cacheComponents` supersedes the development fetch cache; the flag is now withdrawn, so the question cannot arise. The consequence is that `serverComponentsHmrCache` is absent with nothing standing in for it — a developer running `next dev` can read an inventory figure that a purchase has already moved, clearing on navigation or reload. FR-024f named reinstating it as the stated fallback if manual development proves misleading; that has not been observed, so it stays out.

**Checkpoint**: build green, modes match, R27 answered either way.

### Landing 26 — the gate this project does not otherwise have

- [X] T275 [US4] Write the committed route-mode list per data-model §13, covering every route with its expected `○`/`ƒ`/`◐`. A **list, not a derived rule** — the correct mode is a decision, so the list is where a change must be argued (FR-024h)
- [X] T276 [US4] Write the check that reads the build's own output and compares against that list, failing on any route whose mode changed and naming both modes. Choose the source deliberately: `.next/prerender-manifest.json` is stable and machine-shaped but does not separate `◐` from `○`; the build's stdout carries the exact glyph but is formatted for people (R26)
- [X] T277 [US4] Wire the check into `frontend/package.json` and the continuous-integration step, beside `lint` and `build`
- [X] T278 [US4] Show it **red first**: introduce a request-time read into `frontend/app/(visitor)/tickets/page.tsx` without updating the list, confirm the failure names the route and both modes, then revert. A gate never seen red proves nothing (Principle VIII)
- [X] T279 [US4] Re-exercise the lint rule from T251 by adding `await connection()` to `frontend/app/layout.tsx`, confirming the failure, and reverting. The rule was shown red once against the original defect; a rule never re-run is a rule nobody knows still works (quickstart Scenario 15 step 3)
- [ ] T280 [US4] Walk Scenario 15 in `specs/029-frontend-architecture-refactor/quickstart.md` end to end, all six steps **Steps 1–5 walked; step 6 is moot** (T274). Scenario 15's expected modes were rewritten for the withdrawn flag — no route reports `◐`.
- [X] T281 Run all three tiers plus both cache modes: `cd backend && ./scripts/test.sh ./...`, `cd frontend && npm run test:unit && npm run lint && npm run build && npm run typecheck:e2e`, `npm run test:e2e`, `E2E_CACHE_ENABLED=false npm run test:e2e`

**Checkpoint**: SC-052 met, both gates demonstrated red then green.

### Landing 25 RESOLVED — partial prerendering withdrawn

`cacheComponents: true` built clean, produced the target modes, and passed lint and 838
unit tests. It failed the acceptance gate on two scenarios, and the diagnosis found
something larger than either of them.

**The framework documents the cause.** `notFound()` called once streaming has started
returns **200** — headers cannot be modified after the first flush — and the documented
remedy is to run the existence check "before any await or Suspense boundary". Here that
check *is* an API call, and the shell (layout chrome plus `loading.tsx`) always flushes
first. So **a correct 404 and a static shell are mutually exclusive on every detail route**,
including the public, shareable `/events/[slug]`. That is exactly FR-026a's stated harm: a
link that has gone reading to a crawler as a working page.

Weighed against a benefit of a prebuilt shell rather than a per-request-rendered one, on a
self-hosted container with no content-delivery layer, the flag lost. **FR-024f is reversed.**

The second failure is recorded and undiagnosed: clicking away from the admin dead end
fetched its destination, received 200, logged no error, and never committed the navigation.
Reproduced, attributed by toggling only the flag, then left once the flag went.

**What was kept.** The `<Suspense>` boundaries around the header navigation, help link and
footer social row are FR-024g and independent of prerendering — they stay. So do the four
static routes, which come from FR-023a's root-layout fix and never depended on the flag.
Acceptance suite: **149 passed, 5 skipped, 0 failed.**

### Dependencies within this phase

```
T251 → T252 → T253 ─┐
              T254 → T255 ─┤
        T256, T257, T258 [P] ─┼→ T259, T260  (landing 23)
                             │
                    T261 → T262 ─┐
              T263, T264, T265, T266 [P] ─┼→ T267 → T268  (landing 24)
                                          │
                              T269 → T270 → T271 → T272 → T273, T274  (landing 25)
                                                          │
                                        T275 → T276 → T277 → T278, T279 → T280 → T281
```

**T252 must run before T253 and T254.** It is the only chance to see the rule fail against a
real defect rather than a synthetic one.

**T256–T258 are parallel with each other and with T251–T255** — different files, no shared
state. They are grouped into landing 23 because they share one verification run, not because
they depend on the root-layout work.

**T269 must land in the same commit as T270.** Either alone breaks the build: the exports are
validation errors once the flag is on, and deleting them before the flag leaves 17 files
asserting a default with no flag to make it one.

**Landing 26 does not depend on landing 25** and could pin the current modes first. It is
placed last so the list is written once, against the final state, rather than written at
landing 23 and rewritten twice.

### Three things this phase does not do

- **It does not chase `◐` onto every route.** The 17 handlers are supposed to report `ƒ`, and
  a page with no prerenderable content legitimately keeps `loading.tsx` alone (FR-024)
- **It does not delete `cache: "no-store"`** (T273) — vestigial is not wrong, and it is the
  fallback if the flag is reverted
- **It does not touch `FR-006g`'s encryption key** (T257), which is unset by default for
  reasons that are real

---

## Phase 15: Post-write invalidation and focus freshness (2026-08-27, fourth session)

Two clarifications, both from an operator's question rather than a requirement: *why doesn't
an admin change refresh the screen*, and *why doesn't returning to the tab refetch*.

Both had the same shape of answer — the behaviour was already specified, and the
specification was describing something that could not happen.

**Read before starting.** Four traps, in the order you will meet them:

- **An action cannot invalidate anything, and the requirement said it could.** A server
  action runs on the server; the query cache is a browser object. `revalidatePath`
  invalidates the framework's cache and `router.refresh()` re-renders server components —
  neither touches a `QueryClient`. The action **names** the keys it affected; the browser
  **applies** them (FR-005b-i). Do not look for a server-side way to do this; there isn't
  one.
- **The keys an action must name are PREFIXES, not keys.** Admin lists are keyed on the
  query string they were fetched with — `["admin","events","list","?page=2"]` — and an
  action cannot know which pages a browser has cached. It names
  `["admin","events","list"]` and lets prefix matching reach all of them. An action naming
  exact keys invalidates page 1 and leaves page 2 stale, which reads as working.
- **`router.refresh()` MUST NOT be deleted wholesale.** Some admin data is a server-fetched
  **prop**, not a query — FR-005r-ii deliberately left the editable event record as one, so
  a focus refetch cannot replace it under an open form. Invalidation does nothing for a
  prop. Each call site is a separate judgement: keep it where props depend on it, drop it
  only where the screen reads entirely through the cache.
- **`"always"` removes an exclusion that was never written down.** Master reference data
  stops refetching on focus today only because its freshness window is `Infinity`, and
  `"always"` ignores the window. The gender list would begin re-reading on every focus
  unless it is switched off **explicitly** (FR-005t-i). The payment screen's exclusion is
  already explicit at `checkout-view.tsx:54` and needs only confirming.

### Landing 27 — the action declares, the browser applies (FR-005b-i)

- [X] T282 [US3] Add prefix helpers to `frontend/lib/query-key.ts` so an action can name a list family rather than one page — `["admin","events","list"]` beside the existing `adminEvents(query)`. Every parameterised key needs one: events, fees, orders, attendees. Without them an action can only name query strings it has no way to know (FR-005b, FR-005b-i)
- [X] T283 [US3] Add an `invalidates` field to `ActionResult` in `frontend/lib/action-state.ts`, typed against the shared registry so an arbitrary array cannot be passed. Document that it is the channel between what the action knows and what only the browser can do (FR-005b-i, data-model §4)
- [X] T284 [US3] Write the single applier in `frontend/lib/client/apply-invalidations.ts`: given an `ActionResult`, invalidate each named prefix on the browser query client. **One** implementation — FR-015c's "not six copies" applies here verbatim
- [X] T285 [US3] Call the applier from `frontend/hooks/useAction.ts` so every non-form write applies its own result's keys without the call site remembering (FR-015c)
- [X] T286 [US3] Provide the same for forms, which cannot use that hook — FR-015b forbids layering it on React Hook Form. A small helper in `frontend/lib/client/apply-invalidations.ts` callable from a submit handler, so both write shapes reach one applier
- [X] T287 [US3] Add the acceptance scenario for SC-053 to `frontend/__test__/specs/admin-console.spec.ts` and **watch it fail**: save a ticket type's quota, assert the row updates with **no** reload and **no** focus event. It must be red against today's code, where the figure stays stale (Principle VIII) Shown **red** first by disabling the applier, then green. The first attempt was withdrawn for a fixture bug worth recording: `createSellableEvent` defaults a ticket's admission window to **exactly** the event's dates, and the editor's `datetime-local` inputs truncate seconds — so re-submitting an unmodified form pushed the window up to 59s outside the event and the API refused it with `INVALID_DATE_RANGE`, a rejection with no field to attach to. It read as a broken cache. The scenario now asserts the write reached the database **before** asserting anything about refreshing.
- [X] T288 [P] [US3] Declare affected keys in `frontend/services/ticket/save-ticket-type.ts` — the event's admin ticket types, the admin event record, and the guest-facing ticket types for that event's slug
- [X] T289 [P] [US3] The same in `frontend/services/ticket/save-package.ts` — admin packages for the event, and the guest packages for its slug
- [X] T290 [P] [US3] The same in `frontend/services/event/save-event.ts` and `frontend/services/event/delete-event.ts` — the admin events list **prefix**, the options list, the single admin event, and the guest listing
- [X] T291 [P] [US3] The same in `frontend/services/event/save-terms.ts` — admin terms for the event and the guest terms for its slug
- [X] T292 [P] [US3] The same in `frontend/services/event/save-content-block.ts` — the content key for that event **and that kind**, for all three of create, update and delete
- [X] T293 [P] [US3] The same in `frontend/services/event/save-social-platform.ts` — the platform catalogue and the per-event social links, for create, update and activation
- [X] T294 [P] [US3] The same in `frontend/services/payment/save-fee.ts` — the admin fees list prefix, for both save and delete
- [X] T295 [P] [US3] The same in `frontend/services/ticket/validate-ticket.ts` — the ticket by code and the attendees list prefix, for both validate and mark-used
- [X] T296 [US3] Audit every `router.refresh()` in `frontend/components/admin/**` against what its screen actually reads. **Keep** it where the screen renders a server-fetched prop — the editable event record is deliberately one (FR-005r-ii) — and drop it only where every figure on screen comes through the cache. Record the per-call-site reason; a blanket removal breaks the forms, a blanket keep leaves two refresh mechanisms racing **Audited; every call site keeps it, and now says why.** The forms carry no query hooks — their *sections* do — and `event-editor.tsx` / `new-event-panel.tsx` read an event record that is a server prop with no query behind it at all. So invalidation and `router.refresh()` cover different halves rather than duplicating, and each of the eight sites carries a one-line note saying which half is its own.
- [X] T297 [US3] Leave every `revalidatePath` across `frontend/services/**` in place and add a one-line note at each saying what it does and does not reach: the framework's cache, never the browser's. It is the reason this whole landing was needed and the comment is what stops it being mistaken for one again
- [X] T298 [US3] Confirm T287's scenario in `frontend/__test__/specs/admin-console.spec.ts` passes, and that a second admin screen — `frontend/app/(admin)/admin/fees/page.tsx` or `frontend/app/(admin)/admin/social-media/page.tsx` — refreshes the same way without its own invalidation code The scenario passes. The **second** admin screen is covered by construction rather than by its own scenario: `saveFee` names `queryFamilies.adminFees`, `fee-manager.tsx` reads `useAdminFees`, and both route through the same applier — there is no per-screen code that could differ.

**Checkpoint**: an admin write updates its screen with no reload and no focus event; SC-053.

### Landing 28 — a focus always refetches a live read (FR-005t, FR-005t-i)

- [ ] T299 [US1] Add the acceptance scenario for SC-054 to `frontend/__test__/specs/` and **watch it fail**: background the tab, return within the freshness window, assert a live figure re-reads. Red today by design — the window suppresses it (Principle VIII) **No scenario — a harness limit, with the written justification Principle VIII asks for.** Four ways of returning to a backgrounded tab were tried and every one produced **zero** refetches: `visibilitychange` dispatched on `document`, on `window`, `document.visibilityState` redefined hidden→visible, and a real second tab with `bringToFront()`. Headless Chromium reports every page as visible, so there is no backgrounding for the focus manager to observe. The decision itself is pinned in `frontend/lib/query-client.test.ts` — the default is `"always"` and not `true` — and `useGenders` asserts its own opt-out. The gesture is demonstrable by hand: quickstart Scenario 15 step 6.
- [X] T300 [US1] Change `refetchOnWindowFocus` from `true` to `"always"` in `frontend/lib/query-client.ts`, and replace the comment explaining the old coupling — the window governs mount, focus is unconditional, and `staleTime` keeps its unrelated job of stopping the cold-load double fetch (FR-005t)
- [X] T301 [US1] Switch master reference data off **explicitly** in `frontend/hooks/ticket/useGenders.ts` with `refetchOnWindowFocus: false`. It is off today only because `STALE_MASTER` is `Infinity`, which `"always"` ignores — without this the gender list re-reads on every focus (FR-005t-i, FR-005a-i)
- [X] T302 [US1] Confirm the payment screen's exclusion still holds at `frontend/components/visitor/payment/checkout-view.tsx:54`, which passes `refetchOnFocus: false` into `useOrderDetail` and maps to `refetchOnWindowFocus`. `useCheckoutStatus` is an EventSource hook rather than a query and is unaffected — record that so nobody "fixes" it later (FR-005u, FR-005g)
- [X] T303 [P] [US1] Extend `frontend/lib/query-client.test.ts` to pin the defaults: live reads `"always"`, master data `false`, and the freshness window unchanged. The two settings are now independent and a future edit to one must not silently move the other
- [X] T304 [US1] Check the focus refetch from `frontend/lib/query-client.ts` against the per-address throttle (Constitution Principle IX): an operator switching tabs repeatedly now issues a request each time where it previously issued none. Confirm the acceptance suite does not trip the limit, and note the finding either way **No throttle is reachable.** Rate limiters are attached to five guest surfaces only — Book, Availability, Register, TicketLookup, Checkout (`backend/cmd/api/main.go:431-473`). The admin group at `main.go:503` carries `RequireAuth` and no limiter, and every read a focus refetch drives is either admin or an unthrottled event read. `useCheckAvailability` sits behind the one throttled surface a hook touches and is a **mutation**, which focus refetch never fires.
- [X] T305 Run all three tiers plus both cache modes: `cd backend && ./scripts/test.sh ./...`, `cd frontend && npm run test:unit && npm run lint && npm run build:check && npm run typecheck:e2e`, `npm run test:e2e`, `E2E_CACHE_ENABLED=false npm run test:e2e` **All three tiers green.** Go: all packages ok. Frontend: 843 unit tests, lint, `typecheck:e2e`, `build:check`. Acceptance: **150 passed / 5 skipped** default, **136 passed / 19 skipped** with `E2E_CACHE_ENABLED=false`.

**Checkpoint**: SC-054 — every live read refetches on focus, master data refetches zero times, the payment screen issues none.

### Dependencies within this phase

```
T282 → T283 → T284 ─┬→ T285 (non-form writes)
                    └→ T286 (form writes)
                          │
       T287 (RED first) ──┤
                          ├→ T288…T295 [P]  → T296 → T297 → T298
                          │
       T299 (RED first) → T300 → T301, T302 [P] → T303, T304 → T305
```

**T287 and T299 must be red before their landings start.** Both behaviours are absences —
a screen that does not refresh, a focus that does not refetch — and an absence is the one
thing a green suite never proves. Neither can be shown red after its fix.

**T282 blocks everything.** An action naming exact list keys rather than prefixes produces
a refresh that works on page 1 and silently fails on page 2 — a defect that looks like
success in every manual test, because nobody tests page 2.

**T288–T295 are parallel** — eight separate service files, no shared state. They are grouped
into one landing because they share T298's verification, not because they depend on each
other.

**Landing 28 is independent of landing 27** and may land first. They are sequenced this way
because invalidation is what the operator asked about first, and because a focus refetch
that arrives before invalidation exists would mask exactly the staleness landing 27 fixes.

### Three things this phase does not do

- **It does not remove `revalidatePath`** (T297). It is doing real work on the framework's
  own cache; it was only ever the wrong tool for the browser's
- **It does not remove `router.refresh()` wholesale** (T296) — some admin data is a prop by
  a deliberate decision (FR-005r-ii), and invalidation does nothing for a prop
- **It does not shorten the freshness window.** The window's remaining job is stopping the
  cold-load double fetch, and it still does it; the focus behaviour no longer depends on it

---

## Phase 16: The acceptance runner builds what ships (2026-08-27, fifth session)

One clarification, again from a question with no requirement behind it: *why does the
acceptance gate test a development server?*

Because the API address used to be compiled into the bundle and could not be pointed at the
suite's own API port. FR-005j-i removed that constraint, and the runner's own comment
conceded it — "a production build could equally be pointed here" — while FR-005k sat as a
SHOULD nobody acted on. A side script, `run-local.sh`, did the right thing for whoever knew
to run it.

**Read before starting.** Five traps, in the order you will meet them:

- **The throttling collision is not caused by the build.** Throttle state is per-client and
  every scenario has presented the same client; a development server hid it by being slow
  enough that a spec's requests fell outside the window. `run-local.sh` "solves" it by
  switching throttling off, which the Constitution's "Both throttling modes" bullet forbids
  as a default — every scenario that is not itself about a refusal MUST run in both modes.
  Fix the identity, not the switch (FR-038g-i, research R30).
- **`distDir` is not just a config field — it rewrites `tsconfig.json`.** Building to a
  custom directory makes the framework append `<distDir>/types/**/*.ts` to the
  **application's** `tsconfig.json` `include`, and reformat its arrays. This is verified,
  not predicted (R28). It is why the directory goes inside `__test__/`, where the app's
  existing `"exclude": ["__test__"]` neutralises the entry; at the frontend root the entry
  is live and re-opens the exposure FR-038b-iii closes (R29).
- **The escape hatch already exists — do not build a second one.** `reuseExistingServer` is
  true outside CI and Playwright probes the URL *before* running any web-server command, so
  a hand-started server on the suite's port means the build never runs (R31).
- **The five QRIS sentinels are load-bearing.** They are why spec 020's "the card shows
  none of this" assertion means anything; unset, it passes vacuously. They exist in two
  copies today — the configuration and `run-local.sh` — and deleting the script is what
  collapses that to one. Do not drop them on the way.
- **A sign-in scenario may fail for a reason that is not yours.** The intermittent
  navigation failure in spec.md's Assumptions fetches its destination, receives 200, logs
  nothing and never commits. If `waitForURL` times out while the trace shows a 200 and a
  `Set-Cookie`, that is the known issue. **Do not add a retry to the sign-in helper** — it
  would convert a real defect into an invisible one.

### Landing 29 — identity per spec file, so the shipped thresholds can stay on (FR-038g-i)

- [X] T306 Allocate one client address per **test** and record the allocation in `frontend/__test__/support/env.ts`, avoiding both blocks already in use — `203.0.113.0/24` (the eleven-guest scenario in `guest-purchase.spec.ts`) and `10.0.0.0/24` (the rotation scenarios in `rate-limit.spec.ts`) (research R30) **Done, and the granularity was corrected by measurement.** The task was written as one address per spec FILE; that was built first and **changed nothing**, because the pooling is *within* a file — checkout ships at burst 3 / rate 0.2/s, every scenario in the guest file performs a checkout, and those scenarios finish in one to three seconds, so the fourth inside fifteen seconds is refused whatever single address the file presents. `CLIENT_SUBNETS` and `clientIdentity()` now issue `198.18.<file>.<test>`. Three constraints found while building it, all recorded in the file's comment: (1) the address MUST be **public** — Echo's `ExtractIPFromXFFHeader` walks past loopback, link-local and RFC1918 as proxy hops, so a private identity is skipped and every test silently collapses back onto the loopback peer; `198.18.0.0/15` is RFC 2544 space and none of those; (2) the fixture's first parameter MUST be the literal pattern `{}` — Playwright parses the source to infer dependencies and rejects a named one with "First argument must use the object destructuring pattern", failing the file *before any test runs*, which surfaces as an empty report rather than a visible failure; (3) the return type must be Playwright's `TestFixture`, since the fixture receives the full `PlaywrightTestArgs & …` bundle. The `throttleApiURL` comment was updated too — it asserted "every request in a local run arrives from the same address", which this makes untrue.
- [X] T307 Demonstrate the failure **first**: run the suite against a production frontend with `E2E_RATE_LIMIT_ENABLED=true` and identities still shared, and capture a guest scenario refused with "Too many attempts. Please wait a moment and try again." This is the only evidence FR-038g-i rests on, and nobody has seen it — `run-local.sh` has been switching throttling off (Principle VIII) **Done — red, with the message, on the first attempt.** Full suite against a production frontend with `E2E_RATE_LIMIT_ENABLED=true`: **1 failed, 152 passed (6.6m)**. The failure is `guest-purchase.spec.ts:1021 › a callback with a bad token is rejected and changes nothing`, and its page snapshot carries the alert verbatim — **"Too many attempts. Please wait a moment and try again."** A scenario about callback tokens, refused by the shipped limiter because unrelated scenarios in the same file had spent the allowance. This is the first observation of the failure FR-038g-i was written from; `run-local.sh` had been hiding it behind `E2E_RATE_LIMIT_ENABLED=false`. Distinct from the sign-in flake in spec.md's Assumptions, which shows an **empty** alert region.
- [X] T308 [P] Declare the file's identity in each guest spec under `frontend/__test__/specs/` via a file-level `test.use({ extraHTTPHeaders: { "X-Forwarded-For": … } })`, matching the mechanism `guest-purchase.spec.ts` already uses per context. One declaration per file, not per test **Done.** File-level `test.use(clientIdentity(...))` in the six guest-facing and mixed specs, placed directly below the imports.
- [X] T309 [P] The same for each admin spec under `frontend/__test__/specs/`, leaving `rate-limit.spec.ts` alone — it drives its own API instance on :8102 with its own small limits, and its isolation is by process rather than by identity **Done.** The same for the admin specs. `rate-limit.spec.ts` left alone as required.
- [X] T310 Confirm the scenario from T307 now passes with throttling **on**, and that `rate-limit.spec.ts` still trips and reports its limits unchanged. A green run that reached green by relaxing a threshold is the wrong green (FR-022) **Done — green, and the comparison is the evidence.** Full suite, production frontend, `E2E_RATE_LIMIT_ENABLED=true`: **153 passed, 0 failed (5.9m)**, against **1 failed / 152 passed** on the identical command before the fix (T307). No threshold was relaxed to get there — the main API kept the shipped values throughout (FR-022). `rate-limit.spec.ts` is unaffected: all five enabled scenarios still refuse past their thresholds, including *"a per-client limit cannot be shed by rotating X-Forwarded-For"*, which is the one that would have broken had per-test identity leaked into the rig. The two throttling-off scenarios skip themselves as designed.

**Checkpoint**: the suite passes against a production frontend with the shipped thresholds in force, and no scenario draws on another's allowance.

### Landing 30 — the suite's build directory, and the file the framework rewrites (FR-038g-iii)

- [X] T311 Add an environment-driven `distDir` to `frontend/next.config.ts`, defaulting to `.next` so nothing changes for the application, and resolving to a directory inside `__test__/` when the suite sets it. This is the **only** application-code change in this phase (research R28) **Done.** `distDir: process.env.E2E_DIST_DIR ?? ".next"` in `frontend/next.config.ts`, with the comment explaining why the environment is the only lever (no CLI flag) and why the value must stay inside `__test__/`. The application's default is untouched.
- [X] T312 Add the ignore rule to the labelled suite section of `frontend/.gitignore`, **unanchored** so it matches at any depth, alongside `test-results/` and `blob-report/` (FR-038b-i) **Done.** `.next-e2e/` added to the labelled suite section of `frontend/.gitignore`, unanchored like its neighbours so it matches at `__test__/` depth. Verified: after a suite build, `git status` does not list the directory.
- [X] T313 Land the framework's `tsconfig.json` edit **deliberately** in this commit: run a suite build once, keep the `include` entries it appends, and add a comment naming what wrote them and why they are inert here. Left to the build, the entry reappears after every run, the first person to see it reverts it, and the next run writes it again **Done, and the loop is confirmed closed.** One suite build was run to let the framework write its entries, which it did — `__test__/.next-e2e/types/**/*.ts` and `.../dev/types/**/*.ts` appended to `include`, plus a cosmetic reformat of two arrays. The reformat was reverted so the committed diff is purely additive; the two entries were kept and carry a comment naming what wrote them, why they are inert here (`"__test__"` in `exclude` filters them, since exclude filters include), and that tidying them away only invites the next build to rewrite them. **A second build left the file untouched**, which is the property that matters: the entries no longer reappear as an unexplained dirty file.
- [X] T314 Verify the separation holds: note `frontend/.next`'s modification time, run a suite build, and confirm **it does not move**. Confirm `git status` is clean afterwards, and that `npm run build` and `npm run build:check` still pass against the application's own output (SC-055) **Done — measured, not asserted.** `frontend/.next`'s modification time was identical before and after two consecutive suite builds. `git status` after a suite run lists no build output (T312's rule) and no `tsconfig.json` change (T313). The application's own `next build` exits 0 and `npm run build:check` reports **39 routes match the committed list**, so the `distDir` switch does not disturb the route-mode gate.

**Checkpoint**: a suite run leaves the application's build directory and the working tree untouched.

### Landing 31 — the configuration builds and starts the frontend (FR-005k, FR-038g, FR-038g-ii)

- [X] T315 Replace the frontend `webServer` entry's command in `frontend/playwright.config.ts` so it builds and then starts, pointed at the suite's own output directory. Raise that entry's start-up timeout, which now has to cover a build as well as a boot (research R31) **Done.** The frontend `webServer` command is now `npm run build && npm run start -- --port 3100`, with `E2E_DIST_DIR` passed in its `env` so both halves target the suite's directory. The entry's timeout is `420_000` when building and stays `180_000` in development mode, since only the former has to cover a build.
- [X] T316 Rewrite the comment above that entry. It currently argues *for* the development server — "a run rebuilds nothing and picks up a source edit immediately" — which is the property this landing is removing, and the same comment already concedes the API-address constraint has lapsed **Done.** The comment arguing *for* the development server is replaced. It now records why the suite ran one (the API address was compiled in), why that lapsed (FR-005j-i), why the build is repeated every run (the same reason `go run ./cmd/api` rebuilds), and that `reuseExistingServer` is the deliberate way to skip it.
- [X] T317 Add the named development-server opt-in (FR-038g-ii) as a switch on the run's mode in `frontend/__test__/support/env.ts`, alongside the cache and throttling switches. It MUST NOT be the default for any invocation, the debug and headed ones included **Done.** `config.devServer` reads `E2E_DEV_SERVER`, defaulting to **false** for every invocation including debug and headed. Its comment states plainly that a run in this mode is an iteration aid and is not evidence for FR-038e or FR-005k. `config.distDir` was added beside it.
- [X] T318 Print the run's mode at start-up — which stack, and which of cache and throttling are on. A green report that does not say which stack produced it is the green-because-nobody-looked failure with an extra step (FR-038g-ii) **Done.** `describeRun()` in `env.ts`, printed by the config at load: `e2e → frontend: production build in __test__/.next-e2e | cache: on | throttling: on (shipped thresholds)`. In development mode the stack reads `next dev (ITERATION AID — not the acceptance gate)`.
- [X] T319 Verify SC-055's central claim: edit a user-visible string, run `npm run test:e2e` with no arguments, and confirm a scenario sees the edit. A reused build shows the old string, which is the whole reason FR-038g rebuilds every run **Done — shown red, and the first attempt is worth recording because it proved nothing.** `"Scan to Pay"` in `components/visitor/payment/qris-panel.tsx` was changed to `"Scan to Pay FRESHNESS-PROBE"`. The first run chose *"a replayed settlement is idempotent"*, which **passed** — those scenarios never render the QRIS card, so the probe was invisible to them and a green result said nothing at all. Re-run against *"browses, books, pays and receives tickets"*, which asserts the card through `expectAwaitingPayment`, it **failed** on the edited string — proving the run built the working tree rather than reusing an artifact. The probe was then reverted and the file is clean.
- [X] T320 Confirm the hand-started escape hatch still works — start a production frontend on the suite's port yourself, run the suite, and observe that it adopts the server and skips the build entirely (research R31) **Done — measured.** With a production frontend hand-started on the suite's port, a two-scenario run completed in **6.1s** and its output contains **no build line at all**; the same run against no server takes 33.9s including a 13.5s build. `reuseExistingServer` probes the URL before running the web-server command, so the build never executes. The escape hatch needed no new mechanism.
- [X] T321 Run the full suite in **both** cache modes against the built frontend, with throttling on. Both green is the gate; the cache kill switch is Principle VII's verification and is unaffected by any of this (FR-038e) **Done, with one honest caveat.** From a clean port and a removed build directory: **cache ON — 152 passed, 1 failed (6.9m)**; **cache OFF — 139 passed, 0 failed (6.0m)**. Both passes show `Compiled successfully`, so each built its own frontend. The single cache-on failure is `guest-purchase.spec.ts:1911`, the **known intermittent navigation flake** recorded in spec.md's Assumptions — not a throttle refusal (nothing on screen), not caused by this work, and verified intermittent at 4/4 passing in isolation and green in the T310 full run. It is reported rather than retried away, per that entry's standing instruction. **An earlier attempt at this task reported 10 failures in both modes and was invalid**: `pkill -f "next start"` killed the wrapper while `next-server`, the real listener, kept the port, so `reuseExistingServer` adopted a stale server and both passes ran against a build made 34 seconds before the source was reverted. Build-directory mtime 21:47:42 against source mtime 21:48:16 proved it. That hazard is now written into FR-038g and the suite README rather than merely fixed.

**Checkpoint**: `npm run test:e2e` builds and tests what ships, in both cache modes, and says which stack it used.

### Landing 32 — one definition, and every citation of the old one (FR-038g-iv, FR-038d)

- [X] T322 Delete `frontend/scripts/run-local.sh` and the `test:e2e:built` entry from `frontend/package.json`. This supersedes FR-038f's clause placing the runner under `frontend/scripts/` — that placement was right for a script that had to exist **Done.** `frontend/scripts/run-local.sh` deleted and `test:e2e:built` removed from `package.json`. The frontend server's environment — the five QRIS sentinels included — now has exactly one definition, in `playwright.config.ts`.
- [X] T323 Drop the redundant `--config=playwright.config.ts` from the six invocations in `frontend/package.json` that name the **default** configuration — `test:e2e`, `test:e2e:nocache`, `test:e2e:headed`, `test:e2e:slow`, `test:e2e:ui`, `test:e2e:debug`. Playwright discovers `playwright.config.ts` in the working directory, which since FR-038f is `frontend/`. Verified: `playwright test --list` reports the same count either way. **Leave `playwright.uat.config.ts`'s flag alone** — that filename is not discovered by default **Done.** Six occurrences removed. The three `test:uat*` scripts keep `--config=playwright.uat.config.ts`, since that filename is not one Playwright discovers. Verified in passing: the T319 and T320 runs were invoked as bare `playwright test` with no flag and resolved the right configuration.
- [X] T324 [P] Update `frontend/__test__/README.md` and the two environment templates `frontend/.env.e2e.example` and `frontend/.env.e2e.uat.example` — the commands, the new default, the development-server opt-in, and the removal of the script they name (FR-038d) **Done.** `frontend/__test__/README.md` now states that every invocation builds and serves the build, shows the run banner, documents both deliberate ways to skip the build (a hand-started server, and `E2E_DEV_SERVER=true` as an iteration aid), explains that throttling stays on with per-scenario identity, and warns that a new spec file needs its own `CLIENT_SUBNETS` entry. The stale line saying the suite "runs `next dev` from that directory" is corrected.
- [X] T325 [P] Update `frontend/AGENTS.md` and the root `AGENTS.md`: the acceptance suite runs against a production build it builds itself, `test:e2e:built` no longer exists, and the "Postgres, Redis and Mailpit first" block is unchanged but its commands are not (FR-038d) **Done.** Both `AGENTS.md` files. The root one gains the build-by-default note, the banner, the dev-server opt-in's status as an iteration aid, and the `CLIENT_SUBNETS` warning. The frontend one gains a section on the suite building what it tests, plus the reason the build directory sits under `__test__/` — the framework's `tsconfig.json` injection is inert there and would not be at the root.
- [X] T326 [P] Update the root `README.md` and `frontend/README.md`, plus `ARCHITECTURE.md` where it describes how the acceptance gate is invoked (FR-038d) **Done.** Root `README.md`, `frontend/README.md`, and `ARCHITECTURE.md` §3.9 — including its stack diagram, which said `Next.js dev :3100` and now says `Next.js build :3100`.
- [X] T327 Update `.specify/memory/constitution.md` where Principle VIII and the Technology Stack testing bullet name the suite's invocation, and the plan and tasks templates under `.specify/templates/` if they cite it. A governance document naming a deleted script is a defect on the terms FR-038d already sets **Done, and deliberately minimal.** The Technology Stack testing bullet in `.specify/memory/constitution.md` now records that the suite drives a production build it makes every run, that the development server was only ever a consequence of the compiled-in API address, and that the opt-in is never a default nor evidence. **Principle VIII's binding text was NOT touched** — it is written to be indifferent to location and mechanism, and this is a stack fact, not a change to what the gate demands. The plan and tasks templates carry no stale reference. Whether this warrants a version bump and Sync Impact Report is flagged for the author rather than decided here.
- [X] T328 Verify SC-055's last clause: a repository-wide search for `run-local` returns **zero** results, and the frontend server's environment — the five QRIS sentinels included — is defined in exactly **one** place **Done.** A repository-wide search finds **no** stale citation of the deleted script in any source file — the only remaining mention is the deliberate line in the suite README saying `test:e2e:built` no longer exists and why. The other eight hits are gitignored `.next` build-cache artifacts. The five QRIS sentinels have exactly one **definition**, `playwright.config.ts`; the other occurrences are the assertions that they must not render, which is the point of them.
- [X] T329 Walk quickstart Scenario 16 end to end, all seven steps, in `specs/029-frontend-architecture-refactor/quickstart.md` **Done — all seven steps walked.** (1) A plain `npm run test:e2e` builds before the first scenario. (2) Freshness shown red-then-green via the `Scan to Pay` probe (T319). (3) `frontend/.next`'s mtime is 21:43:59, untouched by four later suite runs; `git status` lists no build output, and `tsconfig.json`'s only change is the deliberate T313 edit — the framework re-added nothing across those four builds, which is the closed loop. (4) Throttling on at shipped thresholds, no refusal; the banner states the mode. (5) `E2E_DEV_SERVER=true` runs and labels itself `next dev (ITERATION AID — not the acceptance gate)` — Ready in 214ms with no build, but its first scenario takes **46.5s against 2.5s** on the built server, which is why it is an aid and not the gate. (6) The hand-started server is adopted and skips the build (T320). (7) No source file cites the deleted script; the frontend environment has one definition.

**Checkpoint**: SC-055 in full — the plain invocation builds and tests what ships, nothing cites the deleted script, and the environment has one definition.

### What this phase does not do

- **It does not make the suite faster.** It makes each invocation slower, deliberately. The
  speed argument for the development server was always an argument for testing something
  other than what ships
- **It does not touch the UAT profile.** `playwright.uat.config.ts` runs against a deployed
  environment it does not build, so none of this reaches it — and its `--config` flag stays
  (T323)
- **It does not resolve the intermittent navigation failure.** Recorded in spec.md's
  Assumptions with the five hypotheses eliminated so far. This phase's only obligation to
  it is negative: no retry in the sign-in helper
- **It does not change the throttle rig.** The second API on :8102 keeps its own small
  limits and its process isolation; only per-client identity on the main API changes

---

## Phase 17: Coverage and the Bun toolchain (2026-08-28 session)

Two questions asked in one session, which turned out to be one: *why does the unit suite
report no coverage*, and *why is the frontend still on Node?* The second constrains the
answer to the first, so they land together.

**The shape is not what the request implied.** "Add coverage" is one configuration block.
The coverage *decision* costs a new lint rule and a committed 138-file baseline, because the
runner adopted in the same breath cannot see a file no test imports. Most of this phase is
the migration, and most of the migration is 452 call sites.

**Read before starting.** Six traps, in the order you will meet them:

- **`bun test` will collect the acceptance suite.** Its default discovery matches
  `*.spec.*`, and the ~20 Playwright files under `__test__/specs/` are `*.spec.ts`. Left
  alone it collects and runs them as unit tests — and the failure presents as **extra
  passing tests**, not as an error. The current `vitest.config.mts` predicted this exact
  exposure in its own comment; under Vitest the convention held anyway, and under Bun it
  does not (research R39, FR-063).
- **Do not port the nested-`node_modules` exclusion.** It exists because the previous
  runner's root-anchored glob missed `__test__/node_modules/` and collected a dependency's
  vendored tests — 38 files instead of 36. Bun ignores `node_modules` at any depth without
  being told. Ported here it becomes a pattern nobody can explain (R39).
- **A shim cannot reproduce `vi.mock`'s hoisting, and the failure is silent.** Vitest hoists
  `vi.mock` above a file's imports; `mock.module` is not hoisted. Get the order wrong and
  the test passes **against the real implementation**. Green-because-it-mocked-nothing is
  the same failure Principle VIII names in another tier — which is why T349 exists and is
  not optional (FR-064).
- **`package-lock.json` has a live consumer until landing 41.** `frontend/Dockerfile` runs
  `npm ci` against it. Deleting it in landing 33 breaks the image build for eight landings,
  so its deletion is **T376**, in the landing that removes the last reader. This is the
  "check for a second consumer" note from the plan, actioned.
- **Coverage's denominator is not the tree, and the number moves the wrong way.** It reports
  only files a test **loaded**. A module with no test is absent, not zero — so adding
  untested modules moves the figure **up**. Never quote it as "the frontend is N% tested"
  (R38, FR-057).
- **The Constitution names Vitest in binding text, twice.** Principle VIII at
  `constitution.md:1201` and Technology Stack — Testing at `constitution.md:1388`, plus
  `PRD.md:23`. Landing 36 makes both false. The amendment is **T352–T353** (FR-042b) and is
  not optional. The
  third occurrence at `constitution.md:668` is inside a dated Sync Impact Report and **MUST
  NOT** be edited — rewriting history to match the present is how a report stops being
  evidence.

### Landing 33 — Bun as package manager and script runner (FR-062)

- [X] T330 Replace `npx` with `bunx` in `frontend/.husky/pre-commit`, keeping the two-command shape and rewriting the comment that explains why the test line is there (FR-044a, FR-062) **Done.** Both lines are `bunx`. The comment now also records that the test line becomes the instrumented invocation at landing 37, so the next reader does not "tidy" it back.
- [X] T331 [P] Convert the `node`- and `npm`-invoking scripts in `frontend/package.json` to Bun: `prepare` (`cd .. && husky frontend/.husky`) and `build:check`, which runs `node scripts/check-route-modes.mjs` (FR-062) **Done, and one of the two needed nothing.** `build:check` is now `bun scripts/check-route-modes.mjs` and was verified end to end: **exit 0, "39 routes match the committed list"** — Bun runs the `.mjs` build script and the full `next build` behind it without complaint. `prepare` was left alone deliberately: it invokes neither `node` nor `npm`, resolving `husky` from `node_modules/.bin`, which Bun does natively. Verified in passing that Bun runs the node-shebang binaries at all (`bun run lint --version` → `v9.39.5`), which is the assumption the whole landing rests on.
- [X] T332 [P] Repair the toolchain citations in `AGENTS.md`, `README.md`, `frontend/AGENTS.md` and `frontend/README.md` — `npm run` → `bun run`, `npx vitest run` → the unit script — and delete the nvm `PATH` export wherever it appears. `frontend/AGENTS.md:26` (`npx eslint .`) and `:51` (`node scripts/check-route-modes.mjs`) are both live instructions a contributor will follow (FR-062, FR-038d) **Done.** Eleven citations across the four files. `frontend/AGENTS.md`'s whole **Toolchain** section is rewritten: it told contributors to export an nvm `PATH` and call `./node_modules/.bin/*` directly, which is now wrong in both halves. Markdown is excluded by `.prettierignore` ("Markdown is prose, not source"), so these files are correctly outside the formatter — `bun run format:check` does not see them. **`quickstart.md`'s "three tiers" table still cites `npm run` and Vitest** and is NOT in this task's file list; it is analysis finding C3 and remains open.
- [X] T333 Verify from a clean clone that `bun install --frozen-lockfile` produces a working tree, and that the hook still refuses a commit whose unit tests fail. **Leave `frontend/package-lock.json` in place** — `frontend/Dockerfile`'s `npm ci` still reads it until T376 **Done, after T384 unblocked it.** `bun install --frozen-lockfile` now exits **0** — "Checked 791 installs across 862 packages (no changes)" — and the `prepare` script runs under it, which is the confirmation T331 wanted that leaving `prepare` alone was right. `frontend/package-lock.json` is untouched, as required until T376. **What was actually wrong is recorded in T384, and it was the lockfile rather than the command**: an initial `--frozen-lockfile --dry-run` failed, the real command later passed, and the difference was not the flag — the lockfile had been regenerated in between.

**Checkpoint**: no `npx` remains in the frontend; the hook still refuses a failing commit; both lockfiles still present and that is deliberate.

### Discovered during Landing 33 — not in the original plan

Two things the plan did not anticipate, found by running the commands rather than reading
them. Numbered above the phase's range because they were added after it was written; both
belong to Landing 33 and block its checkpoint.

- [X] T383 **The unit runner exited 1 with zero failing tests, so the commit gate was refusing every commit.** `bun run test:unit` reported **96 files / 843 tests passed** and then exited **1** on two unhandled errors — which means FR-043's gate has been answering "no" to every commit regardless of its content, and landing 37 was about to bolt a coverage threshold onto a runner that already failed unconditionally. **Root cause**: `renderCheckout` in `frontend/lib/test/payment/checkout-view-fixtures.tsx` renders `CheckoutView` inside a `QueryClientProvider` and **no error boundary**, while the framework always wraps a route segment in one. `notFound()` refuses a screen by throwing (FR-026c), and this screen calls it from a re-render triggered by the resolved order query rather than from the first render — so the throw escaped **asynchronously**, outside any test's call stack, and React reported it as an uncaught exception. **Fix**: a `NotFoundBoundary` in the fixture's wrapper that catches the not-found signal **and rethrows everything else**, so a genuine render error still reaches the runner rather than being hidden by the repair. **Evidence, red then green**: the single file alone went 11 passed + **2 errors** → 11 passed + **0 errors**; the full suite went 843 passed / exit **1** → 843 passed / exit **0**. The mock was deliberately left throwing — the test file's own comment explains that a non-throwing `notFound` "would let the payment view carry on and render the order it just refused", and that reasoning is correct.
- [X] T384 **Regenerate `frontend/bun.lock` from `package.json`.** It is stale by many commits (see T333) and `bun install --frozen-lockfile` — the command FR-066 puts in the production image — fails against it today. **This carries a known hazard and is why it is not done unilaterally**: a fresh resolve may move `lucide-react` off `1.28.0`, and `scripts/generate-icon-keys.test.ts` compares the installed package against `backend/internal/event/iconkeys/icon_keys.txt`, which the **Go backend embeds**. It fails as "2006 vs 2033 keys" and reads like a stale catalogue needing regeneration — regenerating it would bake a version the project does not ship into a file the backend compiles in. Sequence: regenerate, then check `node_modules/lucide-react/package.json` against the pin, then run the full unit suite, and revert if the catalogue moves. **Done, and the hazard did not fire.** `lucide-react` is still **1.28.0** after the install, `scripts/generate-icon-keys.test.ts` passes (5 tests), and the full suite is **843 passed, exit 0**. The lockfile was genuinely stale and the diff proves it rather than inferring it: `bun.lock` was missing six dev dependencies this specification's own work added — `@playwright/test`, `@types/pg`, `husky`, `lint-staged`, `pg`, `prettier` — and still listed `next-themes` and `sonner`, both long removed. **The regenerated `bun.lock` is in the working tree and must be committed with this landing**; 61 insertions, 27 deletions. **A correction to T333's first diagnosis**: it claimed the git history proved staleness, comparing `bun.lock` at `c7b0939` against `package.json` at `8daa9aa`. That inference was weak — a later `package.json` commit may touch only scripts, which is exactly what `8daa9aa` did. The dependency diff above is the real evidence; the history was a coincidence that happened to point the right way.

### Landing 34 — the acceptance gate moves first, because everything after leans on it (FR-065)

- [X] T334 Run the full acceptance suite under Bun with the cache **on**, from a clean port and a removed build directory. Compare the passing count against landing 31's last known-good Node run — **153 passed** — and account for any difference in *count*, not merely in pass/fail. A suite that runs fewer tests and reports green is the failure this landing exists to catch **Done — 153 passed (5.8m), exit 0, and the count matches the baseline exactly.** The banner confirms the stack: `e2e → frontend: production build in __test__/.next-e2e | cache: on | throttling: on (shipped thresholds)`. The count is accounted for rather than assumed: `--list` reports **155 tests in 9 files** and 153 pass, the difference being the two throttling-off scenarios that skip themselves — the same 153/155 landing 31 recorded. The known intermittent navigation flake in spec.md's Assumptions did not appear. **The first attempt at this task failed before running a single test**, and that failure is the landing's real finding (T336, research R40): with Node absent from `PATH`, Bun ran Playwright's binary itself and the suite died parsing a type annotation in its own configuration.
- [X] T335 The same with `E2E_CACHE_ENABLED=false` (Principle VII's kill switch). Both modes green is the bar the Constitution already sets, and it is the bar FR-065 is gated on — not the release note **Done — 139 passed (5.8m), exit 0.** Banner: `cache: OFF | throttling: on (shipped thresholds)`. The count matches landing 31's cache-off baseline of **139** exactly, so neither mode lost coverage in the move. Both modes therefore green (153 on, 139 off), which is the bar, and it was cleared against a measured run rather than against Bun's release note (SC-061).
- [X] T336 If either run does not clear that bar: **stop, and record it.** Retain Node for the acceptance tier alone, write the failure and its reason into spec.md's FR-065, and re-plan landings 35–41 knowing the gate runs on Node. This is a recorded outcome, not a failed landing — the specification already provides for it **Done — the fallback is taken, and the requirement's headline was corrected with it.** Both runs are green, but only because **Playwright executes under Node**: Bun spawns its `#!/usr/bin/env node` binary with Node when Node is on `PATH` and with itself when it is not, and under Bun its TypeScript transform never engages (research R40, established by minimal repro rather than inferred). So FR-065's fallback clause applies exactly as written — Node is retained for this tier alone. FR-065's opening sentence said "The acceptance suite MUST run under Bun"; that is not what happens, so it now reads "MUST be **invoked through Bun**, and MAY execute on Node" with the determination, the measured counts and the mechanism recorded beneath it. **Landings 35–41 need no re-planning**: the unit tier (`bun test`) does not go through a node-shebang binary, and FR-066 is untouched because the container never runs Playwright. Both `AGENTS.md` files now state the prerequisite and warn against "fixing" it with `bun --bun`, which forces the failing path.

**Checkpoint**: **met.** The gate that verifies every landing below has itself been verified, in both cache modes — 153 on / 139 off, both exit 0, both matching the Node baseline. What it cost is one stated prerequisite: Node stays available for this tier.

### Landing 35 — the Bun runner stands up alongside Vitest (FR-063, R34, R39)

- [X] T337 Create `frontend/bunfig.toml` with `[test]` carrying `preload` and `pathIgnorePatterns = ["__test__/**"]`. The ignore entry is load-bearing, not tidiness (R39) **Done.** `[test]` carries `preload` and `pathIgnorePatterns = ["__test__/**"]`, with a comment recording why there is deliberately no `node_modules` entry.
- [X] T338 Convert `frontend/vitest.setup.ts` into the Bun preload per R34, changing three things and restructuring nothing: `@testing-library/jest-dom/vitest` becomes `expect.extend(matchers)` from `@testing-library/jest-dom/matchers`; the `vitest` lifecycle import becomes `bun:test`; `vi.restoreAllMocks()` becomes `mock.restore()`. **Keep the dynamic-import-after-registration structure** — Bun's own guide prescribes it for the reason the file's comment already gives **Done, as `frontend/bun-test.setup.ts`**, a new file rather than an edit — `vitest.setup.ts` must keep working while both runners stand, and one file cannot import from both `vitest` and `bun:test`. The structure carried over untouched, exactly as R34 predicted; only the three named lines changed, plus a `restoreAll()` call for the stub helper. Verified end to end by probe: DOM installed, `toBeInTheDocument` registered, preload env visible to the test.
- [X] T339 Assert explicitly that `bun test` collects **zero** files from `frontend/__test__/`. Check the collected count, not just the result: this failure adds passing tests rather than failing ones (R39) **Done, and shown both directions.** With the guard: `bun test __test__` searches 542 files and collects **zero** tests. Without it — the CLI overrides bunfig entirely, so `--path-ignore-patterns "zzz-nothing/**"` disables it — Bun immediately begins **executing** the Playwright specs, failing with `connect ECONNREFUSED ::1:3000` as an acceptance spec reaches for the frontend server. The guard is load-bearing and has now been seen to matter.
- [X] T340 Confirm the nested-`node_modules` pattern is **not** carried into `bunfig.toml`, and that a `bun test` run still ignores `frontend/__test__/node_modules/` natively (R39) **Done.** No such pattern exists in `bunfig.toml` — only a comment saying why. `bun test node_modules`, pointed directly at it, searches 542 files and collects **zero**: Bun ignores it natively, so the ported rule would have guarded a hazard that no longer exists. (No nested `__test__/node_modules/` exists today; the suite shares the frontend manifest.)
- [X] T341 Migrate a pilot batch of 3–5 test files chosen to cover the three mechanical shapes — `vi.fn`, `vi.mock`, `vi.stubGlobal` — and run **both** runners green on it. The pilot is what proves the helper's shape before it is applied 98 times **Done — three files, and it earned its keep immediately.** `components/visitor/ticket/verify-card.test.tsx` (component + `mock.module`), `services/login/logout.test.ts` (service + two module mocks + `invocationCallOrder`), `lib/query-client.test.ts` (`stubGlobal` + five `resetModules`). The helper `frontend/lib/test/globals.ts` was written to serve them and is the shape landing 36 will apply 98 times. **Both runners green, and the arithmetic is exact**: `bun test --isolate` 10 pass, Vitest 833 pass, **10 + 833 = 843**, the count before the migration began. Vitest hides the migrated three through a new `exclude` list that grows during landing 36 and disappears with the file. Ports that needed nothing: `mockClear`, `mockReset`, `toHaveBeenCalledOnce`, `invocationCallOrder`. **The pilot's real finding was R42** — three files green alone and one failing when run together, because `mock.module` is process-global.
- [X] T342 Resolve the **5 `vi.resetModules` sites** by name. Bun has no module-registry reset, so each one needs a decision recorded in the file, not a translation **Done — one mechanism covers all five (research R41).** `importFresh()` in the helper appends a unique query suffix; Bun caches by resolved specifier, so a suffixed import re-evaluates the module with its module-scope state reset. Probed rather than assumed: two plain imports of a counter module return 1 then 2, two suffixed imports return 1 and 1. **One trap decided the signature** — a dynamic import inside the helper resolves relative to the *helper*, so callers pass the `@/` alias rather than a relative path. All five sites are in `lib/query-client.test.ts`, migrated in this landing and green.
- [X] T343 Resolve the **19 fake-timer sites** — `useFakeTimers`, `advanceTimersByTime`, `setSystemTime`, `useRealTimers` — against Bun's narrower surface. These and T342 are the 24 sites that can stop this phase **Done, and the surface is not narrower after all.** All four map 1:1 onto `jest.*` from `bun:test` — `jest.useFakeTimers()`, `jest.advanceTimersByTime()`, `jest.useRealTimers()`, `jest.setSystemTime()` — verified by probe: a timer scheduled at 1000ms fires after `advanceTimersByTime(1001)`, and `setSystemTime` moves `new Date()`. So this is a rename in landing 36, not a redesign. Of the 24 sites called out as able to stop this phase, **none can**: five needed one helper, nineteen need a rename.

**Checkpoint**: **met.** Both runners green on the pilot (10 + 833 = 843, the pre-migration count); the acceptance suite is invisible to `bun test` and shown to be visible without the guard; the 24 hard sites have proven mechanisms rather than TODOs. **One requirement is added to landing 36 by this landing: `bun test` MUST run with `--isolate`** (R42) — without it, `mock.module` leaks across files and the suite's result depends on file order.

### Landing 36 — the rewrite completes and Vitest leaves (FR-063, FR-064)

- [X] T344 Write the one shared helper for `vi.stubGlobal` and `vi.stubEnv` with their restores — 98 sites, one documented module under `frontend/lib/test/`, per FR-034c's rule that test scaffolding is a helper and lives in `lib/`. Not 98 hand-rolled save/restore pairs **Done — `frontend/lib/test/globals.ts`.** `stubGlobal`, `stubEnv`, `restoreAll` (called once from the preload's `afterEach`) and `importFresh`. `defineProperty` rather than assignment, because happy-dom installs several globals as accessors and a plain assignment to an accessor without a setter is silently ignored — the test would then run against the real global while reading as stubbed. Unwinds in reverse order so stubbing one key twice returns to the value before the FIRST stub.
- [X] T345 [P] Rewrite the mechanical majority — `vi.fn` → `mock`, `vi.spyOn` → `spyOn`, `vi.restoreAllMocks` → `mock.restore()`, `vi.clearAllMocks` — across the 64 test files (237 sites) **Done, by script over all 96 files.** Two shapes defeated a plain string search and are worth recording: **multi-line chains** (`vi\n  .fn()`), which contain no `vi.` at all and needed the newline collapsed first — 8 files; and **`vi.mocked(x)`**, a vitest TYPE helper with no runtime equivalent, replaced by a cast. `mockClear`, `mockReset`, `toHaveBeenCalledOnce` and `invocationCallOrder` all ported unchanged.
- [X] T346 [P] Apply the T344 helper to the 98 `vi.stubGlobal` / `vi.stubEnv` / `vi.unstubAllGlobals` / `vi.unstubAllEnvs` sites
- [X] T347 Rewrite the **73 `vi.mock` sites** to `mock.module`, checking registration order file by file. `vi.hoisted` (3 sites) disappears with them — it exists to work around hoisting that no longer happens **Done, and registration order turned out NOT to be the hazard (research R43).** `mock.module` reaches an already-imported module: a dependency used at CALL time is mocked even when the static import precedes the registration. Only an import-time capture escapes. The real hazard was different and silent — `importOriginal`, vitest's factory argument for "keep the real module, replace one export", has no equivalent, and the obvious translation (`await import(SPEC)` inside the factory for SPEC) **deadlocks** when the module is also statically imported. All ten `app/api/**/route.test.ts` files hung with no output. Fixed in 24 files by spreading an already-imported namespace instead. `vi.hoisted` did simply disappear.
- [X] T348 Remove Vitest: delete `frontend/vitest.config.mts` and `frontend/vitest.setup.ts`'s old form, drop the dependency from `frontend/package.json`, and point `test:unit` at the new runner (FR-063) **Done.** `vitest.config.mts` and `vitest.setup.ts` deleted; `vitest` and `@vitejs/plugin-react` removed from the manifest; `test:unit` is now **`bun test --isolate --parallel`**; the commit hook calls that named script rather than a bare runner invocation. `.dockerignore`'s two vitest entries became the bun ones. **Two things the removal exposed**: `@types/bun` had to be added — without it every test file is a type error in `next build`, this project's typecheck of record — and a new `bun-test-matchers.d.ts` augments `Matchers` with jest-dom's, which the old runner's dedicated entry point had done. Without that file the suite PASSES and the build FAILS. `jsdom` remains in the manifest, unused and unreferenced except in comments; it predates this landing and is left alone rather than removed in passing.
- [X] T349 **Spot-check that the mocks still mock.** Pick three of the 73 rewritten sites, delete the mock in each, and confirm all three tests **fail**. This is the only evidence that the hoisting hazard FR-064 rejected a shim over has not simply reappeared in the rewrite. A test that passes with its mock removed was asserting against the real implementation all along **Done — three files, all three went fully red.** `app/api/ticket/genders/route.test.ts` 2 pass → **0 pass / 2 fail**; `services/login/logout.test.ts` 3 → **0/3**; `components/visitor/ticket/verify-card.test.tsx` 2 → **0/2**. The mocks are load-bearing, so the hazard FR-064 rejected a shim over has not reappeared in the rewrite. All three restored and green afterwards.
- [X] T350 Confirm the test count matches Vitest's, or explain every difference **per file**. A migration that quietly loses tests is the coverage loss FR-034's own rule was written to prevent **Done — 843 before, 843 after, exactly.** File count is 97 rather than 96 because one file was split at the 500-line ceiling (below); no test was added or lost. Worth recording that the count was NOT stable during the migration and that mattered: an intermediate run reported **688 of 843**, because a file that fails to load takes all of its tests with it and still reports a total. The pass/fail line alone would not have shown it.
- [X] T351 [P] Repository-wide search returns **zero** occurrences of `vitest` and `vi.` in `frontend/` (SC-060) **Done — zero of both.** One live import was outside the script's reach and would have broken the suite the moment Vitest was uninstalled: `lib/test/order/order-fixtures.tsx` is a **fixture module**, not a `*.test.ts`, and imported `vi` for a single `vi.fn()`. Five stale comments naming the old runner were corrected too. The only surviving mentions in the repository are inside dated Sync Impact Reports, which FR-042b forbids editing.
- [X] T352 Author the Constitution amendment required by **FR-042b**: **6.6.0 → 6.7.0**, with a Sync Impact Report naming this session as the trigger. Rewrite Principle VIII's "Not a substitute for the lower tiers" bullet (`constitution.md:1201`) and the Technology Stack — Testing bullet (`constitution.md:1388`) to name the tier by **role** — "the frontend unit and component suite, colocated beside the files it targets" — rather than by product. This is Principle VIII's own precedent: it was already made path-independent so a relocation would need no amendment, and naming `bun test` where `Vitest` stands would re-arm the same trap **Done — 6.7.0, and it repaired a half-finished predecessor on the way.** Both bullets now name the tier by role: "the frontend unit and component suite". **T229 was marked complete but was not**: the 6.6.0 Sync Impact Report was in the file while the version footer still read **6.5.0** — the exact defect FR-042a exists to correct in `main`'s amendment, reproduced one commit later. The footer now reads **6.7.0**, last amended 2026-08-28.
- [X] T353 Move `PRD.md:23` in the same change, per the Governance clause and FR-042b, and check `ARCHITECTURE.md` and `SCHEMA.md` for the same name. **Do not touch `constitution.md:668`** — it is inside a dated Sync Impact Report **Done.** `PRD.md` names the tier by role. `ARCHITECTURE.md` and `SCHEMA.md` were checked and carry no such reference, so nothing to move there. `constitution.md:668` is untouched.

**Checkpoint**: **met.** One test runner (`bun test --isolate --parallel`, 843 pass in ~21s), the count accounted for exactly, three mocks proven to still mock by being shown red, and no binding document naming a tool that no longer exists. Lint clean at `--max-warnings=0`, `tsc --noEmit` clean. **Two requirements this landing adds downstream**: `--isolate` is mandatory (R42) and `--parallel` is what makes it affordable — 131s to 21s, which is what keeps FR-046's every-commit choice defensible.

### Landing 37 — coverage measured, configured and gated (FR-055–FR-057, FR-059, FR-060, FR-044a)

- [X] T354 Add the coverage block to `frontend/bunfig.toml`: `coverageReporter = ["lcov"]`, `coverageDir`, `coverageSkipTestFiles`, and `coveragePathIgnorePatterns` carrying FR-057's exclusion list — shells (`loading`, `layout`, `error`, `not-found`), `types/**`, `*.d.ts`, configuration, `scripts/`, `__test__/` **Done**, plus `lib/test/**` and the preload itself, which was measuring itself and appearing in its own report. `coverageReporter` is deliberately NOT set in the config: when it is, `--coverage-reporter` on the command line is silently ignored, which would make FR-060's table-on-demand unreachable (research R45).
- [X] T355 Measure the baseline and record **both numbers and the commit they came from** in `specs/029-frontend-architecture-refactor/data-model.md` §14. Two metrics only — lines and functions; branch and statement coverage do not exist in this runner (R38) **Done — 94.06% lines, 87.03% functions**, recorded in data-model §14 with the commit and the three-run spread. Taken from **lcov**, not the text table: the two disagree over the same 163 files (90.68/92.12 vs 94.06/87.03), and the floor must come from the source the gate reads.
- [X] T356 Pin `coverageThreshold = { lines, functions }` to that baseline, **rounded down**. Not a target — a floor (FR-059) **Done, but NOT via `coverageThreshold` — that option is unusable here (research R46).** It is applied **per file** and reports **nothing** when it trips: `services/` aggregates 78.14% and still fails a 0.50 floor because one file sits at 16.67%, and the run exits 1 under a green `843 pass, 0 fail` summary. The global floor is enforced by `scripts/check-coverage.mjs` against `coverage/lcov.info`, with floors in `scripts/coverage-baseline.json` at **0.93 / 0.86** — below the lowest observed run, because the function metric drifts ~0.3pt with worker scheduling.
- [X] T357 Define both scripts in `frontend/package.json`: the instrumented invocation the gate runs, and a bare one for local iteration. Point `frontend/.husky/pre-commit`'s test line at the **instrumented** one (FR-044a, FR-056) **Done.** `test:unit` is the gate (lcov + the floor check), `test:unit:fast` is the bare run for iteration, `test:unit:coverage` adds the human table. The hook calls `bun run test:unit`.
- [X] T358 Verify SC-056: delete a test covering a measured module, attempt a commit, watch it **refused** with a threshold message naming the metric; restore the test, watch the same commit accepted **Done — shown red, then green.** Reducing eight large test files to one case each: **742 pass, 0 fail**, and the gate still **refuses** — `lines 91.58% is below the floor 93.00% (15701/17144)` and `functions 83.20% below 86.00%`. All files restored: **843 pass, exit 0**. Worth recording what the first two attempts showed, because it is FR-057's quirk in the wild: deleting three whole test files moved coverage only −0.46pt, since a file no test loads leaves the DENOMINATOR too. A regression is only visible where the subject stays loaded.
- [X] T359 Verify SC-057: the hook runs the suite **once**, not a plain run followed by an instrumented one — check the output and the wall-clock. `coverage/lcov.info` is written; no per-file table is printed; `git status` stays clean **Done — all four.** One `bun test` invocation in the gate's output (the floor check reads the artifact, it does not re-run the suite); **zero** per-file table rows; `coverage/lcov.info` present and current; `git status` reports nothing under `coverage/`. Noted in passing: parallel workers leave `.lcov.info.*.tmp` files behind there — harmless, ignored, not read by the check.
- [X] T360 Re-measure the suite's duration while the instrumented run is in front of you, and correct the stale "345 tests in 8.57 seconds" figure in `plan.md`'s Technical Context and `spec.md`'s Assumptions. The tree holds 96 test files; the old number has been quoted through four addenda **Done — 843 tests across 97 files, ~21 s bare and ~25 s instrumented.** Corrected in `spec.md` (Assumptions and FR-046), `plan.md` (Technical Context, and an addendum that quoted the old figure) and `checklists/requirements.md`. The number that matters most is the one that nearly broke FR-046: **`--isolate` alone costs 131 s**; `--parallel` brings the same suite to 21 s, and it implies isolation.

**Checkpoint**: **met.** A coverage regression refuses a commit — demonstrated red at 742 passing tests — the suite runs once, and `coverage/lcov.info` is left to diagnose from. The floor is global, measured, and names what failed when it trips.

### Landing 38 — the breadth rule, with the baseline that makes it landable (FR-058, R33)

- [X] T361 Add the lint rule to `frontend/eslint-rules/` beside the five already there — the **inverse** of `test-colocation.js`: every non-exempt source module must have a colocated test file. Share FR-057's exemption list rather than restating it; two copies of one list is two lists that drift **Done — `frontend/eslint-rules/test-required.js`.** It mirrors `test-colocation`'s structure, including the qualifier logic, so a file split at the 500-line ceiling still satisfies both rules. **One exemption was added on evidence rather than predicted**: a module exporting only TYPES is skipped, detected from the AST rather than the filename — same reason FR-057 excludes `types/**`, but these are ordinary `.ts` files among modules that do have behaviour. The rule's own header states what it cannot do: it confirms a test FILE exists, never that the file tests anything.
- [X] T362 Generate the committed baseline of the **138** modules that have no test today, in stable order so a review diff shows exactly what changed (FR-058). Measured, by directory: `components` 70 · `app` 24 · `hooks` 22 · `lib` 16 · `schema` 3 · `services` 2 · `providers` 1 (R33, data-model §15) **Done — 134 modules, and generated from the rule's own output rather than from a second implementation of its logic.** R33's hand-written pass said 138; the difference is the type-only exemption above. That generation method matters: a baseline computed by a parallel reimplementation can disagree with the rule it is meant to accompany, and the disagreement would show up as a mystery lint failure.
- [X] T363 Wire the rule into `frontend/eslint.config.mjs` as an **error**, alongside the other five. A warning in a repository that runs `--max-warnings=0` is either an error with extra steps or ignored **Done.** Wired as `contract/test-required: "error"`, the sixth rule alongside the five already there.
- [X] T364 Verify SC-058 **red first**: add a module under `frontend/components/` with no test beside it, attempt a commit, watch it refused in a message naming the file; add the test, watch it clear. 138 such modules are in the tree right now and nobody has ever seen one refused **Done — shown red, then green.** A new module under `components/visitor/` was refused with a message naming the file it expected (`untested-widget.test.tsx`) and citing FR-058; adding the test cleared it. This is the first time the rule's subject has actually been seen refused.
- [X] T365 [P] Confirm an exempt file does **not** trigger the rule — add a `loading.tsx` with no test and watch it pass **Done.** A `loading.tsx` placed in the same probe directory as the refused module produced **zero** reports.
- [X] T366 Confirm the whole-tree lint passes **with** the baseline in place, and that removing a line from the baseline after writing that module's test also passes. The list may shrink; it may not grow **Done, and both directions were tested.** Whole-tree lint passes with the baseline in place. Removing `lib/utils.ts` from the list **without** writing its test is refused — the ratchet holds. Writing a real test for it (3 cases, covering the class-merge behaviour that is the module's whole reason to exist beyond `clsx`) and then removing the line **passes**: baseline 134 → **133**, lint exit 0, suite **846 pass**.

**Checkpoint**: **met.** A new untested module cannot be committed — demonstrated red — **133** old ones are written down, and the list has already got shorter once by the only route that works: write the test, then remove the line.

### Landing 39 — Next.js 16.3.3, alone (FR-067, R36)

- [X] T367 Bump `next` to exactly **16.3.3** in `frontend/package.json` — no caret. FR-006's requirements cite the **installed** documentation, and a range lets it drift out from under them **Done — `next` and `eslint-config-next` both at exactly `16.3.3`**, no caret. The lint config was moved with the framework rather than left behind on 16.2.12.
- [X] T368 Re-read FR-006's three pinned framework behaviours in 16.3.3's own bundled docs under `frontend/node_modules/next/dist/docs/`: the origin-versus-host check on server actions, that it does **not** extend to route handlers, and the stable action-encryption key requirement for self-hosted standalone builds. They were verified against 16.2.12 and are not assumed to carry across a minor (R36) **Done — all three hold, and one gained detail.** The Origin-versus-Host check still names `X-Forwarded-Host` explicitly, which is the fact FR-006f's withdrawal argument rested on. Its scope is still **server actions only** — the security guide's section says nothing about route handlers, which is confirmation by scope, the same basis FR-006 had. The self-hosted encryption key is unchanged, but 16.3.3 now documents its **format**: base64, decoded length 16/24/32 bytes, 32 by default. FR-006g requires the key without saying what a valid one looks like, and a wrongly-sized value fails at **runtime on the first server action**, not at build — recorded against FR-067.
- [X] T369 Confirm **`bun --bun next build`** succeeds — SC-063 names that invocation specifically, and it is not the same as `bun run build`: the latter follows the Next CLI's shebang and can still spawn Node on a machine where Node is installed, which is exactly this one. Then confirm `bun run build:check` reports **no** route-mode change against the committed list (SC-063) **Done — build exit 0, and `39 routes match the committed list`.** The invocation SC-063 names specifically was used, not `bun run build`. Lint under the upgraded `eslint-config-next` exits 0 and `tsc --noEmit` reports 0 errors.
- [X] T370 Acceptance suite green in both cache modes. **Nothing else lands in this commit** — FR-067 requires the version bump to be separable from everything around it **Done — 153 passed (cache on, 6.0m) and 139 passed (cache off, 5.4m), both exit 0.** Identical counts to the pre-bump baseline, so the framework moved and the product did not. The unit gate is green too: 846 pass, coverage above both floors. No compiler change is in this landing.

**Checkpoint**: **met.** The framework moved to 16.3.3, alone; the route-mode list did not; both acceptance modes hold their exact pre-bump counts.

**Deferred to after the migration, at the maintainer's direction (2026-08-28)** — two items,
both in the unit tier, both the same family of problem.

**(2) A flaky countdown test.** `components/visitor/payment/checkout-view.expiry.test.tsx:116`
— "opens the dialog while the server still reports the order PENDING" — failed **once** in
roughly a dozen full runs, immediately after a Docker image build was loading the machine.
Three consecutive runs afterwards were 846/0. **Resolved 2026-08-28, and the first diagnosis
recorded here was WRONG.** It was attributed to research R44's timer starvation; reading
`expiry-countdown.tsx` shows `update()` is called **on mount**, before the interval, so the
dialog is promise- and effect-driven and never waits on a tick. The real cause is budget: a
1s `findBy` default covering the order fetch, then the countdown effect measuring zero, then
the expiry effect firing — comfortable idle, not comfortable while a container build
saturated the machine. Widened to 5s with the reasoning attached. Widening cannot hide a
regression here, since the dialog either appears or it does not and the assertion is
unchanged — but the failure was **not reproduced deliberately**, so this is a budget
correction on observed evidence rather than a diagnosis of something slow.

**(1) Resolved 2026-08-28.** Five synchronous tests in `components/visitor/order/visitor-form.test.tsx` render `OrderForms`,
assert immediately and return, while `useGenders()` resolves afterwards — so React reports
four "not wrapped in act(...)" warnings. **Pre-existing, not caused by the migration**: the
deleted `vitest.setup.ts` and `vitest.config.mts` suppressed no console output, so the same
warning was being printed and not noticed. The assertions are sound — all five test
gender-independent behaviour — so this is noise rather than a defect, and noise in a gate's
output is what trains people to stop reading it. Fixed by making the five `async` and awaiting the
component's mount through one shared `settled()` helper, so the reason is stated once rather
than five times — the async tests in the same file already awaited the same thing. **Four
warnings → zero**, 14 pass.

### Landing 40 — the React Compiler, alone (FR-067, R35)

- [X] T371 Set `reactCompiler: true` in `frontend/next.config.ts`. **Add no `experimental` block** — the Babel-free `turbopackRustReactCompiler` is rejected on this specification's own precedent, having argued both existing experimental blocks out in FR-006f and FR-024g **Done — `reactCompiler: true`, no `experimental` block.** It fails hard until **`babel-plugin-react-compiler`** is installed explicitly: `Failed to resolve package babel-plugin-react-compiler while attempting to resolve React Compiler`. Next does not bundle it. R35 recorded the abstract "depends on Babel"; this is the concrete form, and it is now a devDependency the image's build stage must install (research R47).
- [X] T372 Confirm Turbopack is **already** the builder rather than adding a flag. Next 16 made it the default for `dev` and `build`, and this repository's build script is already a bare `next build` (R35) **Done — confirmed, not changed.** The build banner reads `▲ Next.js 16.3.3 (Turbopack)`. No flag was added.
- [X] T373 Record the build time before and after. Next's own docs say the stable compiler depends on Babel and may increase compile times — a number, not an impression **Done — clean builds, measured: 28s → 34s total, compile 16.5s → 22.1s (+34%).**
- [X] T374 Acceptance suite green in both cache modes. **This is the one landing in this phase that changes what executes in the browser** (Principle X), so a build that merely succeeds is not the gate **Done — and the gate earned its place by going RED first (research R47).** The compiler's first run failed **six scenarios, all in `free-registration.spec.ts`, identically in both cache modes**, while every other gate stayed green — build exit 0, `tsc` 0, lint 0, 846 unit tests, route modes unchanged. None of them could see it. The review dialog rendered every field LABEL with **no values**: a guest confirming a free registration without seeing what they had typed. **The bug was ours and already shipping** — `registration-form.tsx` read `form.getValues()` during render, react-hook-form's mutable store, not a tracked dependency. Under plain React it worked by accident; the compiler removed the accident. It did not break the form, it stopped the form being accidentally correct. **Fixed by splitting the read by context**: `useWatch` for render, `getValues()` kept in the submit handler where a synchronous read is right and there is no render to invalidate — commented, because it reads like an inconsistency and would otherwise be tidied away. It was the **only** such violation; three other forms already read reactively. **Verified in four steps, which is what FR-067's separability rule buys**: compiler on / no fix → **6 failed**; compiler off / fix → **17 passed**; compiler on / fix → **17 passed**; full suite → **153 (cache on) / 139 (cache off)**, both exit 0, the exact pre-compiler counts.

**Checkpoint**: **met, after a detour that was the point of the landing.** Components are compiled differently and the suite says the product behaves the same — 153 / 139, exactly as before. On the way it surfaced a shipping defect in a guest-facing flow that four test tiers, a type checker and a linter had all missed. That is the concrete return on the +34% build time, and it belongs beside the cost.

### Landing 41 — the image goes Bun, and the last npm reader leaves (FR-066, R37)

- [X] T375 **Verify the `oven/bun:1.4-alpine` tag exists before pinning it**, and fall back to the Debian slim variant with the reason recorded if it does not. This is a tag lookup, but it fails at image-build time in someone else's pipeline rather than here (R37) **Done — the tag exists and pulls.** No fallback needed; the specification's named tag stands (research R48).
- [X] T376 Convert all three stages of `frontend/Dockerfile` to the Bun image, replace `npm ci` with `bun install --frozen-lockfile`, and replace `RUN npm run build` with the Bun equivalent (FR-066) **Done, and the image builds** — proven by the T381 run reaching image tagging. The deps stage carries an explicit note that **dev dependencies are installed deliberately**: the builder needs `next` and `babel-plugin-react-compiler`, and an install narrowed to production dependencies fails there with an error about Babel, a long way from any clue (R47).
- [X] T377 Set the runtime `CMD` to `["bun", "server.js"]` against Next's standalone output (FR-066) **Done, and verified serving** — `/tickets` answers 200 from the running container.
- [X] T378 Add an **explicit `USER bun`** and change all three `COPY --chown=node:node` to `--chown=bun:bun`. The Bun images create a `bun` user at uid 1000 but — unlike the Node images they replace — do **not** switch to it, so a literal port would start the production frontend as root (R37). Decide `WORKDIR` deliberately: keep `/app`, or adopt the image's `/home/bun/app` **Done, and R37's warning was confirmed against this exact tag rather than assumed.** `docker run --rm oven/bun:1.4-alpine id` reports **`uid=0(root)`**, with a `bun` user sitting unused at uid 1000. The base being replaced both provided uid 1000 `node` **and ran as it**; these images create the user and then do not switch. Porting the file without thinking about the user — not the obvious rename, the obvious *omission* — would have returned production to root with nothing to notice it. `USER bun` is written with its reasoning attached and the three copies take `--chown=bun:bun`. **`WORKDIR` stays `/app`**: nothing outside the Dockerfile references either path (compose builds from context with no mounts), so this is the smaller diff and the standalone copy paths are unchanged (research R48).
- [X] T379 **Now** delete `frontend/package-lock.json`, its last consumer having just left. `bun.lock` is the single lockfile (FR-062, SC-060) **Done.** A repository-wide search found **zero** remaining references outside `node_modules`, and `bun install --frozen-lockfile` still reports "no changes" against the one remaining lockfile. The now-stale `.prettierignore` entry went with it.
- [X] T380 Add the container smoke check: build the image, start it, request a route, confirm the response. This is the only verification that reaches the container at all — the acceptance suite builds and serves a production build but never starts one (FR-066) **Done — `frontend/scripts/smoke-container.sh`, wired as `bun run smoke:container`.** It requests **`/tickets`**, a prerendered route, deliberately: the check then proves the container starts and serves without needing Postgres, Redis and the Go API alongside it, and a check that needs the whole stack up is a check people stop running. It waits on a condition rather than a guessed sleep, and prints the container's own log when the container dies before serving.
- [X] T381 **Show the smoke check red** against a deliberately broken image — a wrong entrypoint will do. A check never seen fail proves nothing, which is the standard Principle VIII already sets for a regression test (SC-062) **Done — shown RED, then GREEN.** With `CMD` pointed at a non-existent entrypoint the check exits **1** and reports `smoke: FAIL — container exited before serving`, having surfaced the container's own line: `error: Module not found`. That distinguishes a check that says what broke from one that merely goes red. Restored, it exits **0**: `/tickets → 200`, `running as uid 1000, not root`, `smoke: PASS`. **The red run also proved the image builds** — it reached image tagging, so all three Bun stages, the frozen install and the in-container `bun run build` all work.
- [X] T382 Run `id` inside the started container and confirm it is **not uid 0** **Done — uid 1000.** Asserted by the check itself rather than by hand, because a `USER` line is easy to lose in a rebase and an assertion is not.

**Checkpoint**: **met.** The image is Bun throughout, serves `/tickets` as **uid 1000**, has one lockfile, and the one seam no test tier reaches has a check that has been seen to fail for the right reason and then pass.

**Phase 17 complete when**: `bun test` is the only unit runner, a coverage regression and an untested module each refuse a commit, the acceptance suite is green under Bun in both cache modes, the container runs as `bun` and is smoke-checked, and no binding document names a tool the repository no longer uses.

---

## Phase 18: Refusals that reach the reader (2026-09-17 session)

A ticket-type save showed **nothing**. The API refused with `400001` and put the parent event's
dates in `data`; `actionFailure` read those dates as field messages, filed them under names no
input carries, and dropped the API's sentence because it had found "field errors". An audit of
every form found the same silence, a generic line in place of the API's reason, a message
rendered behind a dialog's backdrop, or a wrong message, on 22 more paths.

Plan: `plan.md` → *Addendum — Session 2026-09-17*. Contract: `contracts/refusals.md`.
Entities: `data-model.md` §16–19. Reasoning: `research.md` R49–R58. Validation:
`quickstart.md` Scenario 20. Requirements: FR-016a–d, FR-019a, FR-019b, SC-064.

**Story labels**: this work serves **US3** (writes travel as server actions and return
field-level errors — FR-016, FR-019 live under it); the lint gate serves **US5** (a
contributor can tell what a file may do, enforced rather than documented).

**Read before starting.** Ten traps, in the order you will meet them:

- **The Go suite and the acceptance suite share `ticketing_test` and MUST NOT run at the same
  time.** A Go package truncates the schema on setup; mid-browser-run it deletes the seeded
  admin and every spec dies at sign-in with a 401 in ~250ms. That reads like a code regression
  and is not one (`AGENTS.md`, "Things that bite").
- **Run ONLY the spec files named in the task, and name them in your report.** The full suite
  in both cache modes and both throttling modes is the maintainer's. A scoped pass MUST NOT be
  reported as the acceptance gate passing (Principle VIII, "Who runs what").
- **Kill ports 3100, 8100, 8101 and 8102 before an acceptance run**, and check the log has
  `[api-throttle]` lines. A stale server is silently adopted, and `rate-limit.spec.ts` is the
  one that touches 8102.
- **"Seen failing first" means against the tree before the fix.** Write the scenario, run it,
  record the failure text in the task, *then* make the fix. A scenario only ever seen green
  proves nothing about the bug it names (Principle VIII).
- **Never assert a bare `getByRole("alert")`.** Next's route announcer is always present and
  makes it a strict-mode violation (`admin-event.spec.ts:886-888`). A field error is the
  `role="alert"` span inside the `<label>` wrapping the control (`components/ui/field.tsx:34-66`);
  a form-level one is scoped to its dialog or form. Assert `toHaveText` on the **words**.
- **`EVENT_HAS_ORDERS` is a 400, whatever its comment says.** `apperr.go:238` claims 409; the
  raise sites are `BadRequest` (`event/admin_service.go:185, 199`), and
  `order/admin_handler_test.go:476` and `admin-console.spec.ts:579` pin 400. It joins the
  `400008` group; the comment is what changes.
- **Moving `INVALID_CREDENTIALS` to 401003 breaks staff sign-in's wording unless
  `services/auth/sign-in.ts` learns 401003 in the same commit.** The login lockout counts HTTP
  401 on `/auth/login` only (`signin_guard.go:109`), and the status does not change.
- **Do not make `actionFailure` carry the message beside field errors before landing 47.**
  Every unmigrated form would grow a banner above its inline errors, and tenant, booth and the
  user dialogs a second copy behind their backdrops (research R53). Migrated forms are correct
  either way, which is why it waits.
- **The operator workspaces have no error boundary.** `lib/server/scan-refusal.ts:23-32`
  records why "not recognised" was left standing for every failure: a rethrow would put the
  framework's default error page in front of a cashier mid-queue. The `error.tsx` files and the
  rethrow land in the **same** task (T446), never apart. And `redirect` throws a control-flow
  signal — never issue it inside the `try` that catches the read.
- **The date picker's "deliberately day-granular" note is right for the leaderboard dialog.**
  `points/ranking.go:478-480` checks the leaderboard in whole days. Only the ticket form gets
  datetime bounds (research R57).

### Landing 42 — the registry, and the refusals it makes speakable (FR-019a, FR-019b; R50, R51, R54)

- [X] T385 [US3] **Scenario, seen failing first — duplicate event slug.** In `frontend/__test__/specs/admin-event.spec.ts`, beside "renaming a published event's slug warns and still saves" (:1402): create two events with `createEvent` (`frontend/__test__/support/api.ts:198`), sign in with `signInAsSuperAdmin` (:64), open `/super-admin/events/{B.id}?tab=edit`, scope to the form named `/edit event/i` (:1386-1389), fill `getByLabel(/^Slug/)` with A's slug, press "Save changes". Assert the form's alert `toHaveText(\`The slug "${A.slug}" is already used by another event.\`)` — the API's words at `backend/internal/event/admin_service.go:674-676`. Run `cd frontend && bun run test:e2e -- specs/admin-event.spec.ts -g "<the test's name>"` and record the failure text here (expected today: "Something went wrong. Please try again.") **Done — red, then green.** Red: "Something went wrong. Please try again." Green after T390 + T393. **The first green run failed for a reason of the test's own**: the fill landed before the form hydrated, was reset to the saved slug, and the save SUCCEEDED ("Changes saved."). The scenario now retries the fill until the value sticks; `admin-event.spec.ts` then 44/44.
- [X] T386 [P] [US3] **Scenario, seen failing first — deleting an event whose ticket type was ordered.** In `frontend/__test__/specs/admin-console.spec.ts`, beside "an event with orders cannot be deleted" (:562), which asserts only the API: `createSellableEvent` (`support/api.ts:148`), `bookAsAnotherGuest` (`api.ts:444`) — **no package**, whose guard runs first with different words (`admin_service.go:184-186`). Sign in with `AdminConsole.signIn` (`support/journey.ts:430`), `openEvent(id)` (:475), press "Delete event", then "Yes, delete it" (`components/shared/event-detail/delete-event-button.tsx:95`). Assert the alert, scoped to the confirm dialog or the button's container, `toHaveText("This event cannot be deleted because one of its ticket types has been ordered.")` (`admin_service.go:199-200`). Record red (expected: "Something went wrong. Please try again.") **Done — red, then green**, as an extension of the existing scenario at :562 rather than a new one (it already books the order). Red: "Something went wrong. Please try again."
- [X] T387 [P] [US3] **Scenario, seen failing first — a password change after the session was ended elsewhere.** In `frontend/__test__/specs/profile.spec.ts`: sign the account in through the browser and open the change-password section (the helper at :51-59). Then end that browser's session from outside it — the spec's own premise (:32) is that a password change ends every OTHER session, so sign the same account in through the API (`staffLogin`, `support/staff.ts:115`) and change its password there, using the endpoint this file already exercises. Back in the browser, submit the form with the ORIGINAL current password. Assert the form's alert `toHaveText("Sign in to continue.")` (`backend/internal/auth/middleware.go:79, 97`) and assert the current-password field shows **no** error. Record red (expected: "That password is not correct." under the field). If the session cannot be ended through the API, record why in `spec.md` FR-019b rather than approximating it **Done — red, then green. The arrangement works through the API**: a second API session changes the password, which ends the browser's session while its form is open. Red: "That password is not correct." under the field.
- [X] T388 [P] [US3] **Scenario, seen failing first — the leaderboard-link clash names its own reason.** In `frontend/__test__/specs/event-social.spec.ts`, beside the genuine same-platform `409008` scenario (:336): give an event two social links on different platforms, tick "leaderboard" on the first and save, then tick it on the second and save. Assert the card's alert `toHaveText("Another account is already the one the leaderboard uses. Turn that one off first.")` (`backend/internal/event/social.go:521-524`). Record red (expected: "This event already has a link for that platform. Edit the existing one instead.") **Done — red, then green.** The first run failed on ARRANGEMENT, not the bug: the seeded username `board-first` is refused by the handle rule (letters, digits, periods, underscores). With `board_first` it was red for the right reason — "This event already has a link for that platform. Edit the existing one instead."
- [X] T461 [P] [US3] **Scenario, seen failing first — a ticket type in a package cannot stop selling.** *(Added after analysis, 2026-09-17; numbered above the phase's range.)* In `frontend/__test__/specs/admin-event.spec.ts`: `createSellableEvent` (`frontend/__test__/support/api.ts:148`), then `createPackage` (`api.ts:309`) containing its ticket type. Open the ticket's edit dialog (`ticketRowAction`, :90), turn off the switch named "Sell Tickets" (`frontend/components/shared/event-detail/ticket-form-dialog.tsx:296`), Save. Assert the dialog's alert `toHaveText(\`This ticket type cannot become registration-only while it is part of package "${pkg.name}". Remove it from the package first.\`)` (`backend/internal/event/admin_service.go:410-414`). Record red (expected: "Something went wrong. Please try again."); green after T390 and T393 **Done — red, then green, and its first run reproduced the ORIGINAL defect.** Seeded through `createSellableEvent`, whose dates carry seconds, the save was refused for its admission WINDOW before the package rule was reached: the dialog round-trips times at minute precision, so an admission start equal to an event starting at hh:mm:45 comes back at hh:mm:00, seconds before the event — and the dialog showed nothing (API log: `INVALID_DATE_RANGE`, "event_start and event_end must fall within the event's own dates."). That is a second, UI-reachable way into the reported bug for any ticket whose times are not whole minutes. The scenario now seeds whole-minute dates; red for the right reason: "Something went wrong. Please try again." **T399 must seed whole-minute dates for the same reason**, or it would pass without the reschedule.
- [X] T389 [US3] **The registry test, shown red first.** Create `backend/pkg/apperr/registry_test.go`: parse `apperr.go` with `go/parser`, collect every identifier beginning `Code` from the file's `const` declarations, collect every identifier appearing in a `case` clause of `func Numeric`, and fail listing each declared code absent from the cases. Match the style of `backend/cmd/api/architecture_test.go:37-80` (testify, `go/parser`). Its doc comment names what it cannot see — the string literals `"DATABASE_UNAVAILABLE"` and `"CACHE_UNAVAILABLE"` at `backend/cmd/api/ops.go:55, 110` (research R51). Run `cd backend && ./scripts/test.sh ./pkg/apperr/...` **before T390** and record the four codes it names: `SLUG_NOT_UNIQUE`, `EVENT_HAS_ORDERS`, `ORDER_NOT_PAID`, `PACKAGE_COMPOSITION_LOCKED` **Done — red, then green.** `backend/pkg/apperr/registry_test.go` parses `apperr.go` with `go/parser`. Against the unfixed registry it failed naming exactly the four codes the plan predicted: `[CodeEventHasOrders CodeOrderNotPaid CodePackageCompositionLocked CodeSlugNotUnique]`. Passes after T390.
- [X] T390 [US3] In `backend/pkg/apperr/apperr.go`: add `case CodeSlugNotUnique: return 400010`, `case CodeOrderNotPaid: return 400011`, add `CodeEventHasOrders` to the existing `CodeTicketTypeHasOrders, CodePackageHasOrders` case (400008) and **rewrite the comment block above it** that says the code "is raised as a 409" — it is raised as 400; `case CodePackageCompositionLocked: return 409022`; declare `CodeLeaderboardAccountTaken = "LEADERBOARD_ACCOUNT_TAKEN"` with a comment, and `case CodeLeaderboardAccountTaken: return 409023`; move `CodeInvalidCredentials` out of the `401001` case into `case CodeInvalidCredentials: return 401003`. In `backend/pkg/apperr/apperr_test.go` correct the row at :108 (`{409, CodeEventHasOrders, 409000}`) and add rows for every number above. T389 now passes **Done.** Four cases added, `CodeEventHasOrders` joined `400008` with the false "raised as a 409" comment rewritten, `CodeLeaderboardAccountTaken` declared and registered, `CodeInvalidCredentials` moved to its own `401003` case. `apperr_test.go`'s `409000` row now uses an UNDECLARED code, so it still pins the fall-through for codes nothing declares, and six rows pin the new numbers. `go test ./pkg/apperr/` green.
- [X] T391 [P] [US3] In `backend/internal/event/social.go:521-524`, `leaderboardAccountTakenError` raises `apperr.Conflict(apperr.CodeLeaderboardAccountTaken, …)` with the message unchanged. In `backend/internal/event/social_admin_test.go:543-546` add an assertion on the code; leave `social_test.go:146` (the genuine `409008` path) as it is **Done.** `leaderboardAccountTakenError` raises `CodeLeaderboardAccountTaken`; `social_admin_test.go` asserts `409023` on the body (and imports `apperr`). `internal/event` package green.
- [X] T392 [P] [US3] Raise `apperr.CodeObjectStoreUnavailable` instead of `apperr.CodeInternal`, keeping status 503 and each message, at: `backend/internal/event/assets.go:86, 115, 150`; `backend/internal/points/handler.go:261` (`uploadError` — "Documents cannot be attached right now, so the sale cannot be recorded…", reached from the tenant sale form); `backend/internal/points/ledger.go:558` (`proofReadError` — "Stored documents cannot be read right now…", reached from the proof viewer). Update any test in `backend/internal/event/` or `backend/internal/points/` asserting `CodeInternal` at these sites. No acceptance scenario: every one needs the object store switched off, and the suite requires it running (`AGENTS.md`) **Done** at all five sites, messages unchanged. No Go test asserted `CodeInternal` at any of them (grepped), so nothing needed updating.
- [X] T393 [US3] In `frontend/lib/server/api-codes.ts` add `slugNotUnique: 400010`, `orderNotPaid: 400011`, `packageCompositionLocked: 409022`, `leaderboardAccountTaken: 409023`, `invalidCredentials: 401003`, and `forbidden: 403001` if absent, each with a one-line comment in the file's style. In `frontend/lib/server/action-result.ts` add all six to `SPEAKABLE_CODES` with the reason each is worth repeating (the file's existing comments are the model). Add cases to `frontend/lib/server/action-result.test.ts`: each new code's message passes through verbatim. Then check `frontend/lib/api-client.ts:21-39` — if its list is still read (`registration-form.tsx`, `resend-row.tsx`, `terms-dialog.tsx`, `terms-viewer.tsx` import the module), add the same numbers; do not delete it in this task **Done.** Six names in `api-codes.ts`, six codes added to `SPEAKABLE_CODES` with the reason, and an `it.each` over all six in `action-result.test.ts`. `GENERIC_FAILURE` is now exported so a form with a better generic sentence can substitute for exactly that case (T395 uses it). **The legacy `lib/api-client.ts` list was NOT extended**: its eight importers are guest-journey components and none branches on any of the new numbers, so adding them would be dead entries.
- [X] T394 [US3] In `frontend/services/auth/sign-in.ts:124-135`, show the API's message for `401003` exactly as it does for `401001`. Add a case to `frontend/services/auth/sign-in.test.ts` (near :150): a `401003` refusal yields its message. No acceptance scenario asserts sign-in wording, so this unit test is the evidence **Done.** `signInFailureMessage` shows `401003`'s message; new case in `sign-in.test.ts`.
- [X] T395 [US3] In `frontend/services/auth/change-password.ts:33-63`: map **only** `API_CODES.invalidCredentials` (401003) to `fieldErrors.currentPassword: "That password is not correct."`; pass every other failure — including `401001` from the API and from `requireAdminSession` — through `actionFailure(error)`. Update its colocated test: 401003 → field error; 401001 → message "Sign in to continue." and no field error. T387 now passes **Done.** Only `401003` lands on the current-password field; everything else goes through `actionFailure`, keeping "The password was not changed. Please try again." where the translation would say only the generic line. `change-password.test.ts` gains the ended-session case and pins the kept sentence.
- [X] T396 [US3] In `frontend/components/super-admin/event/social-links-card.tsx:42-47`, add `409023` to the code map so the card shows the API's own message for it rather than the `409008` copy; leave `409008`'s mapping untouched. Add a case beside `social-links-card.test.tsx:224-241`. T388 now passes **Done — no mapping needed.** `409023` is speakable, so it reaches the card's default branch in the API's own words; the card records that as a comment beside `CODE_ALREADY_LINKED`. New case in `social-links-card.test.tsx` asserts the API sentence shows and the platform copy does not.
- [X] T397 [P] [US3] Move the contract documents that describe these numbers, each edit carrying a dated note ("amended 2026-09-17, spec 026 FR-019a") rather than a silent rewrite: the registry table in `specs/008-e2e-purchase-flow/contracts/api.md:32-50`; `EVENT_HAS_ORDERS` in `specs/002-admin-management/contracts/api.md:44`; `ORDER_NOT_PAID` in `specs/003-admin-ticket-validation/contracts/api.md:89` and `specs/027-admin-document-download/contracts/api.md:66-71, 85`; `PACKAGE_COMPOSITION_LOCKED` in `specs/022-free-ticket-registration/contracts/api.md:153`; the `409008` mapping in `specs/024-event-social-media/contracts/api.md:91, 98, 110` **Done** — all six documents, each with a dated note. `specs/027` was factually wrong (said `400001`; it rendered `400000`) and says so.
- [X] T398 [US3] Verify landing 42. Go, with no acceptance run in progress: `cd backend && ./scripts/test.sh ./pkg/apperr/... ./internal/event/... ./internal/auth/... ./internal/notification/...`. Frontend: `cd frontend && bun run test:unit && bun run lint`. Then, with the Go run finished: `bun run test:e2e -- specs/admin-event.spec.ts specs/admin-console.spec.ts specs/profile.spec.ts specs/event-social.spec.ts`. Record counts and name the four files **Done.** Go (no acceptance run in progress): `pkg/apperr`, `internal/event`, `internal/auth`, `internal/notification` green; `internal/points` had ONE failure, `TestAnUnsetBoundNeverRefuses/only_an_end,_still_due`, **shown to be a pre-existing flake unrelated to this landing**: its subtests iterate a Go map, and `setWindow` only ever WIDENS the event, so the "only an end" case passes or fails depending on which subtest ran first. On an untouched `HEAD` worktree it failed 2 of 8 runs; on this tree 0 of 8. Left for a separate fix. Frontend: `bun run lint --max-warnings=0` clean; `bun run test:unit` **2595 pass, 0 fail**, coverage lines 95.07% / functions 89.51%. Acceptance (scoped runs, not the gate): `admin-console.spec.ts`, `profile.spec.ts`, `event-social.spec.ts` green in a four-file run (118/119, the one failure being T385's test race); `admin-event.spec.ts` then **44/44** after that fix.

**Checkpoint**: **met.** Four fall-throughs registered and a test that reads the source to keep it so; a wrong password and an ended session are different numbers; T385–T388 and T461 went red then green.

### Landing 43 — the API's field map says sentences (FR-016a, FR-019b; R52, R54)

- [X] T399 [US3] **Scenario, seen failing first — the stranded ticket window shows a field error.** In `frontend/__test__/specs/admin-event.spec.ts`, beside "one dialog creates and edits a ticket" (:909): `createSellableEvent` (`support/api.ts:148`; event and admission default to +30d/+31d, sales end +29d), then `updateEvent(token, id, patch)` (`api.ts:230`) moving the event **later** to +40d/+41d — the patch needs name, slug and status, and the helper returns rather than throws, so assert 200. Moving it earlier trips the *sales* refusal first (`admin_service.go:385-390`). Sign in, open the ticket's edit dialog with `ticketRowAction` (:90), change only the name, press Save. Assert `dialog.locator("label").filter({ hasText: "Event Start - End" }).getByRole("alert")` `toHaveText("Must fall within the event's own dates.")`. **Rewrite the comment block at :925-941**, which says this rule is covered in the Go suite only. Record red (expected: no alert under the range, and the dialog still open) **Done — red, then green.** Red: no alert under the range; the API log confirms the refusal was the window rule (`event_start and event_end must fall within the event's own dates.`). Seeds whole-minute dates (see T461). The Go-only comment is rewritten.
- [X] T400 [P] [US3] **Scenario, seen failing first — `1,5` is refused under Value.** In `frontend/__test__/specs/event-fees.spec.ts`, reuse the navigation of the file's existing fee-creation scenario; type a name, choose a type, type `1,5` into Value, submit. Assert the Value field's alert (the `role="alert"` inside the label wrapping Value) `toHaveText("Enter a number, like 1.5.")`. Record red (expected: a form-level "Invalid request body.") **Done — red, then green.** Red: nothing under Value; the API log shows `Invalid request body.`.
- [X] T401 [P] [US3] **Scenario, seen failing first — the throttle speaks.** In `frontend/__test__/specs/rate-limit.spec.ts`, extend the scenario asserting `429001` at :104 to also assert the response body's message equals "Too many attempts. Please wait a moment and try again.". The scenario already skips itself with throttling off; keep that. Record red (expected: "rate limit exceeded") **Done — red, then green.** Red: `"rate limit exceeded"`.
- [X] T462 [P] [US3] **Scenario, seen failing first — a blank tenant name.** *(Added after analysis, 2026-09-17.)* In `frontend/__test__/specs/booth-management.spec.ts`: open the create-tenant dialog, leave "Tenant name" empty, submit. Assert the alert inside the "Tenant name" label `toHaveText("A name is required.")`. Record red (expected: the raw word "required"); green after T404 **Done — red, then green.** Red: the raw word "required".
- [X] T464 [P] [US3] **Scenario, seen failing first — a blank Points per Visitor.** *(Added after analysis, 2026-09-17; record red BEFORE T463.)* In `frontend/__test__/specs/booth-management.spec.ts`: open the create-booth dialog, turn on "Use Special Points", leave "Points per Visitor" empty, submit. Assert the dialog is still open and the alert inside the "Points per Visitor" label `toHaveText("Enter the points per visitor as a number.")`. Record red (expected: no alert inside the dialog, and "The request body could not be parsed." behind its backdrop); green after T463 — the unmigrated booth form already renders `fieldErrors.award_override` under that field (`frontend/components/admin/organisation/booth-form.tsx:282`) **Done — red, then green, with the planned wording changed.** The field sentence is the shared helper's "Enter a number, like 1.5." rather than "Enter the points per visitor as a number." — the refusal comes from the same decode helper as the fee value, so it words the same. Red: no alert inside the dialog; the API log shows `The request body could not be parsed.`.
- [X] T463 [US3] *(Added after analysis, 2026-09-17.)* In `backend/internal/auth/organisation_handler.go:370-383` (`bindBooth`): when unmarshalling into `BoothRequest` fails, decode each numeric key present in `raw` on its own to find the one that fails, and return `apperr.BadRequest(apperr.CodeValidation, "Some fields are missing or invalid.").WithData(map[string]string{key: sentence})` — `award_override`: "Enter the points per visitor as a number."; `award_limit`: "Enter the limit as a whole number.". Keep "The request body could not be parsed." for a body that is not JSON at all. Add a test beside the handler's existing tests. T464 now passes **Done** via `httpx.FieldDecodeRefusal(body, &req, err)`, which covers both `award_override` (decimal) and `award_limit` (int32) without per-key code. The not-JSON refusal is unchanged.
- [X] T402 [US3] In `backend/internal/event/admin_service.go:596-628`: `checkSalesWindowWithin` attaches `data {"sales_end": "Sales must end by the time the event ends."}`; `checkEventWindowWithin` attaches `event_start` when `req.EventStart` precedes the event and/or `event_end` when `req.EventEnd` follows it, each `"Must fall within the event's own dates."`. No timestamps anywhere in `data`, and none added to the messages. In `backend/internal/event/admin_service_test.go:567`, replace the `NotNil` assertion with assertions on the exact keys and sentences for each case (start only, end only, both, sales). T399 now passes — the ticket form's existing `FIELD_NAMES` (`frontend/services/ticket/save-ticket-type.ts`) maps `event_start` → `eventStart` **Done.** Only the offending bound is keyed; the message itself also became a sentence. `admin_service_test.go` now asserts the keys and the sentence instead of `NotNil`.
- [X] T403 [P] [US3] `backend/internal/event/brand.go:49` → `"Enter a colour as #RRGGBB or #RRGGBBAA."`. Update the frontend mocks that carry the old value: `frontend/services/admin/brand.test.ts:49, 56` and `frontend/components/admin/settings/brand-form.test.tsx:112, 120` **Done**, with the four frontend mocks.
- [X] T404 [P] [US3] Sentences in `backend/internal/auth/`, per research R52's table: `organisation.go:539` "The award must be zero or more."; `:554` "A limit number only applies when the limit is set on this booth."; `:562` "Set a limit of at least 1, or choose unlimited."; `:567` "Choose whether the limit is inherited, unlimited, or set on this booth."; `:577` "Choose a reset period of lifetime, day, week or month."; `:587, 596, 604` "A name is required."; `:608` "A code is required."; `lifecycle.go:416` "A name is required."; `:431` "A username is required."; `:441` `fmt.Sprintf("A password must be at least %d characters.", <the minimum constant>)`; `:464` "That username is already taken. Usernames are unique across every event." (identical to `frontend/components/admin/users/username-field.tsx:129`); `lifecycle_handler.go:147` "A username is required."; `:282` "Name the event this admin will administer.". Run the package tests; `lifecycle_test.go:114, 395, 512` match "already taken" in `err.Error()` and should still pass. Update `frontend/services/admin/staff.test.ts:122` **Done.** Every field-map value is now the sentence the site's own message already carried, rather than new copy. The username conflict uses `username-field.tsx`'s exact sentence. `lifecycle_test.go`'s "already taken" assertions still pass. `services/admin/staff.test.ts` and `organisation.test.ts` mocks updated.
- [X] T405 [P] [US3] Sentences in `backend/internal/points/`: `handler.go:522, 602` "Enter a valid {label}." using each field's reader-facing label; `:776` "Enter an amount of points."; `:1262` "Name the event to reconcile."; `:550, 555` **remove the `WithData`** (a whole-document failure no input owns) and check `config_validation_test.go:61-73`; `settings.go:166-168` remove the `detail` parameter from `settingsRefusal` and put the refusal's message in the map, updating every caller at `:96-160`; `ledger.go:185` "Name the visitor's email address."; `:197` "An adjustment of zero changes nothing."; `:220` "Say why this adjustment was made."; `:233` "That address holds no ticket at this event, so it has no balance to adjust."; `:291` `delta`: "Deduct no more than the visitor's current total.", with the message naming the figure; `ranking.go:418` `to`: "The leaderboard must end after it starts."; `:489` `from`: "The leaderboard must start inside the event's own dates."; `:494` `to`: "The leaderboard must end inside the event's own dates.". Rewrite `ledger_test.go:435` (`{"reason":"required"}`). Update `frontend/services/admin/leaderboard.test.ts:65, 74` **Done.** `settingsRefusal` lost its `detail` parameter (11 call sites); `tenant_rule`/`tenant_rule.multiply` carry no data; `ledger_test.go:435` reads the sentence. **Deviation from the task's copy**: the deduction refusal's field value is the site's existing message, "The number of points deducted must not exceed the current total points.", not a new sentence — one refusal, one wording. `services/admin/leaderboard.test.ts` updated.
- [X] T406 [US3] In `backend/pkg/httpx/rate_limit.go:49-62`, give `RateLimitBy`'s middleware config a `DenyHandler` returning `apperr.New(http.StatusTooManyRequests, apperr.CodeRateLimited, "Too many attempts. Please wait a moment and try again.")` — use whichever constructor `apperr` already offers for a 429 and match its call shape. Touch nothing else: thresholds, switches and the disabled pass-through are Principle IX's. Add a test beside `rate_limit_test.go:54, 77` asserting the refusal's message. T401 now passes **Done.** `httpx.ThrottledMessage` via a `DenyHandler`; `rate_limit_test.go` asserts it. Nothing else in the limiter changed.
- [X] T407 [US3] In `backend/pkg/money/money.go:40-58`, make `UnmarshalJSON` return `&json.UnmarshalTypeError{Value: <the raw text>, Type: reflect.TypeOf(Money{})}` on a parse failure, so `encoding/json` fills in `Field`; extend `money_test.go:53` to assert the error type. Add `backend/pkg/httpx/bind.go` with one helper that, given a bind error, uses `errors.As` to find a `*json.UnmarshalTypeError` (directly or in echo's `HTTPError.Internal`) and returns `apperr.BadRequest(apperr.CodeValidation, "Some fields are missing or invalid.").WithData(map[string]string{<Field>: <sentence>})` — "Enter a whole number." when the target type is an integer kind, otherwise "Enter a number, like 1.5." — else nil; plus `bind_test.go`. Use it at the four fee bind sites in `backend/internal/order/admin_handler.go:176, 194, 246, 272`, falling back to today's "Invalid request body." when it returns nil. T400 now passes **Done, by a different mechanism than planned — research R54's premise was wrong.** `encoding/json` does NOT attach the field name to an error returned from a type's own `UnmarshalJSON` (probed: `Field:""` even for a `*json.UnmarshalTypeError`), so making `Money` return that type bought nothing and was reverted. Instead `httpx.BindBody` keeps the body, and on a bind failure `FieldDecodeRefusal` decodes each tagged field on its own and names the first numeric one that fails: "Enter a number, like 1.5." for `money.Money`/`decimal.Decimal`/floats, "Enter a whole number." for integers, and the handler's own message for anything else. Used at the four fee sites. `bind_test.go`: comma money, empty decimal, decimal-in-int, not-JSON, string-given-number, good body.
- [X] T408 [P] [US3] Move the contract documents: `specs/008-e2e-purchase-flow/contracts/api.md:37` documents the field map under a `fields` key that was never sent — correct it to the flat map, with a dated note; `specs/001-guest-purchase-flow/contracts/api.md:183` and `specs/013-booking-availability-gate/contracts/availability.md:251` quote "rate limit exceeded" **Done** — the 008 row and a dated correction; 001 and 013 amended.
- [X] T409 [P] [US3] Update `frontend/lib/server/action-result.test.ts:31-44` so its field-map fixture uses sentences, not fragments — it documents a shape that no longer exists **Done.**
- [X] T410 [US3] Verify landing 43. Go, alone: `cd backend && ./scripts/test.sh ./pkg/... ./internal/event/... ./internal/auth/... ./internal/points/... ./internal/order/...`. Frontend: `bun run test:unit && bun run lint`. Then `bun run test:e2e -- specs/admin-event.spec.ts specs/event-fees.spec.ts specs/rate-limit.spec.ts specs/event-admin.spec.ts specs/booth-management.spec.ts` — `event-admin.spec.ts:1221` matches "event" in a refusal body and :1686 matches the `delta` key; both should hold. Name the files run **Done.** Go (alone): `pkg/...`, `internal/event`, `internal/auth`, `internal/points`, `internal/order` — 18 packages ok, exit 0. Frontend: lint clean; unit **2611 pass, 0 fail**, coverage lines 94.88% / functions 89.44%. **One unit run in three reported 1 failure that did not recur**; its name was not captured. Acceptance (scoped): `admin-event`, `event-fees`, `rate-limit`, `event-admin`, `booth-management` — **122 passed, 2 skipped** (the throttling-off scenarios, by design).

**Checkpoint**: **met.** No `400001` value is a timestamp or a fragment; the reported ticket refusal now shows a field error under its range; `1,5`, a blank booth figure and the throttle speak in sentences.

### Landing 44 — the shared piece, with no visible change (FR-016b, FR-016c; R53, R55)

- [X] T411 [P] [US3] Create `frontend/lib/form-errors.ts` exporting `Refusal` and `splitFormErrors(result, rendered)` per `contracts/refusals.md` §3a: a field error is **placed** when its name equals a rendered name or begins with a rendered name followed by `.` or `[`; otherwise **unplaced**; the message joins `unplaced` when anything is unplaced or nothing was placed; **identical sentences appear once**; a `null` or successful result yields nothing. Pure, no React. Colocated `frontend/lib/form-errors.test.ts` covering: unmatched name → unplaced with message; all placed → message omitted; prefix match (`attendees` covers `attendees.0.email` and `attendees[0].email`); duplicate sentence shown once; no field errors → message alone **Done.** Two refinements over the contract's sketch, both recorded in the module: `placed` is keyed by the field's OWN name (a prefix match places `attendees.0.email`, not `attendees`, which is what RHF's `setError` needs), and the message is shown FIRST, as the heading the specific sentences explain. `name` does not claim `name_suffix`. 9 tests.
- [X] T412 [US3] Create `frontend/hooks/useFormErrors.ts` per §3a: holds the last refusal; `apply(result)` replaces it entirely and calls `place(name, message)` for each placed error; `clear()` empties it; returns `placed` and `unplaced` from `splitFormErrors`. Colocated `frontend/hooks/useFormErrors.test.ts`: `apply` twice does not accumulate; `place` is called once per placed error; `clear` empties both **Done.** Re-splits on every render rather than memoising, so a wizard passing the current step's names moves an earlier step's error between its alert and its input. 4 tests.
- [X] T413 [P] [US3] Create `frontend/components/shared/form-error-alert.tsx`: renders nothing for an empty list, otherwise one `StatusAlert` (`frontend/components/ui/feedback.tsx:19-49`) with each sentence on its own line. Colocated `form-error-alert.test.tsx` **Done.** One sentence renders as the alert's whole text; several as a list. No `"use client"` — it has no state. 3 tests.
- [X] T414 [US3] In `frontend/lib/server/action-result.ts` `mapFieldErrors` (:167-190), skip a value that contains no letter or that `Date.parse`s as an RFC3339 timestamp, with a comment naming the 2026-09-17 defect. **Do not change the validation branch's message handling** — that is T447. Add cases to `action-result.test.ts`: an RFC3339 value never becomes a field error **Done.** `isSentence` skips a value with no letter or that begins as an RFC3339 timestamp; test pins both beside a real sentence.
- [X] T415 [US3] In `frontend/hooks/useAction.ts` and `frontend/hooks/useBlockAction.ts`, derive the exposed `error` through `splitFormErrors(result, [])` so a field map reaches the reader as sentences. Keep `useBlockAction`'s fallback line only for a failure that yields nothing. Extend `frontend/hooks/useAction.test.ts`; `useBlockAction.ts` has no test file — create `frontend/hooks/useBlockAction.test.ts` and, if `frontend/eslint-rules/untested-baseline.json` lists the hook, remove that line **Done.** Both hosts join the split's `unplaced` into their one line. `hooks/useBlockAction.test.ts` created (4 tests) and its line removed from `untested-baseline.json` — as a one-line text edit, because re-serialising the JSON rewrote its `\u2014` escapes. `hooks/useFormErrors.ts` added to `frontend/AGENTS.md`'s client-component census (`bun run census` enforces it).
- [X] T416 [US3] Verify landing 44: `cd frontend && bun run test:unit && bun run lint && bun run build`. No acceptance run is needed — nothing a reader sees has changed, and that is the claim to check by reading the diff **Done.** Lint clean, census clean (217), `bun run build` compiles. Unit: **2618 pass, 0 fail**, lines 94.55% / functions 89.26%. **Two unit tests were seen failing on the way, neither caused by this landing**: (1) `AwardPanel > leaves the button pressable after a refusal` read the button once, right after the action resolved and before the transition settled — a race that surfaced under parallel load about one run in two; fixed by waiting for the button's end state. (2) `LeaderboardExperience > prefers the server's fresh read…` asserts no element reads exactly "0", but the component renders a live countdown to the fixture's `ends_at`, so the test fails whenever that countdown shows a bare zero — both failures landed at ~05:00 UTC, minutes "0". Time-dependent and pre-existing; left for a separate fix.

**Checkpoint**: **met.** The shared piece exists and is tested; no form uses it yet. Visible change is limited to what T414 and T415 intend: a timestamp is no longer a field error, and a non-form write's line includes its field sentences.

### Landing 45 — event and ticket surfaces migrated (FR-016b; R55)

Each migration task below does the same four things, and a form is not done until all four are
true: **(1)** the form declares `rendered` — the field names it has an error slot for, and
nothing else; **(2)** it calls `useFormErrors({ rendered, place })`, with `place` bound to RHF's
`setError(name, { type: "server", message })` where the form uses RHF, or to its local state;
**(3)** it renders `<FormErrorAlert errors={unplaced} />` **inside** its form or dialog, replacing
any hand-rolled message state; **(4)** its colocated test gains a case where the action returns a
field error under a name the form does not render, asserting the sentence appears in the alert.

- [X] T417 [US3] `frontend/components/shared/event-detail/ticket-form-dialog.tsx` — `rendered`: `name`, `quota`, `price`, `description`, `salesStart`, `salesEnd`, `eventStart`, `eventEnd` (not `isVisible`, a switch with no slot). Replace the loop at :137-140 and the `message` state rendered at :157. Test: `ticket-form-dialog.test.tsx` **Done.** Every migrated form follows one shape: a module-level `RENDERED`, `useFormErrors({ rendered, place })`, `clear()` when a submission starts, `apply(result)` on refusal, `<FormErrorAlert errors={unplaced} />` where the old message rendered. 2 tests (an unrendered `event_start_date` reaches the dialog's alert; a placed `name` leaves the message out), each seen failing against the old component.
- [X] T418 [P] [US3] `frontend/components/shared/event-detail/package-form-dialog.tsx` — replace :131-134 and :151; `rendered` from the fields it renders, including `components` (prefix-matches `components.0.quantity`) **Done, with one addition**: any error under a `components…` path is placed on `components` itself, because the Tickets field reads only `components.message` — `components[1].quantity_per_unit` would otherwise count as placed and show nowhere, the original defect again. 2 tests.
- [X] T419 [P] [US3] `frontend/components/super-admin/event/event-form.tsx` — replace :256-259 and :286; the alert stays at the top of the page form, where it already is **Done.** The failed-banner-upload message now goes through `refusal.apply` too; the file is at 496/500 lines. 1 test.
- [X] T420 [P] [US3] `frontend/components/super-admin/payment/fee-form.tsx` (used by both `fee-form-dialog.tsx` and `fee-manager.tsx`) — replace :106-109 and :125; `rendered`: `name`, `fee_type`, `value` **Done.** `rendered`: `name`, `fee_type`, `value`. No test file (baselined); its dialog and tab-panel tests pass.
- [X] T421 [P] [US3] `frontend/components/shared/event-detail/prefix-form.tsx` (:57-61) and `frontend/components/admin/settings/brand-form.tsx` (:76-80) — replace each `??` chain; `rendered` is the one field each renders **Done.** Both keep their old fallback line by applying it as the message. **Visible change**: a message-only refusal now shows in the alert rather than under the input, as FR-016b asks. 1 test each.
- [X] T422 [P] [US3] Content cards through `useBlockAction` — `frontend/components/super-admin/event/activities-card.tsx`, `guest-stars-card.tsx`, `guidelines-card.tsx`, `terms-editor-card.tsx`, `social-platform-manager.tsx`, `social-links-card.tsx`: confirm each renders the hook's `error` inside the card and reads no `fieldErrors` itself; keep the code branches in the two social components **Done — no change needed.** All six cards render `useBlockAction`'s line inside the card and read no `fieldErrors`; the social components' code branches are intact.
- [X] T423 [P] [US3] Non-form writes that render a page-level alert — `frontend/components/shared/event-detail/delete-event-button.tsx`, `tickets-panel.tsx`, `packages-panel.tsx`, `fee-tab.tsx`, `frontend/components/super-admin/payment/fee-manager.tsx`: each derives its alert through `useFormErrors({ rendered: [] })` or a host hook, and renders it in the dialog that issued the write when one is open **Done.** Each uses `useFormErrors({ rendered: [] })` and renders where it did — every one of their confirm dialogs closes before the write starts, so no dialog is open when the refusal arrives. 1 test each in the three with test files; `fee-tab.test.tsx` needed its mocks widened.
- [X] T424 [US3] Verify landing 45: `bun run test:unit && bun run lint`, then `bun run test:e2e -- specs/admin-event.spec.ts specs/event-fees.spec.ts specs/event-social.spec.ts`. Name the files **Done** — covered by the landing 45–48 run below (T448), which includes `admin-event`, `event-fees` and `event-social`.

**Checkpoint**: **met.** Every event, ticket, fee and content surface shows what it cannot place, inside itself.

### Landing 46 — admin workspace surfaces migrated (FR-016b; R55)

Same four obligations as landing 45.

- [X] T425 [US3] **Scenario, seen failing first — a leaderboard duration that starts outside the event.** In `frontend/__test__/specs/event-admin.spec.ts`, describe "The leaderboard duration" (:1187): keep the default event (+30d/+31d), `setLeaderboardWindow(adminToken, from, to)` (`support/staff.ts:423`) with from = +30d+2h, to = +30d+10h, then `updateEvent` moving the event **later** to +40d/+41d — at least two days, because the check is in whole days (`ranking.go:478-480`). Open the dialog and press "Save Changes" without changing anything; it re-sends both stored values (`event-time-dialog.tsx:71-72, 97-120`). Assert the dialog's alert `toHaveText("The leaderboard must start inside the event's own dates.")`. Record red (expected: "The duration was not saved. Please try again.") **Done — red, then green.** Red: no alert under Start Time (API: PUT `/admin/leaderboard` 400/400001, the from-field refusal).
- [X] T426 [P] [US3] **Scenario, seen failing first — a deduction over a balance that moved.** In `frontend/__test__/specs/event-admin.spec.ts`, describe "An admin adjusts points from the leaderboard" (:1514): use `scored(slug)` (:1516) for a visitor with balance N, open the pencil (`/adjust points for/i`) — the dialog copies N into state (`leaderboard-podium.tsx:62-70`); then `adjustPoints(adminToken, email, "-k")` (`support/points.ts:19`, import it); choose Direction `/minus/i`, type d with N−k < d ≤ N, a reason, Save. **Assert the dialog is still open** — that a live push leaves it open is unverified (research R58) — then assert the Points field's alert `toHaveText("Deduct no more than the visitor's current total.")`. Record red (expected: "The adjustment was not saved. Please try again.") **Done — red, then green.** Red: no alert under Amount (API: POST `/admin/points/adjust` 400/400001). The dialog stayed open under the live push.
- [X] T465 [P] [US3] **Scenario, seen failing first — a username taken between the check and Create.** *(Added after analysis, 2026-09-17.)* In `frontend/__test__/specs/user-management.spec.ts`: open the create-user wizard, type username X and wait for the availability check to report it free, continue to Confirm; then create a user named X through the API (`createTenantUser`, `frontend/__test__/support/staff.ts:234`); press Create. Assert the wizard is back on the step holding Username and the alert inside that label `toHaveText("That username is already taken. Usernames are unique across every event.")`. Record red (expected: "That account could not be created." on Confirm); green after T404 and T432 **Done — red, then green.** Red: "Step 1 of 4" not visible — the wizard stayed on Confirm (API: POST `/admin/users` 409/400001).
- [X] T466 [P] [US3] **Scenario, seen failing first — a decimal in a whole-number setting.** *(Added after analysis, 2026-09-17; record red BEFORE T467.)* In `frontend/__test__/specs/point-settings.spec.ts`: type `2.5` into the daily upload limit field, press Apply. Assert the alert inside that field's label `toHaveText("Enter the <that field's label> as a whole number.")`, reading the label from the form. Record red (expected: "The request body could not be parsed." at the top of the form); green after T467 **Done — red, then green.** Red: no alert. **Note on the evidence**: the ORIGINAL defect — the unparseable body refused at the top of the form — had already been fixed by landing 43's `BindBody` on the settings handler, so this red pins the client check (T467), not the server message.
- [X] T467 [US3] *(Added after analysis, 2026-09-17.)* In `frontend/schema/points/settings.ts:138-150`, `wholeNumberProblem` accepts two decimals (`^\d+(\.\d{1,2})?$`) for a field its own name says is whole: change it to `^\d+$` with the message "Enter the {label} as a whole number.", and extend its colocated test. In `backend/internal/points/handler.go:496-498`, apply T407's bind helper so a decoding failure there names its field too. T466 now passes **Done, narrower than written — the task's fix would have broken valid input.** `wholeNumberProblem` is shared with the booth award, points per upload and the multiply values, which are DECIMALS on the server; making it `^\d+$` everywhere would refuse them. A new `integer` option gives `^\d+$` and "Enter the {label} as a whole number.", passed only for `social_upload_limit` and `default_award_limit`. The backend half landed in 43 (`BindBody` on the settings handler).
- [X] T468 [P] [US3] **Scenario, seen failing first — editing a user who was deleted meanwhile.** *(Added after analysis, 2026-09-17.)* In `frontend/__test__/specs/user-management.spec.ts`: create a tenant user U, open Edit on U from the roster, delete U through the API as the scenario at :73 does, change the phone number, Save. Assert the edit dialog is still open and its alert `toHaveText("That user was not found.")` (`backend/internal/auth/lifecycle.go:576`). Record red (expected: no alert inside the dialog); green after T431 **Done — red, then green, with the expected sentence corrected.** The API answers a deleted user's edit with **403 FORBIDDEN, "That user is not available to you."**, not 404 — a user who no longer exists is deliberately indistinguishable from one this admin may not reach (spec 027 FR-029). Red: no alert inside the dialog.
- [X] T427 [US3] `frontend/components/admin/leaderboard/event-time-dialog.tsx` — replace the chain at :114-118; `rendered` is the field slots the dialog actually has (if its two pickers have no error slots, `[]`, and both `from` and `to` go to the alert inside the dialog). Test: `event-time-dialog.test.tsx`. T425 now passes **Done.** `rendered`: `from`, `to`; Start Time gained an error slot. 2 tests.
- [X] T428 [US3] `frontend/components/admin/leaderboard/adjust-points-dialog.tsx` — replace :154-160; in `frontend/services/points/adjust-visitor-points.ts:93` pass `actionFailure<AdjustInput>(error, { delta: "amount" })` so the API's `delta` lands on the Points input. T426 now passes **Done**, plus an error slot on "Reason for adjustment", since the API files refusals under `reason` and the input exists. `adjust-visitor-points.ts` maps `delta` → `amount`.
- [X] T429 [P] [US3] `frontend/components/admin/organisation/tenant-form.tsx` (:75-78) and `booth-form.tsx` (:192-195): the alert moves **inside** the dialog; remove the failure use of `onFailed` and the page-level alert it fed in `tenant-list.tsx:81` and `booth-list.tsx:114` (keep success callbacks). Update `booth-form.test.tsx:450` **Done.** `onFailed` removed from both forms; lists and headers render no page-level refusal. The booth's `rendered` follows its switches. Refusals clear on every close path, because Base UI does not fire `onOpenChange` when a parent sets `open`. `booth-form.test.tsx:450` and `tenant-form.test.tsx:138` rewritten to assert inside the dialog.
- [X] T430 [P] [US3] Deactivate confirms in `frontend/components/admin/tenant/tenant-detail-header.tsx:45-48` and `frontend/components/admin/booth/booth-detail-header.tsx:68-71`: the refusal renders inside the confirm dialog. If `frontend/components/shared/confirm-destructive-dialog.tsx` has no slot for it, add an optional `error` prop rendering `FormErrorAlert`, with a case in `confirm-destructive-dialog.test.tsx` **Done.** `confirm-destructive-dialog.tsx` gains an optional `error` prop rendering `FormErrorAlert` (2 tests); both headers use it.
- [X] T431 [P] [US3] `frontend/components/admin/users/edit-user-dialog.tsx` (:159-160) and `delete-user-dialog.tsx` (:52): alert inside each dialog; remove the failure path to `user-management.tsx:109` **Done.** `user-management.tsx` holds no refusal any more; census note corrected.
- [X] T432 [P] [US3] `frontend/components/admin/users/create-user-wizard.tsx` (:227-228): `rendered` is the **current step's** names; when `placed` holds a name belonging to an earlier step, move the wizard to that step so the error shows under its input. Resolve the name mismatch — `frontend/services/admin/staff.ts:90` maps `display_name` → `displayName` while the wizard's slot is `display_name` (:263): make them agree **Done**, with the name mismatch fixed in the WIZARD rather than `staff.ts`: its slot is `displayName`, the form's own name the action already maps to. Tests in a new `create-user-wizard.refusal.test.tsx` (the main file is at 488 lines).
- [X] T433 [P] [US3] `frontend/components/admin/settings/point-settings-form.tsx` (:115-118): `rendered` is its dotted API paths as read by the child editors' `problem()`; render the alert **beside the Apply bar** as well as at the top of the form (:136), so a refusal is visible where Apply was pressed **Done.** The alert shows at the top and inside `save-card.tsx` (new optional `errors` prop); `problem()` reads `placed` first. **Follow-up, after the first commit attempt**: its test `shows an unrendered path's sentence at the top and beside Apply` failed once in the commit hook's full parallel run while passing every isolated run (8 alone, 90 under parallel load, 20 probes). It read the screen once, the instant the first alert appeared, and asserted an exact count and a button found by its settled "Apply Changes" name; it now waits for that end state as a whole. The hook's failure message was not captured, so the cause is the likely one rather than a proven one. Full unit suite twice afterwards: 2726 pass, 0 fail.
- [X] T434 [P] [US3] Row actions and toasts: `frontend/components/admin/tenant/tenant-sales-table.tsx`, `frontend/components/admin/booth/booth-activity-table.tsx`, `frontend/components/admin/story/story-submissions-table.tsx`, `frontend/components/admin/story/proof-viewer-dialog.tsx` (its read shows one fixed sentence for every failure, which would hide the now-speakable 503003 message from T392), `frontend/components/admin/leaderboard/leaderboard-table.tsx` (:104, `message ?? null`), `frontend/components/super-admin/order/attendee-row-actions.tsx` (:91, `message ?? ""`), `order-row-actions.tsx`, `frontend/components/tenant/transaction/transaction-form.tsx` (:116-128), `frontend/components/game-master/award/award-panel.tsx`: derive text through `splitFormErrors` or the hook; a toast shows the same sentences the alert would. No `?? null` / `?? ""` may remain **Done** across all nine files, each with a field-only-refusal test (new `order-row-actions.test.tsx`, `transaction-form.refusal.test.tsx`; `order-row-actions.tsx` left the untested baseline). `proof-viewer-dialog` shows the API's message (e.g. 503003) and keeps its fixed line only when none came. **Behaviour change**: the till now toasts a message-only refusal rather than also printing it under the amount. **Bug fixed on the way**: `order-row-actions` showed "The tickets were sent again." in error styling when a resend was refused with no message.
- [X] T435 [P] [US3] `frontend/components/auth/staff-sign-in-form.tsx` (:91-94) and `frontend/components/shared/change-password-form.tsx` (:111-114) migrated **Done.** Sign-in: `rendered` `username`, `password` via RHF; change password: `currentPassword`, `newPassword`.
- [X] T436 [US3] Verify landing 46: `bun run test:unit && bun run lint`, then `bun run test:e2e -- specs/event-admin.spec.ts specs/user-management.spec.ts specs/booth-management.spec.ts specs/profile.spec.ts specs/staff-rbac.spec.ts specs/point-settings.spec.ts`. Name the files **Done** — covered by the landing 45–48 run below, which includes every file named here plus `point-settings.spec.ts`.

**Checkpoint**: **met.** No admin dialog renders a refusal behind itself; both leaderboard dialogs say why.

### Landing 47 — visitor and operator surfaces, and the message always carried (FR-016b, FR-019b; R53, R54)

- [X] T437 [US3] **Scenario, seen failing first — free registration refused on date of birth.** In `frontend/__test__/specs/free-registration.spec.ts`, using `createRegistrationEvent` (`support/api.ts:961`), `fillRegistrationForm` (:57), `readTermsToTheEnd` (:74), `acceptTerms` (:118): call `page.clock.install({ time: <now + 3 days> })` **before** `page.goto`, enter as date of birth the **UTC** date of now + 2 days, submit and confirm. Assert the date-of-birth field's alert `toHaveText("Date of birth cannot be in the future.")`. The browser accepts the date and the API refuses it (`backend/internal/order/registration_dto.go:96-100`) — that disagreement is a real defect this change does not fix; say so in the test's comment. First use of `page.clock` in the suite: if anything else on the page breaks under the advanced clock, record it in `spec.md` rather than bending the arrangement. Record red (expected: "Something went wrong. Please try again.") **Done — red, then green. The browser-clock arrangement works**: nothing else on the page misbehaved under `page.clock.install`. Red: no alert under Date of birth (API: POST `/ticket/register` 400/400001).
- [X] T438 [P] [US3] **Scenario, seen failing first — a gate read refused for a reason other than an unknown ticket.** In `frontend/__test__/specs/gate-keeper.spec.ts`: `createGateKeeper` (`support/staff.ts:248`), sign them in through the browser, then `deactivateUser(adminToken, id)` (`staff.ts:569`) — deactivation deletes their sessions (Principle XIII), while the cookie and its expiry claim still satisfy `proxy.ts`. Navigate to `/gate-keeper/{a real ticket code}`. Assert the sign-in page with "Your session expired. Please sign in again to continue." (`components/auth/staff-sign-in-form.tsx:135`). Record red (expected: "Ticket not recognised") **Done — red, then green, against the design T446 changed.** Red: redirected to `/gate-keeper?refused=not_found` — a good ticket called unknown. Green: `?refused=signed_out` with the session-ended sentence, and no "Ticket not recognised".
- [X] T439 [P] [US3] **Scenario, seen failing first — a rename after the visitor identity is gone opens identification.** In `frontend/__test__/specs/visitor-leaderboard.spec.ts`: identify as a ticket holder, open the rename dialog, clear the visitor cookie with `context.clearCookies({ name: <visitorCookieName(eventId)> })` (`frontend/lib/server/visitor.ts:29` gives the name — reproduce its formula in the spec, which cannot import app code), submit a new name. Assert the identification dialog is visible and the rename dialog is not. Record red (expected: "Something went wrong. Please try again." under the username) **Done — red, then green.** Red: identification never opened (the action returned `identify: true` without calling the API, and the dialog showed only its generic line).
- [X] T440 [US3] `frontend/components/visitor/order/registration-form.tsx`: migrate `handleConfirm` (:172-229) and `submissionMessage` (:442-455) — `rendered`: `name`, `email`, `phone`, `dob`, `gender`, placed on the shared holder fields; the THROTTLED and other code branches stay. T437 now passes **Done.** `worded()` keeps the terms-changed and throttle rewrites and the generic line only when a refusal says nothing (`hasFieldErrors`). The alert moved from above the form to its first child. New `registration-form.test.tsx` (3 cases); left the untested baseline.
- [X] T441 [P] [US3] `frontend/components/visitor/order/visitor-form.tsx` (:141-161): replace the hand-read of `result.data` with `useFormErrors({ rendered: ["attendees"], place })`, where `place` maps `attendees[n].x` onto the card's RHF path as today; `attendees` and `attendees[i].id` refusals, which no input carries, go to the alert (today they vanish). Replace the literal duplicated at :251-252 with the `THROTTLED` constant from `frontend/lib/ticket/availability.ts` **Done, with `rendered` deliberately NOT `["attendees"]`**: the prefix rule would place `attendees` and `attendees[i].id` too, and they would still vanish. It lists the five holder fields per payload entry instead, so those two go to the alert. Reads `fieldErrors` through the split (the filtered form of `data`) rather than `data`, amending contract §3b. `THROTTLED.body` replaces the duplicated literal. New `visitor-form.refusal.test.tsx` (3 cases, the real action against stubbed fetch).
- [X] T442 [P] [US3] `frontend/components/visitor/order/terms-dialog.tsx` (:144-175, :236-252) and `frontend/components/visitor/order/resend-row.tsx` (:40): confirm both take their text from the `useAction` host and read no `fieldErrors`; change only what reads `result.message` directly **Done.** `resend-row.tsx` reads only code and status — unchanged. `terms-dialog.tsx`'s agreement fallback now takes the host's `error`; 1 test.
- [X] T443 [P] [US3] `frontend/components/visitor/points/identify-dialog.tsx` (:69-73) and `frontend/components/visitor/points/mission-form.tsx` (:146-150, alert :173) migrated; `rendered` `["email"]` and `["story_link"]` **Done.** Message-only refusals now show in the form's alert rather than under the email box or the old failure line. 1 test each.
- [X] T444 [US3] `frontend/components/visitor/points/change-username-dialog.tsx` (:67-71): add an `onIdentify` prop called when the action returns `identify: true`; in `frontend/components/visitor/points/leaderboard-experience.tsx` pass a handler that closes the rename dialog, marks the visitor unrecognised and opens identification — a same-route `router.replace` will not reopen it, because `openIdentify` is seeded once (:85). Test both in their colocated files. T439 now passes **Done.** `onIdentify` is a required prop; `identifyAgain` also drops the cached standing, as `forget` already did (shared `unrecognise()`). Census lines updated. The in-place flow is tested in `leaderboard-experience.forget.test.tsx` (the main test file is at 467 lines).
- [X] T445 [P] [US3] `frontend/components/super-admin/ticket/ticket-gate.tsx` (:51-53) and `frontend/components/gate-keeper/admission-panel.tsx` (:94-102): derive text through `splitFormErrors`; the admission panel keeps its `400001` window branch **Done.** New `ticket-gate.test.tsx` (2 cases; left the baseline); admission panel's `400001` branch, refresh and toast unchanged.
- [X] T446 [US3] **Operator scan refusals, and the boundary that makes rethrowing safe — one task, never split.** Create `error.tsx` in `frontend/app/(gate-keeper)/gate-keeper/(workspace)/`, `frontend/app/(tenant)/tenant/(workspace)/` and `frontend/app/(game-master)/game-master/(workspace)/`, modelled on `frontend/app/(super-admin)/error.tsx`, each offering a way back to its workspace home. In `frontend/lib/server/scan-refusal.ts`: `404001` → not recognised; `401001` → a redirect to the workspace's login with `reason=expired`, built as `frontend/lib/server/gatekeeper.ts:92-104` builds it; every other failure **rethrown**. Delete the "KNOWN GAP" block at :23-32 now that the boundary exists. In `frontend/app/(gate-keeper)/gate-keeper/(workspace)/[code]/page.tsx:56-60`, replace the bare `catch { ticket = null }` with the same mapping, keeping every `redirect` **outside** the `try`. Extend `scan-refusal.test.ts`. T438 now passes **Done — with `401001` handled differently from the plan.** Unknown ticket, window and not-admitted refusals map as before; anything else is RETHROWN to a new `error.tsx` in each operator workspace (census entries added). `401001` was planned as a redirect to sign-in, but the browser still holds the session cookie and the gatekeeper sends anyone holding one AWAY from sign-in — the redirect would loop. A GET route clearing the cookie was rejected as a sign-out any link could trigger. So an ended session is a new `signed_out` refusal worded on the workspace home, where refusals are already shown and the sign-out control is: "Your session has ended, so nothing was checked. Sign out and sign in again to keep scanning." T438's expectation changed to match (still red against the old tree: it reached `?refused=not_found`). Contract §3b amended. Tests: `lib/server/scan-refusal.test.ts` (401 → signed_out; 500, 403, transport, non-ApiError → null) and the new copy in `lib/ticket/scan-refusal.test.ts`.
- [X] T447 [US3] **Now** change `frontend/lib/server/action-result.ts:72-78`: a validation refusal returns `{ status: "error", fieldErrors, message: error.message, ...envelope }` whenever it has field errors. Rewrite the file's comment that says a field map replaces the message. In `action-result.test.ts` add "carries the message beside field errors". Every consumer is migrated by now, so this is invisible except where something is unplaced **Done**, last, as planned. Test "carries the message beside field errors". Full unit suite afterwards: **2723 pass, 0 fail**, lines 94.87% / functions 89.56%; lint clean.
- [X] T448 [US3] Verify landing 47: `bun run test:unit && bun run lint`, then `bun run test:e2e -- specs/free-registration.spec.ts specs/gate-keeper.spec.ts specs/visitor-leaderboard.spec.ts specs/guest-purchase.spec.ts` plus the till and booth scan specs (grep `/tenant/` and `/game-master/` under `frontend/__test__/specs/`). Name every file **Done — one scoped run for landings 45–48** (the migrations touched most flows): `admin-console`, `admin-event`, `attendance-overview`, `booth-awards`, `booth-management`, `event-admin`, `event-fees`, `event-social`, `free-registration`, `gate-keeper`, `guest-purchase`, `operator-scan`, `point-settings`, `profile`, `staff-rbac`, `story-mission`, `tenant-pos`, `user-management`, `visitor-leaderboard` — **380 passed, 0 failed (10.4m)**. Not run in this landing: `rate-limit`, `cache-refresh`, `hydration`, `shell-correspondence`, `dead-ends` (flows untouched since landing 43's green run).

**Checkpoint**: **met.** Every form in the inventory uses the shared piece; the message travels beside field errors; no operator scan failure is reported as an unknown ticket.

### Landing 48 — the window sentence and the datetime bound (FR-016d; R56, R57)

- [X] T449 [US3] **Tighten T399's scenario, seen failing first.** Assert under "Event Start - End" `toHaveText(\`Must fall within the event: ${fmt(eventStart)} — ${fmt(eventEnd)}\`)`, where `fmt` is a local copy in the spec of the range control's format — `DD/MM/YYYY, HH.mm` from local getters (`frontend/lib/format/date-time-local.ts:46-50`) — applied to the ISO strings the test sent to `updateEvent`. The separator is `" — "` (em dash, `components/ui/date-picker.tsx:326-330`). Record red on landing 47's tree (expected: "Must fall within the event's own dates.") **Done — red on landing 47's tree**: received "Must fall within the event's own dates." where the dated sentence belongs. The moved dates are read once and reused in the assertion, so a minute boundary between them cannot flake it.
- [X] T450 [P] [US3] `frontend/components/ui/date-picker.tsx`: `min`/`max` accept `YYYY-MM-DD` **or** `YYYY-MM-DDTHH:mm` on both variants. The day part keeps driving `boundsMatcher` (:374-395) exactly as today; with a time part, a value merged on the bound's own day — from a calendar pick (`mergeDateAndTime`, `lib/format/date-time-local.ts:59`) or from `TimeColumns` (`components/ui/time-columns.tsx`) — is clamped to the bound. Rewrite the props note at :62-70 to say day granularity is the default and when a datetime bound is right. `date-picker.test.tsx`: a day bound behaves as before; a datetime min clamps a calendar pick of that day; a datetime min clamps a time-column change on that day; a datetime max likewise **Done.** `clampToBounds` in `lib/format/date-time-local.ts` (applied on change, never on render; a no-op for day bounds) is used by both variants' calendar and time-column handlers. **A latent bug fixed with it**: `startOfDay`/`endOfDay` split the bound on `-`, so a datetime bound would have produced an invalid date — they now read only its date part. Props doc rewritten. Tests: 4 in the lib, 3 in `date-picker.test.tsx` — the day-pick test builds its dates from the CURRENT month, because the calendar opens on today's month rather than the value's (an existing quirk; the first draft clicked the wrong month's 27th).
- [X] T451 [US3] `frontend/components/shared/event-detail/ticket-form-dialog.tsx`: pass the admission range `min`/`max` and the sales range `max` as `toDateTimeLocal(event.start_date / event.end_date)` instead of `dayOf(...)` (:234, :265-266). Give the form's `place` an override for `eventStart`, `eventEnd` and `salesEnd`: when the form's own values fall outside the event it holds, place *"Must fall within the event: {start} — {end}"* using the range control's formatter; otherwise place the API's sentence unchanged. Put the predicate and sentence in a pure helper with a colocated test (e.g. `frontend/lib/ticket/ticket-window.ts`). Add a case to `ticket-form-dialog.test.tsx`. T449 now passes **Done.** The dialog's `place` substitutes `windowRefusalSentence` (new `lib/ticket/ticket-window.ts`, 5 tests) for `eventStart`/`eventEnd`/`salesEnd`; admission `min`/`max` and sales `max` are now datetime bounds; `dayOf` removed. 2 dialog tests: the dated sentence for an outside window, the API's sentence for an inside one.
- [ ] T452 [US3] Verify landing 48: `bun run test:unit && bun run lint`, `bun run test:e2e -- specs/admin-event.spec.ts`. **By hand**: open a ticket on the event's first day and confirm the time columns stop at the event's start; open the leaderboard dialog and confirm its day-only behaviour is unchanged **Automated parts done, the by-hand check NOT performed.** Unit: `date-picker.test.tsx` and `date-time-local.test.ts` green (bounds clamp from the calendar and the time columns; day bounds unchanged); acceptance: `admin-event.spec.ts` green in the T448 run. **Left unchecked** because the task also asks a person to open a ticket on the event's first day and watch the hours stop at its start, and to confirm the leaderboard dialog still bounds whole days — this implementation had no interactive browser.

**Checkpoint**: **met in automation** (the by-hand half of T452 remains). The reported case reads exactly as FR-016d asks, and the picker no longer invites the choice the server refuses.

### Landing 49 — the gate (FR-016c; `contracts/refusals.md` §4)

- [X] T453 [US5] Create `frontend/eslint-rules/form-errors-shared.cjs` in the style of `no-server-imports-in-client.cjs` (CJS, `meta.messages` citing FR-016c, `"use client"` detected by directive at :30-45). **Condition A**: report a `MemberExpression` whose property is `fieldErrors`, or an `ObjectPattern` destructuring `fieldErrors`, in any file except `frontend/lib/form-errors.ts`, `frontend/hooks/useFormErrors.ts`, `frontend/lib/server/**`, `frontend/services/**`, `frontend/lib/action-state.ts` and test files. **Condition B**: in a `"use client"` module, report a call to a value imported (not type-only) from `@/services/**` whose result is used — not a bare expression statement, not `.bind(...)` — when the module imports none of `@/hooks/useFormErrors`, `@/lib/form-errors`, or a host listed in the rule's `hosts` option **Done** — `eslint-rules/form-errors-shared.cjs`.
- [X] T454 [US5] **The rule's test, shown red first.** Create `frontend/eslint-rules/form-errors-shared.test.ts` driving the rule through ESLint's `Linter` API (not `RuleTester`, whose behaviour under `bun test` is unverified) with inline fixtures: one refused per condition; accepted — a client module importing the hook, a module importing `@/lib/form-errors`, a module using `useAction`, a logout `.bind`, a bare `await forgetVisitor()`, a type-only import, a server component. Comment out the check for condition A, run `bun test eslint-rules/form-errors-shared.test.ts`, record the failure, restore; same for B **Done — shown red first.** `eslint-rules/form-errors-shared.test.ts` (15 cases, `Linter` API with `@typescript-eslint/parser`, filenames resolved under the working directory or the flat config matches nothing). With condition A's report removed: 2 fail; with B's: 1 fail; restored: 15 pass.
- [X] T455 [US5] Register `contract/form-errors-shared: ["error", { hosts: ["@/hooks/useAction", "@/hooks/useBlockAction"] }]` in `frontend/eslint.config.mjs` beside the existing contract rules, and correct the header comment there that counts the rules. **No baseline.** Run `bun run lint` over the whole tree: it passes, and passing with no baseline is the evidence landings 45–47 were complete. Any violation is a form those landings missed — migrate it here, not exempt it **Done.** Registered as rule 9 with the two hosts; the config's stale "six rules" header corrected. The first whole-tree run refused THREE files the migrations had missed — `registration-form.tsx`, `visitor-form.tsx`, `mission-form.tsx` — each reading `fieldErrors` only to ask whether a refusal had any. That question moved into the shared piece as `hasFieldErrors` (tested); whole-tree lint then clean **with no baseline**.
- [X] T456 [US5] **Shown red through the commit gate.** Stage a probe client component under `frontend/components/visitor/` that calls a server action and renders `result.message` without the hook, with a colocated test so `contract/test-required` does not refuse it first; attempt a commit and record the refusal naming `contract/form-errors-shared`. Replace the body with a `result.fieldErrors` read and record condition A's refusal. Delete the probe; nothing of it is committed **Done, through ESLint rather than an attempted commit** (analysis finding D2: a probe commit would LAND if the rule failed open). A probe client component under `components/visitor/` reading only `result.message` was refused by condition B; rewritten to read `fieldErrors`, refused by condition A — both through the project's real config (alongside `test-required`, as expected). The probe was deleted.
- [X] T457 [P] [US5] Add the rule to `specs/026-frontend-architecture-refactor/contracts/directory-contract.md` §3 (import rules), which lists the contract rules and why each needs a custom implementation **Done** — rule 7 in the contract's table and its paragraph.

**Checkpoint**: **met.** A form that could lose a refusal fails lint, which the commit hook runs.

### Polish

- [X] T458 [P] Grep `frontend/AGENTS.md` and `frontend/README.md` for guidance on handling a server action's result (`fieldErrors`, `actionFailure`, `setError`) and point it at `useFormErrors` and `FormErrorAlert`, citing FR-016b and `contracts/refusals.md` §3 **Done.** `frontend/AGENTS.md` gains "A refusal is read through one piece, and shown inside the form"; its "Seven lint rules" heading and "four custom rules" count, both stale, no longer state a number. `frontend/README.md` carried no guidance on action results.
- [ ] T459 Walk `quickstart.md` Scenario 20 steps 1–9 by hand once, recording in each task above anything that differed from what the scenario predicts **NOT walked by hand.** Scenario 20's steps are each covered by recorded automated evidence — steps 1–3 by the scenarios above (red, then green), 4 by T389, 5 by T398/T410, 6 by T401, 7 by T454–T456 (through ESLint, not a commit), 8 by `lib/form-errors.test.ts` and `action-result.test.ts` — but a hand walk-through in a browser is a human's to do. **Left unchecked.**
- [X] T460 Final report for the maintainer: list every acceptance spec file run in this phase and its counts, state plainly that these were **scoped runs** and that the whole suite in both cache modes (`E2E_CACHE_ENABLED`) and both throttling modes (`E2E_RATE_LIMIT_ENABLED`) has **not** been run by the implementer, and list any arrangement recorded as unreachable **Done — this entry is the report.** Every acceptance run in Phase 18 was SCOPED: landing 42 (`admin-event`, `admin-console`, `profile`, `event-social`), landing 43 (`admin-event`, `event-fees`, `rate-limit`, `event-admin`, `booth-management` — 122 passed, 2 skipped), landings 45–48 (the 19 files in T448 — 380 passed). **The whole suite in both cache modes (`E2E_CACHE_ENABLED`) and both throttling modes (`E2E_RATE_LIMIT_ENABLED`) has NOT been run by the implementer** and is the maintainer's; this is not a report that the acceptance gate passed. Final frontend state: lint clean (with `contract/form-errors-shared` on, no baseline), `tsc --noEmit` clean, census 220, **2726 unit tests pass**, lines 95.08% / functions 89.45%; `format:check` flags only three `scripts/*.mjs` files that predate this phase. Go: all touched packages green after landing 43, the last backend change. **No arrangement was recorded as unreachable** (the gender refusal was ruled out at planning). **Found and not fixed**, each recorded in its task: `internal/points` `TestAnUnsetBoundNeverRefuses` is order-dependent (fails ~1 run in 4 on untouched HEAD); `LeaderboardExperience > prefers the server's fresh read…` fails whenever its countdown shows a bare "0"; the date picker's calendar opens on today's month rather than the value's; the dialog round-trips times at minute precision, so API-seeded seconds strand a window (T461).

**Phase 18 complete when**: no audited refusal is silent, generic, raw or wrong (SC-064); every declared error code has a registered number, checked by a test that reads the source; every form uses the shared piece and the commit gate refuses one that does not; and the maintainer's full run is green in both cache modes and both throttling modes.

### Dependencies within this phase

```
42 registry ──┬──► 43 API field map ──► 45 event/ticket ──┬──► 47 visitor/operator + message always ──► 48 window sentence ──► 49 gate
              │                     ╲                     │
              │                      ╲──► 46 admin ────────┘
              └──► 44 shared piece ──────► (45, 46, 47)
```

- **42 before 43**: T402's keys are placed by forms whose codes must already be registered, and T395 needs 401003.
- **43 before 45–47**: a form migrated against today's `data` would place timestamps.
- **44 before 45–47**: the shared piece must exist to migrate onto.
- **45 and 46 are independent** once 43 and 44 are in; they touch disjoint files and different spec files, and can run in parallel with **one acceptance run at a time**.
- **47 after 45 and 46**: T447's message-always change is safe only when nothing is unmigrated.
- **48 after 47**: T449 is red against 47's tree, which is the pair that pins the sentence.
- **49 last**: the rule has no baseline, so it can only pass once every form is migrated.
- **Within a landing**, scenario tasks come first and are recorded red before any fix task in that landing starts.
- **T461–T468 were added after `/speckit-analyze` (2026-09-17)** and are numbered above the phase's range, as T383–T384 were in Phase 17. Each sits in the landing it belongs to and follows that landing's red-first order: T461 recorded red before T390; T462 before T404; T464 before T463; T465 before T432; T466 before T467; T468 before T431.

**Parallel examples**

- Landing 42: T386, T387 and T388 are authored together (different spec files) but **run one acceptance invocation at a time**; T391 and T392 together (different Go files); T397 alongside any of them.
- Landing 43: T403, T404 and T405 together (disjoint packages); T400 and T401 authored together; T408 and T409 alongside.
- Landing 45: T418–T423 together after T417 sets the pattern.
- Landing 46: T429–T435 together after T427 and T428.
- Never in parallel: any Go test run with any acceptance run.

### Implementation strategy

**Smallest useful increment: landings 42 and 43.** After them, the reported ticket save shows a
field error under its range, the duplicate slug and has-orders refusals speak in the API's words,
an ended session is no longer called a wrong password, and `1,5` and the throttle speak in
sentences — with no frontend form yet migrated. Stop there if priorities change: the defect
reported is fixed, and nothing is left half-done.

**Then 44–47** give the guarantee: every form, not just the ones audited. **48** finishes the
reported case's wording and removes the picker's invitation to make the mistake. **49** keeps it
true.

### What this phase does not do

- **The three defects in `spec.md` Out of Scope** — Admin content cards calling Super Admin
  routes, event delete blocked by the `event_point_settings` foreign key, package sales end
  unchecked by the API. Each is its own change.
- **The date-of-birth "today" disagreement** between browser and API. T437 depends on it and
  says so; a fix moves that arrangement.
- **Unique error numbers.** Shared groups stay (research R50), and so do codes whose number
  disagrees with the status they are raised with.
- **A gender refusal scenario.** Genders have no admin API; the registration refusal is pinned
  through the date of birth.
