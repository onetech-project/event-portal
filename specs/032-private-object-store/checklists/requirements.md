# Specification Quality Checklist: A Private Object Store — Every Image Read Through a Signed Link

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-09-24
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

## Notes

- File and function names appear in **Context** only, to pin down the current state being
  changed (the one resolution point, the compose policy block, the unresolved banner). The
  requirements and success criteria describe behaviour. That matches specs 030 and 031 in
  this repository.
- Constitution principles (VII, VIII) and earlier specs' FRs (028 FR-061/062/063/094, 031
  FR-001/008b/018) are cited as governance constraints being amended, not as implementation.
- Both markers were resolved by the user on 2026-09-24 and recorded under Clarifications:
  - **FR-010**: valid for 7 days, reused for 6, so every link handed out has at least 1 day
    left.
  - **FR-021**: the uploaded banner is shown on the event listing, the detail page and the
    venue guidelines card, falling back to `banner_url` (spec 028 FR-063 as written).
- Iteration 2: FR-021b first said operator banner surfaces "already read the uploaded banner".
  Checking the code showed that is false: the Super Admin event form's preview reads
  `banner_url` too. FR-021b now brings that preview under the same rule, as a direct
  consequence of FR-021 rather than a new question.

## Traceability: what proves each requirement (T072)

Acceptance scenarios are in `frontend/__test__/specs/object-store-privacy.spec.ts` unless
another file is named. Go tests are database-backed where they touch rows. The rig proofs
(T060–T062) were run on 2026-09-24 against the local MinIO.

| Proof | Covers |
|---|---|
| (a) "an unsigned request for a brand object is refused" | FR-001, FR-002, FR-005, FR-010, FR-025, SC-001 |
| (b) "the uploaded banner shows on the listing and the detail page" (hero and venue guidelines card) | FR-021, FR-021a, SC-002, SC-009 (guest half) |
| (c) "a stored banner URL is shown when nothing was uploaded" | FR-021 fallback order |
| (d) "a replaced banner shows on the listing's next load" | FR-013, SC-007 |
| (e) "the Super Admin form previews the uploaded banner, and the stored column is unchanged" | FR-021b, FR-015, SC-009 |
| (f) "an event Admin's rail wears the signed logo, and a replacement on reload" | FR-005, FR-013, SC-002, SC-007 |
| (g) "the listing and the detail page render with every image request failing" | FR-011, FR-018 (what a missing image looks like) |
| (h1) "two reads hand out the identical link" (skips with the cache off) | FR-012, FR-014, SC-003, SC-006 |
| (h2) "a brand image is served with a year-long, immutable Cache-Control" | FR-008, SC-003 |
| `story-mission.spec.ts` proof link: `X-Amz-Expires=300`, `visitor/` path, same host as brand | FR-009, FR-016, FR-025, SC-008 |
| `guest-purchase.spec.ts` "a logo that cannot be fetched" (aborts `**/ticketing/event/**`) | FR-011, FR-018 |
| `pkg/objectstore` `links_test.go`: reuse, minimum life, stale entry overwritten not served (H1), non-brand refused, fail-open | FR-006, FR-010, FR-012, FR-013, FR-014, FR-019, SC-006 |
| `pkg/objectstore` `minio_test.go`, `objectstore_test.go`, `visibility_test.go`: signer host, key layout, UTC date, legacy recognition | FR-009, FR-025, FR-022 (legacy keys still sign) |
| `pkg/cache/links_test.go`: `brand_links` surface, SET NX, kill switch, in-transaction refusal | FR-014, FR-019 |
| `internal/event` `brand_listing_test.go`, `brand_detail_test.go`, `brand_cache_control_test.go` | FR-005, FR-008, FR-015, FR-021, FR-021a |
| `internal/event/brand_degrade_test.go`: a failing signer, and no store at all, leave every read whole | FR-011, FR-018 (API half) |
| `internal/points/move_test.go`: order, re-run, interrupt, every skip, relink, brand invalidation, kept, late notification unqueued, phase B opt-in | FR-026, SC-010, SC-011 |
| `cmd/objectmove/main_test.go`: safe defaults, cache-off refusal, 1-hour orphan age, exit codes, output order, the lock | FR-026 |
| `frontend/lib/server/api.no-link-caching.test.ts` (seen red on a planted directive) | FR-017 |
| T060 on the rig: legacy `brand/` logo served on a 7-day signed link, tampered signature 403, stripped address 403, second read identical. **The grant-restoring steps 1–2 were not run** (see the MR). | FR-022 (partial), SC-001 |
| T061 on the rig: `objectstore-init` recreated twice; each run logs no anonymous access and `brand/`, `event/` answer 403 | FR-002, SC-001 |
| T062 on the rig: 13 rows moved over an interrupted run and a re-run, identical size and ETag, originals gone, 3–4 levels deep, brand copy `Cache-Control` set; a further run `moved=0`; the 2315 legacy files left all appear in the `-orphans` dry run | FR-026, SC-010, SC-011 |

The three "unchanged" guarantees with no task of their own (analysis L7):

- **FR-004** (server-side reads use the store's own credentials): `guest-purchase.spec.ts`'s
  Mailpit check of the ticket email's one inline logo part, read server-side from a private
  bucket.
- **FR-007** (signing adds and removes no authorization): guest half,
  `backend/internal/event/service_test.go` `TestServiceMapsUnpublishedEventToA404AppError`;
  staff half, the existing staff-auth scenarios on the brand routes.
- **FR-020** (documents unaffected): the ticket email scenarios in `guest-purchase.spec.ts`.

Not proven by anything the implementer runs: FR-003 is unchanged code, covered by the
existing upload scenarios; FR-023 and FR-024 are procedures (quickstart §8). No acceptance
scenario runs with the store disabled, so SC-005's journey rests on the API-level
`TestWithNoStoreEveryReadStillWorks` and on spec 031's existing coverage. SC-004's cache-off
half and the whole-suite gate are the maintainer's runs (T073, T074).
