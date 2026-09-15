# Specification Quality Checklist: Frontend Architecture Refactor

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-08-13
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs) — *qualified, see Notes*
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders — *qualified, see Notes*
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain — **all resolved 2026-08-13**
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details) — *qualified*
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification — *qualified*

## Constitution Alignment (project-specific)

- [x] Principle VI (guest-first, no account required) preserved — FR-010
- [x] Principle VII (cache never authoritative for inventory; no-store for quota reads)
      preserved — FR-004, FR-025, US4 scenario 2
- [x] Principle VIII (e2e is the acceptance gate) honoured — FR-037, SC-009
- [x] Critical Data Flow Rules the frontend renders are pinned — FR-040
- [x] Governance sync requirement (ARCHITECTURE/PRD/SCHEMA with any amendment) — FR-042

## Notes

### The three "qualified" content-quality items

This feature's subject **is** the codebase's structure. Its stakeholders are the
contributors and agents who work in the repository and the operator accountable for the
admin console's security; its deliverable is a set of engineering rules. Naming route
groups, server actions, middleware and cookies is therefore the specification's content,
not leakage of implementation detail into a user-facing spec.

Where the distinction can be held, it is held, and this was applied rather than asserted:

- Requirements state the constraint and the observable outcome, not the mechanism —
  FR-006 says the credential must be unreadable by page scripts and names what is
  prohibited, rather than prescribing cookie flags.
- Success criteria are stated as things an observer can measure without reading the
  source — SC-002 is verified by *attempting to read* the credential; SC-003 counts bytes
  of transmitted content; SC-008 is verified by deliberately introducing four violations.
- Every user story is framed by what a buyer, an admin, or a contributor experiences, and
  each carries an Independent Test that observes behaviour rather than structure.

The one place a concrete count appears (SC-007, "from 56") is a measured property of the
current tree, included because "materially fewer" is not testable and the baseline is
what makes the target meaningful.

### Resolved clarifications

All thirteen decisions are settled and integrated. Each is recorded in the spec's
`## Clarifications` section and applied to the requirements it governs:

| Decision | Answer | Applied to |
|----------|--------|-----------|
| Role of `frontend/__test__/` | Relocation of the root `e2e/` suite; no second suite | FR-038, FR-038a–e; SC-009, SC-009a/b; FR-042 (Principle VIII rewrite) |
| Scope of "API call always on the server side" | Bans browser→Go API only; TanStack Query survives against this app's own endpoints | FR-005, FR-005a/b |
| State-management library for `store/` | **Declined for now.** `store/` arrives empty as a placement rule; the Constitution records the conditions for adopting one later, so a future addition needs no fresh amendment | FR-032, FR-032a–d; FR-042 |
| File-size and separation rule | One exported component per file + 500-line ceiling, lint-enforced, with declared exemptions | FR-033a–g; SC-014–SC-016 |
| `lib/` organisation | Grouped by domain, sharing the backend's domain vocabulary; `other.ts` is not literal | FR-033e-i–iv; SC-030, SC-031 |
| Admin token storage | `HttpOnly` cookie, confirmed — **and** the CSRF exposure it creates is now closed rather than inherited | FR-006, FR-006a–g; SC-032–SC-035 |
| `components/` organisation | Domain-based within audience, same vocabulary as `lib/`/`types/`/`schema/`/`services/`; chrome and primitives stay cross-cutting | FR-028a–c; SC-036 |
| Cookie same-site policy | `Lax` — blocks cross-site writes without bouncing admins on inbound external links | FR-006b |
| Gatekeeper scope over public routes | Public routes evaluate **no** session at all, and the scope is declared rather than defaulting to every request | FR-010a–c; SC-037, SC-038 |
| Guest order-step redirect ownership | The server component that fetches the order, before rendering. The gatekeeper owns authentication redirects only | FR-010d–f; SC-039–SC-041 |
| Observability scope | Split — seam in this spec, infrastructure in a follow-up | FR-005l–q; SC-042–SC-045 |
| Acceptance suite packaging | **One** `package.json` shared with the frontend — reversed from a separate manifest; only one of the three original objections survived re-examination | FR-038c-i, FR-038c-ii-a, FR-038c-iii |
| API address variable | Published → server-side, but the **value** changes too and both coexist during transition | FR-005i, FR-005i-i–iv; SC-046, SC-047 |

