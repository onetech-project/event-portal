# Specification Quality Checklist: Event Social Media Links

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-08-24
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification

## Validation Log

### Iteration 1 (2026-08-24) — 2 items failed, both fixed

- **Technology-agnostic success criteria** — FR-007 and SC-006 as first written said "database
  read", naming the storage tier. Both now say "read of the system of record", which states the
  same testable property without naming the technology.
- **Honest marker count** — the scope question about master-list curation was written only in prose,
  so a reader scanning for markers would have counted one open question when there were two. It was
  flagged inline before being answered.

### Iteration 2 (2026-08-24) — both clarifications answered, spec rewritten

- **Q1 → brand catalog alongside the existing one.** FR-007 through FR-010 replace the single
  blocked requirement. The verified consequence — the generated catalog file is pinned by a test
  asserting exact equality with the installed package's key list, which a second source breaks by
  construction — is now a requirement (FR-009) and a named constraint, not an implementation
  surprise.
- **Q2 → seeded now, CRUD deferred.** User Story 4 was removed from scope rather than downgraded,
  and the two things that answer costs the feature are stated plainly instead of quietly retained:
  SC-007 no longer claims a new platform needs no deployment, and the deferred follow-up's
  governance obligation (commit-triggered invalidation becomes mandatory the moment a write path
  exists) is recorded in Out of Scope.
- **Ninth seeded row "Other" with the `link` icon** added to FR-002. Verified: `link` is a real key
  in the *existing* catalog, so the catch-all renders regardless of how the brand catalog lands.

### Iteration 3 (2026-08-24) — precision fix, verified against the route tree

- The event/non-event split was stated as a URL-prefix rule, which is **wrong for this codebase**:
  the event list shares the `/events` prefix with every event-scoped page but identifies no event.
  The split is now by whether a single event is identified, with both sides enumerated, and
  free-registration pages are explicitly included as event pages with the reasoning stated.

### Iteration 4 (2026-08-24) — adversarial review, 1 defect fixed

A five-lens review (internal consistency, repo-truth, governance, testability, completeness) raised
**54 findings**; each was then put to an independent agent instructed to refute it. **51 were
verified and 51 refuted** — mostly as concerns the spec already addressed in Assumptions, Out of
Scope, or Clarifications. **One survived** and was a real defect:

- The Clarifications section cited **FR-011** for the service-start rule. FR-011 is the
  read-acceleration/fail-open requirement and says nothing about service start or invalidation
  triggering; **FR-012** is the requirement that encodes it. Corrected. The other citations of
  FR-011 (Dependencies & Constraints) were checked and are correct as they stand.

**Honest gap**: 3 of the 54 findings were still in verification when the review process was
terminated, so they were neither confirmed nor refuted. They are not known defects — they are
unreviewed. Recorded rather than counted as passes.

### Iteration 5 (2026-08-26) — post-implementation clarifications, 16/16 still passing

Three clarifications arrived after the feature shipped. Each was recorded in the spec, implemented,
and covered by a test seen failing first where it pinned a defect:

- **FR-016a** — the platform chooser uses the shared `Select` (shadcn over Base UI) and shows the
  platform NAME, not the stored id. Base UI's `Select.Value` renders the raw value by default, so
  the defect was what happened by omission; the repository already solved it for gender in
  `holder-fields.tsx`. Confirmed red with a bare `<SelectValue />` before fixing.
- **FR-016a (icon clause)** — the chooser shows each platform's icon beside its name, in the
  options and on the trigger, kept `aria-hidden` so no accessible name changes.
- **FR-021a** — the footer omits WhatsApp on an event page, because the header's Help link already
  carries it. This forced two corrections to text written before it: US1 scenario 2 and SC-002 both
  claimed *every* configured link appears in the footer, which is no longer true. Both were
  rewritten rather than left to contradict the new requirement.

No checklist item changed state: all 16 were passing before and remain so.

### Two pre-existing suite races repaired (2026-08-26)

Two specs this feature does not otherwise touch were failing intermittently, and both are fixed
here rather than deferred — Principle VIII is explicit that "unrelated failure is not an exemption:
it is either a real regression or a broken test, and both are fixed before the merge."

Neither was a regression from this feature, and that was established rather than assumed:

- `admin-console.spec.ts:599` captured its page-two baseline with `visibleRowKeys()`, which reads
  `allInnerTexts()` ONCE and returns `[]` on a table that has not rendered yet — hence the reported
  `Expected [] / Received ["ORD-…"]`. The admin console renders no guest chrome at all (verified by
  grep: no `SiteHeader`, `SiteFooter`, `SocialRow` or `HelpLink` anywhere under `app/(admin)`), so
  nothing in spec 024 can reach it. Fixed by awaiting the known row count first.

- `guest-purchase.spec.ts:699` read `body.textContent()` immediately after booking, with no wait for
  the order panel; the captured text showed "Loading your order…". This one IS on a page spec 024
  touches, so the timing could have been perturbed by the two new chrome observers — but the race
  was already there.

  **The more important half: that race could produce a FALSE GREEN.** On a page still loading,
  `expect(body).not.toMatch(/550[.,]000/)` passes because the page renders no figures at all — so
  the assertion guarding against the fee-inclusive total leaking into the forms step would have
  silently stopped guarding anything. Fixed by waiting for the loading state to clear before
  reading.

### Implementation deviation (2026-08-26)

FR-007's picker clause is **not** implemented; the rest of FR-007 is. Recorded in the spec's Out of
Scope with the reasoning: with platform CRUD deferred, nothing in this feature picks an icon, and
widening content-block icons to give the picker a reason to offer brand marks would have broken
FR-009's invariant (the server accepting a value the picker cannot offer).

## Notes

### One assumption is flagged as the most likely to be wrong

The one-link-per-platform rule (FR-014) applies to the "Other" catch-all too, so an event with both
a Discord and a Telegram can save only one of them. Lifting it properly requires a per-link label,
which the request's schema does not carry. This is recorded in Assumptions with the trade-off
stated, and is the first thing to revisit if organisers hit it.

### Governance precondition — not a checklist failure, but a blocker for `/speckit-plan`

Principle VII's cacheable-surface list is **closed**, and the social platform master list is not on
it. FR-011 therefore cannot be satisfied until the constitution admits it **by name**, with the
same-change updates to ARCHITECTURE.md, PRD.md and SCHEMA.md that Governance and AGENTS.md require.
Recorded in the spec's Dependencies & Constraints section.
