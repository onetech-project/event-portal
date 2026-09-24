# Feature Specification: Frontend Architecture Refactor

**Feature Branch**: `refractor/fe`

**Created**: 2026-08-13

**Status**: Draft — clarifying

**Input**: User description: "i want to refractor the frontend project structure and rules, update the constitution as well on the end

rules:
1. API call always on the server side
2. combine useActionState for server actions to handle form
3. Mutation should use server actions
4. Each unit test should be place beside the targeted file (today spec)
5. page.tsx should always be a server components (SSR)
6. implement loading.tsx or partial prerender on the page, not full client side
7. Use middleware to handle the session, redirect, and routes protection

folder structure
```
frontend/
├── __test__/                       # E2E Integration Test
├── app/
│   └── (admin)/                    # Admin Group Page
│       └── page.tsx
│   └── (visitor)/                  # Visitor Group Page
│       └── page.tsx
├── components/
│   ├── ui/                         # Shadcn and UI Components
│   ├── admin/                      # Admin Only Components
│       └── event/                  # Per page Components
│           └── CreateEventModal.tsx
│   ├── public/                     # Public Only Components
│       └── event/                  # Per page Components
│           └── EventLists.tsx
├── providers/                      # Providers
├── schema/                         # Zod Schema
├── lib/                            # Reusable Helper
│   ├── server/                     # Server Helper
│   │   └── api.ts                  # Reusable API Wrapper
│   ├── client/                     # Client Helper
│   │   └── api-client.ts           # Reusable Client API Wrapper
│   ├── query-key.ts                # Query Keys for tanstack query
│   ├── constant.ts                 # constant variables
│   └── other.ts                    # Other lib functions
├── hooks/                          # Custom Hooks
│   └── event/                      # By domain, then one file per hook
│           └── use-event-terms.ts
├── services/                       # Server Actions Directory
│   └── login/                      # Actions
│           └── login.ts
├── types/                          # Types
│   └── event/
│           └── event.ts
├── proxy.ts                        # Middleware
└── store/                          # state management store"
```

## Overview

The web application currently renders almost everything in the browser. Of the 21 route
files under `frontend/app/`, 14 carry a `"use client"` directive — 13 of the 17 pages,
plus the admin layout; 56 files in total are client components; every read and every
write leaves the visitor's browser and travels directly to the Go API; and the admin's
access credential is held in `localStorage`, where any script on the page can read it.
There is no request-level gatekeeper — the admin area is guarded by a React effect that
runs *after* the page has already been delivered and rendered.

The deficit is smaller than it first appears, and in one respect the target shape already
exists: 7 route files are server-rendered today, and two of them —
`app/(admin)/admin/page.tsx` and `app/(visitor)/events/page.tsx` — are already the one-line
`redirect()` shims this refactor wants everywhere. The thing driving client-ness is not
interactivity but data fetching: `lib/queries.ts` is itself marked `"use client"`, and 23
non-test files import it. Move the fetching and most of the directives follow.

The files themselves are also doing too much. `visitor-form.tsx` is 673 lines holding 6
components; `lib/queries.ts` is 635 lines exporting 47 hooks; `lib/types.ts` is 496
lines; a single admin route file is 489 lines holding 4 components. Components, schemas,
types and helpers are aggregated into a few large modules rather than separated into the
things they actually are.

This refactor moves the boundary. Data is fetched where the application is trusted (the
server), writes travel as declared actions rather than ad-hoc browser requests, the
session becomes something the browser holds but cannot read, and access decisions are
made before a page is ever produced. Alongside that, the codebase adopts one published
directory contract so a contributor — human or agent — can tell from a file's path what
it is allowed to do, one file holds one thing, and a commit-time gate keeps all of it
true instead of trusting it to stay true.

**Nothing a visitor or an admin can see or do changes.** This is a structural change
measured by what stays identical, not by new capability. *One exception, added
2026-09-17:* a refusal that was silent, generic, raw or wrong now reaches the reader as
what it is (FR-016a, FR-016b, FR-019a, FR-019b).

## Clarifications

### Session 2026-08-13

- Q: Is `frontend/__test__/` a new test tier, or a relocation of the root `e2e/` Playwright suite? → A: A relocation. The root `e2e/` suite moves to `frontend/__test__/`; there is no second suite.
- Q: Does "API call always on the server side" ban only browser→Go API calls, or all browser-initiated fetching? → A: Only browser→Go API. TanStack Query survives, calling this application's own endpoints.
- Q: May a state-management library be added for `store/`, or must it use existing React capabilities? → A: ~~A library may be added (Zustand or equivalent).~~ **Superseded** by the final entry below, once the enumeration showed the store had nothing to hold. (The original answer also named Principle VI as the amendment target; the binding list is in fact Technology Stack — Frontend.)
- Q: Should the frontend gain a commit-time quality gate, and what should it run? → A: Yes — Husky and lint-staged running Prettier (write), ESLint, and the unit tests on every commit.
- Q: What rule decides a file is too big, and is it enforced automatically? → A: One exported component per file plus a hard 500-line ceiling, both enforced by lint, with documented exceptions for generated data and vendor-shaped UI primitives.
- Q: How should the existing helper modules in `lib/` be organised, given the contract's single `other.ts`? → A: Grouped by domain (`lib/event/`, `lib/order/`, `lib/ticket/`), matching how `types/` and `services/` are already organised. `other.ts` is not a literal file.
- Q: Should a state-management library still be adopted, given the store appears to have nothing legitimate to hold? → A: No — not adopted now. `store/` stays in the contract as a placement rule and arrives empty. The Constitution records the conditions for adopting one later, so a future addition needs no new amendment. (This supersedes the earlier answer admitting Zustand.)
- Q: Will the admin token be stored in an HttpOnly cookie rather than localStorage? → A: Yes — FR-006. Recorded here because it also settles the consequence: the cookie introduces cross-site request forgery exposure that the localStorage token did not have, now addressed by FR-006a–g.
- Q: Should `components/` be organised by domain as well? → A: Yes — `components/<audience>/<domain>/`, using the same domain vocabulary as `lib/`, `types/`, `schema/` and `services/`, rather than grouping by the page that renders them.
- Q: Should the session cookie use `SameSite=Lax` or `SameSite=Strict`? → A: `Lax`. It blocks the cross-site writes that CSRF depends on, while `Strict` would additionally bounce an admin through login on every inbound external link.
- Q: Does the route gatekeeper exclude public URLs from session checking? → A: Yes, and the requirement is now stronger than "permitted": public routes MUST NOT have a session evaluated at all, and the gatekeeper's scope MUST be declared rather than defaulting to every request including static assets.
- Q: Should the guest order-step redirects live in the middleware or in the server component that fetches the order? → A: The server component, before rendering. The gatekeeper owns authentication redirects only; data-dependent routing belongs with the data that decides it.
- Q: Should server-side logging and trace propagation be part of this specification, or a separate one? → A: Split. This one adds only the seam — structured server logging, trace-context propagation in the API wrapper, and a startup registration point (FR-005l–q). The collector, shipping, dashboards, retention and alerting are a separate specification.
- Q: Should the acceptance suite keep its own `package.json`, or share the frontend's? → A: Share it. **One** `package.json`, one dependency tree, one install, with the Playwright and database-driver dependencies as frontend development dependencies. (This supersedes the earlier decision to keep them separate — see FR-038c-i, which records which of that decision's three objections survived re-examination.)
- Q: Does the published API-address variable get replaced by a server-side one? → A: Yes (FR-005i), but the rename is the easy half: the *value* must change from a host-local address to a network-internal one, the two variables must coexist during the transition holding different values, the origin-deriving helper is deleted rather than renamed, and both test tiers reference it too (FR-005i-i–iv).
- Q: Should the route gatekeeper's file hold its logic, or only its entry point? → A: Only its entry point. `proxy.ts` contains the `proxy` function and its `config` export and nothing else; the session evaluation, expiry decoding and redirect construction live in a helper module under `lib/server/` (FR-033h).
- Q: May a server action be used to reach the ticketing API generally, or only to mutate data? → A: Only to mutate data. An action is a named operation over specific data — it validates its own input, authorises itself and invalidates the query keys it affected. **Made precise by FR-005b-i (2026-08-27):** an action cannot reach the browser's cache, so it *names* the keys its write affected and the browser applies them — the halves are split, not the requirement dropped. A general-purpose "call the API" action is prohibited, and **reads never travel through an action at all**: they belong to the server component that renders them, or to a read-only route handler (FR-014a).
- Q: Which callers may address the ticketing API? → A: Server components for reads, read-only route handlers where neither a page nor an action can host the response, and server actions **for mutations only**. All three go through the single server wrapper (FR-003); what the rule excludes is a read reaching the API by any route other than the component that renders it (FR-014a).
- Q: Should forms be bound to their action through the framework's form-action state, or keep the existing form library? → A: Keep the form library. React Hook Form owns form state, validation display and submission gating; the server action is called from its submit handler as a typed function. **This supersedes original rule 2 and the earlier FR-015.** The obligations it carried do not change — they are met by the library instead.

### Session 2026-08-18

- Q: Should the pre-commit hook stay as scoping check + runtime check + lint-staged + tests, or simplify? → A: **Simplify to `npx lint-staged` plus `npx vitest run`**, with the lint-staged patterns moved into `package.json`. The two guards (FR-049 backend-only scoping, FR-050 the missing-runtime message) are dropped; the test line is kept deliberately, because CI came out in the same session and this hook is now the only automatic trigger the unit suite has. See FR-044a.

- Q: After rebasing onto `main`, six of eleven guests were refused in the SC-021 scenario. Whose defect? → A: **Neither spec's alone — the gap between them.** `main`'s spec 018 hardened the API's default to ignore `X-Forwarded-For` entirely (correctly: a throttle keyed on a header any caller can set is not a throttle), while this spec forwards each visitor's address. Set alone, either is right; set together without `TRUSTED_PROXY_CIDRS` naming the application server, every visitor collapses into one bucket — exactly the failure Principle X describes. Recorded as FR-005c-i.

- Q: `main` injects `apiBaseUrl` into the browser at runtime; this spec and Constitution Principle IX forbid the browser knowing it at all. How should the rebase resolve that? → A: **Split them.** The API address stays server-only (FR-001, FR-005i, Principle IX) and its runtime-config entry is dropped. The **five QRIS values adopt `main`'s runtime injection**, replacing the `NEXT_PUBLIC_*` build arguments this spec used — see FR-005j-i.

- Q: Where do the surviving read hooks live, and at what granularity? → A: `hooks/<domain>/<one file per hook>` — per domain **and** per hook, e.g. `hooks/event/use-event-terms.ts`. **This supersedes `hooks/queries/`** in the requested contract and in FR-033e: the intermediate `queries/` level is removed, because with the admin hooks gone every surviving hook is a query and a directory that separates nothing is noise. ~~Filenames stay kebab-case, matching every other file in the tree.~~ **Superseded** — hook filenames are camelCase and match their export; see the final entry below. (Recorded because the earlier decomposition was reported complete when only the deletion half had happened — see FR-033e-v.)

- Q: How closely must a route's loading shell match the layout of the page it stands in for? → A: **Container geometry *and* primary arrangement — both.** A shell MUST reproduce its page's wrapper width, padding and alignment, and its page's top-level arrangement: grid versus stack versus split column, and a media band where the real card carries one. Inner text detail stays generic grey. "Framed at all" is no longer the bar — the defect observed was a stacked full-width list standing in for a three-column card grid, which frames the page and still jumps. See FR-024a.

- Q: Which routes must carry their own shell, given a route-group fallback covers several pages whose layout it does not match? → A: **A route MUST declare its own shell whenever its container geometry or arrangement differs from the fallback it would otherwise inherit.** The group fallbacks survive, but are redefined as the shell for the routes they genuinely match — a route they do not match is a defect, not a default. This keeps a framed first paint for a route added later, while making inheritance legal only where it is correct. See FR-024b.

- Q: May a shell show a fixed number of placeholder cards when the real item count is unknown? → A: **Yes — a fixed, conventional count is a shape, not a figure.** Each shell picks a constant that fills its arrangement (six grid cells, three list rows) chosen once and never derived from data. FR-025 bans *figures* — prices, remaining quota, order status, ticket state — and a grey tile states none of those. This settles the collision with the earlier "deliberately uniform" doctrine, which forbade repeated shapes on the grounds that they pretend to know the row count: they do not, because the count is a layout constant a guest cannot act on. See FR-025a.

- Q: When a route's *layout* fetches data, which shell covers that fetch? → A: **One that matches the layout's own chrome, declared at the segment above it.** A segment's own shell sits inside its layout and so cannot cover the layout's fetch; today every cold load of an event URL therefore paints the public group fallback — a stacked list — before the banner-and-sheet frame appears. The general rule: whoever fetches MUST be framed by a shell that corresponds to what they render. See FR-024c.

- Q: How is shell-to-page correspondence proven, so a later layout edit cannot silently desynchronise its shell? → A: **An acceptance scenario per shelled route**, capturing the shell's content-column box, loading the page, and asserting the box is unchanged and the arrangement did not change form. Behavioural rather than source-text comparison, so it catches the defect a visitor actually sees (the frame moving) and survives a card's interior being restyled. It sits in the acceptance suite because Principle VIII makes that the gate for anything a visitor can see; the existing unit sweep keeps its separate job of enforcing FR-025. See FR-024d and SC-005a.

- Q: Once `/` redirects to `/events`, should that redirect be permanent, and should the logo keep pointing at `/`? → A: **Temporary (307), and the logo points at `/events`.** The listing's address becomes `/events` and `/` forwards to it, reversing today's arrangement — but temporarily, so `/` stays reclaimable for a real landing page later; a permanent redirect is cached by browsers and crawlers effectively forever. Every link meaning "the event list" targets `/events` directly, the logo included, so nothing in normal use traverses the redirect at all. This reverses spec 008 US3, which made the grid the landing page. See FR-026b.

- Q: After the listing moves to `/events`, one loading file would serve two differently-shaped screens — which gives way? → A: **Neither: the listing moves into a route group.** `events/(list)/page.tsx` carries the grid with its own grid-shaped shell beside it, which leaves `events/loading.tsx` free to be the event-chrome shell that covers the journey layout's own fetch (FR-024c). A route group does not appear in the URL, so `/events` is unchanged, the journey keeps its shared layout and its countdown continuity, and both screens get a frame that corresponds to them. See FR-024e.

- Q: Once every public route carries its own shell, what should the group-level fallback look like? → A: **A neutral frame.** The page container's width and padding, a heading-sized block, and nothing claiming a grid, a list or a table. After this work it stands in for no existing route — `/` becomes a redirect, and the rest declare their own — so any shape it asserted would be a guess about a page nobody has written. It stays rather than being deleted (FR-024b) so a route added later paints a frame instead of a blank screen. See FR-024b.

- Q: Given "visitor" already names the person a ticket is issued to, should the route group keep that word for the audience too? → A: **Yes, and both senses are recorded rather than left to be discovered.** The non-admin audience is the **visitor**; the person named on a ticket is also a **visitor**, in the order domain. The two never meet — one is a route group and a component audience, the other is order data — and renaming the holder concept would reach into schema, types, form components and the API's own field names for a readability gain. See FR-028d.

- Q: Does the rename stop at the route group, or does `components/public/` become `components/visitor/` too? → A: **Everything.** `app/(visitor)` and `components/visitor/` use one word, both `import/no-restricted-paths` zones are repointed, and the governing documents are updated with them. A contributor should not have to learn that the route group and the component directory name the same audience differently — FR-028a's whole claim is that a file's audience is readable from its path, and two words for one audience breaks it. See FR-028e.

- Q: How should one `apiFetch` serve both destinations, given the server wrapper imports `next/headers` and holds the address lint forbids the browser touching? → A: **One name, two implementations, chosen by the import path.** `lib/server/api.ts` keeps `apiFetch` for the ticketing API; the browser's helper becomes **`lib/client/api.ts`, also exporting `apiFetch`**, with the same signature, over this application's own endpoints. Callers write `apiFetch(...)` everywhere and the directory they import from is what decides — so the boundary stays a path check lint can express (FR-005f), rather than a runtime branch in a module both sides could import. This replaces `lib/client/own-endpoint.ts` and its `ownEndpoint` name. See FR-003a.

- Q: For the gender list, does "prefetch" mean the server seeds the query cache, or that the browser fetches it on mount? → A: **The server seeds it; the browser hydrates it.** The server component fetches `/ticket/genders` and dehydrates it into the query cache the page ships with, and the select reads it through `useQuery` with an effectively infinite stale time. The dropdown is populated in the first paint, the browser issues no request for it, and it stays cached for the session. A read-only route handler exists as its refetch path so an evicted cache resolves rather than leaving the field empty. See FR-005a-i.

- Q: `useAction` has three consumers but only one is a form; what replaces the hook for the six non-form writes? → A: **Forms move to the form library; a hook survives for the writes that are not forms.** The visitor form drops `useAction` and takes its submitting state from React Hook Form. The remaining six — a resend-email button, a terms dialog, and four admin content-block cards — keep one shared hook, relocated under `hooks/` (FR-033e-vi). Inlining them would copy the synchronous double-submit guard six times, and that guard is what stops a double-click on the booking path creating two orders holding two sets of seats. See FR-015b and FR-015c.

- Q: The three hooks moving out of `lib/client/` belong to no domain — where under `hooks/` do they sit? → A: **`hooks/` root for cross-cutting, `hooks/<domain>/` for domain hooks.** Exactly the shape `lib/` already has, where the root holds query keys, constants and genuinely shared helpers while `lib/<domain>/` holds the domain ones. Nothing new to remember, and no hook has to be filed under a domain it does not belong to. See FR-033e-vi.

- Q: Should camelCase filenames apply only to hook files, or to every source file? → A: **Hooks only.** A file under `hooks/` is camelCase and matches its exported hook exactly — `useEventTerms.ts` exports `useEventTerms`. Everything else stays kebab-case. Hooks are the one file type whose export name is fixed by a language rule, so the correspondence is mechanical rather than a matter of taste; renaming the whole tree would be roughly 200 files and would bury the rest of this refactor in its own diff. **This supersedes the kebab-case half of the earlier hook-granularity decision**, for `hooks/` alone. See FR-033e-vii.

### Session 2026-08-26

- Q: Which of the server's reads should switch to TanStack Query's prefetch-and-hydrate flow? → A: **The ones whose value can change while the page is open.** The event listing, ticket types and quota, order detail and status, the admin lists, and the gender master list already named in FR-005a-i are prefetched on the server, dehydrated into the query cache the page ships with, and read through `useQuery`. A read whose value is fixed for the visit stays a plain server fetch passed as a prop. **Master reference data carries a long stale time**, not the general one. **Mutations are unaffected** — they remain Next.js server actions (FR-013, FR-014); nothing writes through TanStack Query. This narrows FR-005a rather than reversing it: the first paint is still server-produced, and what earns a hook is now a value that can change under the guest as well as a re-fetch without navigation. See FR-005r.

- Q: `components/ui/` holds generated icon data and a lookup map alongside its primitives — where should the non-components go? → A: **`components/` holds components; `lib/` holds data and helpers, icons included.** `icons-data.ts`, `brand-icons-data.ts` and the `BRAND_ICONS` map move to **`lib/icons/`**; `icon-picker.tsx` moves to **`components/icons/`**, which already holds the icon components. `components/ui/` is left holding only the vendor-shaped primitives its FR-033c exemption describes. Moving the data to `components/icons/` instead was rejected: it is still under `components/`, so it relocates the violation rather than ending it. See FR-028f.

- Q: Must every server-prefetched query also have a browser-callable read-only route handler, admin ones included? → A: **Yes — no handler, no hydration.** A hydrated query with no endpoint of its own has nowhere to refetch from once the browser owns it: on window focus or after a cache eviction it throws or hangs, leaving the screen stuck on data it cannot renew. FR-005a-i already required this for the gender list; generalising the pattern generalises the obligation. Admin handlers authorise against the session cookie before proxying and answer 401 without it, and stay read-only (FR-006d-i). The event listing, ticket types and quota, and the admin lists therefore gain handlers they do not have today. See FR-005r-i.

- Q: How long should server-hydrated data count as fresh before the browser may refetch it? → A: **Live reads 30 seconds; master reference data the whole session.** The client's `staleTime: 0` would make every hydrated query stale on arrival, so a cold load would fetch the same data twice and replace the server-rendered quota figure milliseconds later. A stated freshness window removes the duplicate request and still lets the focus refetch fire, since TanStack refetches on focus only when the entry is already stale. `staleTime: Infinity` was rejected for live data for the same reason in reverse: it would silently disable the focus refetch this change exists to add. See FR-005t.

- Q: What should a visitor see when a focus refetch returns data that changed under them? → A: **Refresh in place, and say something only when the new value invalidates the screen.** A ticket type gone to zero, a hold that has expired, an order that has already settled or been cancelled: the screen states it rather than silently swapping a figure and leaving an action that will be refused. Everything else updates without comment. The **payment screen is excluded from focus refetch** — settlement arrives over the held-open stream (FR-005g) and must have exactly one source — and no refetch may restart the journey countdown (spec 008 SC-001). See FR-005u.

- Q: Which routes must declare their own `not-found.tsx`, and how does a page reach it? → A: **The page raises `notFound()`; the route declares its own boundary when the inherited one does not fit.** No component returns an inline "we could not find that" panel in place of the page — the order screen and the confirmation screen both do today, inside a **200**. A route declares its own `not-found.tsx` whenever the dead end it can reach needs wording or chrome the inherited boundary does not give, and inherits where the inherited one is already correct: the same rule FR-024b established for loading shells, so the tree gains no second organising idea. Two outcomes stay separate — a **transient read failure** reaches the error boundary (FR-026), never `notFound()` — and the **wrong-event** dead end is raised like any other. See FR-026c.

- Q: The two order screens carry a duplicated `OrderUnavailable` panel and a duplicated `isMissing` check — where do they belong? → A: **The panel becomes the route's `error.tsx`; the check becomes one shared function.** A failed read is what an error boundary is for (FR-026), so the page stops catching it and lets it reach the boundary — which also means the failure screen is declared once for the segment instead of hand-rolled twice. The missing/failed classification moves to `lib/` beside the error type it inspects, because it is a property of the API's envelope rather than of either page. See FR-026d.

- Q: Where do test helpers live, now that one sits beside the route it supports? → A: **`lib/test/<domain>/`.** A fixture module is not a route, a component or a page — it is a helper, and `lib/` is where this contract puts helpers. Beside its subject it also reads as application code to anything scanning the tree, which is how a test-only module ends up imported by a page. `order-fixtures.tsx` and `checkout-view-fixtures.tsx` move; the tests themselves stay colocated with their subjects (FR-034), because that rule is about *tests*, not about the scaffolding they share. See FR-034c.

- Q: Should the gender master list still be seeded by the server, or fetched by the browser? → A: **Fetched by the browser, once, and held for the session.** This **supersedes the 2026-08-18 decision** that the server seeds it and the browser hydrates it. The list is master data: fetching it client-side costs one request per session and every later screen reads the cache, whereas seeding it costs a server round trip on **every** navigation that renders a form, for a list that cannot have changed. The cost of the reversal is stated rather than hidden: the select is no longer populated in the first paint, so **the dropdown carries a loading state** — which the earlier decision avoided by paying for the list repeatedly. It refetches only when stale, and being master data it does not go stale within a session. See FR-005a-ii.

- Q: The order-step forwarding rule is written out on four screens — where should it live? → A: **One pure function in `lib/`, four callers.** The three journey screens each decided for themselves, twice over: once on the server before rendering, once in the browser for the transitions the server cannot see. Four copies of one rule, each correct alone and each a place for it to drift — and the copies were **not** identical, since each screen inlined only the branches it thought it needed. The decision moves to `lib/order/order-step.ts` and takes the asking screen as an argument; **acting on it stays with the caller**, because a server component issues `redirect()` and a mounted client component calls `router.replace()` — one mechanism cannot serve both. See FR-010g.

### Session 2026-08-27

- Q: Should the acceptance suite's configuration files sit at the frontend root rather than inside `__test__/`? → A: **Yes — configuration moves up, test sources stay.** The two Playwright configurations, the suite's compiler configuration, its environment files and their templates, and its ignore file move to `frontend/`; `run-local.sh` moves to the existing `frontend/scripts/`. `README.md`, `specs/`, `support/`, `uat/` and the generated report and result directories stay in `__test__/`. The suite's README is the one file that cannot simply move — `frontend/README.md` already documents the application, so hoisting it would force a merge or a rename, which is a documentation decision rather than a configuration one. See FR-038f.

- Q: The suite's environment files collide by name with the application's once they sit at the frontend root — what should they be called? → A: **`.env.e2e`, `.env.e2e.uat`, and the templates `.env.e2e.example` and `.env.e2e.uat.example`.** The suffix matches the application's own `.env.uat` convention; `e2e` is not a `NODE_ENV`, so Next.js — which auto-loads `.env`, `.env.local` and `.env.<NODE_ENV>` and nothing else — never picks the suite's values up during `next dev` or `next build`; and the frontend's existing `.env*` rule keeps them out of version control while its `!.env.*.example` negation still commits both templates, so the rename costs no ignore-file change. A prefix form such as `e2e.env` was rejected for the opposite reason: it escapes `.env*` and would be committable by accident, with real values in it. See FR-038c-ii.

- Q: Where do the suite's ignore rules go, given a directory holds only one `.gitignore` and the frontend root's is occupied? → A: **Merged into `frontend/.gitignore` as a labelled section, patterns unanchored.** This **supersedes FR-038b-i**, which forbade the fold — but its stated fear is answered rather than realised: unanchored patterns match at any depth, so the suite's `node_modules/` rule covers a stray install inside `__test__/` that the application's anchored `/node_modules` misses today. Anchoring the merged patterns to `/__test__/` instead was rejected because the working directory is now `frontend/`: Playwright can drop `blob-report/` and `.playwright/` at the frontend root, which a suite-anchored rule sails past. See FR-038b-i.

- Q: What should the suite's compiler configuration be called at the frontend root, where `tsconfig.json` is the application's? → A: **`tsconfig.e2e.json`, standalone — no project reference.** It keeps describing a Node/Playwright program with no JSX and no DOM, so it still does not extend the application's, and `typecheck:e2e` still invokes it directly. Project references were examined and rejected on evidence rather than taste: they do not remove the second file, and a referenced project may not disable emit, so referencing this one from the application's `noEmit` config fails every `tsc -p tsconfig.json` and every `next build` type-check with **TS6310** (verified against TypeScript 5.9.3). Making it legal requires `composite` plus `emitDeclarationOnly` and an output directory of declarations nothing imports — and even then `tsc --noEmit -p tsconfig.json` passes without checking the suite, because only `tsc -b` walks the edge. The coupling costs a build failure and buys no coverage. See FR-038b-ii.

- Q: Is "configuration at the frontend root" a general rule or a one-off list of moved files? → A: **A general rule, published in the folder contract and carried into the governing documents.** Configuration for a tool invoked from `frontend/` lives at `frontend/`; `__test__/` holds test sources and generated output and nothing else. Left as a list, the next reporter configuration or plugin file has no stated home and the arrangement drifts back to the one being corrected — which is how the suite's tooling accumulated in `__test__/` to begin with. This is the same move the contract already makes for `store/`, kept as a placement rule even while empty so a later addition needs no new amendment. See FR-028g.

- Q: `main`'s sold-status breakdown arrives as `components/admin/sold-breakdown.tsx` and a type in `lib/types.ts` — two paths this refactor has abolished. Where do they go? → A: **Both to the ticket domain** — `components/admin/ticket/sold-breakdown.tsx`, and `SoldBucket` under `types/ticket/` beside the fields that carry it. `sold_by_status` is a field on `TicketTypeAdminView` and `PackageAdminView`, both already ticket-domain types, and both surfaces that render the breakdown are ticket-domain files. The order status is the axis the units are cut along, not the thing being described; filing it under `order/` would put an inventory display shape no order screen reads in the order domain. See FR-031a.

