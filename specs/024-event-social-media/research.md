# Phase 0 Research: Event Social Media Links

**Feature**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md) | **Date**: 2026-08-24

Every decision below was verified by reading the code, not inferred from convention. File:line
anchors are given so a reviewer can check the claim rather than trust it.

---

## D1. Where the two tables live

**Decision**: Both in the `event` domain — `backend/internal/event/`.

**Rationale**: Principle I fixes the domain list at six (`admin`, `event`, `order`, `payment`,
`ticket`, `notification`), so no `master` or `social` domain may be created. Principle II then
decides which of the six: the domain that owns the consuming table owns the read. `genders` lives
in `internal/order` precisely because `order` owns `attendees.gender_id`. `event` owns `events` and
will own the per-event link rows, so both tables are its.

**Alternatives rejected**: A shared `pkg/master` package — `pkg/` is for non-domain utilities (DB,
config, logger) and this is business data. A new domain — forbidden outright by Principle I.

---

## D2. The public read needs no new endpoint, and that is load-bearing

**Decision**: Attach resolved social links to `EventDetail` (`internal/event/dto.go:57-78`), served
by the existing `GET /event/{slug}`.

**Rationale**: Verified — `EventFrame` calls `useEventBySlug(slug)` unconditionally at
`components/event/event-frame.tsx:30`, and EventFrame is rendered by the *layout*
(`app/(public)/events/[slug]/layout.tsx:20`). So `/event/{slug}` is already on the wire on **100%
of event-scoped pages**, including the free-registration routes. The header and footer consume data
the page is already fetching.

Three consequences fall out, each verified:

1. **No new unauthenticated surface**, so Principle IX needs no new threshold and no new switch.
2. **FR-019 is satisfied for free.** `GetPublishedEventBySlug` (`internal/event/service.go:76-127`)
   is one of the few reads that is **NOT** cached — it does plain repository reads, which is exactly
   why `content.go` never imports `pkg/cache` and never invalidates. A committed link change is
   visible on the next read with no invalidation obligation at all.
3. **Zero extra network requests.** Header and footer observers on the `["events", slug]` key are
   deduped by TanStack against EventFrame's own fetch.

**Alternative rejected**: a separate `GET /event/{slug}/socials`. It would add an unauthenticated
surface for Principle IX to govern, and — because a separate endpoint invites caching — would
inherit an invalidation obligation that attaching to the uncached detail read avoids entirely.

---

## D3. The header/footer event-context problem

**Problem**: `SiteHeader`/`SiteFooter` render in `app/(public)/layout.tsx`, the **parent** of
`app/(public)/events/[slug]/layout.tsx`, so they have no `params.slug`.

**Decision**: `useParams()` in a **client leaf**, with the server components left as server
components.

**Rationale — a verified framework fact, not a guess**: in the installed Next 16.2.12, `useParams`
reads `PathParamsContext` (`next/dist/client/components/navigation.js:157-172`), which is provided
**once at the AppRouter root** (`app-router.js:425`, value from `getSelectedParams(tree)` at :317).
A client leaf rendered by a *parent* layout therefore sees the *child* segment's params: `{slug}`
under `/events/[slug]/**`, `{}` on `/`, `/events` and `/tickets`, `{code}` on `/tickets/[code]`.

This is exactly how `SiteNav` already works (`site-nav.tsx:1` `"use client"`, `:35` `usePathname()`,
`:44` returns `null`): the client boundary is pushed to a leaf and the header stays a server
component. Three new leaves follow that shape — `HelpLink`, `SocialRow`, and a shared
`useCurrentEventSlug` hook.

Critically, `useParams` **beats a pathname-prefix rule** — the spec's own Assumptions call prefix
matching wrong, because `/events` (the list) shares the prefix and identifies no event. `useParams`
returns `{}` there, giving the correct answer by construction.

**Alternatives rejected, each for a concrete verified reason**:

