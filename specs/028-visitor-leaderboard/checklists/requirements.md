# Specification Quality Checklist: Visitor Leaderboard & Self-Service Points

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-08-31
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

**Status: 16/16 pass.** Blocked on **D-01** (spec 027 landing), which is a sequencing dependency,
not a spec defect.

## Structural integrity (verified 2026-08-31)

- 46 functional requirements, sequential FR-001..FR-046, no gaps.
- 10 success criteria, 9 assumptions, 5 dependencies — all sequential.
- 0 `[NEEDS CLARIFICATION]` markers.

## Decisions carried in from the 2026-08-31 session

| Decision | Encoded in |
|----------|------------|
| Separate spec, not folded into 027 — new actor, new identity surface, new point source, public route | D-01, A-05 |
| Identification is **unguarded by design** — email only, no proof of possession | FR-001, FR-002, A-01 |
| Submissions are **not verified** — upload anything, get points | FR-016, A-04 |
| Default display name `{prefix} - {random}`, prefix per event, `jivester` here | FR-009, A-03 |
| A visitor's real name is **never** public | FR-010, SC-002 |
| The submission cap is the **only** control on this source | FR-024, FR-025, SC-003 |

## Two things this spec deliberately does not soften

**It refuses to call the identity authentication** (FR-002). Constitution Principle XII forbids it,
for the same reason Principle IX forbids describing an unenforceable throttle: a word in a document
that the system does not implement is how the next reader gets it wrong. The spec says "identify
themselves" and "recognised" throughout, never "log in".

**It names the exposure rather than burying it** (A-01): anyone who knows an attendee's email can
rename them on the public board and exhaust their submission cap. That combination — an unguarded
identity *and* an unverified point source — is sharper than either decision alone, and it is why
FR-013's admin name-reset and FR-042's admin reversal exist. Both are remedies for abuse that
cannot be prevented by design, given the decisions taken.

## Open, and deliberately so

- **A-01's revisit trigger**: if a point ever acquires monetary or redeemable value, Principle XII
  is void and must be reopened *before* that change ships. Nothing enforces this but the written
  record; it belongs in the review of any future change to what points are worth.
- **A-07's name-collision width**: four digits with retry. If an event runs far larger than
  expected, the retry rate is the signal to widen it, not a defect.