- Q: Does the admin event-detail page fall inside FR-005r's hydration scope, now that `main`'s per-status sold breakdown puts a guest-driven figure on its ticket-type and package rows? → A: **Split — the volatile inventory read is hydrated; the editable event record stays a prop.** The ticket types and packages for the event, with their quota and buckets, are prefetched and hydrated behind their own admin route handler; `EventAdminDetail`'s own fields remain a server fetch passed down. Hydrating the whole payload would put the record that `EventEditor` and `TicketTypeForm` are open forms over onto a query that refetches on window focus, and a refetch landing mid-edit is a hazard FR-005u does not address. See FR-005r-ii.

- Q: `main`'s new feature also claims the number `025`, forcing this spec's third renumber — what happens to the ~270 comments and lint messages that cite it by number? → A: **Renumber the directory to `026`, and cite this spec by slug, not by number.** 266 citations across 202 files still read "spec 023", which now names the merged `023-master-data-cache` — every one of them sends a reader to the wrong document, and the same already happened at 019. Numbers are stable for a **merged** spec and unstable for an in-flight one, so code cites this spec as `frontend-architecture-refactor FR-0xx` and a fourth collision costs nothing. See FR-054.

- Q: `main` rewrote the Constitution's derived-sold-count rule without bumping the version or writing a Sync Impact Report — does this rebase mint them? → A: **Yes — 6.5.0 → 6.6.0, with a report naming spec `025-sold-status-breakdown` as the trigger.** The commit narrowed binding text (a derived sold count must now be attributed per order status, never merged) and correctly updated `ARCHITECTURE.md`, `PRD.md` and `SCHEMA.md` alongside it; only the version bump and the report are missing. Left as it is, the file arrives carrying a rule no report explains and no version covers. See FR-042a.

- Q: FR-005u was written for guest screens, but FR-005r-ii has just made an admin screen hydrated — what happens when a refetch moves a row's quota while that row's form is open? → A: **FR-005u extends to admin: refresh in place, and state it on the affected row.** The quota field is written **absolutely** — it replaces remaining quota rather than being reduced by sales — so an admin who reads a figure, computes a new one and submits after guests have taken seats writes a number derived from a value that moved. That is FR-005u's own test ("the new value invalidates what you are looking at") applied to an operator instead of a guest. Silence is right for a read-only row and wrong for one with an open absolute-value form; suspending the refetch would leave the form quoting a figure known to be stale. See FR-005u-i.

- Q: Why is every route dynamically rendered, when several touch no request data at all? → A: **The root layout is the cause, and this refactor removes it and turns partial prerendering on.** `RuntimeConfigScript` calls the framework's `connection()` from the **root layout**, which opts *the whole application* out of prerendering — which is why the 404, the ticket-lookup screen and the admin validation screen are dynamic despite reading nothing. The reason for that call has since evaporated: the browser-visible configuration payload is now **empty** — the API address moved to the server under FR-001 and the QRIS fields retired with spec 020 — so the application re-renders every page per request to keep an empty object fresh. The injection is removed from the root layout and `cacheComponents` is enabled, which is what lets a route separate a shell that can be built once from a region that cannot — so FR-024's shell rule, and the whole of FR-025, describe something the build can actually emit. See FR-023a, FR-024f.

- Q: Both `experimental` blocks in the framework configuration — the server-action origin allowlist and the development fetch cache — are experimental. Can they be removed? → A: **Both removed; `cacheComponents` stays.** Being under `experimental` is where this major version files these two options, not a feature that was opted into, so that alone is not the argument — what carries it is that neither is doing anything. The origin allowlist only ever **widens** the check: it adds origins permitted beyond same-origin and cannot restrict, so removing it leaves the strictest setting the framework offers, which is exactly the stated policy that actions are invoked only by this application. It is also **already empty in every environment** — no environment file sets it and the compose default is blank — so its removal is a behavioural no-op, and the deployment working today is itself the proof that the header-mismatch case it guards does not apply. `cacheComponents` is kept, and kept deliberately: partial prerendering is the point, so that a request-time region can be isolated behind a React `<Suspense>` boundary instead of dragging its whole route into per-request rendering. See FR-006f, FR-024f, FR-024g.

- Q: With partial prerendering enabled, does every fetching route keep its `loading.tsx`, or do some move the boundary into the page as a `<Suspense>`? → A: **The page's static content decides.** Where a page has content worth building once — its heading, its frame, its fixed copy — the request-time read moves down into an inline `<Suspense>` so that content is prerendered and only the data region streams; `loading.tsx` is kept where the page is nothing but its data, and for navigation feedback. A fetching **layout** always takes its own boundary, because `loading.tsx` renders inside the layout and so cannot cover the layout's own await. This is what makes FR-024f pay: a route whose whole page sits behind a `loading.tsx` fallback contributes nothing to the static shell, so enabling partial prerendering while leaving all fourteen boundaries where they are would buy almost nothing. See FR-024, FR-024c, FR-024g.

- Q: Nothing in this project can see a route's rendering mode — the acceptance suite structurally cannot, since a prerendered shell and a per-request render are identical in a browser. How is it pinned? → A: **Both a lint rule and a build-output assertion.** The rule forbids a request-time API in the root layout, catching the known cause at edit time with an error that names it, in the manner of the four custom rules already wired. The assertion compares the build's per-route classification against a committed list and fails on any change, catching the class rather than the one cause — including causes nobody predicted. The second is the load-bearing half: the defect this session began with was one line in a shared file silently making every route in the product dynamic, and it passed the Go architecture test, four lint rules and the whole acceptance suite unnoticed. See FR-023b, FR-024h, SC-052.

- Q: Why does an admin write not invalidate the browser query cache, when every admin change should? → A: **It cannot, and the requirement was written as though it could — so the work splits in two: the action declares, the browser applies.** A server action runs on the server; the query cache lives in the browser, and there is no channel between them. `revalidatePath` invalidates the framework's own cache and `router.refresh()` re-renders server components; neither touches a `QueryClient`. What refreshes a hydrated admin screen today is an **implicit** side effect — re-rendering re-runs the prefetch, and the hydration boundary adopts entries whose timestamp is newer — which nothing asserts and which reaches only the keys that render happens to dehydrate. A grep confirms **zero** `invalidateQueries` calls on any admin path against **seven** admin hooks and **twelve** admin keys. An action therefore MUST **name** the keys its write affected, in its own result, and one shared helper applies them when the result returns. See FR-005b-i, SC-053.

- Q: Should a window focus always refetch live data, or only once the 30-second freshness window has passed? → A: **Always — the two settings are separable, which FR-005t said they were not.** That requirement coupled them on the grounds that the framework refetches on focus only for an entry already stale; that is true of `refetchOnWindowFocus: true` and **not** of `"always"`, which refetches regardless of staleness. Live reads take `"always"`; `staleTime` keeps its other and unrelated job, which is stopping a cold load from re-requesting what the server just rendered. Two behaviours that were emergent become stated: master reference data is switched off **explicitly** rather than by an `Infinity` freshness window that happened to disable it, and the payment screen keeps FR-005u's exclusion because settlement has exactly one source. See FR-005t, FR-005t-i, SC-054.

- Q: Partial prerendering breaks two admin acceptance scenarios — is it fixable, or does the flag come out? → A: **The flag comes out. FR-024f is reversed, and the reason is a documented framework rule, not a bug.** A dead end is decided by an API call, so it can only be decided *after* the static shell has flushed — and the framework's own documentation states that `notFound()` called once streaming has started returns **200**, because headers can no longer be modified. A correct 404 status and a static shell are therefore **mutually exclusive on every detail route in this product**, `/events/[slug]` included, which is public and shareable. That is precisely the harm FR-026a exists to prevent — a link that has gone reading to a crawler as a working page — so the two requirements cannot both hold. Weighed against a benefit that is a prebuilt shell instead of a per-request-rendered one, on a self-hosted container with no content-delivery layer in front of it, the flag loses. A second failure is left unexplained and did not need to be: navigating away from the admin dead end fetched its destination successfully, received 200, logged no error, and never committed. **What was kept is the part that was actually wanted**: the `<Suspense>` boundaries isolating request-time reads (FR-024g) are independent of the flag and remain. See FR-024f.

- Q: Should the acceptance suite's browser runner start the frontend as a production build by default, rather than as a development server? → A: **Yes — and it MUST rebuild on every run.** FR-005k's precondition is met: the API address is read at start-up now (FR-005j-i), so nothing is baked into the bundle and a built server can be pointed at the suite's own API port. The config already settles the freshness question one entry above the frontend's: the Go API runs as `go run ./cmd/api` precisely because it "rebuilds on every start, which keeps the suite honest about testing the working tree rather than a stale binary" — the same argument, unchanged, applied to the frontend. Reusing a build already on disk would let the gate pass against code the developer has since edited, which is the green-because-nobody-looked failure Principle VIII names. `reuseExistingServer` stays true outside CI, so a hand-started server on the suite's port is still adopted for repeat runs. See FR-005k, FR-038g.

- Q: Once the frontend is fast enough to trip the shipped rate limits, how should the suite keep ordinary guest scenarios from being refused? → A: **Give each test its own client identity; the shipped thresholds stay in force.** *(Answered as "per spec file" and corrected to "per test" during implementation, on measurement: the per-file form was built and changed nothing, because the pooling is within a file rather than across files. See FR-038g-i.)* The cause is already named in the runner's own configuration — "every request in a local run arrives from the same address" — so a production server does not create the collision, it merely stops hiding it. The two halves of the mechanism are wired and verified already for SC-021: the frontend runs with proxy headers trusted and the API trusts loopback to assert them, which is how that scenario gives eleven guests eleven addresses. Extending it so that each spec file draws its own identity stops allowances pooling across unrelated scenarios, which is the isolation the Constitution's "Both throttling modes" bullet requires in its own words. **Rejected:** defaulting throttling off, which is what `run-local.sh` does today — the Constitution says every scenario that is not itself about a refusal MUST run in both modes, so a default gate with throttling off exercises the shipped thresholds nowhere; and raising the main API's thresholds for the suite, which would contradict FR-022's reason for keeping them shipped. See FR-038g-i.

- Q: Should a way to run the suite against the development server survive as an opt-in, or should that path be removed entirely? → A: **Kept, as an explicit named opt-in that is never the default.** The suite already expresses its variations as named switches on the run's mode rather than as forks in the configuration — `E2E_CACHE_ENABLED` and `E2E_RATE_LIMIT_ENABLED` both work this way — and a development-server run stays genuinely useful for iterating on a spec while editing the component under it, which is the one thing a rebuild-every-run default is bad at. The hazard it carries is not the mode existing but someone believing they ran the gate when they ran the fast one, and that is answered by making the mode visible in the run's own output rather than by deleting the path. Removing it outright was rejected for making every debug iteration pay a full build; leaving it as the default for the debug and headed invocations was rejected for creating two defaults to remember. See FR-038g-ii.

- Q: Should the suite's production build write to its own output directory, or share `.next` with the application? → A: **Its own output directory.** The collision is already a known defect in this repository rather than a predicted one: a production build and the development server share `frontend/.next`, and running one after the other makes the frontend answer **404 for routes that exist** — a symptom that reads as a routing regression and is not one. Building by default turns that from an occasional accident into every run, and widens it to two more writers, `next build` used as the typecheck of record and the route-mode build check. Separating them costs one ignore-file entry and one configuration field, and buys nothing back for sharing: the suite rebuilds every run under FR-038g, so there is no warm output to preserve. See FR-038g-iii.

- Q: Once the Playwright configuration builds and starts the frontend itself, what happens to `scripts/run-local.sh` and the `test:e2e:built` invocation? → A: **Both go; the configuration is the only definition.** The script exists solely to do what the configuration will now do by default, and it carries a hand-copied duplicate of that configuration's frontend environment block — including the five QRIS sentinels its own comment calls load-bearing, because spec 020's "the card shows none of this" assertion passes vacuously when they are unset. Two copies of a load-bearing block, kept in step by a comment, is a drift hazard whose failure mode is a green assertion that checked nothing. Deleting the script collapses the duplication instead of managing it. This **supersedes FR-038f**'s clause placing the runner under `frontend/scripts/`: that placement was correct for a script that had to exist, and the script no longer has to. See FR-038g-iv.

- Q: Where should the suite's own build output directory sit, given FR-038g-iii separates it from the application's `.next`? → A: **Inside `__test__/`, and ignored — not at the frontend root.** FR-038f already rules that `__test__/` holds the suite's generated output; a build directory is generated output, so this is the existing rule applied rather than a new one. It is also the safer of the two placements, for a reason found by running it: `next build` **rewrites the application's `tsconfig.json`**, injecting `<distDir>/types/**/*.ts` into its `include`. At the frontend root that entry is live, and it would pull the suite's generated route types into the program `next build` type-checks — the exact exposure FR-038b and FR-038b-iii exist to close. Under `__test__/` the application's existing `"exclude": ["__test__"]` neutralises it, because TypeScript's `exclude` filters `include`. Nothing else in the suite's tooling picks the directory up: `tsconfig.e2e.json` enumerates `specs/`, `uat/` and `support/` individually rather than sweeping the directory (FR-038b-ii). The ignore rule joins the labelled suite section of the frontend ignore file, **unanchored**, alongside `test-results/` and `blob-report/` (FR-038b-i). See FR-038g-iii.

### Session 2026-08-28

- Q: Should coverage act as a gate that fails when it drops below a threshold, or only produce a report for humans to read? → A: **A gate, and the commit hook is what pays for it.** A named script runs the unit suite instrumented and exits non-zero below the configured thresholds, and the commit gate runs *that* invocation rather than the bare one — **one instrumented run, not a plain run followed by a coverage run**, because the coverage flag does not select a different set of tests, it only instruments the same ones. Report-only was rejected for the reason FR-052 already records: with continuous integration withdrawn, nothing but this hook runs the unit suite unasked, so a number nobody is refused for is a number nobody reads. This **supersedes the 2026-08-18 decision's literal command spelling** — the hook is still two commands and still refuses on a failing test, but the test line is now the instrumented one, and the runner behind both lines changes with FR-062. What that session actually decided, a two-line hook anyone can read in five seconds, is untouched. See FR-055, FR-056.

- Q: Which files should count in the coverage denominator — every shipped source file, or only the ones a test imports? → A: **Every shipped source file, minus a stated exclusion list** — Next.js shells (`loading.tsx`, `layout.tsx`, `error.tsx`, `not-found.tsx`), `types/**` and `*.d.ts`, configuration and scripts, `__test__/`, and the test files themselves. Everything else counts whether or not a test reaches it, because the default of measuring only what tests imported reports its best numbers exactly where coverage is worst: 19 route handlers with 10 tested and 19 pages with 6 tested would contribute 22 invisible files. **The breadth half of this answer is not achievable in the runner this specification also adopts** — see the Bun clarification below — so it is delivered as two mechanisms rather than one: the exclusion list governs what coverage measures, and a structural rule governs what may exist without a test at all. See FR-057, FR-058.

- Q: What numbers should the thresholds be set to — the suite's measured coverage, or fixed conventional targets? → A: **Pinned to the measured baseline, rounded down.** The gate then fails only on a *regression*, which is the thing worth refusing a commit for. Fixed targets above where the suite sits would refuse every commit from the first day until the whole frontend is backfilled, which trains contributors into `--no-verify` — the bypass FR-052 already names as the weak point of a hook-only gate. Raising the bar later is a deliberate commit of its own. `thresholds.autoUpdate`-style self-rewriting was rejected specifically because this gate runs inside a commit hook: a run that rewrites its own configuration leaves an unstaged edit behind every commit. **Two metrics, not four** — see the Bun clarification below. See FR-059.

- Q: Does this add coverage to the frontend unit suite only, or to the backend Go suite as well? → A: **Frontend only.** `backend/scripts/test.sh` runs `go test -p 1` with no `-coverprofile`, so the gap is real, but it has a different runner, a different baseline and no commit gate to attach to. Folding it in widens a frontend specification past its subject and makes both halves harder to review. Recorded in Out of Scope rather than left unsaid. See FR-061.

- Q: What should the coverage run print and write, given it now executes on every commit? → A: **A machine-readable artifact by default, the human table on demand.** The intent is that a commit is not buried under a per-file table it will train people to ignore, while a threshold failure still leaves something to diagnose from. **The runner adopted in this same session offers two coverage reporters, `text` and `lcov`, and no HTML or summary reporter**, so the intent is delivered with the parts available: `lcov` is the configured default and the human-facing script adds `text`. The loss against the originally-answered form is the browsable HTML report; `lcov` still drives editor gutters and any later CI. See FR-060.

- Q: The chosen runner cannot report on a file no test imports — how is "untested files must be visible" preserved? → A: **By a structural rule, not by coverage.** The runner's own documentation states it: coverage tracks only files that are loaded, so a module with no test does not appear at all — and the number therefore *improves* as untested modules multiply. FR-034 already requires a unit test to sit beside its subject, so the inverse is cheap to assert: every non-exempt source module MUST have a colocated test file, enforced in the lint step FR-053 already owns, refusing the commit when a module has none. Coverage then honestly measures depth over what is tested; the structural rule measures breadth. Retaining the previous runner purely to keep the whole-tree denominator was rejected — it would leave two test frameworks in a repository whose stated direction is one toolchain. See FR-058, FR-063.

- Q: Does the production container move to Bun as well, or only the development toolchain? → A: **All of it.** The three build stages and the runtime stage all become `oven/bun:1.4-alpine`, `npm ci` becomes `bun install --frozen-lockfile`, and the standalone bundle is started with `bun server.js`. Stopping at the toolchain would leave two package managers and two runtimes to keep in step indefinitely, which is the condition the repository is already half in — `bun.lock` and `package-lock.json` both exist today. The cost is stated rather than glossed: the acceptance suite builds and serves a production build, so a Bun *build* is covered by the gate, but **nothing in this repository exercises the standalone server running under Bun**. That seam is reached only in deployment, on the payment path, so a container smoke check — build the image, start it, request a route — is part of this work rather than an afterthought. See FR-062, FR-066.

- Q: How should the 452 `vi.*` call sites across 64 files be converted? → A: **Rewritten to native `bun:test` primitives.** A compatibility shim keeping the `vi.` spelling was rejected on a specific failure rather than on taste: Vitest **hoists** `vi.mock` above a file's imports and `mock.module` is not hoisted, so a shim would register all 73 mock sites *after* the module under test had already been imported — tests that pass while mocking nothing, asserting against real implementations. Green-because-it-mocked-nothing is the same failure Principle VIII names in another tier. The mechanical majority is near-1:1 (`vi.fn`/`vi.spyOn`/`vi.restoreAllMocks`, 237 sites, become `mock`/`spyOn`/`mock.restore()`), and one small documented helper covers what the runner genuinely lacks — `stubGlobal` and `stubEnv` with their restores, 98 sites. Two areas need design rather than translation and are named so they are not discovered late: **`vi.resetModules`** (5 sites, no module-registry reset exists) and **fake timers** (19 sites, where the adopted runner's support is narrower). See FR-064.

- Q: Does the Playwright acceptance suite also run under Bun, or does Node stay a prerequisite for that tier? → A: **It runs under Bun**, on the maintainer's evidence: Bun 1.4 states "Playwright now runs on Bun … run your suite with `playwright test` and a `playwright.config.ts`". The claim is nonetheless **gated on the suite's own bar rather than on the release note** — the full suite green in **both cache modes**, which is what the Constitution already demands of every change — because the failure mode of getting this wrong is not a build error but a degraded acceptance gate, and Principle VIII makes that gate the pre-merge condition for everything else. If it does not clear that bar, Node is retained for this tier alone and the reason is recorded. See FR-065.

- Q: Does the migration also bump Next.js, given Bun states its build support against 16.3 and this repository is on 16.2.12? → A: **Yes — 16.3, with Turbopack and the React Compiler.** Bun 1.4 names the combination it supports ("`bun --bun next build` works on Next.js 16.3 with Turbopack and the React Compiler"), and once Node is out of the image there is no second build path to fall back to, so tracking the stated-supported configuration is worth more than staying on the older minor. The consequence is accepted deliberately: this enlarges an already-large refactor with a framework bump and two build-pipeline changes, so a red acceptance run has more than one suspect, and the landing order MUST separate the version bump from the runtime migration so the suspects can be told apart. See FR-067.

### Session 2026-09-17

Trigger: a ticket-type save whose admission window fell outside the event's dates showed **nothing**. The API refused with `400001` and attached the parent event's dates as `data`; `actionFailure` read those date strings as field messages, filed them under `event_start_date`/`event_end_date` — names no input carries — and, having found "field errors", dropped the API's sentence. An audit of every form found the same silence, or a generic line in place of the API's reason, on the free registration form, the leaderboard duration and point adjustment dialogs, the create-user wizard, and elsewhere.

- Q: When the server rejects a submission, what should guarantee the user sees why — a fix to the backend's error format, a catch-all in every form, or both? → A: **Both.** The API's validation `data` becomes strictly a map from submitted field names to readable sentences, and the frontend stops depending on that being true: the action keeps the API's message beside any field errors, and every form shows whatever did not land on a visible input in an alert inside the open form or dialog. Backend-only was rejected because the next mismatched field name would be silent again; frontend-only because it would keep rendering context values (dates, ids) as if they were messages. Patching the audited forms one by one was rejected for both reasons. See FR-016a, FR-016b.
- Q: When the backend refuses for a business reason that has no registered error number, or refuses on permission (403), should the user see the backend's own sentence? → A: **Yes — by registering, not by loosening.** Every declared error code gets its own number *(read at planning as "a registered number", shared groups kept — see FR-019a and research R50)*, the user-facing ones (including `FORBIDDEN`) join the frontend's list of messages safe to show, and a backend test fails when a declared code has no number. Found unregistered and reaching the user as "Something went wrong": `SLUG_NOT_UNIQUE`, `EVENT_HAS_ORDERS` (raised as a 400 although its comment says 409), `PACKAGE_COMPOSITION_LOCKED`, `ORDER_NOT_PAID`. This is the third time — `apperr.go` records two earlier ones — so the test is the point, not the list. Showing every 4xx message was rejected: the 4xx set includes framework and parse text ("Invalid request body.", "rate limit exceeded") that FR-019 deliberately keeps off the screen. See FR-019a.
- Q: Should this fix also cover the forms that show the *wrong* message, and the three defects the audit found that are not about displaying errors? → A: **The wrong messages, yes; the other three, no — each is recorded as its own fix.** The wrong messages share the root (how a refusal becomes what the reader sees) and the same tests. The other three need a permission-route change, a migration with its `SCHEMA.md` update, and new server-side validation — different review, and folded in they would give a red acceptance run more suspects than it can separate. See FR-019b, Out of Scope.
- Q: How should we prove that every form shows an error that doesn't land on an input, including forms written after this fix? → A: **One shared piece, a lint rule that requires it, and acceptance scenarios for the reachable paths.** A single form-error alert (component or hook) owns FR-016b; a rule in `frontend/eslint-rules/` refuses a form that handles a server action's result without it; the shared piece is unit-tested; and each audited path the real interface can reach gets an acceptance scenario seen failing first (Principle VIII). A scenario per form was rejected — most forms cannot be driven into an unmatched refusal through the real API without contriving state, and scenarios would still prove nothing about the next form. Scenarios alone were rejected for that same last reason: the free registration form and the leaderboard dialogs drifted after their flows were covered. See FR-016c, SC-064.
- Q: When a ticket type's admission or sales dates fall outside the event, what should the admin see, and should the date picker stop it happening? → A: **The error sits under the range that caused it and names the event's dates; the picker also bounds hours on the event's first and last day.** Shown under "Event Start - End" or "Sales Start - End" as *"Must fall within the event: {start} — {end}"*, dates formatted as the form already formats them. *(Planning, research R56: the separator is the range control's own " — ".)* The server check stays authoritative: a window stranded by an event reschedule cannot be prevented by any picker, and editing any field of such a ticket type must still say why it was refused. See FR-016d.

## User Scenarios & Testing *(mandatory)*

The primary actors here are the people who build and operate this product — contributors
and coding agents working in the repository, plus the operator who is accountable for the
admin console's security. Ticket buyers and admins appear throughout as the constituency
whose experience must be *preserved*; every story below is failed, not passed, if their
journey changes.

### User Story 1 - The browser never talks to the ticketing API (Priority: P1)

A ticket buyer opens an event page. The page arrives already containing the event, its
ticket types, and their live remaining availability, rendered by the server. The browser
makes no request to the ticketing API's origin — not for the event, not for availability,
not for the order it later creates. Everything it needs, the application server fetched
on its behalf.

**Why this priority**: This is the rule the other six depend on. While data fetching
lives in the browser, pages cannot be server components (rule 5), there is nothing for
`loading.tsx` or a prerendered shell to wrap (rule 6), and the API base URL plus every
credential must be shipped in the bundle. It also removes the largest present security
exposure: the admin bearer token is currently readable by any script on the page.

**Independent Test**: Load every public and admin route with the browser's network panel
recording, and assert that no request targets the ticketing API's origin. Separately,
disable JavaScript and confirm read-only content still renders. Both are observable
without knowing how the change was implemented.

**Acceptance Scenarios**:

1. **Given** a published event with remaining quota, **When** a guest opens the event
   page, **Then** the delivered HTML already contains the event name, its ticket types,
   and their availability, and the browser issues zero requests to the ticketing API.
2. **Given** the same page, **When** it is loaded a second time immediately after an
   admin reduced that ticket type's quota, **Then** the figure shown is the post-change
   one — the server-side fetch is not allowed to serve a stale inventory number.
3. **Given** an admin viewing the order list, **When** the page is delivered, **Then** no
   access credential appears anywhere in the HTML, in the JavaScript bundle, or in
   storage the browser's scripts can read.
4. **Given** the ticketing API is unreachable, **When** a guest opens an event page,
   **Then** an error state is rendered by the server rather than an empty shell that
   never fills in.
5. **Given** an event page whose ticket types and availability the server prefetched and
   hydrated, **When** it first paints, **Then** the browser issues **no** request for that
   data at all — not to the ticketing API, and not to this application either: it reads
   the cache the page shipped with (FR-005r, SC-048).
6. **Given** that page left in a background tab past its freshness window, **When** the
   guest returns to it, **Then** the availability shown refreshes without a navigation,
   every request that refresh made targeted this application's own origin, and a ticket
   type that sold out meanwhile **says so** rather than silently changing its number
   (FR-005t, FR-005u).
7. **Given** the payment screen, **When** the guest backgrounds it and returns, **Then**
   **no** status refetch is issued and settlement still arrives over the held-open stream
   — one source, not two (FR-005g, FR-005u).

---

### User Story 2 - The session is enforced before a page is built (Priority: P1)

An admin whose session has expired requests `/admin/orders`. They are redirected to the
login screen without the orders page ever being generated or sent. After signing in they
land back on `/admin/orders`, not on the admin home. A guest who requests the same URL
gets the same redirect, and at no point does any fragment of admin content reach them.

**Why this priority**: Today the guard is a client effect, so admin route code is
delivered to anyone who asks and the redirect happens only after React mounts. Moving the
decision ahead of rendering is what makes rule 7 meaningful, and it is a prerequisite for
rule 5 — a server-rendered admin page has no effect in which to check a session.

**Independent Test**: Request each protected route with no session, with an expired
session, and with a valid one, observing only the HTTP responses. The redirect must be
in the response itself, not produced by script afterwards.