| Option | Rejected because |
|---|---|
| Context published up by `EventFrame` | Data would flow **up** the tree — EventFrame cannot `setState` on an ancestor during render, so it must publish in an effect, leaving the chrome one commit behind. Worse, **residue**: React commits the new tree before running the old subtree's cleanup, so the homepage would briefly render the previous event's WhatsApp. |
| Module singleton + `useSyncExternalStore` | Same residue, plus a genuine server bug — a module-level singleton is per-Node-process, so two concurrent SSR requests would share it. |
| Portal from `EventFrame` | Portals do not server-render, so the row would never appear in SSR HTML. |
| Move header/footer down into both branches | Two copies of the chrome, so FR-024's "visually unchanged" degrades from a structural fact to a maintenance promise; header/footer unmount and remount on every cross-branch navigation. |
| Route groups as *multiple root layouts* | Documented: "navigating across multiple root layouts will cause a full page load" — every homepage↔event navigation becomes a document reload, discarding the whole TanStack cache. |
| Parallel routes (`@social` slot) | Residue is the **documented default**: a slot keeps its last matched subpage "even if they don't match the current URL". |
| Server `params` in the parent layout | **Impossible.** A layout's `params` covers the root segment down to *that* layout; `(public)` is above `[slug]`, so it is permanently `{}`. |

---

## D4. Four traps in the frontend wiring

Verified, and each would produce a spec violation rather than a visible error:

1. **`enabled:false` is `pending` forever.** `useEventBySlug("")` is disabled on non-event pages, and
   in TanStack Query v5 a disabled query sits at `status:'pending'`/`fetchStatus:'idle'`
   permanently. Branching the Help link on `isPending` would leave it in a loading state on **every
   non-event page** — which FR-020 forbids ("never absent, never inert, never a dead link").
   **Branch on `data` presence and `slug !== ""`, never on `isPending`.**
2. **No wrapper element in `(public)/layout.tsx`.** It is a bare fragment on purpose:
   `app/layout.tsx:49` sets `<body className="flex min-h-full flex-col">` and `site-footer.tsx:31`
   uses `mt-auto`. Any client wrapper returning a `<div>` breaks the sticky footer silently, on
   every guest page, with no console warning. A context provider renders no DOM and would be safe —
   but D3 needs none.
3. **Do not convert `site-footer.tsx` wholesale to a client component.** `new Date().getFullYear()`
   at :34 would then evaluate on both server and client.
4. **Do not add SSR prefetch/dehydration for `["events", slug]`.** There is no `HydrationBoundary`
   anywhere in the repo; the QueryClient is created fresh in `useState`
   (`providers/query-providers.tsx:14`), so the server HTML always renders the no-data branch
   (fallback WhatsApp, no social row) and so does the first client render. They agree by
   construction. US2 scenario 5 explicitly blesses this.

**Countdown safety**: `SalesCountdown` holds a 1 Hz interval, has no `key`, and sits at a fixed
child index in EventFrame (`event-frame.tsx:76`). It survives leaf navigation only because the
layout instance persists. D3 touches nothing above EventFrame, so the timer is untouched — a
*conditional* wrapper above it would have reset it.

---

## D5. The cached surface

**Decision**: One new `Family`, reusing the existing `Master()` scope. **`cmd/api/main.go` needs no
startup-refresh change.**

**Rationale**: `rc.Invalidate(startupCtx, cache.Master())` at `cmd/api/main.go:223` already bumps
`gen:master`, and `Master()` carries **no id** (`cache.go:112-118`), so every key scoped to it —
including a brand-new family — is orphaned by that single existing INCR. The comment at
`main.go:218-222` forbids adding more: "`Master()` and NOTHING else … FlushAll here, or passing a
second scope, would discard the event catalogue and every admin order list on every single boot."

It survives Redis being down **structurally, not by error handling**: the Invalidate sits inside the
`else` of the startup `Ping` (`main.go:196` vs `:209`). An unreachable store takes the `:197-208`
branch, logs a degraded start, and boots anyway — Principle VII's "MUST start and serve with Redis
absent". This is FR-012's four constraints, already satisfied by existing code.

**Rules that must hold** (each has a test guarding it):

- **`Family` is a Prometheus label value** (`metrics.go:5-11`). One family; any projection variant
  belongs in the `Fingerprint`, never in a second family.
- **Reading must never invalidate.** Both master surfaces share `gen:master`, so bumping on a miss
  would make them evict each other forever — hit rate near zero while **every functional test still
  passes**. Copy `master_test.go:101-131` and `gender_cache_test.go`'s `TestGenderReadsNeverInvalidate`.
- **Cache the repository record type**, never the DTO and never the sqlc struct (Principle III).
  Shaping happens above the cache call, as `service.go:377-381` does for genders.
- **`cache.Through` refuses to run inside a transaction** (`ErrInTransaction`, `through.go:33-36`) —
  a hard error, not a degradation. If validating a `platform_id` needs the list, hoist that read
  above `db.InTx`.