The commit-time quality gate (Husky, lint-staged, Prettier, ESLint, unit tests) was
supplied as direction rather than as an answer to a question, and is recorded the same
way: FR-043–FR-053, SC-017–SC-020.

### Two figures worth carrying into planning

Both were measured, not estimated, and both change how the work should be sequenced:

- **The 500-line ceiling catches only 2 files today** (673 and 635 lines). It is a
  regression backstop. The one-component-per-file rule is what drives the cleanup — it
  catches 14 non-exempt files, the worst holding 6 components. FR-033d states this
  explicitly so a plan does not mistake the cheap rule for the whole job.
- **The unit suite is 843 tests across 97 files in ~21 seconds** (re-measured 2026-08-28,
  under `bun test --isolate --parallel`; it was 345 tests in 8.57 s under Vitest when this
  was written). That is what makes FR-046's full-suite-on-every-commit choice affordable
  rather than aspirational — and it depends on `--parallel`: isolation alone costs 131 s.

### What the multi-agent research changed

Four parallel readers mapped the acceptance-suite topology, every repo reference to it,
the client read surface, and the client state surface; an adversarial critic then
spot-checked their claims against the files. The critic overturned **7**, two of which
changed what the spec requires rather than merely a number. Recorded here because a
future reader will otherwise re-derive them:

| Finding | Effect on the spec |
|---------|-------------------|
| The Go API already trusts a forwarded-address header unconditionally, and caps payment streams at 10 per address | FR-005c/d, SC-021/022 — without this, the refactor collapses every guest onto one address and an 11th concurrent checkout is refused in production only |
| The API address is a **build-time** value today; the deploy script refuses to build without a target environment | FR-005i, SC-026 — inverts the deploy contract across compose, image, script and README |
| Five published merchant-identity settings have no API behind them | FR-005j, SC-025 — a naive cleanup blanks them and silently defeats a payment-security instruction |
| The unit-test runner **already** collects tests out of nested dependency directories (reproduced, not theorised) | FR-038b — needs a depth-matching exclusion *and* a named directory exclusion; one alone is insufficient |
| The application's ignore file is root-anchored and is **not** a safety net for the relocated suite | FR-038b-i — ~45MB plus every trace/video becomes committable if the rules are "tidied" instead of moved |
| Exactly **two** paths break on the move; everything else is config- or file-relative | FR-038c — the move is mechanically small; the cost is collateral, not path rewriting |
| Playwright downloads no browsers on install; the suite is ~45MB, not ~150MB | Assumptions — removes a phantom risk the spec would have inherited |
| Principle VI does not constrain frontend libraries at all; the Technology Stack bullet does | FR-042 — the original amendment framing was simply wrong and is corrected |
| Applying FR-032a honestly leaves `store/` with no clearly justified occupant | FR-032c — flagged for decision rather than silently specified |
| Admin list filters are `searchParams`, not client state | FR-032d — makes those pages server components and removes 2 client-callable endpoints |
| 8 files carry `"use client"` with no browser requirement; 1 shared component is dead code | FR-027a/b — the cheapest available progress |
| 14 of 21 route files are client, not 17; 7 are already server-rendered | Overview corrected |

### Validation history

- Iteration 1 (2026-08-13): initial draft validated. All items passed except the
  [NEEDS CLARIFICATION] count, which sat at its permitted limit of 3 with each marker
  justified. No rewrite iterations required.
- Iteration 2 (2026-08-13, `/speckit-clarify`): all 3 markers resolved by user decision;
  a fourth clarification (file separation) and a directed addition (commit-time gate)
  integrated. Requirements grew from 42 to 53 top-level items plus sub-items; success
  criteria from 13 to 20. Re-validated: **21/21 items passing** (20/21 before).