**Acceptance Scenarios**:

1. **Given** no session, **When** `/admin/orders` is requested, **Then** the response is
   a redirect to the login screen carrying the originally requested path, and no admin
   page content is transmitted.
2. **Given** a session whose expiry has passed, **When** any protected admin route is
   requested, **Then** the response redirects to the login screen and states that the
   session expired, and the stale credential is discarded.
3. **Given** a valid session, **When** the login screen is requested, **Then** the admin
   is sent to the admin area instead of being shown a second login form.
4. **Given** an admin signs in successfully after being redirected from `/admin/orders`,
   **When** the sign-in completes, **Then** they arrive at `/admin/orders`.
5. **Given** an admin signs out, **When** any protected route is requested afterwards,
   **Then** it redirects to login — including in a second browser tab that was open at
   the time.
6. **Given** the public routes, **When** they are requested with no session, **Then**
   they render normally: the guest purchase journey requires no account (Constitution
   Principle VI).

---

### User Story 3 - Writes travel as server actions with useActionState forms (Priority: P2)

A guest fills in the holder forms on an order page and submits. The submission is handled
on the server; validation failures come back attached to the fields that produced them,
with the guest's typed values still in place; the submit control is unavailable while the
submission is in flight, so a double-click cannot create two orders. An admin creating an
event experiences the same shape.

**Why this priority**: It depends on US1 and US2 being in place, and it is the largest
mechanical surface of the refactor (every form in the product). It delivers real value on
its own — pending state and error placement stop being hand-rolled per form — but the
architecture is already sound without it.

**Independent Test**: Exercise each form's success path, its field-validation-failure
path, and its server-rejection path, and confirm identical behaviour to today. Submitting
with JavaScript disabled is the sharpest check that the write genuinely happens on the
server.

**Acceptance Scenarios**:

1. **Given** a holder form with an invalid phone number, **When** it is submitted,
   **Then** the error appears against the phone field, every other entered value is
   preserved, and no order is created.
2. **Given** a valid holder form, **When** it is submitted, **Then** the order is created
   exactly once and the guest advances to the payment step.
3. **Given** a form mid-submission, **When** the submit control is activated again,
   **Then** nothing further is sent.
4. **Given** the API rejects a write with a business error (quota exhausted, terms
   changed, order expired), **When** the form is submitted, **Then** the guest sees that
   specific message rather than a generic failure.
5. **Given** a write succeeds, **When** it changes data shown elsewhere in the product,
   **Then** the affected views reflect the change without a manual reload.

---

### User Story 4 - Every page arrives with a shell, never a spinner-only screen (Priority: P2)

A visitor on a slow connection sees the page's frame — header, layout, the parts that do
not depend on live data — immediately, with the data-dependent regions filling in behind
a placeholder that matches their eventual shape. They never face a blank screen or a
full-page spinner while the application decides what to show.

**Why this priority**: This is the payoff a visitor actually perceives from US1. It is
separable because a correct server-rendered page without a streamed shell is still a
correct page, just a slower-feeling one.

**Independent Test**: Load each route with the network throttled and record what is
painted first. A frame with shaped placeholders passes; a blank screen or a centred
spinner covering the whole viewport fails.

**Acceptance Scenarios**:

1. **Given** a throttled connection, **When** any route is opened, **Then** the first
   paint contains the page frame and shaped placeholders, not an empty document.
1a. **Given** any route with a shell, **When** the shell paints and is then replaced by
   the real page, **Then** the content column keeps the same width, padding and
   alignment across the swap, and the arrangement does not change form — a grid does not
   become a stack, a narrow column does not become a wide one (FR-024a).
2. **Given** a page whose prerendered portion is served ahead of its data, **When** it is
   delivered, **Then** that portion contains no availability figure, no price, no order
   status and no ticket state — live inventory and payment state are never baked into a
   reusable shell (Constitution Principle VII: the cache is never authoritative for
   inventory).
3. **Given** a page whose data fetch fails, **When** it is rendered, **Then** the
   placeholder resolves to an error state, not an indefinite placeholder.

---

### User Story 5 - A contributor can tell what a file may do from where it sits (Priority: P3)

A contributor — or a coding agent — opening the repository finds one documented directory
contract and can place a new file without asking: server-only helpers in one place,
browser helpers in another, validation schemas in a third, server actions grouped by the
operation they serve, admin components physically separated from public ones. A file in
the wrong place is caught mechanically, not by a reviewer noticing.

**Why this priority**: It is the request's stated subject and it compounds every future
change, but it delivers no observable behaviour on its own, and the rules above are what
make the folders mean anything.

**Independent Test**: Check the tree against the published contract, and confirm the
check runs in the same automation that runs the tests — so it fails a build rather than a
code review.

**Acceptance Scenarios**:

1. **Given** the published contract, **When** the frontend tree is inspected, **Then**
   every source file sits under a directory the contract names, and every directory the
   contract names exists or is documented as intentionally empty.
2. **Given** a server-only helper, **When** it is imported by a browser component,
   **Then** the violation is reported automatically.
3. **Given** an admin-only component, **When** it is imported from a public route,
   **Then** the violation is reported automatically.
4. **Given** a new unit test, **When** it is added, **Then** it sits beside the file it
   targets, and a test placed elsewhere is reported.
5. **Given** a file that declares a second exported component, or one that grows past 500
   lines, **When** it is committed, **Then** the commit is refused locally and the same
   violation is refused by continuous integration.
6. **Given** a contributor looking for one component, **When** they search for it,
   **Then** they find a file named for it rather than a 673-line module that also
   contains five others.

---

### Edge Cases

- **Live inventory versus a prerendered shell.** The Constitution requires event list and
  quota reads to bypass aggressive caching. A prerendered page shell is by definition
  reusable across visitors. Quota, price, order status and ticket state therefore may not
  appear in it — they belong to the dynamically rendered region. A shell that captures a
  stale availability number offers a guest tickets that are gone.
- **A session that expires between page delivery and form submission.** The page was
  built for an authenticated admin; the write arrives without a valid session. The write
  must be refused, the admin returned to login with the expiry stated, and no partial
  change committed.
- **A write request the admin never made.** With the credential in a cookie, a page on
  another site can cause the admin's browser to send an authenticated request. The request
  must fail on its origin, not on its credential — the credential will be perfectly valid.
- **A write invoked without the interface.** Server actions are reachable endpoints. One
  called directly, with a crafted payload and no page involved, must be authenticated,
  authorized and validated exactly as if it had arrived from the rendered form.
- **A deployment behind a proxy.** The origin check compares the request's origin against
  the host it believes it is serving. Where a proxy rewrites that, the permitted origins
  must be configured — the failure is invisible in development and total in production.
- **A guest returning to an order that moved on without them.** They left the payment
  screen open, the hold expired, and they come back. The order is terminal but unpaid, so
  no redirect fires and no success screen appears; they are told what happened where they
  stand. The same applies to an order settled in another tab — that one *does* forward, to
  confirmation.
- **A guest opening an order link under the wrong event's address.** The order exists but
  does not belong to that event. This is explained rather than silently redirected, so a
  wrong link is diagnosable instead of looking like it worked.
- **Session revoked in another tab.** A second tab holding an admin page must not keep
  working; its next navigation or write is refused.
- **JavaScript unavailable or still loading.** Read-only content must be present. Forms
  that submit before hydration completes must not be silently swallowed.
- **A server refusal naming a field the form does not render.** The API objects under a
  name no input carries — a mapping entry missing from the action, a key the form never
  had, or a value that was context rather than a message. The submission must not look
  like it did nothing: the objection is toasted (FR-016b, amended 2026-09-24).
- **Double submission.** Two rapid submits, or a resubmitted form after a back
  navigation, must not create two orders or two payments.
- **Long-running money flows.** The payment step watches for settlement that arrives via
  a gateway webhook. Whatever mechanism replaces today's browser polling must not hold a
  server render open waiting for it, and must not reintroduce a direct browser-to-API
  call. Settlement remains something only a webhook can cause (Constitution Principle IV).
- **The camera QR scanner and other genuinely browser-only capabilities.** Device APIs
  cannot move to the server; the rules must accommodate them explicitly rather than be
  quietly broken.
- **A route file that must remain interactive at its root.** Every existing interactive
  page must be re-expressed as a server page delegating to client children; any page that
  cannot be must be recorded as a deviation with its reason, per Governance.
- **Cookies in local development.** A session cookie configured only for secure origins
  is not sent over plain HTTP, which is how the app runs locally and in the acceptance
  suite. The configuration must work in both without weakening production.
- **The acceptance suite mid-refactor.** It drives the real browser and must stay green
  throughout, in both cache modes (Constitution Principle VIII) — including across the
  landing that relocates it, where a passing run is the only evidence the move preserved
  it.
- **The relocated suite inside the application it tests.** A browser-automation suite
  living under `frontend/` must not be swept into the application's unit-test run, its
  type-check, its production build, or its deployed image.
- **The commit gate meeting the relocated acceptance suite.** `frontend/__test__/` will
  hold Playwright specs inside the directory the frontend's lint and unit-test scripts
  cover. The gate must not try to run them, and the 500-line ceiling and one-component
  rule must apply to them on the same terms as any other source, or be exempted
  deliberately rather than by accident.
- **A formatter arriving mid-refactor.** The first formatting pass touches 141 files. If
  it lands interleaved with structural commits, no reviewer can tell a moved boundary from
  a moved brace.
- **A contributor who has not installed the hook.** Cloning the repository does not
  install a commit hook, and the hook can be bypassed deliberately. Neither case may let a
  violation reach the default branch.
- **A file that legitimately needs to be long.** The ceiling is a rule, not a law of
  nature; the exemption path must be explicit and reviewable rather than achieved by
  splitting a coherent module into incoherent halves to satisfy a counter.

## Requirements *(mandatory)*

### Functional Requirements

#### Data access boundary (rule 1)

- **FR-001**: All reads from the ticketing API MUST be issued by the application server.
  No browser-originated request may target the ticketing API's origin.
- **FR-002**: The ticketing API's base URL and any credential MUST NOT be embedded in
  the JavaScript delivered to the browser.
- **FR-003**: A single reusable server-side API wrapper MUST be the only place the
  ticketing API is called from, preserving today's error contract: a numeric envelope
  code, the API's message, and any detail payload, so callers keep branching on the
  contract rather than on message text.
- **FR-003a**: The browser's read helper MUST present the **same name and signature** as
  the server wrapper — `apiFetch`, in **`lib/client/api.ts`** — over this application's
  own endpoints. One vocabulary, two implementations, and the **import path** is what
  selects between them.
  - The two MUST NOT be merged into one module that decides at runtime. `lib/server/api.ts`
    holds the API address, reads the session cookie and imports request-scoped server
    APIs; a module importable from a client component puts all three one bundler mistake
    from the browser, and collapses FR-005f's lint gate from a path check into something
    no linter can express.
  - The client helper MUST NOT gain the ability to address the ticketing API by any
    argument, option or fallback. Its destination is this application, always.
  - The previous `ownEndpoint` name and its `lib/client/own-endpoint.ts` module are
    retired by this requirement, not kept as an alias — two names for one call is the
    confusion the rename exists to remove.
- **FR-004**: Reads of event lists, ticket types, packages and quota MUST NOT be served
  from any reusable render cache; each request MUST reach the API, which answers from the
  server-side cache the last committed write refreshed (Constitution, Technology Stack —
  Frontend; Principle VII).
  - The browser's query cache (FR-005r, FR-005t) is **not** such a cache and is not
    admitted as one. It is **per viewer**, discarded with the tab, and never shared between
    requests or between people — which is what "reusable" means here. The server render
    still reaches the API on every request; what the freshness window changes is only how
    soon the browser re-asks for a figure it already has.
- **FR-005**: Browser-initiated fetching remains permitted, but only against this
  application's own endpoints. TanStack Query is retained for genuinely interactive
  reads — payment-status watching, availability re-checks, admin list filtering and
  pagination — **and, per FR-005r, as the cache the server seeds for reads that can change
  while the page is open**. `hooks/<domain>/` remains part of the contract. No such hook may
  target the ticketing API's origin.
- **FR-005a**: Every read classified as one-shot — data needed once at page load — MUST
  move into its route's server-rendered fetch and MUST NOT retain a client hook. A client
  hook is justified only by a re-fetch that happens without a navigation.
  - **Narrowed by FR-005r**, not reversed. The fetch stays on the server either way; what
    FR-005r adds is that a read whose value can *change* while the page is open is no
    longer one-shot, because a window-focus refetch is precisely "a re-fetch that happens
    without a navigation". A read that genuinely cannot change during the visit is still
    one-shot, still server-fetched, and still MUST NOT acquire a hook.
- **FR-005a-i**: The **gender master list** was the first declared exception to FR-005a —
  FR-005r has since generalised the pattern — and it is an exception about where the value
  is *cached*, not about where it is *fetched*. **The seeding half is superseded by
  FR-005a-ii**; the caching half below still holds.
  The list is a fixed reference set — it does not vary by event, order, guest or time —
  so re-reading it on every navigation is work no screen benefits from.
  - The **server** MUST fetch it and dehydrate it into the query cache the page ships
    with, so the holder-forms screen's first paint already carries the options. FR-001 is
    untouched: the ticketing API is still addressed only from the server.
  - The select MUST read it through the shared query key (FR-005b) with a stale time long
    enough that navigating within a session does not refetch it.
  - A **read-only route handler** MUST exist as its refetch path, so an evicted cache
    resolves rather than leaving the field permanently empty. It is browser-callable and
    read-only (FR-006d-i).
  - The list MUST NOT also be passed down as a prop. Two sources for one list is two
    things that can disagree, and the prop is the one the query cache makes redundant.
- **FR-005r**: A read whose value **can change while the page is open** MUST be
  **prefetched on the server and hydrated in the browser**: the server component fetches it
  through the server wrapper (FR-003) into a request-scoped query client and dehydrates it
  into the page, and the component that renders it reads it through `useQuery` on the shared
  key (FR-005b). It MUST NOT also arrive as a prop — two sources for one value is two things
  that can disagree (FR-005a-i).
  - FR-001 is untouched. The ticketing API is still addressed only from the application
    server; hydration moves *where the value is cached*, not where it is fetched.
  - The reads in scope are, at minimum: the **event listing**, **ticket types and quota**,
    **order detail and status**, the **admin lists**, and the **gender master list**
    (FR-005a-i).
  - A read whose value is **fixed for the visit** MUST NOT be converted. It stays a server
    fetch passed as a prop, because a query key, a cache entry and a refetch endpoint buy
    nothing for a value that cannot move.
  - **Master reference data** — data that does not vary by event, order, guest or time —
    MUST carry a stale time long enough that navigating within a session never refetches it.
    Live data carries the general stale time instead (FR-005t).
  - **Mutations are out of scope.** Writes remain Next.js server actions (FR-013, FR-014);
    no write travels through TanStack Query, and this requirement adds no client-side
    mutation path.
- **FR-005r-i**: A read MUST NOT be hydrated unless a **read-only route handler on this
  application's own origin** can serve its refetch. The handler is the query's fetcher: it
  is what `useQuery` calls on a window-focus refetch, on a retry, and when the entry has
  been evicted from the cache.
  - Without one the query is hydrate-only, and the first eviction or the first focus
    refetch leaves the screen holding data it cannot renew — the failure FR-005a-i named
    for the gender list, now general.
  - The handler MUST reach the ticketing API through the server wrapper (FR-003) and MUST
    be **read-only** (FR-006d-i). It MUST NOT accept the API's address, a credential or a
    path from its caller.
  - A handler serving **admin** data MUST authorise against the session cookie before
    proxying and MUST answer **401** without a valid session. Hydration must not become a
    way to read admin data without a session.
  - Consequence to plan for: the **event listing**, **ticket types and quota**, and the
    **admin lists** have no such handler today and gain one under this requirement.
- **FR-005r-ii**: On the **admin event-detail** screen, FR-005r applies to the **inventory read only**. The event's ticket types and packages — their remaining quota and their per-status sold buckets — MUST be prefetched and hydrated behind **two** admin read-only route handlers, one per list (FR-005r-i); the `EventAdminDetail` record's own fields MUST remain a server fetch passed as a prop.
  - The reason the split falls here: quota and the sold buckets move because **guests** act, so the screen must be able to renew them without a navigation. The event's name, slug, dates and status move only because **this admin** acts, and their own write already revalidates the page.
  - `EventEditor`, `TicketTypeForm` and the package form are open forms over the editable record. A window-focus refetch that replaced it under a dirty form would discard typed input — a regression, and one FR-005u's "refresh in place" rule does not cover, because it was written for read-only screens.
  - FR-005r's no-two-sources rule binds the hydrated half: the sections MUST read ticket types and packages from the query, **not** from `event.ticket_types` as well. The embedded array stops being the sections' source.
  - **Two handlers, not one composite.** The ticket types and the packages are separate
    lists with separate upstreams, each already filtered by event. One handler serving both
    behind a single key would refetch the packages because a ticket type moved, and would
    make either list's failure the other's failure.
  - **Each** handler MUST authorise against the session cookie and answer **401** without
    one (FR-005r-i). Both are live reads and carry the 30-second window (FR-005t).
- **FR-005t**: Hydrated data MUST arrive **fresh**, for a stated window, and the window
  MUST be chosen per kind of data rather than left at the client's default.
  - **Live reads** — event listing, ticket types and quota, order detail and status, admin
    lists — are fresh for **30 seconds**. A cold load MUST therefore issue **no** browser
    request for data the server just rendered.
  - **Master reference data** — the gender list, and any later list that does not vary by
    event, order, guest or time — is fresh for the **whole session** (FR-005a-i).
  - **A focus MUST refetch a live read, whatever the window says.** The freshness window
    governs *mount*; it does not govern *focus*. Returning to a tab is the moment an
    operator forms a belief about what they are looking at, and a screen that declines to
    re-ask because it was last read twenty seconds ago is a screen that looks current and
    is not.
  - **This supersedes the earlier reading that the two settings are one decision.** That
    rested on the framework refetching on focus only for an already-stale entry, which is
    true of `refetchOnWindowFocus: true` and **not** of `"always"` — the latter refetches
    regardless of staleness. The settings are separable; the requirement had assumed a
    coupling that was a property of one option rather than of the library.
  - `staleTime` therefore keeps its **other** job, unchanged and still necessary: stopping
    a cold load from re-requesting data the server just rendered.
  - **Principle VII is not weakened by the window, and MUST NOT be read as loosened.** A
    quota figure the browser holds is a **display** value: no write is ever authorised
    against it. The API re-checks remaining quota inside the order-writing transaction, so
    a guest acting on a figure up to 30 seconds old is refused there exactly as they are
    refused today — the stale number can disappoint, it cannot oversell.
  - The current client default of `staleTime: 0` is superseded for hydrated queries. Left
    as it is, every one of them is stale on arrival: the browser re-requests it on mount
    and replaces the server-rendered figure milliseconds later, which is the duplicate
    fetch hydration exists to avoid.
- **FR-005t-i**: Two exclusions from FR-005t's focus refetch MUST be stated in the code
  rather than emerge from a freshness window.
  - **Master reference data MUST switch it off explicitly.** It is off today only as a side
    effect of a session-long window, and under `"always"` that side effect disappears — the
    gender list would begin re-reading on every focus, which is work no screen benefits
    from (FR-005a-i). The requirement was always that it be disabled; it now has to be
    disabled rather than merely behave as though it were.
  - **The payment screen keeps FR-005u's exclusion.** Settlement arrives over the held-open
    stream and MUST have exactly one source; a focus refetch would give it a second. This
    is unchanged, and is restated here because "always" reads like a rule without
    exceptions and this one is load-bearing.
  - An exclusion added later MUST be declared the same way. A screen that stops refetching
    because some window happened to lengthen is the failure this requirement exists to
    prevent, and it is invisible until someone is looking at a stale figure.
- **FR-005u**: A refetch that returns **changed** data MUST update the screen in place,
  and MUST state the change where the new value invalidates what the guest is looking at.
  - **State it** for: a ticket type whose remaining quota has reached zero while the
    screen was open, a hold that has expired, an order that has already settled or been
    cancelled. Swapping the figure silently leaves the guest looking at an action that
    will be refused, which is worse than the stale value was.
  - **Say nothing** for every other refresh. A refetch is not an event a visitor asked
    for, and narrating each one would be a visible change this refactor does not want.
  - The **payment screen is excluded from window-focus refetching**. Settlement reaches it
    over a held-open stream (FR-005g) and MUST have exactly one source; a second one can
    report a settlement twice, or report "not settled" after the stream has already said
    otherwise.
  - **No refetch may restart the journey countdown.** Its continuity across selection →
    checkout → payment is spec 008 SC-001 and follows from the layout staying mounted; a
    refetch that remounts it or resets its origin is a regression, not a refresh.
- **FR-005u-i**: FR-005u applies to **admin** surfaces as well as guest ones, and the case it MUST cover there is an **open form over a figure that moved**. When a refetch changes a ticket type's or package's remaining quota or sold buckets while that row's edit form is open, the screen MUST update in place **and** state the change on the affected row.
  - The reason this row is not an ordinary refresh: the quota field is written **absolutely**. It replaces remaining quota rather than being decremented by sales, so an admin who reads the remaining figure, computes a new allocation from it and submits after guests have taken seats writes an absolute number derived from a value that has already moved. `ticket_types.quota` is REMAINING quota, and a silent swap is how that gets miscounted.
  - The form's typed draft MUST NOT be discarded by the refetch. The query owns the displayed figures; the form owns what the admin has entered. Stating the change is what reconciles them — not overwriting the input, and not freezing the figure.
  - Every other admin refresh stays silent, as FR-005u already requires. A row with no open form states nothing.
- **FR-005a-ii**: The gender master list MUST be fetched **by the browser**, once per
  session, and held in the query cache for that session. **This supersedes the seeding half
  of FR-005a-i**: no server component prefetches it, and no page dehydrates it.
  - It is fetched through the read-only route handler FR-005a-i already required
    (`/api/ticket/genders`), so FR-001 is untouched — the browser addresses this
    application, never the ticketing API.
  - It MUST carry the **master** freshness window (FR-005t), so a navigation within a
    session never refetches it. A refetch happens only when the entry is genuinely stale
    or has been evicted.
  - The select MUST show a **loading state** while the first fetch is in flight. This is
    the stated cost of the reversal: seeding kept the dropdown populated in the first
    paint, and paid a server round trip on every navigation that rendered a form to do it.
    One request per session, and a visible wait the first time, is the trade taken
    deliberately.
  - The list MUST still not arrive as a prop (FR-005a-i). One source, and it is the cache.
- **FR-005b**: Query keys MUST be defined in one shared module so a server action's
  post-write refresh and a client hook's cache entry cannot disagree about what identifies
  a piece of data.
- **FR-005b-i**: A write MUST refresh the reads it affected **explicitly**. The action
  MUST return the keys its write invalidated, drawn from the shared module, and the browser
  MUST invalidate exactly those when the result arrives.
  - **The split is not a design preference, it is the only arrangement available.** An
    action executes on the server. The query cache is a browser object. Nothing the action
    can call reaches it: `revalidatePath` and `revalidateTag` invalidate the framework's
    own cache, and `router.refresh()` re-renders server components. The earlier
    clarification that "an action invalidates the query keys it affected" therefore
    described something no action can do — the action knows *what changed*, and only the
    browser can *act* on it, so the requirement is met by splitting those halves rather
    than by dropping either.
  - **What stands in for it today is an implicit side effect**, and it is why this is being
    written down. Re-rendering the page re-runs its prefetch and emits a fresh dehydrated
    payload, which the hydration boundary adopts where its timestamp is newer. That is real
    but accidental: nothing asserts it, it is a property of the query library's version
    rather than of this application, and it reaches **only** the keys the current render
    happens to dehydrate. An operator on the second page of a list holds an entry keyed on
    that page's query string, which the render need not have produced at all.
  - The gap is not theoretical: **no admin write invalidates any key**, while seven admin
    hooks read through the cache and twelve admin keys exist in the shared module for the
    express purpose of being invalidated.
  - The application of those keys MUST live in **one** place reachable from both write
    shapes — the form library's submit handler (FR-015) and the shared non-form hook
    (FR-015c). Neither may grow its own copy: FR-015c's "not six copies" is the same rule,
    and a key added to an action that some call sites apply and others do not is worse than
    one nobody applies, because it works on the screen the author happened to test.
- **FR-005c**: The application server MUST forward each visitor's originating network
  address to the ticketing API. **This is a defect the refactor introduces if it is not
  specified.** Once the application server is the only caller, every guest arrives at the
  API from one address, and the API's per-address protections — its rate limits and its
  cap of 10 concurrent payment streams per address — stop distinguishing visitors from one
  another. The observable failure is a guest being refused checkout because ten *other*
  guests are mid-payment. The API already reads a forwarded-address header and requires no
  change; the application server does not send one by default, so sending it is a
  requirement, not an assumption.
- **FR-005d**: With the application server now the only trusted caller, the API MUST stop
  accepting a forwarded address from anyone else. Today that header is honoured
  unconditionally, so any client can claim any address and evade the same per-address
  limits — a pre-existing weakness that this refactor is the right moment to close,
  because for the first time there is exactly one legitimate source for it.
- **FR-005c-i**: Forwarding and trust are **one setting in two places**, and a deployment
  MUST configure both or neither (found 2026-08-18 by SC-021, after rebasing onto `main`).
  The application server forwards the visitor's address (`TRUST_PROXY_HEADERS`); the API
  decides whose assertion it believes (`TRUSTED_PROXY_CIDRS`). `main`'s spec 018 made the
  API's default *ignore* the header entirely — which is correct on its own terms, since a
  throttle keyed on a header any caller can set is not a throttle — so setting only the
  first forwards an address the API then discards, and every visitor lands in one bucket.
  The failure has three properties that make it worth a requirement of its own: it produces
  **no error**, it appears **only under concurrent load**, and it looks exactly like the
  throttle working. SC-021 measured it as six of eleven guests refused with a burst of five.
  The acceptance suite therefore names loopback in `TRUSTED_PROXY_CIDRS` alongside its
  `TRUST_PROXY_HEADERS=true`, and any deployment putting a proxy in front MUST name that
  proxy's addresses the same way.
- **FR-005e**: The rule in FR-001 is a **browser** rule. It MUST NOT be worded so as to
  forbid the acceptance suite's own arrangement path, which calls the ticketing API
  directly from its test process — Constitution Principle VIII explicitly requires that,
  because those calls are also what invalidate the cache.
- **FR-005f**: The boundary MUST be enforced mechanically, not by prose. This project has
  precedent: the backend's domain isolation is enforced by a test rather than by review.
  At minimum, referencing the ticketing API's address outside the server-side helper
  directory MUST fail the lint step; the deployment SHOULD additionally stop publishing
  the API's port to the public network, so the rule is true by topology and not only by
  convention.
- **FR-005g**: The live payment-status stream MUST survive. Settlement currently reaches
  the browser over a held-open connection to the API, not by polling — there is no refetch
  interval anywhere in the application. Whatever replaces it MUST keep delivering
  settlement without the guest reloading, MUST NOT hold a server render open waiting for
  it, and MUST preserve the per-address stream cap's ability to tell guests apart
  (FR-005c).
- **FR-005h**: The payment QR image, which the browser currently loads directly from the
  API by address, MUST be served without the browser knowing the API's address, and MUST
  continue to be generated on demand rather than stored (Constitution, Technology Stack —
  No object storage).

#### Configuration and deployment consequences