- **A test asserting only the returned list proves nothing** — a cache that never populates and one
  that works perfectly return identical data. Seed the fake store with a sentinel the database
  could never produce, as `gender_cache_test.go` does.
- **Forgetting `.WithCache(listCache)` at the composition root silently disables the surface** and
  every test still passes.

**One projection, not two.** Genders has two only because its two SQL queries return different
columns. The platform list has a single query, so it ships **one key**. Inventing a second
projection for symmetry would be cargo-culting.

---

## D6. Migration and seeding

**Decision**: One migration, `000018_event_social_media.{up,down}.sql` (the directory ends at
000017). Seeding is a plain `INSERT` inside the up migration — there is **no separate seeder**
(`cmd/seedadmin` seeds only the admin account).

**Shapes** — the two existing shapes map 1:1 onto the two new tables:

- `master_social_media` takes the **`genders` master shape**: `SMALLINT GENERATED ALWAYS AS
  IDENTITY`, `name … NOT NULL UNIQUE`, `is_active BOOLEAN NOT NULL DEFAULT TRUE`, `created_at
  TIMESTAMPTZ NOT NULL DEFAULT now()`, `created_by VARCHAR(50) NOT NULL`, nullable `updated_at`
  (no default), `updated_by VARCHAR(50)`. Born in its post-0013 shape so migration 000013's 40 lines
  of uuid→smallint surgery are never repeated.
- `event_social_media` takes the **event-child shape**: `UUID PRIMARY KEY DEFAULT
  uuid_generate_v4()`, `event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE`.

**Traps, all verified**:

- `GENERATED ALWAYS AS IDENTITY` **rejects an explicit id** in a plain INSERT. Seeding fixed ids
  needs `INSERT … OVERRIDING SYSTEM VALUE`, then
  `SELECT setval(pg_get_serial_sequence('master_social_media','id'), (SELECT COALESCE(MAX(id),1) …));`
  or the next insert collides at id 1.
- **The FK type must match exactly** — master is `SMALLINT`, so `event_social_media.platform_id` is
  `SMALLINT`, not `INTEGER`. Migration 000013:65 calls this out.
- **Omit `BEGIN`/`COMMIT`.** 000016:9-10 records the current rule: golang-migrate wraps each
  postgres migration itself.
- **`created_by = 'SYSTEM'` is a reserved literal, not an account** (000013:180-182). Since FR-006
  makes seeding the only write path, `updated_by` stays NULL on every seeded row.
- **`SCHEMA.md`'s ```sql fence opened at line 3 is never closed, and the file ends with no trailing
  newline** — appending naively concatenates onto the last `CREATE INDEX` line.
- **Neither TRUNCATE list is generated.** `e2e/support/db.ts:56` and
  `backend/internal/testsupport/testsupport.go:56` are hand-maintained and deliberately omit master
  data. `master_social_media` MUST stay out of both, or every test run wipes the nine seeded rows.
  `event_social_media` is cascaded via `events` but should be listed explicitly.

**FR-003 (stable identity) is satisfied by fixed seeded ids**, which is already an established
schema contract in this repo: `SCHEMA.md:87-90` records `order_statuses.id = 1 = PENDING` as
binding, and 000013:32-36 assigns ids explicitly rather than by insertion order for exactly this
reason. The header resolves WhatsApp by **id**, never by display name.

---

## D7. The per-event CRUD pattern

**Decision**: One self-contained vertical slice, `backend/internal/event/social.go`, modelled on
`content.go`.

**Rationale**: Verified and counter-intuitive — `content.go` is a single 692-line file holding DTOs
(:41-83), repository (:92-211), service (:216-454) and handlers (:460-692) **together**. The
`admin_dto.go`/`admin_handler.go`/`admin_service.go`/`admin_repository.go` quartet covers events,
ticket types and packages **only**. Splitting social links across the quartet would look consistent
with the filenames and be inconsistent with the actual pattern.

**Conventions that must be copied exactly**:

- Queries scoped `WHERE id = $1 AND event_id = $2`; `:execrows` row count is the **only** 404
  signal. Dropping the `event_id` predicate silently creates an IDOR.
- `requireEvent` is called on Create and List but **deliberately not** on Update or Delete — adding
  it changes a cross-event 404 from `CodeNotFound` to `CodeEventNotFound`, which clients branch on.
