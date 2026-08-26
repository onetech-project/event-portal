# Implementation Plan: Event Social Media Links

**Branch**: `024-event-social-media` | **Date**: 2026-08-24 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/024-event-social-media/spec.md`

## Summary

Give each event its own social presence. A seeded, shared list of nine platforms (the eight named
brands plus an **Other** catch-all on the `link` icon) supplies the name and mark; an event supplies
only a URL per platform. Guests see those marks in the footer of every event-scoped page, and the
header's Help link resolves to that event's WhatsApp with the operator's current number as the
fallback. Non-event pages lose their hardcoded social row entirely.

**Technical approach.** Both tables live in the `event` domain — Principle I fixes the domain list
at six, and `event` is the domain that consumes them, matching how the `genders` master lives in
`order` for exactly that reason. The public read needs **no new endpoint**: `EventFrame` already
fetches `/event/{slug}` on every event-scoped page, so the API assembles each link with its
platform's resolved name and icon and returns them on `EventDetailDTO`. That single decision is
what makes the frontend work tractable — the footer and header consume data they are already
fetching, and no new unauthenticated surface is created for Principle IX to govern.

The platform master is the only cached surface. It has no application write path in this feature,
so Principle VII's **service-start** rule governs its freshness, with the standard expiry as a
backstop.

## Technical Context

**Language/Version**: Go 1.26.5 (backend); TypeScript 5 / React 19.2.4 on Next.js 16.2.12 App
Router (frontend)

**Primary Dependencies**: echo (HTTP), sqlc (query generation), golang-migrate (schema),
go-redis (read cache); TanStack Query 5, React Hook Form 7, Zod 4, TailwindCSS 4,
`lucide-react` 1.28 (general icon catalog), `react-icons` 5.7 (brand catalog — **already
installed**, and already the source of the two marks the current footer draws)

**Storage**: PostgreSQL (system of record); Redis (read accelerator only, per Principle VII)

**Testing**: Go unit + database-backed (`backend/scripts/test.sh`); Vitest (frontend logic and
components); Playwright (`e2e/`) as the acceptance gate

**Target Platform**: Linux server (containerized API + Next.js), guest browsers including mobile

**Project Type**: Web application — Go modular-monolith API + Next.js frontend

**Performance Goals**: No per-request read of the system of record for the platform master; no
added latency on the event detail read that every event page already performs

**Constraints**: Existing guest layout preserved exactly (FR-024); the Help link must never be
absent, inert, or dead, including while the event is loading (FR-020); icon values stored by
spec 009 must keep resolving with no data migration (FR-007, SC-011)

**Scale/Scope**: 9 seeded platforms; a handful of links per event; 2 new tables, 1 migration,
1 constitution amendment, 3 guest-visible surfaces changed

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Basis |
|---|---|---|
| I. Modular Monolith | **PASS** | Both tables and all logic land in `internal/event/`. No new domain is created — the principle fixes the list at `admin`, `event`, `order`, `payment`, `ticket`, `notification`. Migrations remain the sqlc basis. |
| II. Domain Isolation | **PASS** | `event` owns both tables and reads only its own. Nothing in `order`, `ticket`, or `payment` is imported. The header's WhatsApp value arrives on `EventDetailDTO`, already the event domain's own wire contract, so no cross-domain read is introduced. |
| III. DTO Isolation | **PASS (with a rule to hold)** | New `dto.go` shapes for both the platform master and the resolved per-event link. The cached value MUST be the domain DTO, never the sqlc struct — Principle VII states this explicitly. |
| IV. Transactional Integrity & Idempotency | **N/A, stated not assumed** | This feature writes no order, payment, ticket, or quota state, opens no gateway session, and adds nothing to the booking or checkout transaction. The ban on cache calls between `BEGIN` and `COMMIT` is therefore untouched: the cached surface here is read on the event detail path, which is not a transaction. |
| V. Payment Gateway Abstraction | **N/A** | No payment surface is touched. |
| VI. Guest-First MVP Scope Discipline | **PASS** | Additive, guest-facing, requires no account. Introduces none of the enumerated out-of-scope technologies. Redis use stays inside the Principle VII carve-out this principle grants and widens it no further. |
| VII. Cache as a Disposable Read Accelerator | **FAILS PENDING AMENDMENT — see Complexity Tracking** | The cacheable-surface list is **closed**; the social platform master is not on it, and the principle states that adding a surface requires amending the constitution. |
| VIII. End-to-End Acceptance Coverage | **PASS, with mandatory work** | See the acceptance rows below. |
| IX. Request Throttling | **PASS** | No new unauthenticated surface. The public read rides on `/event/{slug}`, which already exists and is already governed. The admin surfaces are authenticated. No new threshold, and therefore no new switch, is introduced. |

**End-to-end acceptance (Principle VIII) — always applicable, never omit this row:**

- [x] **Does this feature touch a flow covered by `e2e/`?** Yes, and broadly. The guest purchase
      journey renders the changed footer on every one of its screens, and the changed header on
      every guest page in the suite. The event detail response gains a field. Specs covering the
      guest journey, the event detail page, and ticket lookup are all in the blast radius; the
      exact files are named in `research.md` once the suite survey lands.
- [x] **New user-visible flow → new scenarios.** Three are mandatory, matching FR-028: (1) an event
      with links renders them in the footer and each opens its URL; (2) a non-event page renders no
      social row; (3) the Help link resolves to all three destinations — the event's WhatsApp, the
      operator's number on an event without WhatsApp, and the operator's number on a non-event
      page. A fourth covers the admin authoring round-trip through the real API.
- [x] **Bugfix?** No. This is a new capability, so the fails-first rule does not apply — but the
      three scenarios above MUST be confirmed failing against the unmodified frontend, since all
      three describe behaviour that does not exist yet.
- [x] **Behaviour under `E2E_CACHE_ENABLED=false`?** Yes — the platform master is a cached surface,
      so this is exactly the kill-switch case Principle VII requires proving. The suite must pass in
      both modes, and the disabled mode must return identical marks by reading the system of record
      directly. A scenario that passes only because the cache is warm would be a false green.

**Post-Phase-1 re-check (completed 2026-08-24)** — design did not weaken any gate, and moved two:

- **Principle VII — the design got *smaller*, not larger.** Research D5 established that the
  service-start refresh needs **no code at all**: `main.go:223` already invalidates `cache.Master()`,
  which carries no id, so a new master-scoped family is covered by an existing INCR. FR-012's four
  constraints are met by code already in the tree. The surface is one `Family`, one key, reusing the
  existing `Master()` scope — no new `ScopeKind`. The amendment remains required and remains the
  only failing gate.
- **Principle IX — upgraded from "no new threshold" to "no new surface at all."** Research D2
  verified `EventFrame` calls `useEventBySlug` on 100% of event-scoped routes, so the guest read
  rides on the existing `GET /event/{slug}`. Nothing unauthenticated is added.
- **Principle III — one concrete obligation.** The cached value is the *repository record type*,
  never the DTO and never the sqlc struct; shaping happens above the cache call.
- **Principle II — confirmed clean.** Both tables are event-owned and read only by `event`. No
  cross-domain interface is needed, because the header's WhatsApp value arrives on `EventDetail`,
  already the event domain's own wire contract.
- **Principle IV — re-confirmed N/A, with one live hazard.** `cache.Through` returns
  `ErrInTransaction` — a hard error, not a degradation. If validating a `platform_id` ever needs the
  cached list, that read MUST be hoisted above `db.InTx`. Recorded because the failure is a 500, not
  a slow path.
- **Principle VIII — coverage is entirely new.** Research D9 verified that nothing in the suite
  currently touches the footer, header, Help link or any social mark, and that
  `components/layout/` has no unit tests at all. The new spec must **not** skip when
  `E2E_CACHE_ENABLED=false`: only scenarios whose whole subject is the accelerator may skip, and
  FR-020–FR-023 are user-visible behaviour.

## Project Structure

### Documentation (this feature)

```text
specs/024-event-social-media/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/           # Phase 1 output
├── checklists/
│   └── requirements.md  # Spec quality checklist (already written)
└── tasks.md             # Phase 2 — /speckit-tasks, NOT created here
```

### Source Code (repository root)

```text
backend/
├── migrations/
│   └── 000018_event_social_media.{up,down}.sql   # both tables + the 9 seeded rows
├── internal/event/
│   ├── social.go                                  # NEW: ONE vertical slice — DTOs, repo,
│   │                                              #      service, handlers, as content.go does
│   ├── social_test.go                             # NEW
│   ├── queries/event.sql                          # EXTENDED: sqlc queries (then `sqlc generate`)
│   ├── eventsql/                                  # REGENERATED — never hand-edited
│   ├── dto.go                                     # EXTENDED: SocialLinks on EventDetail
│   ├── service.go                                 # EXTENDED: 4th repo read in GetPublishedEventBySlug
│   └── iconkeys/
│       ├── icon_keys.txt                          # UNCHANGED — byte-identical, deliberately
│       ├── brand_icon_keys.txt                    # NEW: the second catalog
│       └── iconkeys.go                            # EXTENDED: catalog-aware Valid()
├── pkg/
│   ├── cache/surfaces.go                          # EXTENDED: one Family + registry entry + one key
│   └── apperr/apperr.go                           # EXTENDED: const block AND the Numeric switch
└── cmd/api/main.go                                # EXTENDED: route registration ONLY (see below)