- **FR-005i**: The ticketing API's address MUST become a **server-side runtime** setting,
  read from a non-published variable rather than a published one. Today it is a build-time
  value compiled into the browser bundle, which is why the deployment tooling refuses to
  build the frontend without being told the target environment first. That inversion MUST
  be carried through every place that encodes it — the container build arguments, the image
  definition, the deployment script's guard, and the README that documents the guard — in
  the same change. A build argument left behind produces an image that silently keeps
  calling the old address.
- **FR-005i-i**: **Renaming the variable is not sufficient; its value must change too.**
  Every local default today points at `localhost` on the API's port. That address is
  correct for a browser on the host machine and **wrong for the application server**, which
  reaches the API across the container network — from inside the frontend container,
  `localhost` on that port is the frontend itself. A pure rename therefore produces a
  deployment where every upstream call fails to reach anything. The deployed value MUST
  address the API by its service name. The exception is the UAT configuration, which
  already names a real external host reachable from both sides and needs only the rename.
- **FR-005i-ii**: The published variable and the server-side one MUST be allowed to
  **coexist during the transition, holding different values**. This is not a convenience:
  until every read has moved, some pages still fetch from the browser and genuinely need a
  browser-reachable address, while the server needs a network-internal one. Treating this
  as a single rename in a single commit forces every page to convert at once, which the
  landing sequence deliberately avoids. The published variable is removed only when no
  browser code reads it, and its removal is what proves FR-001 rather than merely asserting
  it.
- **FR-005i-iii**: The helper that derives the API's *origin* from its base address MUST be
  **deleted rather than renamed**. Its only caller builds the QR image's absolute address in
  the browser, and that becomes a proxied endpoint under FR-005h — so after the refactor
  nothing needs it. Carrying it forward under a server-side name would preserve a capability
  whose absence is the point.
- **FR-005i-iv**: The change MUST reach the **test tiers as well as the application**. The
  unit tier sets this variable in its own setup, and the acceptance suite passes it to the
  application server it launches — the latter inside the very configuration file that is
  also relocating (FR-038). Missing either leaves a suite that passes against a variable
  the application no longer reads.
- **FR-005j**: Browser-visible configuration that is **not** an API address MUST be
  preserved. Five published settings describe the payment code's merchant identity — the
  merchant name, registration number, terminal label, acquirer code and printed version.
  They have no API behind them and are legitimately browser-side. A sweep that removes
  published configuration wholesale would blank them, and because the payment instructions
  tell the guest to verify the merchant name before entering a PIN, blanking them defeats
  a security check while producing no build error. They MUST be explicitly retained.
- **FR-005j-i**: Those five settings MUST be delivered by **runtime injection**, not as
  `NEXT_PUBLIC_*` build arguments (clarified 2026-08-18, adopting the mechanism `main`
  introduced in `d659bd5`). The reasoning is `main`'s and it is correct: a `NEXT_PUBLIC_*`
  value is inlined into the shipped JavaScript, which welds an image to one environment —
  the artifact UAT signed off on can never be the artifact production runs, because
  promotion becomes a rebuild. The server reads these five from its own environment and
  writes them into the document; the browser reads them back.
  This **supersedes** the build-argument wiring this specification originally used. The
  underlying defect is the same one either way: an image built without the values renders
  a blank merchant name, silently defeating the check the payment instructions invite.
  **The API address is excluded from this mechanism.** It is not browser-visible
  configuration — FR-001 and Constitution Principle IX forbid the browser learning it at
  all — so it stays server-only and is dropped from the injected payload.
- **FR-005k**: Once the API address is no longer compiled into the bundle, the acceptance
  suite MUST run against a production build rather than a development server, **by
  default** — not through a separate opt-in script. It runs a development server today only
  because the address was baked at build time and could not be pointed at the suite's own
  API port. Removing that constraint lets the acceptance gate test what actually ships, and
  a gate that tests what ships only when someone remembers to ask for it is not the gate.
  The runner mechanics are FR-038g.

#### Server-side observability seam

This refactor makes server-side failures invisible: a request that today fails in the
browser's network panel will, afterwards, fail inside a process nobody is watching. The
requirements below add only the **seam** — the parts that are nearly free while the code is
being written and expensive to retrofit afterwards. Collection, shipping, dashboards,
retention and alerting are explicitly a separate specification (see Out of Scope).

- **FR-005l**: The application server MUST emit **structured** logs — machine-parseable
  records, not free text — to standard output, so the container runtime collects them
  without the application knowing where they go.
- **FR-005m**: Every call the server API wrapper makes MUST be logged with, at minimum, the
  route, the outcome, the numeric envelope code, and the duration. This wrapper is the
  single place every API call passes through (FR-003), which is what makes the obligation
  one implementation rather than one per call site.
- **FR-005n**: The server MUST propagate W3C trace context on every call to the ticketing
  API. This is nearly free and is why it belongs in this specification rather than a later
  one: the API **already accepts and forwards trace context unconditionally**, and its
  sampler is parent-based — meaning it was already written expecting an upstream service to
  become the trace root. Retrofitting propagation later means revisiting every call site a
  second time; adding it now costs a header on a wrapper being written from scratch.
- **FR-005o**: Log records MUST carry the trace and span identifiers under the **same field
  names the API already uses**, so records from the two services join on one key. Emitting
  correlation identifiers under different names produces two log streams that look
  correlated and are not.
- **FR-005p**: Logs MUST NOT contain personal data. The guest journey carries buyer and
  holder names, email addresses and phone numbers, and the natural instinct once calls move
  server-side is to log request and response bodies. Records carry identifiers, routes,
  status and timing; they MUST NOT carry holder or buyer fields, payment credentials, or
  session tokens. This is stated as a requirement rather than left to habit because the
  failure is silent, durable, and discovered by someone other than the person who caused it.
- **FR-005q**: A registration point for server-startup instrumentation MUST exist so the
  follow-up specification can attach an exporter without restructuring anything. It MUST NOT
  require a collector to be running: with none configured the application MUST start and
  serve normally, exactly as the API already does.

#### Session and route protection (rule 7)

- **FR-006**: The admin session credential MUST be held in a cookie that scripts running
  in the page cannot read — an `HttpOnly` cookie. Storing it in `localStorage`,
  `sessionStorage`, or any script-readable location is prohibited.
- **FR-006a**: **This exchange trades one attack for another, and both MUST be addressed.**
  A credential in `localStorage` is readable by any script but is never attached to a
  request automatically, so it cannot be abused by a cross-site forgery. A cookie inverts
  exactly that: unreadable by scripts, but attached by the browser to requests the user did
  not intend to make. FR-006 closes the first exposure and opens the second. The
  requirements below close the second; without them this refactor makes the admin console
  less safe, not more, and it would do so silently.
- **FR-006b**: The session cookie MUST use `SameSite=Lax`, so the browser does not attach
  it to cross-site write requests. `Strict` was considered and not chosen: it blocks the
  cookie on inbound top-level navigation as well, so an admin following a link to a
  protected page from an email or a chat message would bounce through the login screen
  every time, and FR-006c's origin check already covers writes independently.
- **FR-006c**: Every write MUST be a server action (FR-014), and the framework's
  origin-versus-host check on those actions MUST remain in force. This is the protection
  that covers mutations by construction: because FR-014 admits no other write path, an
  attacker's forged request fails the origin comparison before the action body runs.
- **FR-006d**: If any browser-callable endpoint other than a server action is introduced
  under FR-005, it MUST be read-only. Such endpoints receive **no** framework origin check.
  A mutating one would be exactly the hole FR-006c closes everywhere else, and MUST NOT be
  created; if one ever must exist, it MUST verify the request's origin itself.
- **FR-006d-i**: Such endpoints are a **third category** alongside server components and
  server actions, and the directory contract MUST give them a declared home. Two are known
  to be required and neither fits the other two categories: the live payment-status stream
  (FR-005g), which is a long-lived streaming response that no page render or action can
  host, and the payment QR image (FR-005h), which is a binary response the browser loads
  as an image. The contract as originally drafted had nowhere to put either.
- **FR-006e**: Every server action MUST authenticate and authorize **independently**, and
  MUST NOT rely on the fact that it was only rendered onto an authenticated page. An action
  is a reachable endpoint: anyone able to send the same request reaches it without passing
  through the interface. This is the application-level half of FR-012 — the route
  gatekeeper stops protected *content* being produced; it does not stop a protected
  *action* being invoked.
- **FR-006f**: A server action MUST be accepted only from this application's own origin.
  That is the framework's default and MUST be left as the default: **no origin allowlist is
  configured.**
  - **This requirement previously said the opposite**, and the reasoning it rested on was
    wrong. It held that a proxy in front of the deployment necessarily makes the browser's
    `Origin` disagree with the forwarded `Host`, so the allowlist had to name the external
    host or every admin write would break in production. The framework in fact compares
    `Origin` against **`x-forwarded-host` first, falling back to `host`** — so a proxy that
    forwards either header, which is the default or the documented convention for every
    common one, satisfies the check with no configuration at all. The mismatch arises only
    where a proxy rewrites `Host` to the upstream *and* sets no `x-forwarded-host`, and the
    correct repair for that is at the proxy.
  - The allowlist can only **widen** the check — it names origins permitted *in addition*
    to same-origin and cannot restrict anything. Absent, the check is at its strictest,
    which is what this requirement wants.
  - It was also already inert: no environment file set the variable and the compose default
    was empty, so every environment ran with an empty list. Its removal therefore changes
    no behaviour, and the deployment functioning today is evidence that the header-mismatch
    case does not arise here.
  - The environment variable MUST be removed from the deployment definition in the same
    change, rather than left passing a value nothing reads.
  - **FR-006g is not affected by this and MUST NOT be tidied away alongside it.** The
    action encryption key is unset by default too, and that default *is* dangerous — the
    resemblance is superficial.
- **FR-006g**: The key used to encrypt server-action closure variables MUST be set
  explicitly and MUST be stable across instances and across redeploys. This application is
  self-hosted and built as a standalone output, so the default per-build key would change
  on every deployment and differ between replicas — invalidating in-flight actions.
- **FR-007**: Route protection MUST be decided before a protected page is rendered. No
  markup, data, or code belonging to a protected route may be transmitted to an
  unauthenticated requester.
- **FR-008**: The gatekeeper MUST protect every admin route except the login route, MUST
  redirect an unauthenticated or expired requester to login carrying the originally
  requested path, and MUST state when the cause was expiry.
- **FR-009**: An authenticated requester of the login route MUST be redirected into the
  admin area.
- **FR-010**: Public routes MUST remain reachable with no session; the guest purchase
  journey MUST NOT require authentication (Constitution Principle VI).
- **FR-010a**: The gatekeeper MUST NOT merely permit public routes — it MUST **not
  evaluate a session for them at all**. Reading and validating a credential that public
  routes have no use for adds work to the single highest-traffic path in the product, and
  the constitution makes that path guest-first by principle rather than by preference. A
  guest browsing events has no session to check, and the correct cost of checking is zero.
- **FR-010b**: The gatekeeper's scope MUST be declared explicitly rather than left to the
  framework's default of running on everything. It MUST NOT run for static assets, images,
  fonts, or framework internals. The default is to intercept every request, so a scope
  left unstated is a session check on every asset the guest journey loads.
- **FR-010c**: The scope declaration MUST be verifiable, not merely written. Adding a new
  public route MUST NOT require remembering to exclude it, and a change that accidentally
  widens the gatekeeper over the guest journey MUST be caught by the acceptance suite
  rather than by a latency graph after release.
- **FR-010d**: The gatekeeper owns **authentication** redirects only — the login bounce,
  the return to the originally requested path, and the redirect of an authenticated
  requester away from the login route. Redirects that depend on **domain data** MUST NOT
  live there. The guest order journey's step routing is the case in point: it decides
  where a guest belongs from the order's own status, so it belongs to the server component
  that already fetches that order and MUST be issued before rendering. Placing it in the
  gatekeeper would fetch the same order twice per view on the product's highest-traffic
  path, and would put domain logic inside the component whose entire job is to know
  nothing about domains.
- **FR-010e**: That step routing MUST preserve today's behaviour exactly, including two
  decisions that are easy to lose in the move because they are expressed as *absences*:
  - **Terminal-but-unpaid orders are deliberately not forwarded.** An `EXPIRED` or
    `CANCELLED` order stays where it is and MUST NOT be sent to the confirmation screen.
    The journey ended without a purchase, and a success screen would misreport that to the
    guest. Only `PAID` forwards to confirmation, and only a live `PENDING` order forwards
    between the forms and the payment screens.
  - **An order reached under the wrong event's address is not redirected either.** The
    mismatch MUST continue to produce its own explanatory state rather than a silent
    forward, which would otherwise mask a wrong link rather than explain it.
- **FR-010f**: Because the redirect now happens before rendering, the guest MUST NOT see
  the wrong screen paint before being moved. Today the destination screen is decided after
  the order arrives in the browser, so the wrong step is briefly visible; that flash MUST
  be gone, and its absence is part of what makes this move worth doing rather than merely
  a relocation.
- **FR-010g**: The order-step routing rule MUST be **one** function, in `lib/`, taking the
  order and the screen asking, and returning the address to forward to or nothing.
  - Four screens carried a copy: the holder forms and the confirmation on the server, and
    the same two plus the payment screen again in the browser for changes the server cannot
    see. The copies had already diverged — each inlined only the branches its author
    thought that screen needed.
  - **Deciding** is shared; **acting** is not. A server component issues `redirect()`, a
    mounted client component calls `router.replace()`, and no single mechanism serves both.
    The function returns a destination and says nothing about how to get there.
  - The rule it holds is unchanged, including the two behaviours defined by what does not
    happen (FR-010e): an EXPIRED or CANCELLED order forwards **nowhere** even though it may
    still carry `payment_started`, and an order under the wrong event is a dead end rather
    than a forward (spec 007 FR-013).

- **FR-011**: Signing out MUST clear the session so that the next request to any
  protected route redirects, including from a browser tab opened before the sign-out.
- **FR-012**: The server-side gatekeeper MUST NOT be the only check. The API's own
  rejection of an invalid credential remains the security boundary; the gatekeeper is
  what stops protected content being produced.
- **FR-013**: The session cookie MUST function over plain HTTP in local development and
  in the acceptance suite while retaining transport protection in deployed environments.

#### Mutations (rules 2, 3)

- **FR-014**: Every write — create, update, delete, booking, checkout, agreement
  recording, admin CRUD, ticket validation, resend — MUST be performed by a server
  action. A write issued directly from the browser to the ticketing API is prohibited.
- **FR-014a**: A server action MUST be a **named operation over specific data**, never a
  general-purpose channel to the ticketing API. Concretely: an action MUST NOT accept an
  API path from its caller, and **reads MUST NOT travel through an action at all** — a read
  belongs to the server component that renders it (FR-005a) or, where neither a page nor an
  action can host the response, to a read-only route handler (FR-006d).
  The permitted callers of the server wrapper are therefore exactly three: a server
  component fetching what it renders, a read-only route handler for the two responses no
  component can host, and an action performing a mutation.
  This is what keeps the guarantees the other requirements depend on. An action that
  forwards an arbitrary path validates nothing, authorises only that a session exists, and
  invalidates no query keys — so FR-016's field errors, FR-019's business messages and
  FR-005b's post-write refresh all become things each call site must remember rather than
  things the boundary provides. It would also read, from the outside, exactly like the
  migration being finished.

- **FR-015**: Form state — values, client-side validation display, dirty and submitting
  state — MUST be owned by the existing form library (React Hook Form). The server action
  MUST be invoked from that library's submit handler as a **typed function**, receiving
  parsed values rather than raw form data.
  This supersedes the original rule pairing forms with the framework's form-action state.
  The reasons are that the admin console's forms already use the library throughout, that
  its resolver shares the very Zod schemas the actions validate against, and that a
  wholesale rebinding would rewrite eight working forms to obtain the same four guarantees
  the library already provides.
- **FR-015a**: The action MUST still validate what it receives against the shared schema.
  Client-side validation is a convenience for the person typing; the action is reachable by
  direct POST and cannot treat its argument as already checked (FR-006e).
- **FR-015b**: A **form** MUST take its submitting state, validation display and
  submission gating from the form library (FR-015). It MUST NOT layer a second
  action-calling hook on top: two sources for "is this submitting" is two things that can
  disagree while a guest is looking at the button.
- **FR-015c**: A write that is **not** a form — a button, a dialog confirmation, an
  inline card save — MUST go through one shared hook rather than an inlined transition at
  each call site. That hook MUST provide, in one place:
  - a **synchronous** in-flight guard. A pending flag alone cannot do it: two clicks in
    the same tick both read the stale value, both pass, and both fire — which on the
    booking path means two orders holding two sets of seats.
  - the action's own result returned to the caller, so the caller branches on the
    contract rather than on a flag the hook invented.
  - one failure message, so six call sites cannot word the same failure six ways.
  - a reset, so a reopened dialog starts clean rather than showing the last attempt.

  Whether the post-write refresh belongs to the same hook or a second one is an
  implementation decision, not a requirement — what MUST NOT happen is six copies.
- **FR-016**: Server actions MUST return field-level errors keyed to the **submitted field
  names**, and the form MUST surface them against the corresponding inputs — through the
  library's own error API, so a server-reported error and a client-reported one render
  identically.
- **FR-016a**: The API's `data` on a validation refusal (`400001`) MUST be a map from
  **request field names to sentences written for the person filling the form**, and nothing
  else. Context that explains a refusal — the parent event's dates, a current balance, a
  limit — MUST travel inside the message, never as `data` values a client could mistake
  for field messages. A refusal that concerns no single field carries no `data`. One
  documented exception to "request field names": `gender` (and `attendees[i].gender`) where
  the request field is `gender_id`, because the reader chose a gender, not an identifier
  (research R52).
- **FR-016b (amended 2026-09-24)**: No server refusal may leave a form unchanged. The action
  MUST return the API's message alongside any field errors rather than instead of them, and
  every form MUST show, **in a toast**, any error that did not attach to an input it renders
  — including a field error under a name the form does not have. FR-016 remains the intended
  path; this is the guarantee for when it misses. *Amended 2026-09-24 at the product owner's
  request: this read "in an alert inside the open form or dialog", and every such alert was a
  layout shift — a row action's grew the table row under the pointer, a card's pushed its
  list, a dialog grew as it answered. The same applies to every action's feedback, success
  included: a confirmation is a toast, never a block rendered into the page. A toast is still
  seen over an open dialog (the Toaster outranks every overlay, and Base UI leaves `aria-live`
  regions out of the `aria-hidden` a modal lays over the page), and it is still never handed
  to the page BEHIND a dialog to render — that is the failure the original wording prevented.
  Field errors placed on an input are unchanged, and stay beside that input.*
- **FR-016c**: FR-016b MUST be delivered by **one shared form-error piece** (component or
  hook — since 2026-09-24, the hook `useFormErrors`, which raises the toast itself) that every
  form handling a server action's result uses, and a lint rule in
  `frontend/eslint-rules/`, run by the commit gate (FR-053), MUST refuse a form that handles
  such a result without it. The shared piece is unit-tested for the unmatched-name case.
- **FR-016d**: A ticket type refused because its admission window falls outside its event
  (`checkEventWindowWithin`, spec 015 FR-005), or its sales window ends after the event
  (`checkSalesWindowWithin`), MUST show the refusal **under the offending range control** —
  "Event Start - End" or "Sales Start - End" — reading *"Must fall within the event: {start}
  — {end}"*. The two dates are the event's own, formatted and joined exactly as the range
  control displays a range; the form renders them from the event it already holds, since the API cannot know
  the reader's display time zone. This applies equally when the admin changed only an
  unrelated field of a ticket type stranded by an event reschedule. The range pickers MUST
  also bound the **time** on the event's first and last day, not only the day; the server
  check remains authoritative.
- **FR-017**: A failed submission MUST preserve the values the user entered. With form
  state owned by the library this is structural rather than something each action arranges:
  a rejected submission leaves the form untouched, and no action needs to echo values back.
- **FR-018**: A submission in flight MUST prevent a second submission of the same form,
  using the library's own submitting state.
- **FR-019**: Business errors returned by the API MUST reach the user as their specific
  message, not as a generic failure.
- **FR-019a**: Every error code the API declares MUST map to a **registered number** — one of
  its own, or a documented group it deliberately shares, as `400001` validation refusals and
  `404001` not-found refusals do — enforced by a backend test that fails on any declared code
  falling through to the status-only default. *(Planning, 2026-09-17, research R50: "its own
  number" in the clarification is read as "registered", not "unique". Splitting the shared
  groups would break frontend branches on `400001`, `401001` and `404001` and is not the
  defect that was reported.)* A code whose message is written for the reader — a business refusal
  or `FORBIDDEN` — MUST be on the frontend's list of messages shown verbatim. The generic
  line remains only for codes whose message describes the system rather than the user's
  situation.
- **FR-019b**: A refusal MUST NOT be reported as a different refusal. Specifically:
  - an expired or ended staff session is reported as that, never as "That password is not
    correct." on the change-password form;
  - a gate-keeper ticket read that fails for any reason other than an unknown ticket
    (permission, authentication unavailable, server or network failure) is never reported
    as "Ticket not recognised";
  - a visitor whose visitor identity is missing or expired is sent back to identify
    themselves, as the story mission form already does, rather than shown a generic line;
  - a throttled visitor surface uses the same worded throttle message booking uses, never
    the rate limiter's own text;
  - a value the API cannot parse is reported against its field in words (a fee value of
    `1,5`), not as "Invalid request body.";
  - two different refusals MUST NOT share one code where a form branches on the code — the
    leaderboard-link clash on social links currently borrows `SOCIAL_PLATFORM_ALREADY_LINKED`
    and names the wrong reason.
- **FR-020**: A successful write MUST cause every affected view to reflect the change
  without a manual reload.
- **FR-021**: Server actions MUST be organised under a dedicated directory, grouped by
  the operation they serve.
- **FR-022**: Validation schemas MUST live in one dedicated directory and MUST be the
  single definition shared by the server action and any client-side pre-validation.

#### Rendering (rules 5, 6)

- **FR-023**: Every `page.tsx` MUST be a server component. Interactivity MUST be
  delegated to client components the page renders.
- **FR-023a**: The **root layout MUST NOT reach for a request-time API** — not `cookies()`,
  not `headers()`, not `connection()` — nor render any component that does.
  - This is not a style rule, and it is the reason this requirement exists as a separate
    line rather than a clause of FR-023. A request-time API in the root layout opts **the
    entire application** out of prerendering, every route at once, and it does so
    silently: the build reports each route as dynamic with no indication that one shared
    file decided it for all of them. No page can opt back in.
  - It was doing exactly that. The root layout rendered `RuntimeConfigScript`, which calls
    `connection()` so the container's environment is read at start-up rather than frozen
    in at build time — sound reasoning for a payload that has values in it. That payload
    is now **empty**: the API's base URL moved to the server under FR-001, the QRIS frame
    fields retired with spec 020, and nothing in the application reads the injected global
    back. The cost of keeping `{}` current was every route in the product.
  - The component is therefore **removed from the root layout**. `lib/runtime-config.ts`
    stays, unrendered, as the seam it is documented to be — the injection point, the
    `<` escaping and the resolution order are what a promotable image needs the moment a
    browser-visible per-environment value exists again. **Re-rendering it in the root
    layout is what this requirement forbids**; when a value does return, it belongs behind
    a boundary of its own under FR-024f, not above every page in the tree.
- **FR-023b**: A request-time API in the root layout MUST be rejected by **lint**, not by
  review — a fifth custom rule beside the four already enforcing this frontend's
  structure.
  - It is worth a rule of its own because the blast radius is out of all proportion to
    how the mistake looks. One import in one shared file turns every route in the product
    dynamic; the diff is a single line, the build reports no error, and the effect appears
    only as a letter in a route listing nobody reads. A reviewer who knows the rule can
    still miss it.
  - The rule names the offending API and says what it costs, in the manner of the existing
    rules, so the error explains the requirement rather than citing it.
- **FR-024**: Every route that fetches data MUST provide a streamed shell — a
  `loading.tsx` boundary, an inline `<Suspense>` boundary, or both — whose first paint
  contains the page frame and shaped placeholders.
  - **Which of the two is not a matter of taste: the page's static content decides.**
    Where a page holds content worth building once — a heading, a frame, fixed copy — the
    request-time read MUST move down into an inline boundary, so that content is
    prerendered into the shell and only the data region streams. Where a page is nothing
    but its data, there is nothing to salvage and `loading.tsx` is the whole shell.
  - `loading.tsx` keeps a second job either way: it is what a visitor sees between
    clicking a link and the next route producing anything, which no in-page boundary can
    cover. Retaining one is therefore never wrong; placing the *only* boundary there, on a
    page with prerenderable content, is what this requirement forbids.
  - The two are not alternatives at the same granularity, which is why the earlier wording
    — offering `loading.tsx` "or a partially prerendered page" — misdescribed the choice.
    `loading.tsx` wraps the entire page segment; an inline boundary wraps what it is put
    around. Under FR-024f a route whose whole page sits behind a `loading.tsx` fallback
    contributes **nothing** to the static shell, so leaving all fourteen existing
    boundaries where they stand would turn partial prerendering on and collect almost none
    of it.
- **FR-024a**: A shell MUST *correspond* to the page it stands in for, not merely frame
  it. Correspondence has two parts, both required:
  - **Container geometry** — the shell's page wrapper MUST carry the same maximum width,
    horizontal padding and alignment as the wrapper of the page it covers, so the content
    column does not resize when the real page arrives.
  - **Primary arrangement** — the shell MUST reproduce the page's top-level arrangement:
    a grid where the page grids, a stack where it stacks, a split column where it splits,
    and a media band where the page's card carries one.

  Below that, detail stays generic: individual lines, labels and inner controls are grey
  blocks and need not mirror the real elements one-for-one. A shell that framed the page
  but stood a full-width stacked list in for a multi-column card grid does NOT satisfy
  FR-024, and did not before this was written down — the requirement is being made
  explicit, not widened.
- **FR-024b**: A route MAY inherit a route-group shell **only** where that shell
  satisfies FR-024a for that route. Where it does not, the route MUST declare its own.
  The group shell is therefore not a catch-all: it is the shell for the routes it
  actually matches, and it stays in place so a route added later paints a frame rather
  than nothing. Four routes fail this today and are the known backlog — the public
  landing page (a multi-column card grid inheriting a full-width stacked list), the
  ticket-validation page (a narrow single column inheriting a full-width one), and the
  admin login and validation screens (narrow forms inheriting a wide table).
  - A group shell covering **no** current route MUST be **neutral**: the page container's
    width and padding, a heading-sized block, and nothing asserting a grid, a list or a
    table. It cannot know the shape of a page nobody has written yet, and a guess is
    indistinguishable from the mismatch FR-024a exists to prevent. This is what the public
    group's shell becomes once `/` is a redirect and every other public route declares its
    own (FR-026b, FR-024e).
- **FR-024c**: Where a **layout** fetches data, it MUST be covered by a shell
  corresponding to that layout's own chrome, declared at the segment above it. A
  segment's own shell is nested inside its layout and therefore cannot stand in for the
  layout's fetch — the first frame a visitor sees on a cold load comes from further up
  the tree, and it must not be a shell shaped for a different page. Today every cold load
  of an event-journey URL paints the public group shell before the event chrome appears;
  that is a defect under FR-024a, not a property of the route nesting.
  - Under FR-024f the mechanism is fixed rather than chosen: a fetching layout MUST carry
    **its own inline `<Suspense>`**, because `loading.tsx` renders *inside* the layout and
    therefore cannot stand in for the layout's own await. Unwrapped, this is a build-time
    error rather than a silent fall back to per-request rendering — so the framework
    reports the omission this requirement was written to describe.
  - For the event journey this means the shared chrome splits: a static frame, with the
    event banner behind a boundary of its own. **This does not reopen FR-024e.** That
    requirement rejected moving the event read *out* of the shared layout, because the
    layout staying mounted across selection → checkout → payment is what keeps the
    countdown from restarting on every hop (spec 008 SC-001). The read stays exactly where
    it is; only a boundary is placed around it, and the layout stays mounted.