- Content-block PUT/DELETE return **200 with a null data field**, not 204 — two conventions coexist
  in this domain and social links must follow `content.go`'s.
- Routes mount via a `RegisterAdmin…Routes(g *echo.Group)` on the JWT-protected `adminAPI` group at
  `cmd/api/main.go:508`.

**Two things `content.go` does not have and this feature needs**:

1. **Unique-violation mapping.** Content blocks carry no unique constraint, so `content.go`'s
   repository has no `isUniqueViolation` idiom. FR-014's one-link-per-platform conflict needs the
   pattern from `admin_repository.go:446-449` (pgconn `23505` → domain sentinel → apperr).
2. **Registered error codes.** `apperr.Numeric` (`apperr.go:103-164`) is an **explicit switch**; an
   unregistered code falls through to `status * 1000`. `CodeSlugNotUnique` is already in the const
   block but missing from the switch, so it renders 400000 today. New codes must be added to
   **both** or the conflict renders 409000 instead of its sub-code.

**`sqlc generate` is manual** — `cd backend && sqlc generate`, verified with
`git diff --exit-code internal/`. `omit_unused_structs: true` means a new table produces no Go
struct until a query references it.

---

## D8. The two-catalog icon system

**Decision**: Extend the spec-009 triad **once per catalog**. Keep `icon_keys.txt` byte-identical
and add a **second** generated file plus a second exact-equality assertion.

**Rationale**: The triad is (1) a generator deriving keys mechanically from an installed package,
(2) a checked-in flat file the Go side `go:embed`s behind `Valid()`, (3) a vitest test failing
loudly on drift. Keeping the lucide file byte-identical preserves the existing gate's exact-equality
shape and guarantees SC-011 (every stored value keeps resolving) **with no data migration**, because
today's 7 live rows carry bare lucide keys that stay valid.

**Verified constraints**:

- `components/ui/icons-data.ts` is a **hand-checked-in** 1,756-entry metadata array with **no
  generator**, filtered at runtime against `dynamicIconImports` — so the offered set is a strict
  subset of the accepted set. A brand catalog needs its own metadata source.
- **`react-icons` has no dynamic import map.** Lucide's `DynamicIcon` gives per-icon lazy chunks so
  the 2,000+ set never enters the bundle; react-icons has no equivalent. `react-icons/fa6` is in
  Next's default `optimizePackageImports`, so *static* named imports tree-shake — but an
  **admin-chosen** brand key cannot be resolved that way. The brand catalog therefore needs an
  explicit key→component map, which is why bounding it to the platforms actually offered matters.
- `validateIcon` (`content.go:27`) rejects unknown keys with `CodeUnknownIcon` (400004).
- `iconkeys.Count()` is asserted by `content_test.go`'s embedded-catalog test — extending the
  catalog moves that number.

**Value format**: catalog-qualified, with **bare keys still accepted** as lucide. That is what makes
SC-011 true by construction rather than by migration.

---

## D9. Acceptance coverage

**Decision**: A new `e2e/specs/event-social.spec.ts`, plus additions to `support/api.ts`,
`support/journey.ts`, `support/db.ts` and `cache-refresh.spec.ts`.

**Verified structure**: the suite is flat — **no `fixtures/` directory and no Playwright fixture**
(`test.extend` appears nowhere). Shared code lives in `e2e/support/` as plain modules. Five spec
files exist. **Nothing currently touches the footer, header, Help link or any social mark**, so this
is entirely new coverage.

**Traps**:

- **The API is booted once for the whole run**, so a spec cannot re-seed the platform master
  mid-run and observe the change. Any assertion about master contents is asserting what the process
  loaded before the first test.
- **Only scenarios whose entire subject is the accelerator may skip.** FR-020–FR-023 are
  user-visible behaviour, not cache behaviour, so the new spec must **not** skip when
  `E2E_CACHE_ENABLED=false` — it must pass in both modes.
- **Assert exact accessible names and exact hrefs.** The README's rule exists because a real false
  green happened. Social marks are icon-only with `aria-label`, so a regex over footer text would
  pass against a footer rendering nothing.
- The Help link's accessible name is its visible text "Help"; the WhatsApp icon is `aria-hidden`.
  All three FR-020 destinations are asserted via `toHaveAttribute('href', …)`.
- Cache-hit assertions depend on `METRICS_ENABLED`, true only on the main API instance.
