# Implementation Plan: Admin Receipt & E-Ticket Download

**Branch**: `feat/admin-document-download` | **Date**: 2026-08-31 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/026-admin-document-download/spec.md`

## Summary

Give the admin console a direct download of the two documents a settled order already
produces — the payment receipt and the merged e-ticket document — so an operator can
obtain them without routing through the buyer's mailbox.

**Approach.** Two new authenticated `GET` routes in `internal/notification`, siblings of
the resend endpoint it already owns, returning raw PDF bytes with a
`Content-Disposition: attachment` header. The document-building step of `SendTicketEmail`
is extracted into a shared function so the download and the email are provably the same
renderer over the same inputs, not two paths that happen to agree today. The frontend
fetches through the existing bearer-token path into a `Blob` and saves it with a
short-lived object URL — which keeps the credential in a header, where it cannot be
copied out of a URL bar or written to a log.

No schema change, no migration, no cache participation, no new throttle, no change to any
document's content.

## Technical Context

**Language/Version**: Go 1.23 (backend), TypeScript 5 / Next.js 15 App Router (frontend)

**Primary Dependencies**: Echo v4, `sqlc`, `jung-kurt/gofpdf` (already vendored and in use
for both documents), TanStack Query, Playwright

**Storage**: PostgreSQL — **read-only for this feature**. No new table, column, index, or
migration. `SCHEMA.md` is unchanged, which is why no schema commit accompanies this one.

**Testing**: Go unit + database-backed (`backend/scripts/test.sh`), Vitest (frontend),
Playwright (`e2e/`) as the Principle VIII acceptance gate

**Target Platform**: Linux server; admin console on a modern desktop browser

**Project Type**: Web application — Go API + Next.js frontend, per the existing layout

**Performance Goals**: A document is generated and delivered within the spec's 10-second
budget (SC-001) for a typical order. Rendering is in-process and CPU-bound on the ticket
count; a large order's e-ticket document is the slow case and the UI's pending state
(FR-019) is what covers it.

**Constraints**:
- The credential must not travel in a URL (FR-016, research R-001).
- Success responses are **not** in the standard JSON envelope — this is the API's first
  such exception and must be documented in the contract (research R-002).
- Generation failure must yield no file at all, never a partial one (FR-017).
- The download must not write anything: no `email_sent`, no status, no delivery record
  (FR-010, FR-011).

**Scale/Scope**: Two API routes, one extracted backend function, one frontend client
helper, two UI controls on one existing page, and the e2e scenarios required by FR-020.
Low tens of requests per day in expected operation.

## Constitution Check

*GATE: evaluated before Phase 0 and re-evaluated after Phase 1 design. Both passes below.*

| Principle | Verdict | Reasoning |
|---|---|---|
| **I. Modular Monolith** | PASS | No new deployable, no new service. Two routes on the existing API. |
| **II. Domain Isolation** | PASS | Endpoint lives in `internal/notification`, which already owns both renderers and the ports that feed them (`OrderForDelivery`, `TicketDetailsForOrder`). No domain imports another's repository. Placing it in `internal/order` would have required importing notification's renderers and would fail `cmd/api/architecture_test.go` (research R-003). |
| **III. DTO Isolation** | PASS | No `sqlc` struct is returned. The success body is a PDF; error bodies use the existing `apperr` envelope. |
| **IV. Transactional Integrity** | PASS — **not applicable by construction**. The endpoint opens no transaction because it performs no write. It also makes **no gateway call and no cache call**, so the two "never inside a transaction" rules in AGENTS.md are trivially satisfied. |
| **V. Payment Gateway Abstraction** | PASS | No gateway interaction. The receipt reads the payment summary already assembled for the email. |
| **VI. Guest-First MVP Scope** | PASS | Admin-only; the guest journey is untouched. Not on the out-of-scope list. This is an access route to an existing artifact, not a new capability. |
| **VII. Cache as Disposable Read Accelerator** | PASS — **does not participate**. Principle VII's cacheable surfaces are a closed enumeration of high-volume list reads; a per-order document download is neither, so no amendment is sought and no cache key is added (research R-006). |
| **VIII. End-to-End Acceptance Coverage** | **APPLIES — see the dedicated section below.** |
| **IX. Request Throttling** | PASS — **deliberately unthrottled**, recorded rather than omitted. The endpoint is behind the admin JWT, sends no mail, holds no quota, and opens no gateway session; its cost profile matches the equally unthrottled admin order list. Adding a throttle would incur the full Principle IX obligation (env threshold, per-surface kill switch, precedence, startup validation, documented blast radius) to bound an operator re-downloading their own order's receipt. Accepted risk and reasoning in research R-005. |

**End-to-end acceptance (Principle VIII) — always applicable, never omit this row:**

- [x] **Does this feature touch a flow covered by `e2e/`?** Yes — the admin console, which
      is a named covered flow. The spec to change is
      [`e2e/specs/admin-console.spec.ts`](../../e2e/specs/admin-console.spec.ts), in this
      same change.
- [x] **New user-visible flow — which new scenarios cover it?** Five, all in
      `admin-console.spec.ts`: (1) e-ticket download for a settled order, asserting the
      saved bytes are a real PDF with one page per ticket; (2) receipt download for a
      settled paid order, compared field-for-field against the Mailpit attachment for the
      same order (research R-004's identity requirement); (3) neither control present on
      an unsettled order; (4) receipt control absent on a free registration while the
      e-ticket control is present; (5) both routes refused without a session. The settled
      orders are arranged through the real purchase flow via `journey.ts`, never by
      writing order or ticket state to the database.
- [x] **Bugfix in a covered flow?** No. This is new capability, so the "must be seen red
      first" rule does not apply — but the scenarios are still written before the UI
      controls exist, and will fail until they do.
- [x] **Behavior under `E2E_CACHE_ENABLED=false`?** Unchanged. The endpoint reads no cache
      and invalidates none, so the new scenarios pass identically in both modes. Same for
      `E2E_RATE_LIMIT_ENABLED`: nothing here is throttled, so no scenario needs to skip
      itself in the disabled run.

**Post-Phase-1 re-evaluation**: no verdict changed. The design added one extracted backend
function, two routes, one frontend helper, and no new dependency, table, cache key, or
throttle. The one thing Phase 1 *did* surface is a spec correction, not a constitutional
one: research R-004 found SC-003's byte-for-byte identity claim unachievable, and the spec
was corrected in this phase rather than carried into implementation as an untestable
requirement.

## Project Structure

### Documentation (this feature)

```text
specs/026-admin-document-download/
├── plan.md              # This file
├── spec.md              # Feature specification (corrected in Phase 0 — see R-004)
├── research.md          # Phase 0 output — 7 decisions
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   └── api.md           # Phase 1 output — the two routes, incl. the envelope exception
├── checklists/
│   └── requirements.md
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
backend/
├── internal/notification/
│   ├── handler.go             # MODIFIED: two GET routes on RegisterAdminRoutes
│   ├── handler_test.go        # MODIFIED: route-level tests
│   ├── service.go             # MODIFIED: extract buildDocuments(); add DocumentFor*()
│   ├── service_test.go        # MODIFIED: read-only guarantee, registration refusal
│   └── dto.go                 # MODIFIED: document descriptor (filename + bytes)
└── pkg/apperr/
    └── apperr.go              # MODIFIED: one new code + its numeric registration