- **FR-024d**: Correspondence MUST be proven by the acceptance suite, not by review. For
  every route carrying a shell, a scenario MUST capture the shell's content-column box,
  allow the page to load, and assert that the box is unchanged and the arrangement did
  not change form. The check is behavioural rather than a comparison of source text, so
  it fails on the thing a visitor perceives — the frame moving — and does not fail when a
  card's interior is restyled. The existing sweep of every `loading.tsx` keeps its own
  job, which is FR-025.
- **FR-024e**: Where one segment's shell would have to stand in for two differently-shaped
  screens, the segment MUST be split rather than the shell compromised.
  - The case is `/events`: its own listing is a card grid, while everything beneath it —
    `/events/[slug]/**` — is framed by chrome the journey layout fetches, and by FR-024c
    that layout's fetch is covered from `events/` too. One file cannot be both.
  - **Both** siblings therefore sit in route groups — folders that do not appear in the
    URL — and the shared segment holds **no shell at all**: `events/(list)/` carries the
    listing with its grid shell, `events/(journey)/` carries `[slug]/**` with the
    event-chrome shell, and `events/` itself has none. `/events` and `/events/[slug]` are
    unchanged for a visitor.
  - Grouping only the listing is **not** sufficient, and this was established by
    building it and watching it fail rather than by reasoning: a shell left at `events/`
    wraps every child including the groups, so a cold `/events` painted the event banner
    skeleton with the grid skeleton nested inside it — the listing framed as an event. A
    route group is a naming device, not a boundary; two sibling shapes need two groups.
  - The alternative of moving the event read out of the shared layout into each page is
    **rejected**: the layout stays mounted across selection → checkout → payment, which is
    what keeps the countdown's timer from restarting on every hop (spec 008 SC-001). A
    shell is not worth a visible regression in the journey.
- **FR-024f**: **Partial prerendering MUST NOT be enabled.** `cacheComponents` stays off.
  - **This requirement previously required the opposite**, and was reversed on evidence
    after being implemented. Recorded rather than deleted: the reasoning that argued for it
    was sound, and what defeated it is a property of the framework that the next person to
    propose it will not find on their own.
  - **A correct 404 and a static shell cannot coexist here.** Whether a record exists is
    answered by an API call, so a dead end can only be raised *after* the shell has
    flushed — and the framework's documentation is explicit that `notFound()` called once
    streaming has begun returns **200**, because headers can no longer be modified. It
    instructs that the check run "before any await or Suspense boundary", which for this
    application means before the layout chrome and before `loading.tsx`: there is no
    arrangement in which a route both prerenders something and answers 404.
  - **That is FR-026a's harm, not a technicality.** That requirement exists because an
    inline dead end inside a 200 "reads to a crawler as a working page", and the routes
    affected include `/events/[slug]` — public, shareable, and the one URL most likely to
    outlive the event it names. The two requirements are irreconcilable, and this is the
    one that yields.
  - **The measured benefit did not pay for it.** The four genuinely static routes come from
    FR-023a's root-layout fix and not from this flag; every fetching route already streams
    a shell through `loading.tsx`. What the flag added was a shell built once rather than
    rendered per request — against a self-hosted Node container with no content-delivery
    layer, a saved render rather than a saved round trip.
  - A second failure is recorded without explanation, deliberately: navigating away from
    the admin dead end fetched its destination, received **200**, logged no console or page
    error, and never committed the navigation. It was reproduced, attributed to the flag by
    toggling only the flag, and not diagnosed further once the flag was withdrawn.
  - **FR-024g is NOT reversed with it.** The `<Suspense>` boundaries isolating request-time
    reads are independent of prerendering and remain — they were the part worth having.
  - Reopening this MUST start from the dead-end status question, not from the performance
    one. A proposal that does not say what happens to FR-026a on `/events/[slug]` has not
    engaged with why this was withdrawn.
- **FR-024g**: A request-time read MUST be isolated behind a **React `<Suspense>`
  boundary**, and a boundary MUST exist because a read needs isolating — never as
  decoration.
  - **This survives FR-024f's reversal, and is now the whole of it.** Without partial
    prerendering the framework no longer *fails the build* over a missing boundary, so the
    rule is enforced by review rather than by the compiler — which makes writing it down
    matter more, not less. The boundaries already placed around the header navigation, the
    help link and the footer's social row stay exactly where they are: each isolates a read
    of the current route, and each was correct before the flag and after it.
  - This is what FR-024f buys. With partial prerendering on, the boundary is the seam
    between the part of a route that can be built once and the part that cannot: everything
    outside it is prerendered, everything inside it is rendered per request and streamed.
    Without a boundary around a request-time read the framework has nothing to cut along,
    and reports a **build-time error** rather than silently rendering the whole route per
    request as it did before.
  - `loading.tsx` **is** such a boundary — it becomes an ordinary `<Suspense>` under this
    flag — and the fourteen that already exist are the bulk of this requirement already
    satisfied. What they do not cover is a read in a **layout** (FR-024c) and a page that
    awaits its search parameters, both of which need a boundary written explicitly.
  - A boundary placed where nothing suspends costs a needless streaming chunk and, worse,
    misreports the page's structure to the next reader: it claims a request-time region
    exists where none does. The rule is the same one FR-024a applies to shells — the
    mechanism must correspond to what is actually happening.
  - **Wrapping a read in a boundary does not make it cacheable.** FR-004 governs what may
    be served from a reusable render cache and is untouched by where a boundary sits.
- **FR-024h**: Every route's rendering mode MUST be **asserted against a committed
  list**, checked from the build's own output, and any route whose mode changes MUST fail
  that check until the list is updated deliberately.
  - This is the gate the project does not otherwise have, and its absence is the reason
    this requirement exists. Domain imports are enforced by a Go test, hook placement and
    file structure by lint, behaviour by the acceptance suite — and rendering mode by
    nothing at all. **The acceptance suite cannot be extended to cover it**: a prerendered
    shell and a per-request render deliver the same markup to the same browser, so there
    is nothing for a Playwright assertion to distinguish. The evidence exists only in the
    build.
  - A committed list rather than a computed rule, because the correct mode is a decision
    per route and not derivable from the source. Making the list the thing that must
    change turns a silent regression into a diff someone has to justify — which is what
    FR-023b's rule does for the one known cause and this does for the rest.
  - It is also the only check that can observe FR-024f actually paying. A route that keeps
    its whole page behind a `loading.tsx` fallback still builds, still passes, and still
    contributes nothing to a static shell; the list is where that shows up.
- **FR-025**: A prerendered shell MUST NOT contain live inventory, price, order status,
  or ticket state.
- **FR-025a**: A shell's **placeholder count is not a figure** and is not restricted by
  FR-025. Each shell fixes a constant that fills its arrangement — a grid needs enough
  cells to read as a grid, a list needs enough rows to read as a list — chosen once and
  never derived from data, a request, or a cached value. What FR-025 forbids is a
  *statement*: a price, a remaining-quota count, an order status, a ticket state. A grey
  tile makes no statement, and an arrangement rendered with a single cell is not the
  arrangement FR-024a requires. This supersedes the earlier reading that repeated
  placeholder shapes "pretend to know how many rows there are".
- **FR-026**: Every route MUST render an error state when its data cannot be fetched,
  rather than an unresolved placeholder.
- **FR-026a**: A dead end MUST be raised, not rendered. A component that discovers its
  subject does not exist MUST hand that to the route's not-found boundary rather than
  returning its own inline message in place of the page.
  - Two screens for one outcome is what this forbids, and the cost is not only visual:
    an inline message renders inside a **200**, so a link that was shared and has since
    gone reads to a crawler as a working page.
  - The event journey's shared chrome did exactly this — it rendered an alert for a null
    event, which pre-empted the page's own not-found and made the route group's screen
    unreachable for every event URL. The layout now raises the 404 and that branch is
    deleted rather than left as a second implementation.
  - The same holds for failures: a route reports them through its error boundary
    (FR-026), not through a hand-rolled panel that happens to look similar.
- **FR-026b**: The event listing's address is **`/events`**. `/` MUST forward to it with a
  **temporary** redirect, and every link that means "the event list" MUST target `/events`
  directly rather than relying on that forward.
  - Temporary, not permanent: a permanent redirect is cached by browsers and search
    engines effectively forever, so it is the expensive half of a decision that is
    currently a routing tidy-up rather than a claim about what `/` is for. `/` stays
    reclaimable.
  - The site logo counts as one of those links even though it means "home", because home
    is the listing — a logo that traverses the redirect costs a round trip on the
    most-clicked element on every page.
  - Nothing in normal use should therefore reach the redirect; it exists for bookmarks,
    shared links and anything typed by hand.
  - This **reverses spec 008 US3**, which moved the listing to `/` and made `/events` the
    forwarding shim. Recorded rather than silently swapped: the two specs disagree, and
    this one is later.
- **FR-026c**: A dead end MUST be raised with the framework's `notFound()` and rendered by
  a **`not-found.tsx` boundary**. This is the mechanism FR-026a's rule requires; it is
  written down here because the rule was stated and the mechanism was not.
  - A route MUST declare its **own** `not-found.tsx` whenever the dead end it can reach
    needs wording or chrome the boundary it would otherwise inherit does not give. Where
    the inherited boundary is already correct, it MUST NOT be duplicated. This is FR-024b's
    inheritance rule applied to the second boundary, deliberately: one idea explains both.
  - Only three boundaries exist today — the root, the visitor group and the admin group —
    and two routes are known violations: the **order screen** and the **confirmation
    screen** each render an inline `OrderUnavailable` for an order that does not exist,
    inside a **200**.
  - **Missing and failed are different outcomes and MUST NOT share a screen.** A transient
    read failure reaches the route's error boundary (FR-026) and MUST NOT call
    `notFound()`: answering 404 for an outage tells a crawler the page is permanently gone
    and tells the guest to stop retrying.
  - **The 404 *status* is only achievable where the raise happens before the response
    starts streaming**, and that is a framework property rather than a choice. Once an
    ancestor layout has resolved, its shell has been flushed and nothing can still set a
    response code — a raise below it delivers the right screen inside a **200**. Measured,
    not assumed: raising from the page, from `generateMetadata`, and with the route's own
    loading boundary removed all answered 200 on the order screens, while a raise from a
    **layout** (the missing-event case) answers 404. So the requirement is met in full for
    the screen, and for the status wherever the deciding read sits in a layout. The order
    and confirmation screens keep their 200; what they no longer have is a second,
    differently-shaped dead end of their own.
  - The **wrong-event** dead end — an order opened under an address that does not own it —
    is a dead end and MUST be raised the same way. It is not forwarded to the event that
    owns it (spec 007 FR-013), and its explanation belongs in the boundary's screen rather
    than in a panel the page returns.
- **FR-026d**: A route's **failure** screen MUST be declared once, as that segment's
  `error.tsx`, and not hand-rolled by the pages inside it.
  - A page MUST NOT catch a read failure only to render its own panel: it lets the error
    reach the boundary. Two pages under one segment were carrying **byte-identical**
    copies of the same panel, which is two places for one screen to drift.
  - The **missing/failed classification** MUST be one shared function rather than a copy
    per page. It inspects the API's error envelope, so it belongs beside the error type in
    `lib/`, not in either route.
  - This does not weaken FR-026c: a **missing** subject is still raised with `notFound()`
    from the page, because only the page knows the subject was being looked up. What moves
    to the boundary is the **failure** case.
- **FR-027**: `"use client"` MUST appear only on components that need browser
  capability — interactivity, browser APIs, or client-held state — and the count of such
  files MUST fall materially from today's 56.
- **FR-027a**: Eight files carry the directive today with **no** browser requirement at
  all — three order-page panels, two payment panels, and four shared presentational
  primitives. These MUST shed it, and they cost nothing to fix: they need no store, no new
  endpoint, and no restructuring. They are the cheapest available progress and SHOULD be
  taken early rather than left to fall out of the larger work.
- **FR-027b**: One shared notification component is unreachable code — it reads a theme
  from a provider the application never mounts, and the element that would render it
  appears nowhere. It MUST be either wired up deliberately or deleted; it MUST NOT be
  carried into the new structure as-is, where its silence would look like configuration
  rather than absence.

#### Structure (folder contract)

- **FR-028**: The frontend tree MUST match the published directory contract:
  `app/(admin)` and `app/(visitor)` route groups; `components/ui`, `components/admin/*`
  and `components/visitor/*` split by audience and then **by domain**;
  `providers/`; `schema/` by domain; `lib/server/` and `lib/client/` for the two API
  wrappers, `lib/<domain>/` for domain helpers, and the `lib/` root for query keys,
  constants and genuinely shared helpers; `hooks/<domain>/`; `services/` for
  server actions grouped by operation; a declared home for the read-only browser-callable
  endpoints of FR-006d-i; `types/` by domain; the route gatekeeper's entry point; and
  `store/`.
- **FR-028a**: Components MUST be organised by **domain** within their audience —
  `components/admin/<domain>/` and `components/visitor/<domain>/` — not by the page or
  route that happens to render them. Domain names MUST come from the same vocabulary as
  everywhere else (FR-033e-ii). A component used by two pages of the same domain then has
  one obvious home rather than an arbitrary one, and the question "which page owns this?"
  stops having to be answered at all.
- **FR-028b**: The existing groupings MUST be mapped onto that vocabulary rather than
  carried over as-is. Today's `booking/` is not a domain in this system's language — the
  backend's domains are `admin`, `event`, `order`, `payment`, `ticket` and `notification`
  (Constitution Principle I) — so its components MUST be assigned to the domain they
  actually serve. Any grouping that cannot be mapped MUST be raised rather than invented.
- **FR-028c**: Components belonging to no domain — page chrome such as the header, footer
  and navigation, and the shared presentational primitives — MUST NOT be forced into a
  domain directory. They belong in a cross-cutting location alongside the domain
  directories, on the same reasoning as FR-033e-iii: a shared thing filed under an
  arbitrary domain destroys the ownership signal the grouping exists to give.
- **FR-028d**: The word **visitor** carries two senses in this codebase, and both are
  legitimate. They MUST be kept distinguishable by where they appear rather than by
  renaming either:
  - **The audience** — anyone using the product outside the admin console. This is the
    route group `app/(visitor)` and the component audience beneath it. It answers "who is
    this screen for?"
  - **The ticket holder** — the person a single ticket is issued to, whose name, email,
    phone, date of birth and gender are collected on the holder forms. This is the order
    domain's `visitor` in `schema/order/`, `types/order/` and the forms themselves. It
    answers "whose ticket is this?"

  Neither sense may be used where the other is meant, and a third word MUST NOT be coined
  for either. The **guest** remains distinct from both: the person buying, who needs no
  account (Constitution Principle VI). One guest may buy tickets for several visitors.
- **FR-028e**: The audience's name is **`visitor`** in every place it appears: the route
  group `app/(visitor)`, the component audience `components/visitor/<domain>/`, the
  `import/no-restricted-paths` zones that keep the two audiences apart (FR-030), and this
  specification. The earlier name **`public`** is retired; where it survives in a
  document describing history it MUST be marked as the former name rather than left to
  read as current. A tree whose routes and components name one audience two ways defeats
  FR-028a, which claims a file's audience is readable from its path.
- **FR-028f**: Everything under `components/` MUST be a component. Data modules and
  lookup tables MUST NOT sit there merely because their consumer does.
  - `components/ui/` holds **only** the vendor-shaped primitives its exemption is written
    for (FR-033c). It is the shared layer both audiences may import (FR-030), not a
    catch-all for anything neither audience owns.
  - The **generated icon data** (`icons-data.ts`, `brand-icons-data.ts`) and the
    **`BRAND_ICONS` lookup map** MUST move to **`lib/icons/`**. They are data — one of
    them 8,787 generated lines — and `lib/` is where this contract already puts data and
    helpers.
  - The **icon picker** MUST move to **`components/icons/`**, joining the icon components
    already there. It is an application component, not a primitive the generator produces.
  - `components/icons/` is **not** the destination for the data. It is under `components/`,
    so filing data there relocates the violation instead of ending it.
- **FR-028g**: **Configuration for a tool invoked from `frontend/` lives at `frontend/`.**
  The acceptance suite's directory holds test sources — its specs, its support modules,
  its UAT profile — and the output a run generates. It does not hold the configuration
  that drives the run, the environment files that parameterise it, or the scripts that
  launch it.
  - This is a placement rule, not a list. A reporter configuration, a Playwright plugin
    file or a new environment template added later has a stated home the day it arrives,
    rather than defaulting to the suite's directory because that is where its neighbours
    happen to sit. Tooling accumulating beside the tests is precisely how the arrangement
    this rule corrects came about.
  - It applies on the same reasoning as FR-038c-i, which put the suite on the
    application's dependency manifest: the suite is invoked from `frontend/`, so a
    directory holding both a suite and its own tooling reads as a second project nested
    inside the first.
  - The contract keeps the rule even where nothing currently occupies it, as it does for
    `store/` — so a later addition needs no amendment to be placed correctly.
- **FR-029**: Server-only helpers MUST NOT be importable from browser components, and the
  violation MUST be reported automatically rather than by review.
- **FR-030**: Admin components MUST NOT be imported by visitor routes, nor visitor
  components by admin routes, except through the shared `components/ui` layer. This
  violation MUST also be reported automatically.
- **FR-031**: Shared types MUST live in the types directory, organised by domain.
- **FR-031a**: A value **derived from one domain but displayed on another's surface** MUST be filed by **what it describes**, not by what it is computed from — both the type and the component that renders it.
  - The case that settles it: the per-order-status sold breakdown (`sold_by_status`, `SoldBucket`) is cut along order statuses but describes ticket-type and package inventory. It belongs to the **ticket** domain: `SoldBucket` under `types/ticket/`, beside the `TicketTypeAdminView` and `PackageAdminView` fields that carry it, and `sold-breakdown.tsx` under `components/admin/ticket/`, beside the ticket-type and package surfaces that render it.
  - Filing by origin instead would place a display shape no order screen reads in the order domain, and separate the type from the two types that declare it as a field.
  - Cross-domain type imports are permitted and already occur (`types/ticket/registration.ts` imports `GenderOption` from `types/order/`), so neither placement is blocked by lint. This requirement decides the question lint leaves open.
- **FR-032**: `store/` MUST exist in the directory contract as the declared home for
  shared client state, and it MUST arrive **empty**. No state-management library is
  adopted by this work, and no such dependency is added.
  Rationale: the enumeration required by FR-032c was performed during specification and
  returned nothing that survives FR-032a. Adopting a library to hold nothing would add a
  browser-bundle dependency and spend a Constitution amendment against a need that has not
  appeared. The directory still earns its place: its value is telling a future contributor
  *where* shared client state goes, which is a rule, not a payload.
- **FR-032a**: Only state that is genuinely shared — read or written by components that do
  not share a parent, or that must survive a navigation — belongs in the store. State local
  to one component MUST stay in that component, and state derivable from the URL or from
  server-rendered props MUST NOT be duplicated into the store, since a second copy can
  disagree with the first.
- **FR-032b**: The store MUST NOT hold the admin session credential, which FR-006 places
  in a cookie the browser's scripts cannot read.
- **FR-032c**: The enumeration behind FR-032's decision is recorded here so it is not
  re-litigated from scratch, and so a future contributor can see what was tested rather
  than only what was concluded. Applied against FR-032a, today's client state yields:
  - **Booking stage** — already derived from the URL. Its own implementation notes record
    the hardcoded version as the precise bug it exists to prevent, so a store copy would
    be a regression, not a refactor.
  - **Order step routing** — derived from the server's order status and payment state.
    A store copy creates a second opinion about whether an order is paid or expired.
  - **Admin list filters** — belong in the URL as search parameters (FR-032d).
  - **Dialog and editor state** — local to a single parent, one or two prop hops.
  - **Admin session** — a cookie, and excluded by FR-032b.
  - **Guest ticket selection** — the only arguable candidate. It spans two prop hops
    inside one route and is *designed* to die on navigation: its identifiers reference
    live inventory, so a lifetime longer than the page would be a defect rather than a
    feature.

  Nothing survives. Should a future change produce state that genuinely does — shared
  across components with no common parent, or required to outlive a navigation, and not
  derivable from the URL or the server — it belongs in `store/`, and a library MAY then be
  adopted under the conditions the Constitution amendment records (FR-042).
- **FR-032d**: Admin list filtering MUST move to URL search parameters rather than into
  the store or into component state. This is what allows those pages to become server
  components under FR-023, and it makes a filtered list shareable and bookmarkable. It also
  removes two of the reads that would otherwise need a client-callable endpoint under
  FR-005.
- **FR-033**: The directory contract MUST be documented in the repository where a
  contributor or agent will encounter it (`frontend/AGENTS.md` and the frontend README),
  not only in this specification.

#### File separation and single responsibility

- **FR-033a**: A file MUST declare at most **one** exported component. A component that
  exists only to serve one other component MUST live in its own file alongside it, not
  inside it.
- **FR-033b**: No source file MAY exceed **500 lines**. Both this ceiling and FR-033a MUST
  be enforced by the lint step of the commit-time gate (FR-053), so a violation refuses a
  commit rather than waiting for a reviewer to notice.
- **FR-033c**: Two categories are exempt, and the exemption MUST be declared in
  configuration rather than left to judgement: **generated data files**, which are output
  rather than authored (`lib/icons/icons-data.ts`, formerly `components/ui/icons-data.ts`, is 285KB of
  generated icon data — see FR-028f);
  and **vendor-shaped UI primitives** under `components/ui/`, whose multi-export shape
  comes from the component generator upstream — `dialog.tsx` exports 10 parts, `select.tsx`
  9, `table.tsx` 8, `card.tsx` 7 — and splitting them would break regeneration for no gain.
- **FR-033d**: The two rules do different jobs, and the plan MUST treat them differently.
  The 500-line ceiling catches only **two** files as the tree stands — `visitor-form.tsx`
  at 673 lines and `lib/queries.ts` at 635 — so it functions mainly as a **backstop against
  regression**, not as the driver of this cleanup. FR-033a is what actually does the work:
  it catches `visitor-form.tsx` (6 components), `content-block-form.tsx` (6),
  `app/(visitor)/events/[slug]/page.tsx` (4), `app/(admin)/admin/events/[id]/page.tsx` (4),
  `order-confirmation.tsx` (3), `sales-countdown.tsx` (3), and several two-component files.
  A plan that satisfies only the ceiling will leave the bloat the request is about.
- **FR-033e**: The three known aggregate modules MUST be decomposed along the directory
  contract's own seams: `lib/queries.ts` (635 lines, 47 exports) into `hooks/<domain>/`,
  `lib/types.ts` (496 lines) into `types/<domain>/`, and `lib/schemas.ts` into
  `schema/<domain>/`.
- **FR-033e-v**: The hook decomposition MUST be **grouped by domain and then split per
  hook** — `hooks/<domain>/useHook.ts`, one exported hook per file (clarified
  2026-08-18; filename casing settled by FR-033e-vii, which replaced the kebab-case
  spelling this requirement originally carried). There is no intermediate `queries/` level: every hook that survives US1 is
  a query, so a directory separating queries from nothing else carries no information.
  Deleting the ~42 admin hooks is **not** this decomposition and MUST NOT be reported as
  it; the requirement is satisfied only when `lib/queries.ts` no longer exists and each
  surviving hook sits in its domain's directory under its own name. Note the count is
  **five**, not six: `useValidateTicket` is a write and left as a server action rather
  than moving with the reads.
- **FR-033e-i**: `lib/`'s domain helpers MUST be grouped by domain — `lib/event/`,
  `lib/order/`, `lib/ticket/` and so on — rather than left flat or collapsed into a single
  catch-all. The `other.ts` shown in the requested contract is **not** a literal file: the
  eight helper modules it would absorb total roughly 1,300 lines, which FR-033b forbids and
  FR-033f forbids reassembling under another name.
- **FR-033e-ii**: Domain directory names MUST be the **same** vocabulary the backend
  already uses — `event`, `order`, `ticket`, `payment`, `admin` — across `lib/`, `types/`,
  `schema/`, `services/` and `components/*/`. Constitution Principle I fixes those names
  for the backend; reusing them means one vocabulary describes both halves of the system,
  and a contributor moving between them does not have to learn a second set.
- **FR-033e-iii**: A helper belonging to no single domain — formatting, environment
  configuration, shared class-name utilities, query keys, constants — MUST stay at the
  `lib/` root rather than being forced into a domain directory it does not belong to.
  Domain grouping is there to make ownership obvious; assigning a genuinely shared helper
  to an arbitrary domain destroys exactly the signal the grouping exists to give.
- **FR-033e-iv**: Each helper's colocated unit test MUST move with it (FR-034). Seven of
  the eight modules being regrouped have one today, and a regrouping that leaves the tests
  behind converts a mechanical move into an untested one.
- **FR-033f**: A split MUST NOT be undone by a re-export barrel that reassembles the same
  aggregate under a new name. Moving 46 exports into one index file satisfies the letter of
  FR-033a and defeats its purpose.
- **FR-033g**: A route's `page.tsx` MUST compose components rather than define them,
  consistent with FR-023's requirement that it be a server component.

#### Tests (rule 4)

- **FR-033h**: The route gatekeeper's file MUST contain only its entry point — the
  gatekeeper function and the scope declaration the framework reads — with the session
  evaluation, expiry decoding and redirect construction in a helper module under the
  server-only directory. The framework treats this file as a special one: it compiles it
  separately, may deploy it ahead of the application, and its own guidance is not to rely
  on shared state from it. That makes it the wrong place for logic to accumulate, and the
  logic it would accumulate — how a session is judged, what a redirect carries — is
  exactly what wants unit tests, which a file the framework owns the shape of is awkward
  to give them.

- **FR-033e-vi**: **Every** hook MUST live under `hooks/`. A file exporting a hook from
  `lib/`, `components/` or a route directory is a contract violation regardless of what
  else that file does.
  - Hooks bound to a domain sit at `hooks/<domain>/`, one file per hook, using the shared
    domain vocabulary (FR-033e-ii).
  - Hooks bound to **no** domain sit at the `hooks/` **root**. This mirrors `lib/`, whose
    root holds query keys, constants and genuinely shared helpers while `lib/<domain>/`
    holds the domain ones — the same rule, so a contributor learns it once.
  - **Four** hooks are in the wrong place today and MUST move: the action-calling hook,
    the content-block write hook (both FR-015c) and the truncation-measuring hook, all
    under `lib/client/`, plus the checkout-status stream hook under `lib/payment/`. The
    count was three when this was written; the lint rule of FR-033e-viii found the fourth,
    which is the argument for the rule in one observation. `lib/client/` keeps only what
    is not a hook — after this move, the browser's `apiFetch` (FR-003a).
- **FR-033e-vii**: A file under `hooks/` MUST be named for the hook it exports, in
  camelCase, extension aside — `useEventTerms.ts` exports `useEventTerms`. Combined with
  one hook per file (FR-033e-v), the filename and the symbol are the same string, so a
  search for either finds the other.
  - This applies to `hooks/` **only**. Every other directory keeps kebab-case, and the
    naming rule MUST therefore be **path-scoped** rather than global — a lint rule that
    demanded camelCase everywhere would fail roughly 200 files this decision does not
    touch.
  - Nine files are renamed by this: the five hooks already under `hooks/`, the three
    arriving from `lib/client/`, and the one from `lib/payment/` (FR-033e-vi).
  - This supersedes the 2026-08-18 decision that hook filenames stay kebab-case. That
    entry is struck rather than deleted, so the reversal stays visible.