- Iteration 3 (2026-08-13): multi-agent research integrated (see table above), and the
  `lib/` organisation resolved to domain grouping. **89 requirement clauses, 33 success
  criteria**, 6 clarifications recorded, no duplicate identifiers, no remaining
  `[NEEDS CLARIFICATION]` markers. Re-validated: **21/21 items passing**.

- Iteration 4 (2026-08-13): the store decision closed — library declined, conditions for
  a future adoption recorded in the amendment scope instead. The superseded clarification
  is struck through rather than deleted, so the reversal is visible. **No open decisions
  remain.** Re-validated: **21/21 items passing**.

  Worth noting for the record: this reversal is the multi-agent research paying for
  itself. The library had already been approved; the enumeration that showed it had
  nothing to hold was only performed because a critic was asked to apply the spec's own
  FR-032a against the actual codebase rather than accept the requirement as written.

- Iteration 5 (2026-08-13): a confirmation question about token storage surfaced a
  **material security gap** — the spec mandated the cookie (FR-006) but said nothing about
  cross-site request forgery, which is the risk the cookie *introduces*. `grep` confirmed
  the word appeared nowhere in the spec and nowhere in the codebase. Closed by FR-006a–g
  and SC-032–SC-035, written against the **installed** Next.js 16.2.12 documentation in
  `node_modules/next/dist/docs/` rather than from recall, per `frontend/AGENTS.md`'s
  warning that this version diverges. Three framework behaviours were verified there and
  are now requirements: the origin-versus-host check on server actions, the fact that it
  does **not** extend to route handlers, and the need for a stable action-encryption key
  on self-hosted standalone builds. `components/` also moved to domain grouping
  (FR-028a–c). **99 requirement clauses, 38 success criteria**, 9 clarifications, no
  duplicates, no `[NEEDS CLARIFICATION]` markers. Re-validated: **21/21 items passing**.

- Iteration 6 (2026-08-13): a confirmation question about whether the gatekeeper skips
  public URLs found the spec correct but **weaker than it should be** — FR-010 said public
  routes stay *reachable*, which is not the same as saying no session is evaluated for
  them, and nothing constrained the gatekeeper's scope at all. Since the framework's
  default is to intercept every request, an unstated scope means a session check on every
  asset the guest journey loads — on the path the constitution makes guest-first by
  principle. Closed by FR-010a–c and SC-037/038. Cookie policy settled at `SameSite=Lax`
  (FR-006b). **102 requirement clauses, 40 success criteria**, 11 clarifications.
  Re-validated: **21/21 items passing**.

- Iteration 7 (2026-08-13): guest order-step redirects assigned to the server component
  that fetches the order (FR-010d–f, SC-039–SC-041), drawing the line rule 7 left
  ambiguous: the gatekeeper owns authentication redirects, data-dependent routing lives
  with the data. Reading the existing code to specify the move surfaced **two behaviours
  defined by what does not happen**, which a happy-path test would never notice losing:
  an `EXPIRED` or `CANCELLED` order is deliberately *not* forwarded to the confirmation
  screen (a success screen would misreport a journey that ended without a purchase), and
  an order opened under the wrong event's address is explained rather than silently
  redirected. Both are now pinned by SC-040. **105 requirement clauses, 43 success
  criteria**, 12 clarifications, no duplicates, no `[NEEDS CLARIFICATION]` markers.
  Re-validated: **21/21 items passing**. **No open decisions remain.**

- Iteration 8 (2026-08-13, during implementation): the acceptance suite's separate
  `package.json` was reversed in favour of a single shared manifest. Recorded here because
  the reversal was decided by re-testing the original objections rather than by re-reading
  them: the database driver never reaches the runtime image (it is a dev dependency and the
  image copies only standalone output), the two-lockfile hazard predates this work, and only
  the module-system conflict was real — reproduced as `Cannot use 'import.meta' outside a
  module`, then fixed in one line without weakening the file-relative resolution it exists
  for. **22/22 items passing.**