frontend/
├── lib/
│   ├── api-client.ts          # MODIFIED: adminFetchBlob() sibling
│   ├── api-client.test.ts     # MODIFIED: auth header, 401 handling, error envelope
│   ├── download.ts            # NEW: saveBlob() — object URL, click, revoke
│   ├── download.test.ts       # NEW
│   └── queries.ts             # MODIFIED: two download mutations
└── app/(admin)/admin/orders/
    └── page.tsx               # MODIFIED: row actions consolidated into a kebab menu

e2e/specs/
└── admin-console.spec.ts      # MODIFIED: the five scenarios above (FR-020)
```

**Structure Decision**: The existing backend/frontend split is used unchanged. The backend
work is confined to `internal/notification` because that domain already owns both PDF
renderers ([`pdf.go`](../../backend/internal/notification/pdf.go),
[`receipt_pdf.go`](../../backend/internal/notification/receipt_pdf.go)) and the admin
resend route these two sit beside. The one shared-package change is a new `apperr` code,
which must be added in **two** places — the constant *and* the `Numeric` switch — or it
silently renders as `400000` and loses the sub-code the contract promises. The apperr file
carries an explicit comment warning about exactly this mistake; `CodeSlugNotUnique` is its
standing example.

## Key Design Decisions

Full reasoning in [research.md](./research.md); the four that shape the work:

1. **Blob + object URL, not a link with a token** (R-001). The credential stays in the
   `Authorization` header. A token in the query string would be a shareable credential
   written into API logs, proxy logs, and browser history — and would violate FR-016
   outright. The fetch approach also gives the pending and failure states that FR-017 and
   FR-019 require, which a plain `<a download>` cannot provide.

2. **Raw PDF on success, JSON envelope on error** (R-002). Base64-in-JSON would inflate
   the payload ~33% for no benefit. Errors stay enveloped because the client branches on
   `code` for session expiry (FR-014) and failure reporting (FR-017). This is the API's
   first non-JSON success, so `contracts/api.md` states it explicitly.

3. **One renderer, shared by both callers** (R-004). `SendTicketEmail`'s document-building
   step is extracted so the email path and the download path cannot diverge. This is what
   actually delivers FR-006/FR-007 — a duplicated call site would satisfy them on the day
   it was written and quietly stop.

4. **No throttle, no cache, on purpose** (R-005, R-006). Both are recorded as considered
   decisions with their reasoning, so a later reader finds an argument rather than an
   oversight.

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| The extraction of `buildDocuments()` changes email behaviour as a side effect | The existing `service_test.go` and the guest-purchase e2e scenarios both assert on the emailed attachments (count, order, filenames, content). They must stay green **without modification** — if they need editing, the extraction changed behaviour and is wrong. |
| A new `apperr` code renders as `400000` because only the constant was added | The code is registered in the `Numeric` switch in the same edit; the contract test asserts the numeric value, not just the string. |
| An operator mistakes a download for a delivery | FR-005 requires visual distinction; the items are labelled "Download …" and separated from "Resend email" in the row's action menu. |
| A large order's e-ticket render is slow enough to look hung | FR-019's pending state, plus suppression of a duplicate in-flight request for the same document. |
| `adminFetchBlob` drifts from `adminFetch`'s 401 handling | It reuses `toApiError` and the same `clearToken("expired")` call rather than reimplementing them; the frontend test asserts the 401 path explicitly. |

## Complexity Tracking

> No constitutional violations require justification. Every principle passes, and the three
> that could plausibly have been stretched — VII (cache), IX (throttling), and II (domain
> placement) — were resolved by *not* stretching them: no cache key is added, no throttle
> is introduced, and the endpoint is placed in the domain that already owns the renderers
> rather than the one that owns orders.

*This section intentionally has no rows.*