- **FR-033e-viii**: Both halves of the hook contract MUST be enforced by lint rather than
  documented. No available rule expresses either, so one MUST be written (Constitution
  4.3.0) — path-scoped, because the camelCase half applies to `hooks/` alone and a global
  casing rule would fail roughly 200 files this decision does not touch. Its rejection of
  both a misplaced hook and a misnamed one MUST be verified by attempting each, not
  assumed from the rule existing.
- **FR-034**: Every unit test MUST sit beside the file it targets, and a test placed
  elsewhere MUST be reported automatically. *(Already the practice — all 36 existing test
  files are colocated. This makes it enforced rather than customary.)*
- **FR-034c**: **Test helpers live in `lib/test/<domain>/`**, not beside the subject they
  support. A fixture module is scaffolding, and `lib/` is where this contract puts
  helpers — a `*-fixtures.tsx` sitting in a route directory reads as application code to
  anything scanning the tree, which is how a test-only module ends up imported by a page.
  The **tests themselves stay colocated** (FR-034): that rule is about tests, not about
  the scaffolding several of them share.
- **FR-035**: Every server action MUST have tests covering its success path, its
  validation-failure path, and its API-rejection path.
- **FR-036**: The middleware's protection decisions MUST be tested for each case: no
  session, expired session, valid session on a protected route, valid session on the
  login route, and public routes.
- **FR-034a**: The **middle test tier MUST NOT be allowed to evaporate.** 34 unit and
  component test files exist today, and this refactor is hostile to them in two distinct
  ways that MUST be handled differently:
  - **Three test the mechanism being deleted** — the browser-storage session module, the
    client-side admin route guard, and the API client's credential attachment and
    401-handling. These MUST be **replaced**, not merely removed: their subjects move to
    the cookie, the gatekeeper and the server wrapper, and the new owners MUST arrive with
    equivalent tests. Deleting a test because its subject moved is how coverage is lost
    while every suite stays green.
  - **Roughly 25 render client components inside a query provider.** Each page converted
    to a server component strands its component test. Every such conversion MUST either
    keep the test against the extracted client child, or state where that behaviour is
    covered instead. The Constitution is explicit that the acceptance suite "does not
    replace these" (Technology Stack — Testing; Principle VIII), so migrating coverage
    upward into `__test__/` is not an answer on its own.
- **FR-034b**: The total count of unit and component test files MUST NOT fall without a
  written, per-file reason. "The page is a server component now" is a reason to move a
  test, not to delete it.
- **FR-037**: The acceptance suite MUST remain green throughout, with the cache both
  enabled and disabled, and MUST be extended to cover the session behaviour this refactor
  changes — server-side redirect, return-to-intended-path after login, and a credential
  that browser scripts cannot read (Constitution Principle VIII).
- **FR-038**: The root `e2e/` Playwright suite MUST be relocated to
  `frontend/__test__/`. It remains one suite with one purpose; no second browser suite is
  created. Its scenarios, its assertions, and its authority under Principle VIII transfer
  unchanged — this is a move, not a rewrite.
- **FR-038a**: The relocated suite MUST keep testing the *assembled* system: a real
  browser against the real Next.js app, the real Go API, and real PostgreSQL and Redis,
  with the payment provider substituted at the network boundary so settlement still
  arrives as a genuinely signed webhook. Living inside `frontend/` MUST NOT reduce it to a
  frontend-only suite.

- **FR-038f**: The suite's **configuration MUST sit at the frontend root; its test sources
  MUST stay in `__test__/`.** The suite is invoked from `frontend/` — that is where its
  package manifest, its dependency tree and every one of its npm scripts already live
  (FR-038c-i) — so its configuration belongs beside the application's rather than one
  directory further down. A directory holding both a suite and half its own tooling reads
  as a second project nested inside the first, which is the arrangement FR-038c-i already
  rejected once at the manifest level.
  - **Moving to `frontend/`**: both Playwright configurations, the suite's compiler
    configuration, its environment files and their committed templates, and its ignore
    rules.
  - **Moving to `frontend/scripts/`**: the built-stack runner script. It is a script, and
    that directory already exists for scripts.
  - **Staying in `__test__/`**: `specs/`, `support/`, `uat/`, the suite's `README.md`, and
    the generated report and result directories.
  - The README stays because it is the one file with an occupied name it cannot share:
    `frontend/README.md` documents the application. Moving it would force either a merge
    or a rename, neither of which this decision is about.
  - Three of the moved files **do** collide by name with files already at the frontend
    root — the environment files, the ignore file and the compiler configuration. Each
    collision is settled explicitly below rather than left to the move to discover.

- **FR-038b**: The relocated suite MUST NOT contaminate the application it now sits
  inside. Its specs MUST NOT be collected by the frontend unit-test runner, MUST NOT enter
  the application's type-check or production build, and MUST NOT reach the deployed image.
  Every item below is a separate, verified exposure and MUST be closed in the same change:
  - **The unit-test runner already mis-collects.** This is a certainty, not a risk: the
    runner's exclusion of dependency directories is anchored to the project root, so a
    dependency directory nested inside the suite is *not* excluded, and tests vendored
    inside third-party packages are collected and run. The exclusion MUST be widened to
    match at any depth **and** the suite's directory MUST be excluded by name. One of the
    two is not enough.
  - **The type-check** MUST exclude the suite's directory *and* the suite's configuration
    files, which after FR-038f sit outside it. It needs to exclude only the suite's own
    files: a nested dependency directory is already skipped by the compiler regardless of
    configuration, so the fix is a short list rather than a defence against thousands of
    vendored declaration files.
  - **The image build context** MUST exclude the suite's specs, its configuration files
    and its directory. The current exclusions cover unit-test files by their `.test.`
    naming and therefore miss the suite entirely, which uses `.spec.`.
  - **The linter** MUST ignore the suite, which is linted under a different configuration
    than the application.
  - **The stylesheet build** MUST be given an explicit source allowlist. The styling
    toolchain automatically scans tracked project files for class names; the relocated
    specs are tracked, and roughly 3,500 lines of selector strings would enter that scan
    and could emit unused styles into the shipped stylesheet.
  - **Both browser-test configurations MUST declare explicitly which files they match.**
    They currently rely on their directory scoping alone. This collides with FR-034: once
    unit tests are colocated throughout the frontend, the first person who tidies the
    suite's directory scoping to its own new root turns the browser runner loose on every
    unit test in the application.
- **FR-038b-i**: The suite's ignore rules MUST be **merged into the application's ignore
  file** as a labelled section, and every merged pattern MUST be left **unanchored** so it
  matches at any depth. A directory holds one ignore file and the frontend root's is
  occupied, so the move is a merge whether or not it is written as one; what MUST be
  deliberate is the anchoring.
  - Unanchored is what makes the merge safe rather than lossy. The suite's
    dependency-directory rule then covers a stray install inside `__test__/`, which the
    application's own anchored rule does **not** — so the merge closes that gap instead of
    opening it. Roughly 45MB of packages plus every captured trace, video and screenshot
    stay uncommittable, which was the whole point of keeping the file separate.
  - Anchoring the merged patterns to the suite's directory MUST NOT be done. The runner is
    now invoked from the frontend root, so Playwright can write `blob-report/` and its
    scratch directory relative to *that* working directory rather than to `__test__/`, and
    a suite-anchored pattern would not match them.
  - This supersedes the earlier requirement that the rules move verbatim into the suite's
    own directory and never be folded in. The reversal is recorded rather than deleted,
    because the objection it rested on is the thing the unanchored form answers.
- **FR-038b-ii**: The suite's compiler configuration MUST become **`tsconfig.e2e.json` at
  the frontend root**, standalone. It MUST NOT extend the application's and MUST NOT be
  wired to it by a project reference; `typecheck:e2e` MUST keep invoking it directly.
  - **Standalone**, because the two describe different programs: the suite is a
    Node/Playwright program with no JSX and no DOM library, and the application is a
    bundler-resolved Next.js one. That is why the file was written not to extend the
    application's, and moving it does not change what it describes.
  - **No project reference.** A referenced project may not disable emit, and the
    application's configuration sets `noEmit`, so the edge fails every `tsc -p` and every
    `next build` type-check with TS6310 — verified, not predicted. Legalising it demands
    `composite` and `emitDeclarationOnly` writing declarations nothing imports, and even
    then the application's own type-check still does not read the suite, because only
    build mode walks the edge. The coupling costs a broken build and buys no coverage.
  - Its `include` list MUST be **re-scoped to the suite's directory and narrowed to the
    two Playwright configurations by name.** It currently ends in a bare `*.config.ts`
    glob, harmless one directory down and not harmless at the root, where it would pull
    the application's own `next.config.ts` into the suite's program.
- **FR-038b-iii**: Every exclusion of FR-038b that names the suite by **directory** MUST
  be extended to name the **hoisted files** as well. The guards were written when all of
  the suite lived under one directory; FR-038f moves its configuration out of that
  directory while leaving the guards' reasoning intact, and a guard that still names only
  the directory silently stops covering what moved.
  - The application's type-check sweeps `**/*.ts` and excludes the suite by directory, so
    both hoisted Playwright configurations would enter the program that `next build`
    type-checks.
  - The linter and the formatter ignore the suite by directory and would likewise begin
    linting and reformatting the hoisted files under the application's configuration
    rather than the suite's.
  - The image build context already excludes Playwright configurations by filename as well
    as by directory, so those two survive the move — this MUST be confirmed rather than
    assumed, and it is the pattern the other three should follow. The suite's **compiler
    configuration** is a new filename it does not cover and MUST be added.

- **FR-038c**: Exactly **two** paths break on the **directory relocation** and MUST be
  corrected — the suite's references to the backend source directory and to the
  application directory, which its runner resolves relative to the configuration file.
  Every other path in the suite is either file-relative or configuration-relative and
  survives that move unchanged. Its port offsets MUST continue to avoid collision with a
  running development stack. *(This count is specific to moving the suite's directory. The
  later hoist of its configuration files breaks a different and larger set — see
  FR-038c-iv.)*