frontend/
├── lib/
│   ├── use-current-event-slug.ts                  # NEW: the one place that knows "is an event identified"
│   ├── types.ts                                   # EXTENDED
│   └── queries.ts                                 # EXTENDED
├── components/layout/
│   ├── site-header.tsx                            # stays a SERVER component; hardcoded <a> → <HelpLink/>
│   ├── site-footer.tsx                            # stays a SERVER component; SOCIALS const deleted
│   ├── help-link.tsx                              # NEW: "use client" leaf
│   ├── social-row.tsx                             # NEW: "use client" leaf
│   └── site-footer.test.tsx                       # NEW (no tests exist for this directory today)
├── components/ui/icon-picker.tsx                  # EXTENDED: two catalogs, one search box
├── components/event/content-icon.tsx              # EXTENDED: two-catalog renderer + fallback
├── components/admin/social-links-form.tsx         # NEW
├── app/(admin)/admin/events/[id]/page.tsx         # EXTENDED: mount the section
├── app/(public)/layout.tsx                        # NO CHANGE — stated so it is not "improved"
└── scripts/generate-icon-keys.{mjs,test.ts}       # EXTENDED: second output + second assertion

e2e/
├── specs/event-social.spec.ts                     # NEW
├── specs/cache-refresh.spec.ts                    # EXTENDED
└── support/{api,journey,db}.ts                    # EXTENDED (db.ts: EXCLUDE the master)