- **FR-038c-i**: The suite MUST share the application's dependency manifest. There is
  **one** `package.json`, one dependency tree, one lockfile and one install; the suite
  declares no manifest of its own, and its Playwright and database-driver dependencies are
  development dependencies of the frontend package.
  This reverses an earlier decision in this specification. That decision rested on three
  objections, and re-examining them against the actual repository rather than against
  reasoning found only one of substance:
  - **The database driver in a browser application's manifest** — weak. It is a
    development dependency, and the runtime image copies only the standalone build output,
    which contains solely the modules the application actually reaches. It never ships.
    The real cost is a slower dependency layer at build time.
  - **Two lockfiles against an image build that installs from one** — real, but not caused
    by this. The frontend already carried both before this work, and the tooling added in
    Phase 1 already updated only one. It is a pre-existing hazard to fix on its own terms,
    not a reason to keep two manifests.
  - **The differing module system** — **confirmed, and it breaks outright.** Verified by
    removing the suite's manifest and running the runner: `Cannot use 'import.meta'
    outside a module`. It is nonetheless a single line, addressed by FR-038c-iii.
- **FR-038c-ii-a**: The suite's invocations MUST remain distinctly named within the shared
  manifest and MUST continue to address the suite's own directory, so that merging the
  manifests does not merge the tiers. Every invocation that names a configuration file, a
  report directory or the launcher script MUST be repointed at its new location in the
  same change: after FR-038f the configurations are at the frontend root and the launcher
  is under `scripts/`, while the reports they open remain in `__test__/`.
- **FR-038c-iii**: The suite's one module-system dependency MUST be rewritten to work under
  the shared package's module system, **without** weakening the property it exists for. That
  helper locates its environment file relative to **its own source file** rather than to the
  working directory, deliberately, so the suite finds it no matter where the runner was
  invoked from. The replacement MUST preserve that; resolving against the working directory
  instead would reintroduce exactly the fragility the original avoids.
- **FR-038c-ii**: The suite's environment files MUST be **renamed rather than merely
  moved**, because at the frontend root every one of them collides with an application
  file of the same name. They become `.env.e2e` and `.env.e2e.uat`, with committed
  templates `.env.e2e.example` and `.env.e2e.uat.example`. Each template MUST still say
  which stack its file configures, since a reader now finds the application's and the
  suite's side by side rather than a directory apart.
  - The suffix MUST NOT be a `NODE_ENV` value. Next.js auto-loads `.env`, `.env.local`
    and `.env.<NODE_ENV>` from the project root and nothing else, so `.env.e2e` is never
    read by `next dev` or `next build`, while a name like `.env.test` would be — silently
    feeding the suite's stack settings to the application.
  - The names MUST stay inside the frontend ignore file's existing `.env*` rule, and the
    templates inside its `!.env.*.example` negation. Both hold for this scheme, so the
    rename requires no ignore-file change. A prefix form such as `e2e.env` was rejected
    for failing exactly this: it escapes `.env*` and becomes committable by accident,
    carrying whatever real values the developer put in it.
  - This supersedes the earlier arrangement in which the suite's files sat one directory
    below the application's and shared their names. That arrangement is what the move
    makes impossible, so it is replaced rather than qualified.
- **FR-038c-ii-b**: The suite's environment loader MUST be repointed at the new names and
  MUST keep resolving them **against its own source file**. It currently reads
  `../.env` relative to `support/`; after the move the files sit one level higher and
  under new names. The resolution style MUST NOT change to a working-directory one on the
  way — that is the same property FR-038c-iii exists to protect, and the move is a second
  opportunity to lose it.
- **FR-038c-iv**: The hoist of the configuration files breaks **every
  configuration-relative path in both Playwright configurations**, and each MUST be
  re-based on the suite's directory rather than left to resolve against the frontend root.
  The runner resolves these against the configuration file, which is now one level higher
  than the files it points at:
  - the test directories, which currently name the specs and the UAT profile as siblings;
  - the output directories for results, which MUST keep landing inside `__test__/` per
    FR-038f, not beside the application's source;
  - the report directory, which is anchored to the configuration file's own location and
    therefore now resolves to the frontend root unless re-based;
  - the backend and application directory references of FR-038c, which each lose a level.

  This MUST be verified by running the suite and confirming that reports and results
  appear where FR-038f places them — a wrong path here does not fail the run, it silently
  scatters output into the application's tree, which is the failure FR-038b-i's ignore
  rules would then be quietly covering up.
- **FR-038d**: The commands that run the suite MUST be documented at their new location,
  the placement rule of FR-028g MUST be stated alongside them, and every reference to the
  old path in governance and contributor documentation MUST be updated in the same change — `.specify/memory/constitution.md` (Principle VIII, the
  Technology Stack testing bullet, and Governance), `ARCHITECTURE.md`, the root and
  frontend `AGENTS.md`, the root and frontend `README.md`, and the plan and tasks
  templates under `.specify/templates/`. A document still naming `e2e/` after the move is
  a defect, not a cosmetic lag.
- **FR-038e**: The move MUST be verifiable as behaviour-preserving: the suite passes from
  its new location, with the cache both enabled and disabled, running the same scenarios
  it ran before.

- **FR-038g**: The browser runner MUST start the frontend as a **production build, built
  fresh on every run**, and this MUST be the default path — the plain suite invocation, not
  a separate script someone has to know about (FR-005k). The build is part of the server's
  own start-up, so a run that skips it cannot occur silently.
  - **Rebuilt every run, not reused.** The runner already holds this position one entry
    above the frontend's: the Go API is started with `go run ./cmd/api` because that
    "rebuilds on every start, which keeps the suite honest about testing the working tree
    rather than a stale binary." The frontend has no claim to the exemption. Reusing a
    build found on disk would let the acceptance gate pass against source the developer
    edited after that build — green, and proving nothing, which is the failure Principle
    VIII is written against.
  - The existing reuse-an-already-listening-server behaviour is **unchanged** outside CI: a
    server the developer started by hand on the suite's frontend port is still adopted, and
    that remains the way to skip the rebuild deliberately when nothing has moved. What is
    removed is the ability to skip it *by accident*.
  - **That adoption is also the one hazard this arrangement introduces, and it MUST be
    documented where the commands are.** Anything listening on the suite's port is adopted,
    including a server left over from an earlier run serving an **older build** — and the
    run then reports on an artifact nobody chose. Observed during implementation: a
    hand-started server survived its cleanup, the next run adopted it, and ten scenarios
    failed against a build made before the source was edited. It failed loudly only because
    that stale build happened to carry a deliberate probe; had it held merely older working
    code, the run would have been **green against the wrong artifact**, which is the outcome
    this whole requirement exists to prevent.
  - The cleanup trap MUST be named alongside it: the framework's start command spawns the
    listening process as a **child**, so killing the command by its own name leaves the port
    held. The child is what must be killed.
  - The development server MUST NOT remain the default. Its stated justification in the
    configuration — that a run "rebuilds nothing and picks up a source edit immediately" —
    is the same property restated as a defect, and the comment beside it already concedes
    the API-address constraint that once forced it has lapsed.

- **FR-038g-i**: With the frontend served from a production build, the suite MUST keep
  request throttling **enabled by default** and MUST stop scenarios from pooling one
  another's allowance by giving **each test its own client identity**. The shipped
  thresholds stay in force on the main API (FR-022); what changes is that two unrelated
  scenarios no longer draw on the same bucket.
  - **Per test, not per spec file.** The per-file form was specified first, implemented,
    and **measured to change nothing** — the reversal is recorded rather than quietly
    replaced. The pooling is *within* a file: checkout ships at burst 3 and rate 0.2/s,
    one token per five seconds; every scenario in the guest file performs a checkout; and
    those scenarios complete in one to three seconds. The fourth scenario inside fifteen
    seconds is refused whatever single address the file presents. One identity per test
    puts each scenario's single checkout comfortably inside a burst of three.
  - **The identity MUST be a public address.** The API's extractor treats loopback,
    link-local and RFC1918 private ranges as proxy hops and walks past them, so a private
    identity is skipped and every test collapses back onto the connection's loopback
    address — restoring the pooling silently, with nothing failing to indicate it.
  - The collision is **not created by the production build** — it is uncovered by it. The
    runner's own configuration already names the cause: throttle state is per-client, and
    "every request in a local run arrives from the same address." A development server
    only ever hid it by being slow enough that a spec's requests fell outside the window.
  - The mechanism already exists and is verified: the frontend under test forwards each
    visitor's address and the API trusts loopback to assert one, which is how SC-021 gives
    eleven guests eleven distinct addresses. This requirement generalises that from one
    scenario to every spec file.
  - **Defaulting throttling off MUST NOT be the answer.** The Constitution requires that
    scenarios whose subject is not itself a refusal run in **both** throttling modes, so a
    default gate with throttling off leaves the shipped thresholds exercised nowhere.
    Raising the main API's thresholds for the suite is rejected for the same reason
    FR-022 gives for keeping them shipped.
  - The separate throttle rig on its own port and its own small limits is **unaffected**
    and stays as it is: it exists to trip limits deliberately, and its isolation is by
    process rather than by identity.

- **FR-038g-ii**: A development-server run MUST remain available as an **explicitly named
  opt-in** and MUST NOT be the default for any invocation, the debug and headed ones
  included. It is expressed the way the suite's other variations already are — a named
  switch on the run's mode, alongside the cache and throttling switches — rather than as a
  second configuration file.
  - It is kept because iterating on one spec while editing the component under it is the
    one task a rebuild-every-run default serves badly, and that task is common.
  - The **run's mode MUST be stated in its own output**, at start-up. The hazard of a
    second mode is not that it exists but that a green report from the fast mode is
    mistaken for the gate; a report that does not say which stack produced it is the
    green-because-nobody-looked failure with an extra step.
  - A development-server run MUST NOT be accepted as evidence for FR-038e or FR-005k. It
    is an iteration aid, not the acceptance gate.

- **FR-038g-iii**: The suite's production build MUST write to, and be served from, an
  output directory **of its own** — not the application's `.next`. It MUST sit **inside
  `__test__/`**, which FR-038f already designates as the home of the suite's generated
  output, and it MUST be ignored by an **unanchored** pattern in the labelled suite section
  of the frontend ignore file, alongside the other generated directories there (FR-038b-i).
  Both halves of the suite's frontend server, the build and the start, MUST be pointed at
  it together.
  - **The frontend root is the wrong place for it, and not merely by convention.** Building
    to a custom output directory makes the framework **rewrite the application's
    `tsconfig.json`**, adding that directory's generated types to the program's `include`.
    At the root, that entry is live and would carry the suite's route types into the
    program `next build` type-checks — the exposure FR-038b and FR-038b-iii exist to close.
    Under `__test__/`, the application's existing exclusion of that directory neutralises
    the injected entry, because exclusion filters inclusion.
  - The injected entry MUST be **landed once, deliberately**, rather than left to reappear
    as an unexplained working-tree change after every suite run.
  - No other tool picks the directory up: the suite's compiler configuration enumerates its
    source directories individually rather than sweeping `__test__/` (FR-038b-ii).
  - The collision this avoids is **documented and observed**, not hypothetical: a
    production build and the development server share `.next`, and running one after the
    other makes the frontend answer **404 for routes that exist**. The symptom names the
    wrong cause — it reads as a routing regression — which is what makes it expensive.
  - Building by default converts that from an occasional accident into a property of every
    run, and adds two more writers to the same directory: `next build` used as the
    typecheck of record, and the route-mode build check.
  - Nothing is lost by separating them. FR-038g rebuilds every run, so there is no warm
    output the suite would otherwise reuse.

- **FR-038g-iv**: The standalone built-stack runner script MUST be **removed**, and its
  npm invocation with it. The Playwright configuration becomes the single definition of
  how the suite's frontend is built, started and configured.
  - The script's whole purpose was to build and start a production frontend outside the
    configuration. FR-038g moves that into the configuration, so what remains of the script
    is a **second copy of the frontend environment block** kept in step with the first by a
    comment — including the five payment sentinels that comment identifies as load-bearing,
    since the assertion they support passes vacuously when they are unset. A drift between
    the two copies fails as a green assertion that checked nothing.
  - This **supersedes** the clause of FR-038f that places the runner under
    `frontend/scripts/`. That placement was right for a script that had to exist; this
    removes the reason it had to. The reversal is recorded rather than deleted, in keeping
    with how this specification has handled its other reversals.
  - Every citation of the script MUST go in the same change — the suite's README, the
    environment templates, the frontend and root contributor documents, and the governance
    documents that name it (FR-038d). A document still naming a deleted script is a defect
    on the same terms FR-038d already sets.

#### Behaviour preservation

- **FR-039**: No user-visible behaviour may change **except where a requirement in this
  specification names the change**. Every page, every message, every validation rule, every
  navigation and every money figure MUST be identical before and after, unless it appears in
  the closed list below.
  - The list is **closed**, and adding to it requires a requirement, not a judgement call
    made while implementing. As it stands it holds three entries, all recorded after the
    original bar was written:
    - **FR-005u** — a refetch that returns data invalidating the screen states it: a ticket
      type gone to zero, a hold expired, an order already settled or cancelled.
    - **FR-026c** — a dead end answers **404** through a boundary where it previously
      rendered an inline panel inside a **200**.
    - **FR-005u-i** — an admin row whose quota or buckets moved while that row's form is
      open states the change.
  - Everything not on the list is still held to the original bar, and the three entries are
    each *additions* to what a screen says. None of them changes a money figure, a
    validation rule or a navigation.
  - Recorded rather than left implicit because FR-039 is what SC-005, SC-019 and the
    behaviour-preservation scenarios are measured against. A bar that forbids what another
    requirement mandates cannot be verified — every run either fails the bar or ignores it.
- **FR-040**: The Constitution's Critical Data Flow Rules that this frontend renders MUST
  be preserved exactly: the fee-presentation rule (pre-fee subtotal on the form-filling
  step; grand total and its itemization together on the awaiting-payment step), the five
  ticket-validation outcomes with their precedence, and ticket dates coming from the
  ticket type while event dates come from the event.
- **FR-041**: Browser-only capabilities that cannot move to the server — the camera QR
  scanner, the rich-text editor, countdown timers, the icon picker — MUST remain client
  components, and the rules MUST name this carve-out explicitly rather than leave it as
  an unwritten exception.

#### Governance

- **FR-042**: The Constitution MUST be amended to carry these frontend rules, and
  `ARCHITECTURE.md`, `PRD.md` and `SCHEMA.md` MUST be updated in the same change as the
  Governance clause requires. Required scope, now that the clarifications are settled:
  - **A new principle** covering the frontend rendering and data boundary — server-side
    data access, server actions for mutations, request-time route protection,
    server-component pages with streamed shells — parallel to the boundaries Principles
    I–III draw for the backend. It MUST carry the session rule with its consequence
    attached: the credential is held where page scripts cannot read it, **and** every write
    is origin-checked and independently authorized, because moving a credential into a
    cookie without the second half trades a script-reading risk for a request-forgery one.
    Stating only the first half is how that trade gets made by accident.
  - **Technology Stack — Frontend**: the published directory contract, the
    colocated-unit-test rule, the file-separation rule (one exported component per file,
    500-line ceiling, declared exemptions), and the commit-time gate with its
    corresponding CI enforcement. The existing `no-store` requirement for event and quota
    reads is retained and restated as applying to the server-side fetch, since after this
    refactor the browser is no longer the fetcher.
  - **Principle VIII** — MUST be rewritten. It names `e2e/` by path in its opening
    sentence and the Technology Stack testing bullet names `e2e/package.json` and the
    `go run` topology. The suite's authority, its substitution rule, its
    no-back-door rule and its both-cache-modes rule all transfer verbatim; only its
    location changes.
  - **Technology Stack — Testing**: the tier names and paths, for the same reason.
  - **Client state, recorded as a standing rule rather than as an adoption.** No library
    is being added, so the amendment grants no dependency. What it MUST do is settle the
    rule once, so that a future contributor who genuinely needs shared client state can
    add one without re-opening this argument or authoring a fresh amendment. It MUST
    state: that `store/` is the declared home for shared client state; the test that
    admits state to it (shared across components with no common parent, or required to
    outlive a navigation, and **not** derivable from the URL or from server-rendered
    props); that it MUST NOT hold the session credential; that it MUST NOT be used to keep
    a page from becoming a server component; and that a state-management library MAY be
    adopted when — and only when — state meeting that test exists. Recording the
    conditions now is what makes the later addition a routine change instead of a
    governance event.
  - **A premise this specification originally got wrong, which the amendment MUST correct
    regardless.** Principle VI's out-of-scope enumeration does not mention frontend
    libraries at all; it lists deployment and product-scope concerns (microservices,
    message queues, refunds, coupons, seat selection, and so on). What actually binds the
    frontend's dependencies is the **Technology Stack — Frontend** bullet, which
    enumerates the permitted libraries by name. Any future adoption therefore changes
    *that* list, not Principle VI — and the amendment MUST say so, so the next person does
    not go looking in the wrong place. The Redis carve-out at 3.1.0 remains the model for
    the *form* of a conditional permission: narrow, stated, and explicit about what the
    addition may and may not do.
  - **Governance** — the pre-merge check names the `e2e/` path and MUST be updated with it.
  - **`SCHEMA.md`** — expected to be unaffected. This MUST be verified rather than
    assumed, and the verification recorded in the Sync Impact Report, as prior amendments
    did.
  - **Version bump**: MINOR is the expected fit. A new principle and materially expanded
    guidance are both MINOR under the stated policy; relocating the suite Principle VIII
    governs changes where the gate lives, not what it demands, and nothing compliant
    before the amendment becomes non-compliant after it. `localStorage` for the admin
    session is not currently mandated by the Constitution, so replacing it is an addition
    rather than a reversal. If the authoring surfaces any rule that genuinely reverses,
    MAJOR applies instead.

#### Commit-time quality gate

- **FR-042a**: The rebase onto `main` MUST record the Constitution amendment that `main` made without recording it. Commit `8aac975` narrowed the Critical Data Flow rule on derived sold counts — a count must now be **attributed by the status of the order each counted line belongs to, reported per status and never merged into a single figure** — and left the version at 6.2.0 with no Sync Impact Report.
  - The version MUST be bumped **6.5.0 → 6.6.0** and a Sync Impact Report added, naming specification `025-sold-status-breakdown` as the trigger and the narrowed rule as the modified section. MINOR is the correct branch: an existing requirement is tightened rather than a principle removed.
  - The rest of that amendment's Governance obligation was met — `ARCHITECTURE.md`, `PRD.md` and `SCHEMA.md` all moved in the same commit — so this requirement adds the version and the report, not the propagation.
  - The rule is adopted as `main` wrote it. This specification does not restate or reinterpret it; it records it, because an amendment that no version covers cannot be dated, and the next contributor has no way to tell when the rule changed.

- **FR-042b**: FR-063's change of unit-test framework MUST be accompanied by a further
  Constitution amendment, **6.6.0 → 6.7.0**, with a Sync Impact Report naming this
  specification's 2026-08-28 session as the trigger. This is not optional and not a
  documentation chore: the Constitution names **Vitest in binding text, twice** — Principle
  VIII's "Not a substitute for the lower tiers" bullet and the Technology Stack Requirements
  Testing bullet — so landing FR-063 without it leaves binding text describing a suite that
  does not exist.
  - Both bullets MUST be made **tool-independent** rather than renamed to the new runner.
    The tier is identified by its role — "the frontend unit and component suite, colocated
    beside the files it targets" — exactly as Principle VIII was already made
    path-independent so that relocating the acceptance suite would need no amendment.
    Substituting one product name for another buys a single migration's accuracy and re-arms
    the same trap for the next one.
  - MINOR is the correct branch on the Constitution's own test: nothing is reversed and no
    tier is removed. A named tool becomes a named role, and everything that was required
    stays required.
  - Per the Governance clause, `PRD.md` moves in the same change — its Testing line carries
    the same name — and `ARCHITECTURE.md` and `SCHEMA.md` MUST be checked for it.
  - The occurrence inside the dated **Sync Impact Report** at `constitution.md:668` MUST NOT
    be edited. It records what an earlier amendment did; rewriting history to match the
    present is how a report stops being evidence.

- **FR-043**: The frontend MUST have a commit-time gate that runs automatically on every
  commit, without a contributor remembering to invoke it.
- **FR-044**: The gate MUST format staged files, lint staged files, and run the unit
  tests. A commit MUST be refused when linting or the tests fail.
- **FR-044a**: The gate MUST be **two commands** — a lint-staged invocation and a
  full-unit-suite invocation — with the lint-staged patterns declared in `package.json`
  (clarified 2026-08-18). The test line is retained deliberately rather than by oversight:
  FR-052's continuous integration was withdrawn in the same session, so this hook is now
  the only thing that runs the unit suite without being asked. A gate that only formats
  would leave 600+ tests with no automatic trigger anywhere in the project.
  - **Both commands were respelled on 2026-08-28** and the requirement is stated by role
    rather than by literal command line, so the next toolchain change does not silently
    falsify it. The `npx` runner becomes its Bun equivalent (FR-062), and the test line
    becomes the **coverage-instrumented** invocation rather than the bare one (FR-056) —
    one run, not two, because instrumentation does not change which tests execute.
- **FR-045**: Formatting MUST be applied, not merely reported, and the formatted result
  MUST be what gets committed — a gate that reformats a file but commits the unformatted
  version is worse than none.
- **FR-046**: The gate MUST run the **full** unit suite rather than a subset. This is
  affordable and therefore not a tradeoff worth making: the suite was 345 tests across 36
  files completing in **8.57 seconds** when this was written, and is 843 tests across 97
  files in ~21 seconds today (re-measured 2026-08-28).
  Selecting a subset would trade that for the risk of a change breaking a test whose file
  was not staged.
  - The rule survives both 2026-08-28 changes and is **not** relaxed by either. Coverage
    instrumentation (FR-055) adds overhead to the same single run rather than a second one,
    and the change-filtered invocation the new runner offers (`bun test --changed`) is
    declined for this requirement's original reason (FR-063). If the suite ever stops being
    affordable, this choice is what gets revisited — not the gate.
- **FR-047**: A code formatter MUST be introduced. None exists today — there is no
  formatter configuration and no formatter dependency — so its configuration is part of
  this work, not an existing asset to adopt.
- **FR-048**: The formatter MUST be applied to the existing tree as **one isolated
  change that does nothing else**, before the refactor's own commits. Interleaving a
  first-time reformat of 141 files with structural edits produces diffs in which no
  reviewer can separate a moved boundary from a moved brace. That commit SHOULD be
  recorded where the version-control tooling can exclude it from line-authorship history.
- **FR-049**: ~~The gate MUST be scoped to the frontend...~~ **Withdrawn 2026-08-18 at the
  maintainer's direction**, in favour of a two-line hook. `lint-staged` matches on staged
  paths, so a backend-only commit runs its patterns against nothing — but `vitest` still
  runs, so such a commit now pays for a unit suite it cannot have affected. Accepted as the
  cost of a hook anyone can read in five seconds.
- **FR-050**: ~~The failure MUST be a clear message naming the missing prerequisite...~~
  **Withdrawn 2026-08-18 with FR-049.** The risk it named is real and unchanged — in this
  project's own environment the JavaScript runtime is not on the default path — so a
  contributor without it now sees whatever `npx` prints rather than a sentence naming what
  to install. The commit is still refused; only the diagnosis is worse.
- **FR-051**: The commands the gate runs MUST also be available as named scripts a
  contributor and CI can invoke directly. The frontend currently defines no test script at
  all, so this is an addition.
- **FR-052**: ~~The gate MUST NOT be the only enforcement... continuous integration MUST
  re-run the same checks.~~ **Withdrawn 2026-08-18 at the maintainer's direction: this
  project does not use GitHub workflows, and `.github/workflows/ci.yml` is deleted.**
  The consequence is recorded rather than glossed, because the original wording was right
  about it: the commit hook is bypassable with `--no-verify` and is absent entirely for
  anyone who has not run `npm install`, so the six structural rules, the unit suite and the
  acceptance gate now rest on a mechanism a contributor can skip and a fresh clone does not
  have. Nothing else re-runs them.
  If enforcement is wanted again it does not have to be GitHub: any runner invoking the
  project's lint, unit and acceptance scripts restores it. Those were `npm run` invocations
  when this was written and are `bun run` invocations after FR-062 — the point is the three
  scripts, not the runner that spells them.
- **FR-053**: The structural rules this specification requires to be caught automatically
  — server-only imports reaching browser components (FR-029), admin and public components
  crossing (FR-030), misplaced unit tests (FR-034), and the file-separation rule — MUST be
  enforced through this same lint step, so there is one mechanism rather than several.
  - **A sixth rule joins them on 2026-08-28**: a source module with no colocated test at
    all (FR-058). It belongs here rather than with coverage because the runner adopted in
    the same session cannot see an unimported file, so this is the only place the absence
    is detectable.
- **FR-054**: This specification MUST be renumbered to **026**, clearing the `025` that `main`'s sold-status-breakdown feature holds, and code and configuration MUST cite it by **slug** rather than by number.
  - Every existing citation MUST be repaired in the same change: the 266 occurrences of `spec 023` that mean this specification become `frontend-architecture-refactor`, as do the 19 occurrences of `spec 025`. A requirement id keeps its form — `frontend-architecture-refactor FR-030`.
  - The citations being repaired are not merely stale, they are **wrong**: `specs/023-master-data-cache/` is a real merged specification, so a reader following `spec 023 FR-030` today arrives at a different document. `specs/019-buyer-form-expiry-redirect/plan.md` carries the same defect from the renumber before it.
  - Citations of **other** specifications keep their numbers. A merged specification's number never moves again; it is the in-flight one that keeps invalidating its own references, which is why only this one changes form.
  - `.specify/feature.json` and the specification directory MUST be renumbered together, and the acceptance suite's own references (its README, environment templates and `run-local.sh`) are citations like any other.

#### Unit-test coverage

- **FR-055**: The unit tier MUST report code coverage, and the report MUST be
  **enforceable**: a run whose coverage falls below the configured thresholds MUST exit
  non-zero. Coverage that only prints is not a gate, and with FR-052's continuous
  integration withdrawn there is no second place for it to be read.
- **FR-056**: Coverage MUST be produced by the **same run that executes the tests**, not
  by a second pass. The coverage flag instruments the run; it does not select a different
  set of tests, so a hook that ran the suite plain and then again instrumented would pay
  twice for one result. The commit gate (FR-044a) therefore runs the instrumented
  invocation as its test line, and a bare uninstrumented invocation remains available as a
  named script for fast local iteration.
- **FR-057**: Coverage MUST exclude, by stated rule rather than by accident: the Next.js
  shells (`loading.tsx`, `layout.tsx`, `error.tsx`, `not-found.tsx`), `types/**` and
  `*.d.ts`, configuration and `scripts/`, `__test__/`, the test files themselves, and
  **`components/ui/**` (amended 2026-09-01: shadcn output, generated by the CLI and owned
  upstream — already exempt from FR-058's colocated-test rule for that reason, and counting
  it made the figure measure the vendor: one shell test rendering the real sidebar put 317
  uncovered lines of shadcn into the denominator and moved the global number two points).
  Every
  remaining shipped module — every `route.ts`, component, `lib/`, `services/`, `schema/`,
  `hooks/` and `store/` file — is in scope. **Amended 2026-09-01: a SERVER COMPONENT
  under `app/` is also excluded, and a CLIENT component under `app/` is not** — see
  FR-058a. The exclusions are excluded because a
  unit test of them would be theatre and the acceptance suite is their real coverage, which
  is the Principle VIII tiering applied rather than a convenience.
- **FR-058**: Because the adopted runner reports only on files a test **loaded** (FR-063), a
  module with no test at all is invisible to coverage and its absence would *raise* the
  reported figure. Breadth MUST therefore be enforced structurally instead: **every
  non-exempt source module MUST have a colocated test file**, checked in the same lint step
  as the other structural rules (FR-053) and refusing the commit when one has none. This is
  the inverse of FR-034's colocation rule, and shares its exemption list with FR-057 so the
  two cannot drift apart. Coverage measures depth over what is tested; this measures breadth.
  - **The rule MUST land with a committed baseline**, for FR-059's reason and by the same
    mechanism. Measured against the tree, **138 of 228 in-scope modules have no colocated
    test today** — `components` 70, `app` 24, `hooks` 22, `lib` 16, `schema` 3, `services` 2,
    `providers` 1. Landing the rule without a baseline would make a whole-tree lint report
    138 errors on its first run, which is the day-one refusal FR-059 exists to prevent: a
    gate that refuses everything is a gate contributors route around with `--no-verify`.
  - **FR-058a (amended 2026-09-01)**: Under `app/`, the rule MUST require a colocated test
    for **client** components and MUST NOT require one for **server** components. A server
    component renders on the server, reads through `lib/server/`, and returns markup: a unit
    test of one either mocks the whole data layer — proving the mock returns what the mock
    was told to return — or renders a tree whose every interesting behaviour lives in the
    client components below it. Its real subject is the assembled page in a real browser,
    which `__test__/` already drives, so this is Principle VIII's tiering applied for the
    same reason FR-057 already excludes the shells.
    - The discriminator MUST be the **`"use client"` directive**, never a filename pattern.
      *Corrected 2026-09-01: an earlier draft justified this by claiming `checkout/page.tsx`
      is a client component. It is not — that claim came from a grep matching a COMMENT in
      that file which says it carries no such directive. Measured: no `page.tsx` in the tree
      is a client component today, so a `**/page.tsx` glob would behave identically right
      now.* The directive is still required, for what it guarantees rather than for what it
      currently changes: it stays correct on the day a page does become a client component,
      and it covers a server component colocated under `app/` under any other name, which a
      filename list cannot.
    - **Route handlers are NOT covered by this exemption and still require tests.** They are
      not components — they are the application's HTTP surface, holding query parsing,
      pagination clamps and session refusal, branching the acceptance suite exercises only
      along its own happy paths. Restricting the exemption to `.tsx` is what keeps them in
      scope, and it holds because every component under `app/` is `.tsx` and every `.ts`
      there is a route handler.
    - **The cost is recorded rather than absorbed.** Seven server-component page tests (67
      assertions) were deleted with this amendment. Measured **functions** coverage fell
      86.83% → 84.85%, because those tests reached beyond their own subject into mappers and
      formatters that remain in the report; FR-059's functions floor was lowered 0.86 → 0.84
      accordingly, with the reason recorded in `scripts/coverage-baseline.json`. Measured
      **lines** coverage ROSE, 93.39% → 94.10%, and that is an artefact of exactly the
      pathology this requirement exists to counter — an untested module leaves the report
      instead of counting as zero. The lines floor was therefore deliberately NOT raised to
      match: raising it would lock in a number describing less testing, not more.
  - The baseline is a **list, not a count** — a count would let one module's new test pay for
    another's deletion — held in stable order so a review diff shows exactly what moved. It
    **may shrink and MUST NOT grow**.
    - **Amended 2026-09-01: it MAY also carry GLOB PATTERNS, in a separate `patterns` field,
      and every pattern MUST carry a `reason` that the tooling refuses to load without.**
      Patterns are a blunt instrument and the amendment says so: unlike an exact entry, a
      pattern absorbs every FUTURE module that matches it, so a module arriving untested
      under one is never reported. That is the hole the list shape was chosen to close, and
      admitting patterns reopens part of it deliberately.
      - They are kept in a **separate field** rather than mixed into `modules`, so the exact
        list stays individually visible in a review diff — one line per real debt — and a
        pattern cannot hide among them.
      - **A RULE is preferred over a pattern wherever the category is definable in code.**
        FR-058a's server-component exemption is the model: it states its category once, is
        tested, and cannot be widened by editing a data file. A pattern should be reached for
        only when no such definition exists.
      - Note that the case which prompted this — exempting every `page.tsx` — needed no
        pattern at all. FR-058a already exempts server components under `app/` by rule, and
        the fifteen `page.tsx` entries left the baseline entirely.
  - What the rule does **not** claim is stated with it: a lint rule sees one file at a time,
    so it can confirm a test file sits beside a module and never that the file tests
    anything. And because the commit gate lints **staged files only**, a listed module stays
    unexamined until someone touches it — the whole-tree invocation is where the baseline
    does its work.
- **FR-059**: Coverage thresholds MUST be **pinned to the suite's measured baseline**,
  rounded down, so the gate fails on a regression and not on the pre-existing state of the
  tree. The measurement MUST be taken and the number recorded when the gate is introduced;
  raising it later is a deliberate commit of its own, never an automatic rewrite — a runner
  that updates its own thresholds mid-run would leave an unstaged configuration edit behind
  every commit, since this gate lives inside the commit hook.
  - The thresholds are **line and function coverage only**. The adopted runner measures
    those two and does not report branch or statement coverage; the requirement states the
    limit rather than specifying metrics that cannot be collected.
- **FR-060**: The default coverage output MUST be the machine-readable `lcov` artifact
  written under `coverage/`, with the human-readable per-file table produced **on demand**
  by the named coverage script rather than on every commit. A per-file table printed at each
  commit is output contributors learn to skip past, which costs the gate the attention it
  depends on. `coverage/` is already ignored by the frontend's ignore file, so the artifact
  costs nothing in review.
- **FR-061**: This coverage requirement is **frontend-only**. `backend/scripts/test.sh` runs
  `go test -p 1` with no coverage profile and no threshold; that gap is real, is recorded in
  Out of Scope, and belongs to a specification with the runner and gate to attach it to.

#### Bun toolchain migration

- **FR-062**: The frontend MUST use **Bun 1.4 natively** as its package manager, script
  runner and runtime. `bun.lock` becomes the single lockfile and `package-lock.json` is
  removed — both exist today, which is the drift this closes rather than a state to preserve
  — and `npx` invocations in the commit hook and scripts become their Bun equivalents.
- **FR-063**: The unit tier MUST move from Vitest to **`bun test`**, and Vitest and its
  configuration MUST be removed rather than left alongside. The runner's own limits are
  accepted with their consequences stated in FR-057–FR-060: coverage reaches only loaded
  files, reports lines and functions, and offers `text` and `lcov` reporters and no HTML.
  - The full suite still runs at every commit (FR-046). `bun test --changed` is available
    and is **not** adopted for the gate, for FR-046's original reason: a subset trades the
    suite's affordability for the risk of breaking a test whose file was not staged.
- **FR-064**: The 452 `vi.*` call sites across 64 test files MUST be **rewritten to native
  `bun:test` primitives**, not routed through a compatibility shim. A shim cannot reproduce
  Vitest's hoisting of `vi.mock`, so all 73 mock sites would register after the module under
  test was imported and would pass while mocking nothing.
  - `vi.fn`, `vi.spyOn` and `vi.restoreAllMocks` (237 sites) map to `mock`, `spyOn` and
    `mock.restore()`.
  - `vi.stubGlobal` and `vi.stubEnv` with their restores (98 sites) have no equivalent and
    MUST be served by **one small documented helper**, not by 98 hand-rolled save/restore
    pairs.
  - `vi.resetModules` (5 sites) and the fake-timer surface (19 sites across
    `useFakeTimers`, `advanceTimersByTime`, `setSystemTime`, `useRealTimers`) MUST each be
    resolved deliberately and named in the plan. No module-registry reset exists, and the
    timer surface is narrower than the one being left.
  - `vitest.setup.ts` MUST become the runner's own preload. Its DOM installation through
    `@happy-dom/global-registrator` is already the arrangement Bun documents, so that part
    carries over; the `@testing-library/jest-dom/vitest` entry point and the `vitest` import
    do not.
- **FR-065**: The acceptance suite MUST **run under Bun**. Bun 1.4 states Playwright support,
  but the claim MUST be accepted only against **the suite's own bar — green in both cache
  modes** (`E2E_CACHE_ENABLED` on and off), because a runner defect here does not surface as a
  build failure but as a weakened Principle VIII gate. If it does not clear that bar, Node is
  retained for this tier alone and the reason is recorded in this specification.
  - **Determined 2026-09-01: the bar is met, and no fallback is needed.** `bun run test:e2e`
    is the invocation and **Playwright executes under Bun**, with Node absent from `PATH`
    entirely. This supersedes the 2026-08-28 determination below, which retained Node on a
    misdiagnosis.
  - **The measured result**, Node not on `PATH`: **153 passed with the cache on, 139 with it
    off, both in 5.4 minutes and both exiting 0** — identical counts to the Node baseline
    re-measured the same day, so the change cost no coverage and is marginally faster.
  - **What it took** — three changes, only the first of which R40 reached:
    1. **`"type": "module"` in `frontend/package.json`.** Playwright's `requireOrImport` takes
       its CJS branch unless the package is ESM, and its CJS setup does
       `Module._extensions[".ts"] = Module._extensions[".js"]`, replacing Bun's native
       TypeScript loader with the plain-JavaScript one. The ESM branch uses `import()`, which
       never touches `_extensions`.
    2. **`webServer` gateway-stub** off `node --experimental-strip-types` and onto `bun`.
    3. **`webServer` frontend** off `npm run build && npm run start` and onto `bun run`.
  - **Why the earlier determination was wrong** (superseded, kept for the record): it
    attributed the failure to the `#!/usr/bin/env node` shebang and concluded no upgrade could
    change it. The shebang is real but not the cause; 2 and 3 above were never examined,
    because 1 masked them — with the loader broken the run never reached server start-up. See
    research R40, rewritten.
  - **This does not weaken FR-066**, which is now stronger: the container never ran Playwright,
    and Node is no longer a developer or CI prerequisite either.
- **FR-066**: The frontend image MUST be Bun throughout — every stage on `oven/bun:1.4-alpine`,
  `bun install --frozen-lockfile` in place of `npm ci`, and the standalone bundle started
  with `bun server.js`. The unprivileged-user line MUST be re-derived rather than carried
  over: it currently relies on `node:alpine` providing uid 1000 `node`, which the Bun image
  does not.
  - The acceptance suite builds and serves a production build, so a Bun **build** is covered
    by the existing gate. **The standalone server running under Bun is not** — no scenario
    reaches the container. A **container smoke check** MUST therefore be added and MUST be
    part of this work: build the image, start it, request a route and confirm the response.
    This is the written justification Principle VIII requires where the acceptance suite
    cannot reach, not an omission.
- **FR-067**: Next.js MUST be upgraded to **16.3** and built with **Turbopack and the React
  Compiler**, the configuration Bun 1.4 states its build support against. With Node gone
  from the image there is no second build path, so tracking the supported combination is
  worth more than holding at 16.2.12.
  - The enlargement is accepted with a condition on how it lands: the **version bump MUST be
    a separate landing from the runtime migration**, because a red acceptance run against
    both at once has two suspects and no way to separate them. The React Compiler in
    particular rewrites component output, so it MUST NOT share a landing with the `vi.*`
    rewrite that changes how those components are tested.


  - **Landed 2026-08-28 at exactly 16.3.3**, alone, as this requirement demands. FR-006's
    three pinned framework behaviours were re-read in 16.3.3's own bundled documentation
    rather than assumed across the minor, and all three hold: the Origin-versus-Host check
    on server actions (which still names `X-Forwarded-Host`, the fact FR-006f's withdrawal
    rested on); its scope covering server actions and **not** route handlers; and the
    self-hosted action-encryption key.
  - **One detail 16.3.3 documents that FR-006g does not state**: the key must be
    **base64-encoded with a decoded length of 16, 24 or 32 bytes** — an AES key size — and
    the framework generates 32 bytes by default. FR-006g requires the key to be set without
    saying what a valid one looks like, and a wrongly-sized value fails at **runtime**, on
    the first server action, rather than at build. Recorded here so the deployment note
    inherits it.

### Key Entities

- **Directory contract**: the published mapping from a path to what a file there may do
  and may import. The artifact US5 is measured against.
- **Server action**: a named, server-executed write invoked from a form or a client
  component, owning validation, the API call, error shaping, and post-write refresh.
- **Session cookie**: the admin's credential as the browser holds it — unreadable by page
  scripts, transport-protected where transport allows, constrained by a same-site policy
  so it is not attached to cross-site writes, and carrying its own expiry.
- **Route gatekeeper**: the single request-time component deciding, before rendering,
  whether a request may proceed, redirect, or be refused.
- **Server API wrapper**: the one server-side entry point to the ticketing API, carrying
  the numeric envelope contract.
- **Client API wrapper**: the browser-side entry point for whatever interactive reads
  survive — targeting this application, never the ticketing API.
- **Validation schema**: one definition of a form's shape, shared by the server action
  and any client-side pre-check.
- **Client state store**: the declared home for state shared across components with no
  common parent, or required to outlive a navigation. It arrives empty and is a placement
  rule rather than a container — a statement about where such state *would* go, kept so
  the answer exists before the need does.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Across every route, the number of browser-originated requests to the
  ticketing API's origin is **zero** (today: every read and write).
- **SC-002**: No admin credential is readable by script running in the page, and none
  appears in the delivered HTML or the JavaScript bundle. Verified by attempting to read
  it, not by inspecting the code.
- **SC-003**: Requesting any protected admin route without a valid session returns a
  redirect **in the response itself**, with **zero bytes** of admin page content
  transmitted.
- **SC-004**: **100%** of route entry files are server-rendered; any exception is
  recorded as a justified deviation.
- **SC-005**: **100%** of data-fetching routes paint a framed shell with shaped
  placeholders as their first paint under a throttled connection; none paints a blank
  screen or a full-viewport spinner.
- **SC-005a**: **Zero** shelled routes change their content-column geometry or their
  arrangement's form between the shell's paint and the loaded page. Measured from
  **computed style** — declared max-width and horizontal padding — not from a rendered
  bounding box: a box sampled while the shell is still streaming moves when a scrollbar
  appears between the two samples, which measures the scrollbar rather than the shell.
  Margins are excluded for the same reason (`mx-auto` resolves to a used value that
  depends on when layout ran); centring is asserted within each state instead. Routes that
  fetch nothing never stream a shell at all and are outside this criterion. Baseline: 4 routes
  fail today — the public landing page, the ticket-validation page, and the admin login
  and validation screens — plus every event-journey URL on a cold load (FR-024c).
- **SC-005b**: Every dead end reachable by URL — an address matching no route, an event
  that does not exist, an admin record that does not exist — renders the audience's
  not-found screen with the site or console chrome intact and at least one working way
  out, verified in a browser. **Zero** components render an inline not-found in place of
  raising one. The **404 status** is asserted where the deciding read sits in a layout;
  where it sits in a page below a resolved layout the response is a 200 carrying the
  not-found screen, for the streaming reason recorded in FR-026c. Baseline: the event journey did, and answered 200 while doing it; the order
  screen and the confirmation screen still do, each returning an inline `OrderUnavailable`
  for an order that does not exist (FR-026c).
- **SC-005c**: The event listing renders at `/events`; `/` answers with a temporary
  redirect to it; and **zero** in-application links target `/` for the listing — verified
  by following every one, the logo included, and observing no redirect hop.
- **SC-005d**: A cold load of any `/events/[slug]/**` URL paints the event chrome's shape,
  **not** the listing grid's, and a cold load of `/events` paints the grid's — verified by
  loading each directly rather than by navigating to it, since the journey layout only
  suspends when it is not already mounted (FR-024c, FR-024e).
- **SC-005e**: A repository-wide search returns **zero** occurrences of `(public)` or
  `components/public` in code, configuration or governing documents — the audience is
  named `visitor` everywhere, including the two lint zones that keep the audiences apart
  (FR-028e). The order domain's own `visitor` is untouched by that search and MUST remain
  so: the two senses are distinguished by location, not by renaming either (FR-028d).
- **SC-006**: **100%** of writes go through a server action; **100%** of forms report
  pending state and field-level errors through the shared form-action mechanism.
- **SC-007**: The count of files requiring browser-side rendering falls from 56 to a
  documented figure, with every remaining one justified by a browser capability it needs.
- **SC-008**: A misplaced file, a server helper imported into a browser component, an
  admin component imported by a public route, and a misplaced unit test each fail
  automated checks — verified by deliberately introducing all four.
- **SC-009**: The acceptance suite passes from its new location with the cache enabled and
  disabled, running the same scenarios it ran before the move, and covers the changed
  session behaviour.
- **SC-009a**: After the move, a repository-wide search for the old suite path returns
  **zero** hits in governance and contributor documentation.
- **SC-009b**: The application's production build and deployed image contain **none** of
  the acceptance suite's files or dependencies, and its unit-test run collects **zero**
  acceptance specs.
- **SC-010**: Every existing frontend unit test passes unchanged in intent; where a test
  moves with its subject, its assertions are unchanged.
- **SC-011**: A contributor given only the published contract places a new page, a new
  component, a new server action, a new schema and its test correctly without further
  guidance — confirmed by walking one real addition through it.
- **SC-012**: The guest purchase journey and the admin console produce byte-identical
  user-facing figures before and after: same prices, same fee presentation, same
  availability, same validation outcomes.
- **SC-013**: **NOT EVALUATED, and it cannot be.** The criterion is comparative — content
  appears sooner *than it does today* — and its target was to come from a throttled
  measurement taken before the work started (T089). That measurement was never taken, and
  the conversion is long since done, so there is nothing left to compare against.
  Recorded here rather than quietly satisfied: measuring the converted pages now and
  presenting the number as a baseline would compare the new code against itself, which is
  worse than an admitted gap because it reads as evidence.
  What IS verified is the qualitative bar the shells were actually built against — SC-005:
  every data-fetching route frames its content with a shell rather than a blank screen or
  a full-viewport spinner, and no shell states a figure (FR-025, enforced by a test that
  sweeps every `loading.tsx` on disk) — and, since 2026-08-18, SC-005a: no shell moves
  the page's content column or changes its arrangement when the real content arrives
  (FR-024a–d). Anyone wanting SC-013's number should take the
  throttled measurement now and treat it as the baseline for the *next* change, which is
  the only honest use left for it.
- **SC-014**: **Zero** source files exceed 500 lines, excluding the declared exemptions.
  Baseline: 2 files exceed it today (673 and 635 lines).
- **SC-015**: **Zero** files declare more than one exported component, excluding the
  declared exemptions. Baseline: 14 non-exempt files do today, the worst holding 6.
- **SC-016**: The three aggregate modules are gone: no single file holds the query hooks,
  the shared types, or the validation schemas. Baseline: 635, 496 and 5KB respectively.
- **SC-017**: A commit that introduces a lint error, a failing unit test, an oversized
  file, or a second exported component is **refused locally**, and the same four are
  refused by continuous integration — verified by attempting all four in both places.
- **SC-018**: A commit touching only backend or specification files completes with the
  gate doing no frontend work.
- **SC-019**: On a machine where the JavaScript runtime is not on the default path, the
  gate fails with a message naming the missing prerequisite rather than passing silently
  or emitting an unreadable spawn error.
- **SC-020**: Re-running the formatter over the whole tree after the baseline commit
  produces **zero** changes.
- **SC-021**: With eleven guests checking out concurrently from eleven different networks,
  **none** is refused for exceeding a per-address limit, and each sees only their own
  payment stream. This is the check that FR-005c was actually implemented; without it the
  failure appears only under concurrent load, in production.
- **SC-022**: A forwarded-address header presented by anyone other than the application
  server is ignored, verified by presenting one directly and observing the limit still
  applies (FR-005d).
- **SC-023**: A settled payment reaches the guest's open page without a reload and without
  the browser ever addressing the ticketing API (FR-005g).
- **SC-024**: The payment QR image renders with the ticketing API's address absent from
  the page source, the bundle, and the network panel (FR-005h).
- **SC-025**: The five merchant-identity settings still render on the payment surface and
  still match the issued code (FR-005j). A blank value here is a payment-security defect,
  not a cosmetic one.
- **SC-026**: Building the image without naming a target environment succeeds, and the
  resulting image is repointed at a different API address by configuration alone, with no
  rebuild (FR-005i).
- **SC-027**: Deliberately referencing the ticketing API's address from a browser
  component fails the lint step (FR-005f).
- **SC-028**: The acceptance suite's own direct API arrangement continues to work
  unimpeded (FR-005e).
- **SC-029**: After the relocation: the unit-test run collects zero browser specs *and*
  zero tests from any nested dependency directory; the type-check, linter and image build
  exclude the suite; the shipped stylesheet is unchanged by the suite's presence; and the
  suite's dependency directory and captured artefacts are untracked. Each verified
  independently — a single passing run does not demonstrate all seven.

- **SC-029a**: Every call to either destination is written `apiFetch`, and a
  repository-wide search returns **zero** occurrences of the retired `ownEndpoint` name.
  The ticketing API's address still appears only under `lib/server/`, verified by the
  same lint check as before (FR-005f, FR-003a).
- **SC-029b**: The gender list is fetched **once per session** and never again: opening the
  holder-forms screen a second time, and any later screen carrying a gender select, issues
  **zero** further requests for it. The first fetch shows the select's loading state rather
  than an empty control, and every request for it targets this application's own origin
  (FR-005a-ii, FR-005t). **Revised 2026-08-26** — it previously required the list to be in
  the first paint, which the superseded seeding arrangement provided.
- **SC-029c**: **Zero** hooks are exported from outside `hooks/`, and **zero** files under
  `hooks/` are named anything other than their exported hook in camelCase — both refused
  by lint, verified by attempting each violation. Baseline: **4** hooks sat outside
  `hooks/` (three in `lib/client/`, one in `lib/payment/`) and all 5 files under `hooks/`
  were kebab-case (FR-033e-vi, FR-033e-vii, FR-033e-viii).
- **SC-029d**: **Zero** forms call an action-calling hook alongside the form library, and
  **zero** non-form writes inline their own in-flight guard. A double-click on the
  booking path produces **one** order, verified by dispatching both clicks before the
  first resolves — the server does not dedupe this write (FR-015b, FR-015c).
- **SC-030**: One domain vocabulary spans the codebase: the domain directory names under
  `lib/`, `types/`, `schema/`, `services/` and `components/*/` are drawn from the same set
  the backend uses, and a contributor given a domain name can locate its helpers, types,
  schemas, actions and components without searching.
- **SC-031**: Every helper module regrouped under a domain directory still has its unit
  test beside it, and the frontend test-file count is unchanged by the regrouping.
- **SC-032**: A write request forged from a different origin, carrying the admin's own
  valid session cookie, is **rejected** and changes nothing. Verified by actually sending
  one — this is the exposure FR-006 creates, and an untested mitigation is an assumption.
- **SC-033**: **Zero** browser-callable endpoints other than server actions perform a
  write (FR-006d).
- **SC-034**: A server action invoked directly, without passing through the interface and
  without a valid session, is refused — demonstrating that authorization lives in the
  action rather than in the fact that a page rendered its form (FR-006e).
- **SC-035**: Admin writes succeed in a deployed environment behind its proxy, not only on
  a developer's machine (FR-006f) — the failure mode this guards against is invisible
  locally.
- **SC-036**: Every component sits under a domain directory drawn from the shared
  vocabulary, or under a declared cross-cutting location; **zero** are grouped by the page
  that renders them (FR-028a, FR-028c).
- **SC-037**: A guest request to any public route performs **zero** session reads and
  **zero** credential validations, and the gatekeeper does not execute at all for static
  assets and framework internals (FR-010a, FR-010b).
- **SC-038**: The complete guest purchase journey — browse through issued tickets —
  completes with no session cookie present at any point (FR-010).
- **SC-039**: The response for a wrong order step carries **none of that step's markup**.
  The destination screen is the first thing painted; the origin screen is never visible
  (FR-010f).
  Reworded 2026-08-18, after two attempts to assert the original phrasing — "arrives as a
  redirect in the response itself" — failed against working code. This framework version
  answers a server-component `redirect()` with a **200 carrying a redirect instruction**
  rather than a 3xx: the navigation reports no redirect chain and the status is 200, even
  though the server and not the browser decided. The server log reads `200 /success` then
  `200 /orders/{n}`. What FR-010f forbids survives that mechanism intact — the guest seeing
  the wrong screen — and it is the absence of markup, not the status code, that prevents
  it. Markup that never arrives cannot flash.
- **SC-040**: An `EXPIRED` or `CANCELLED` order is **not** forwarded to the confirmation
  screen, and an order opened under another event's address shows its explanatory state
  rather than being redirected (FR-010e). Both verified explicitly — they are behaviours
  defined by what does *not* happen, which no passing happy-path test would notice losing.
- **SC-041**: An order-page view issues **one** fetch of that order, not two (FR-010d).
- **SC-042**: Every call the server makes to the ticketing API produces one structured log
  record naming the route, outcome, envelope code and duration (FR-005m).
- **SC-043**: A single guest page view produces log records in **both** services carrying
  the **same** trace identifier, joinable without manual correlation (FR-005n, FR-005o).
- **SC-044**: A search of the application's log output for a known buyer email, holder
  name, phone number and session token returns **zero** matches after a complete guest
  purchase journey (FR-005p).
- **SC-045**: The application starts and serves normally with no collector configured
  (FR-005q).
- **SC-046**: A repository-wide search for the published API-address variable returns
  **zero** hits outside historical documentation once the refactor is complete — including
  in the image definition, the compose file, both test tiers, and every environment
  template (FR-005i, FR-005i-iv).
- **SC-047**: The deployed application reaches the API **from inside its own container**,
  verified by a request that succeeds there rather than only from a developer's host
  (FR-005i-i). A configuration that works on a host machine and fails in a container is the
  specific failure this criterion exists to catch.
- **SC-048**: A cold load of any route carrying hydrated data issues **zero** browser
  requests for data the server already rendered — the dehydrated cache is used, not
  re-fetched. Measured by counting the browser's requests on first paint, not by reading
  the configuration (FR-005r, FR-005t).
- **SC-049**: Backgrounding a page carrying live hydrated data and returning to it after
  its freshness window refreshes the data **without a navigation**, and every request that
  refresh makes targets **this application's own origin** — SC-001 stays at zero (FR-005r-i,
  FR-005t). On the payment screen the same action issues **no** status refetch: settlement
  still arrives over the stream (FR-005g, FR-005u).
- **SC-050**: **Zero** source or configuration files cite this specification by number. Every citation that resolves to it names it by slug, and no citation names a specification number that resolves to a different directory than the one intended — the 266 `spec 023` references that today point at `023-master-data-cache` are gone (FR-054).
- **SC-051**: On the admin event-detail screen, a cold load issues **no** browser request for the ticket types and packages the server just rendered, and **each** of the two handlers answers **401** when called without a session (FR-005r-ii, FR-005r-i, FR-005t). With a ticket type's form open, a refetch that moves that row's remaining quota states the change on the row and leaves the typed input intact (FR-005u-i).
- **SC-052**: The four routes that read nothing — the not-found page, ticket lookup, the admin landing redirect and the admin validation screen — build as **static**, and every other route's mode matches the committed list. Introducing a request-time API into the root layout fails **lint**; changing any route's mode without updating the list fails the **build check**. Both are demonstrated to fail before they are relied upon (FR-023a, FR-023b, FR-024f, FR-024h).
- **SC-053**: An admin write refreshes every admin read it affected, **without a page reload and without a focus event**: saving a ticket type updates that event's inventory rows in place, and each affected key is invalidated because the action named it — demonstrated by a scenario that fails against the unfixed code, where the same save leaves the figure stale (FR-005b-i).
- **SC-054**: Returning to a backgrounded tab refetches every live read **immediately**, including one read seconds earlier, and refetches **zero** master reference data. The payment screen issues no focus refetch at all (FR-005t, FR-005t-i, FR-005u).
  - **Verified by unit assertion and by hand, not by the acceptance suite** — the one criterion here the suite cannot reach. Headless Chromium reports every page as visible, so no gesture available to the runner backgrounds a tab: `visibilitychange` dispatched on `document` or on `window`, `document.visibilityState` redefined hidden→visible, and a real second tab with a bring-to-front each produced **zero** refetches. The decision is pinned where it can be — the client default is asserted to be `"always"` and not `true`, and master data asserts its own opt-out — and the gesture is walked by hand in quickstart Scenario 15. This is the written justification Principle VIII requires in place of coverage, not an omission.
- **SC-055**: The plain suite invocation serves the frontend from a **production build,
  built during that same invocation** — no separate script, and no build reused from an
  earlier run. Demonstrated by editing a user-visible string, running the suite with no
  extra arguments, and observing a scenario see the edited string; and by confirming the
  suite's build output directory sits **inside `__test__/`** and is ignored, while the
  application's `.next` is left byte-for-byte untouched by a suite run — its modification
  time does not move (FR-005k, FR-038g, FR-038g-iii).
  - The default run keeps request throttling **enabled**, and every scenario that is not
    itself about a refusal passes with it on — the pooling that a fast server exposes is
    resolved by per-spec-file client identity, not by switching the throttle off
    (FR-038g-i).
  - A repository-wide search returns **zero** references to the removed runner script, and
    **one** definition of the frontend server's environment (FR-038g-iv).

- **SC-056**: A coverage regression **refuses a commit**. Demonstrated by removing a test
  that covers a measured module, attempting a commit, and observing it refused with a
  threshold message naming the metric; then restoring the test and observing the same
  commit accepted (FR-055, FR-059).
  - The default run writes `coverage/lcov.info` and prints **no per-file table**; the named
    coverage script prints the table on demand. Confirmed by inspecting a commit's output
    and the artifact it left behind (FR-060).
- **SC-057**: The commit gate executes the unit suite **exactly once**. Demonstrated by the
  hook's own output showing a single test run rather than a plain run followed by an
  instrumented one, and by its wall-clock time matching one instrumented run rather than
  two (FR-056).
- **SC-058**: A source module with **no colocated test** refuses the commit, in a message
  naming the file. Demonstrated by adding a module under a covered directory with no test
  beside it and observing the refusal, then adding the test and observing it clear — and by
  confirming a file on the FR-057 exemption list does **not** trigger it (FR-058).
- **SC-059**: The committed thresholds equal the **measured baseline**, rounded down, and a
  fresh clone's first gated commit passes without editing them. Demonstrated by comparing
  the recorded measurement against the configured numbers, and by a clean checkout running
  the gate untouched (FR-059).
- **SC-060**: A repository-wide search returns **zero** occurrences of `vitest`, `vi.` and
  `package-lock.json` in the frontend, and the full unit suite runs under `bun test` with
  the same test count it had before the migration or a stated reason for any difference.
  The 5 `resetModules` sites and the 19 fake-timer sites are each accounted for by name,
  not silently dropped (FR-062, FR-063, FR-064).
- **SC-061**: The acceptance suite is **green under Bun in both cache modes** — with
  `E2E_CACHE_ENABLED` on and off — before the migration is claimed. A run that does not
  clear this bar means Node is retained for that tier and the reason is written into this
  specification, which is a recorded outcome rather than a failure to report (FR-065).
- **SC-062**: The frontend image builds from `oven/bun:1.4-alpine` throughout, starts as an
  unprivileged user, and serves a route. Demonstrated by the **container smoke check**,
  which MUST be shown to fail against a deliberately broken image — a check never seen red
  proves nothing, which is the same standard Principle VIII sets for a regression test
  (FR-066).
- **SC-063**: `bun --bun next build` succeeds against **Next 16.3 with Turbopack and the
  React Compiler**, and the version bump is a **separate landing** from the runtime
  migration. Demonstrated by the build output and by the two changes appearing as separate
  commits, so a red acceptance run has one suspect at a time (FR-067).
- **SC-064**: **No audited refusal is silent, generic, raw or wrong.** Demonstrated three
  ways: an acceptance scenario for each audited path the real interface can reach — at
  minimum a ticket type whose admission or sales window falls outside its event, a free
  registration whose date of birth the API rejects, a leaderboard duration starting outside
  the event, a point deduction exceeding a balance that moved, a duplicate event slug,
  deleting an event with orders, a ticket type in a package that stops selling, a blank
  tenant name, a blank booth points-per-visitor, a username taken between the availability
  check and Create, a decimal in a whole-number point setting, and editing a user deleted
  meanwhile — each seen failing before its fix and asserting the
  refusal's words, not only that an alert exists; a backend test failing on any declared
  error code without its own number (FR-019a); and the lint rule refusing a form built
  without the shared form-error piece (FR-016c).


## Assumptions

- **The refactor is complete, not partial.** Every existing route conforms when the work
  is finished. A half-converted tree carries both structures at once, which is worse than
  either — and the contract cannot be enforced automatically (FR-029, FR-030, SC-008)
  while known violations remain. The work may land in stages; it is not finished until no
  route is left behind.
- **Behaviour preservation is the acceptance bar.** No feature, copy, layout, or business
  rule changes. Anything a user would notice belongs to a different specification.
  Correcting a shell to match its page (FR-024a–d) is inside this bar rather than an
  exception to it: the loaded page's layout is what the shell is being moved *towards*,
  so nothing a user sees after loading changes — what stops happening is the frame
  jumping on the way there.
- **The Go API's endpoints and contracts are unchanged.** Two things sit close to that
  line and are called out rather than hidden. First, the admin credential becoming a
  cookie is a frontend-side transformation of a response the API already returns — no API
  change. Second, FR-005d **is** a backend change: it narrows which callers may assert a
  forwarded address. It is included because the refactor is what makes it both necessary
  and finally safe, and excluding it would leave the per-address protections in FR-005c
  trivially evadable. No endpoint or request shape changes. **One exception, added
  2026-09-17: the error envelope** — refusal `data` becomes a field → sentence map
  (FR-016a), six error codes gain or move numbers (FR-019a: `SLUG_NOT_UNIQUE` 400010,
  `ORDER_NOT_PAID` 400011, `EVENT_HAS_ORDERS` 400008, `PACKAGE_COMPOSITION_LOCKED` 409022,
  `LEADERBOARD_ACCOUNT_TAKEN` 409023, `INVALID_CREDENTIALS` 401001 → 401003), and the rate
  limiter and value decoding answer in sentences (FR-019b). No status code changes.
- **The acceptance suite's dependencies are modest and carry no install step.** Its five
  declared dependencies resolve to 22 packages totalling roughly 45MB — not the ~150MB
  first estimated — and none of them downloads a browser on install. Browsers live in a
  user-level cache outside the repository and are fetched only by an explicit command, so
  no image build gains a browser download from this move. Two of the five dependencies
  already exist in the frontend at byte-identical versions.
- **An admin client navigation intermittently fails to commit, and the cause is not
  known.** Recorded as a known risk rather than a resolved defect, because a decision in
  this specification touches it: FR-005k makes the acceptance gate run against a
  production build, which is faster than the development server it replaces, and both
  observed occurrences are admin client navigations.
  - **The signature, seen three times, and NOT confined to admin.** The client calls its
    destination, receives **200**, logs no error — and the address never moves. First seen
    while navigating away from the admin dead end (recorded with the FR-024f reversal,
    Session 2026-08-27). Seen again on admin **sign-in**, where a trace shows the login
    action answering 200 with the session cookie set, the destination's payload arriving on
    a request that carried that cookie, and the address still on the login screen thirty
    seconds later with an empty alert region. Seen a third time on a **guest** route — a
    ticket-selection navigation in `guest-purchase.spec.ts` stalling at
    `waitForURL(/\/tickets$/)` with the event page still on screen and no message on it.
    - That third sighting **withdraws the earlier reading that this is an admin problem.**
      It is a client navigation problem, and the admin screens were simply where it had
      been caught. Any scenario that navigates may exhibit it.
  - **What has been eliminated.** Not throttling — the login succeeded. Not the route
    gatekeeper — the destination answered 200 with no redirect. Not the scenario — it
    passed **269** times across isolated, full-suite and repeated runs. Not a race between
    the navigation and the cookie-write revalidation the framework performs after a server
    action writes cookies — six forced orderings, including a 1500ms delay on either
    request, all committed. Not a falsy destination — the destination helper has no falsy
    return path.
  - **Consequences.** Any scenario that navigates may fail for a reason outside the
    behaviour it tests, and such a failure MUST NOT be read as evidence about the change
    under review. It is distinguished from a throttle refusal by what is on screen: a
    throttled scenario shows "Too many attempts. Please wait a moment and try again.",
    this one shows nothing at all. It MUST NOT be papered over with a retry in the suite's sign-in helper:
    that converts a real defect into an invisible one, which is the failure Principle VIII
    exists to prevent. Two sightings of one fingerprint across two routes make a framework
    router defect a live possibility worth reporting upstream if it recurs.
- **The API's numeric envelope contract is preserved** through the new server wrapper —
  the same envelope shape, and the same codes callers branch on today, **except** the six
  numbers FR-019a registers or moves on 2026-09-17. Every client branch on a moved number
  (`sign-in.ts` on 401001) moves in the same change.
- **The admin login exchange keeps its shape**: credentials in, a token with an expiry
  out. What changes is where that token is put.
- **The camera QR scanner, rich-text editor, icon picker, countdown timers and payment
  watcher remain browser-side.** These need device or timing capability the server does
  not have.
- **`proxy.ts` is the framework's own name for the route gatekeeper**, not just this
  project's preference — the earlier `middleware.ts` convention is deprecated and renamed
  as of the major version in use here. The supplied directory contract already matched it.
  It defaults to the **server runtime** rather than the restricted edge one, which is what
  makes FR-006's cookie handling, FR-005c's address forwarding, and any server-side
  logging possible inside the gatekeeper at all; under the previous edge default they
  would not have been.
- **`components/visitor/` receives today's `booking/`, `event/`, `order/` and `ticket/`
  components**, regrouped **by domain** (FR-028a); `components/admin/` keeps its contents,
  regrouped the same way. Today's `layout/` is page chrome rather than a domain and stays
  cross-cutting (FR-028c), as do `components/ui/` and `components/icons/` — the latter
  gaining the icon picker, while the icon **data** it used to sit beside leaves
  `components/` altogether for `lib/icons/` (FR-028f).
- **Domain grouping is accepted with its cost known.** Grouping `lib/` by domain
  (FR-033e-i) produces several directories holding one or two files, which is more
  structure than the file count alone justifies. It was chosen deliberately for consistency
  with `types/`, `schema/` and `services/`, so that one organising idea explains the whole
  tree instead of `lib/` being the exception a contributor has to remember.
- **Existing colocated tests move with their subjects** and keep their assertions.
- **The three tiers of testing stand** (Constitution, Technology Stack — Testing). This
  refactor changes where tests live, not which tiers exist. The acceptance suite's move
  into `frontend/__test__/` is a relocation of tier three, not its merger into tier two.
- **The acceptance suite is the gate throughout**, not just at the end. It must be green
  at each landing, in both cache modes — including the landing that moves it, which is the
  one where "it still passes from its new home" is the whole claim being made.
- **The suite shares the application's dependency set** (FR-038c-i). Its dependencies are
  development-only, and the runtime image copies only the standalone build output, so no
  browser-automation stack reaches production. What it does cost is a slower dependency
  layer during the image build, which is accepted.
- **No new user-facing route, page, or capability** is introduced.
- **The unit suite stays fast enough to gate every commit.** **Re-measured 2026-08-28:
  843 tests across 97 files in ~21 s bare, ~25 s with coverage instrumentation.** The
  figure quoted through four addenda — 345 tests in 8.57 s — described a tree that no
  longer exists and a runner that has been replaced.
  - Two changes pulled in opposite directions and the net is what matters: coverage
    instrumentation makes the run slower, the runner change made it faster, and
    **`--isolate` very nearly made it unaffordable** — 131 s, against 21 s once
    `--parallel` was added. Isolation is mandatory (research R42), so parallelism is what
    keeps FR-046's full-suite-every-commit choice defensible rather than aspirational.
- **The formatter's defaults are accepted** rather than tuned to reproduce the current
  hand-formatting. The existing style is already close to conventional, and negotiating a
  formatter's configuration to minimise a one-time diff spends more than the diff costs.

## Dependencies

- **Constitution amendment (FR-042)** — authored once these clarifications are resolved
  and, per the Governance clause, in the same change as the `ARCHITECTURE.md`, `PRD.md`
  and `SCHEMA.md` updates it implies. It does not block planning; it blocks the refactor
  being considered complete. Two of its edits — the Principle VIII relocation and the
  Principle VI carve-out — are consequences of decisions already made, not open questions.
- **The acceptance suite** — must be runnable throughout, from whichever location it
  currently occupies. It owns its own dependencies and runs the API from source, so it
  always tests the working tree.
- **No new frontend runtime dependency.** The state-management library was considered and
  declined (FR-032); nothing this work adds ships in the browser bundle.
- **New frontend development dependencies** — the commit-hook manager, the staged-file
  runner, and the formatter (FR-043–FR-047). These are development-time only and reach no
  user, so they do not carry the scope risk the out-of-scope list is aimed at; the
  amendment should say so explicitly rather than leave the distinction to be re-argued
  later.
- **A baseline formatting commit** (FR-048), landed before the refactor's own commits.
- **Bun 1.4 or later** (FR-062–FR-066) — a hard prerequisite, not a preference, and the
  version matters: the Playwright support FR-065 rests on and the Next.js build support
  FR-067 tracks are both 1.4 claims. A contributor on an earlier Bun cannot run the unit
  suite, the acceptance suite or the image build. The commit hook's failure message is
  where this is felt first, and FR-050 already records what a missing runtime looks like
  when nothing names it.
- **Next.js 16.3, with Turbopack and the React Compiler** (FR-067) — a framework upgrade
  inside this specification rather than a precondition of it, but it MUST land separately
  from the runtime migration so a red acceptance run has one suspect. Note the interaction
  with FR-006's CSRF work, which was written against the **installed** 16.2.12
  documentation in `node_modules/next/dist/docs/` per `frontend/AGENTS.md`: the three
  framework behaviours it pinned MUST be re-verified against 16.3's own copy, not assumed
  to carry across a minor.
- **A container smoke check** (FR-066) — new, and the only thing that will exercise the
  standalone server under Bun. It has no home today, which is why it is a dependency
  rather than an implementation detail: the acceptance suite structurally cannot reach the
  container, so nothing existing can be extended to cover it.
- **Removal of `package-lock.json`** (FR-062), leaving `bun.lock` as the single lockfile.
  Both are committed today. Anything outside this repository that installs the frontend
  from the npm lockfile breaks at that commit, so the deployment path MUST be checked for
  a second consumer before it lands.
- **Deployment tooling** — the container compose definition, the frontend image
  definition, the deployment script and the README all encode the API address as a
  build-time value and MUST change together with FR-005i. This is the dependency most
  likely to be discovered late, because nothing in the frontend source refers to it.
- **`main`'s sold-status breakdown** (specification `025-sold-status-breakdown`, commit `8aac975`) — merged after this branch diverged, and the reason for the renumber to 026 (FR-054), the Constitution version bump (FR-042a), the ticket-domain filing of `SoldBreakdown` and `SoldBucket` (FR-031a), and the admin event-detail hydration split (FR-005r-ii, FR-005u-i). Its frontend surface arrives on paths this refactor has abolished — `components/admin/sold-breakdown.tsx` and `lib/types.ts` — and its acceptance scenarios arrive under the root `e2e/` the suite no longer occupies, so all of it is refiled by the contract rather than merged as written.
- **A baseline measurement** of first-meaningful-paint on the event list, event detail and
  admin order list, taken before the work starts, to give SC-013 a target.

## Out of Scope

- **The observability infrastructure itself** — a collector, log shipping or aggregation,
  dashboards, retention policy, alerting, and any metrics surface. Only the seam is here
  (FR-005l–q). These belong to a follow-up specification, which is where retention, cost
  and personal-data handling get the attention they deserve rather than being decided in
  passing inside a refactor.
- **Coverage for the backend Go suite.** `backend/scripts/test.sh` runs `go test -p 1`
  with no coverage profile and no threshold — a real gap, and not this specification's
  (FR-061). It has a different runner, a different baseline and no commit gate to attach
  to, and belongs to a change that can carry all three.
- Any change to the Go API's endpoints, contracts, or behaviour — **except its error
  envelope**, which the 2026-09-17 clarifications change: validation `data` shape
  (FR-016a), the code registry (FR-019a), and refusals that borrow another's code (FR-019b).
- Any change to the database schema.
- Visual redesign or new product capability. Copy changes only where a refusal is currently
  silent, generic, raw or wrong (FR-016a, FR-019b).
- **Three defects found by the 2026-09-17 form audit, each its own fix** — none is about how
  an error is displayed, and none is verified by running:
  - The Admin workspace's content and terms cards call `/super-admin/events/{id}/…`
    (`services/event/save-content-block.ts`, `save-terms.ts`) although the API serves
    event-scoped `/admin/event/…` routes, so an event Admin's writes are likely refused 403.
  - Deleting an event likely fails with a server error: its `event_point_settings` row,
    seeded on create, is held by an `ON DELETE RESTRICT` foreign key the delete never clears.
  - A package's sales end is bounded only by the date picker; the API never checks it
    against the event, unlike a ticket type's (`checkSalesWindowWithin`).
- The backend's own structure, which Principles I–III already govern.
- Anything in Constitution Principle VI's out-of-scope list.