backend/internal/testsupport/testsupport.go        # EXCLUDE the master from Truncate

# Governance — amended in the SAME change, per Governance + AGENTS.md
.specify/memory/constitution.md                    # v6.1.0 -> v6.2.0 + Sync Impact Report
ARCHITECTURE.md  PRD.md  SCHEMA.md                 # kept in sync with the amendment
```

**`cmd/api/main.go` gets route registration and nothing else.** Research D5 verified that
`rc.Invalidate(startupCtx, cache.Master())` at `main.go:223` already bumps `gen:master`, and
`Master()` carries no id — so a brand-new master-scoped family is orphaned by that existing INCR.
FR-012's four constraints are satisfied by code that already exists. Adding a second Invalidate or a
second scope is forbidden by the comment at `main.go:218-222`: it "would discard the event catalogue
and every admin order list on every single boot."

**Structure Decision**: Web application, following the repository's existing split. No new
top-level directory and no new Go domain.

The backend work is **one self-contained vertical slice**, `internal/event/social.go`, modelled on
`content.go` — which research verified is a single 692-line file holding DTOs, repository, service
and handlers *together*. The `admin_dto.go`/`admin_handler.go`/`admin_service.go`/
`admin_repository.go` quartet covers events, ticket types and packages **only**. Splitting social
links across that quartet would look consistent with the filenames and be inconsistent with the
actual pattern.

On the frontend, `SiteHeader` and `SiteFooter` **stay server components**; the client boundary is
pushed to two new leaves, exactly as `SiteNav` already does. `app/(public)/layout.tsx` is not
touched — it is a bare fragment on purpose, and any wrapper `<div>` breaks the sticky footer
silently on every guest page.

## Complexity Tracking

> Filled because the Constitution Check has one gate that does not pass as-is.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|--------------------------------------|
| **Principle VII: caching a surface not on the closed list.** Requires amending the constitution to v6.2.0, admitting the social platform master **by name**. | The request asks for it directly, and the surface fits the admitted rationale precisely: it is read on every guest page that renders a footer, and in this feature it can only change by deployment — the same near-immutability that admitted `genders` in v6.1.0. | **Not caching it** was considered and is genuinely viable — nine rows is a cheap read. It is rejected because the user asked for caching explicitly, and because the surface qualifies on the exact grounds v6.1.0 already recorded. **Widening the principle to admit "master data" as a category** is rejected outright: the v6.1.0 Sync Impact Report states the `genders` admission "does not admit master data as a category", and `fees` and `order_statuses` are named there as staying outside for reasons that still hold. The amendment must therefore be BY NAME. |

**Precedent, not improvisation**: v6.1.0 was itself triggered by spec 023 and shipped with it. The
amendment is part of this feature's change, not a prerequisite landed separately — and per
Governance it carries a documented rationale, a version bump, an updated Sync Impact Report, and
same-change updates to ARCHITECTURE.md, PRD.md and SCHEMA.md.

**Table names** are the ones the request named — `master_social_media` and `event_social_media` —
each taking an existing shape from this schema rather than inventing a third: the master takes the
`genders` shape, the per-event table takes the `event_activities` shape. See
[data-model.md](./data-model.md).

**Version bump is MINOR (6.1.0 → 6.2.0)**, by the same reasoning the 6.0.0 → 6.1.0 report recorded:
a surface is added to a closed enumeration, nothing compliant before becomes non-compliant, no
principle is removed or redefined.

**One obligation the amendment must carry forward.** This feature relies on the service-start rule,
which applies only while the surface has no write path. The spec defers admin CRUD for the platform
list (Out of Scope), so the amendment MUST record that adding that CRUD later makes commit-triggered
invalidation mandatory — otherwise the follow-up ships a list that goes stale until a restart.
