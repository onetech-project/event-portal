---
description: "Task list for 026-admin-document-download"
---

# Tasks: Admin Receipt & E-Ticket Download

**Input**: Design documents from `specs/026-admin-document-download/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/api.md](./contracts/api.md), [quickstart.md](./quickstart.md)

**Tests**: Go and frontend unit tests are included here deliberately — the extraction in
Phase 2 is a refactor of the money-carrying email path, and the existing tests are the only
control on it. The e2e tasks in Phase 6 are **not optional**: Principle VIII makes `e2e/`
an acceptance gate, and spec FR-020 records the obligation explicitly.

**Organization**: Grouped by user story so each is independently implementable and testable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on incomplete work)
- **[Story]**: US1 / US2 / US3 from [spec.md](./spec.md)

## Path Conventions

Web app layout per [plan.md](./plan.md): `backend/internal/…`, `backend/pkg/…`,
`frontend/lib/…`, `frontend/app/(admin)/…`, `e2e/specs/…`.

---

## Phase 1: Setup

**Purpose**: Confirm the ground the feature is built on. No new dependency, no scaffold, no
migration — this feature adds none of those, so setup is verification rather than creation.

- [X] T001 Verify the three tiers are green before any change: `cd backend && ./scripts/test.sh ./...`, `cd frontend && npx vitest run`, and `cd e2e && npm test` (infra first, per [quickstart.md](./quickstart.md)). A pre-existing failure must be identified now, not discovered mid-refactor and misattributed to this work.

**Checkpoint**: Known-good baseline recorded.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The shared renderer extraction and the transport plumbing every story needs.

**⚠️ CRITICAL**: No user story can begin until this phase completes. T003 in particular is
what makes FR-006/FR-007 true by construction — build the stories on two independent call
sites and they will satisfy the spec the day they are written and quietly diverge after.

- [X] T002 [P] ~~Add `Document` type to `backend/internal/notification/dto.go`~~ **Deviation:** not added. `Attachment` in `backend/internal/notification/smtp.go` already is exactly `{Filename, ContentType, Content}`. A second type with identical fields would be duplication that could drift, so `buildDocuments` returns `*Attachment` and the routes use it. `Document` in [data-model.md](./data-model.md) should be read as naming that existing type.
- [X] T003 Extract the document-building step of `SendTicketEmail` into `buildDocuments(order, tickets, brand) (receipt, tickets *Document, err error)` in `backend/internal/notification/service.go`, and have `SendTicketEmail` call it. Preserve both existing rules verbatim: a registration gets a nil receipt (spec 022 FR-036), and every document is rendered **before** anything is sent so a render failure sends nothing (spec 016 FR-006). Filenames move into this function so both routes cannot disagree.
- [X] T004 Run `cd backend && ./scripts/test.sh ./internal/notification/...` and confirm the existing email tests pass **without being edited**. If any needs changing, T003 altered email behaviour and must be reworked — this is the control on the refactor, not a formality.
- [X] T005 [P] Register `CodeRegistrationHasNoReceipt = "REGISTRATION_HAS_NO_RECEIPT"` in `backend/pkg/apperr/apperr.go` in **both** the constant block **and** the `Numeric` switch, mapping to `400007`. Adding only the constant renders it `400000` and loses the sub-code; that file names `CodeSlugNotUnique` as the standing example of exactly this mistake.
- [X] T006 [P] Add a test in `backend/pkg/apperr/apperr_test.go` asserting `Numeric(400, CodeRegistrationHasNoReceipt) == 400007` — the numeric value, not just the string, since a string-only assertion passes when the `Numeric` registration is missing.
- [X] T007 [P] Add `adminFetchBlob(path)` to `frontend/lib/api-client.ts`: same bearer header as `adminFetch`, returns a `Blob` on 200, and on failure reuses the existing `toApiError` and `clearToken("expired")` rather than reimplementing them. A sibling function, not a flag on `adminFetch` — the return type differs, and a boolean that changes a function's return type is worse than two functions (research R-002).
- [X] T008 [P] Add `saveBlob(blob, filename)` to `frontend/lib/download.ts` (new): create an object URL, click a synthetic anchor, revoke the URL. Read the filename from `Content-Disposition` with a fallback derived from the order number, so a proxy stripping the header degrades to a correct name rather than `download.pdf`.
- [X] T009 [P] Unit-test `adminFetchBlob` in `frontend/lib/api-client.test.ts`: attaches the bearer token, returns bytes on 200, parses the error envelope on failure, and clears the token on 401.
- [X] T010 [P] Unit-test `saveBlob` in `frontend/lib/download.test.ts` (new): object URL created, anchor clicked with the right filename, URL revoked afterwards — the revoke is what stops the URL outliving the download (FR-016).

**Checkpoint**: One renderer feeds both paths, the error code is registered end to end, and
the client can fetch and save bytes. Stories can now proceed in parallel.

---

## Phase 3: User Story 1 — Download an order's e-ticket document (Priority: P1) 🎯 MVP

**Goal**: An operator obtains a settled order's admission document without sending email —
resolving the guest-at-the-door case the console cannot handle today.

**Independent Test**: Settle an order through the real purchase flow, download its e-ticket
document from the admin order list, and confirm the file holds every ticket in that order
and no others.

- [X] T011 [US1] Add `TicketsDocument(ctx, orderID) (*Document, error)` to `backend/internal/notification/service.go`, applying the gate order from [data-model.md](./data-model.md): not found → `ORDER_NOT_FOUND` 404; not settled → `ORDER_NOT_PAID` 400 (the same code the resend path already returns for this condition); zero tickets → `TICKET_NOT_FOUND` 404, never an empty document (FR-018). It calls `buildDocuments` and writes nothing — no `MarkEmailSent`, no status change, no mail.
- [X] T012 [US1] Mount `GET /admin/orders/:id/tickets` in `RegisterAdminRoutes` in `backend/internal/notification/handler.go`, responding with raw `application/pdf` plus `Content-Disposition: attachment; filename="tickets-<order_number>.pdf"` per [contracts/api.md](./contracts/api.md). Errors keep the JSON envelope; success does not. Comment the exception at the handler — this is the API's first non-JSON success and the next reader will otherwise take it for a bug.
- [X] T013 [P] [US1] Test `TicketsDocument` in `backend/internal/notification/service_test.go`: settled order returns bytes; unsettled refused; settled-with-no-tickets refused; and — asserted explicitly — no mail sent and `email_sent` unchanged after several calls (FR-010, FR-011).
- [X] T014 [P] [US1] Test the route in `backend/internal/notification/handler_test.go`: 200 carries `application/pdf` and the attachment header with the right filename; refusals carry the enveloped code.
- [X] T015 [US1] Add `useDownloadTickets()` to `frontend/lib/queries.ts` using `adminFetchBlob` + `saveBlob`, keyed per order so a pending state is per-row.
- [X] T016 [US1] Add the e-ticket download control to the settled-order row in `frontend/app/(admin)/admin/orders/page.tsx`, beside **Resend email** and visually distinct from it (FR-005): a download sends nothing, a resend mails the buyer, and an operator must not confuse the two. Gate on the same settled condition the resend button already uses.
- [X] T017 [US1] Wire the pending and failure states (FR-017, FR-019): the control shows in-flight, a duplicate request for the same document is suppressed while one is running, and a failure surfaces an error with **no file saved**.

**Checkpoint**: US1 is independently shippable. An operator can rescue a guest whose email
never arrived.

---

## Phase 4: User Story 2 — Download an order's payment receipt (Priority: P2)

**Goal**: An operator obtains the itemized proof of payment for a settled purchase.

**Independent Test**: Settle a paid order, download its receipt, and confirm every displayed
field matches the receipt attached to that order's email.

- [X] T018 [US2] Add `ReceiptDocument(ctx, orderID) (*Document, error)` to `backend/internal/notification/service.go`. Same gate order as T011, plus the one that distinguishes this story: `IsRegistration` → `REGISTRATION_HAS_NO_RECEIPT` 400 (FR-004). Read `IsRegistration` from the order, **never inferred** from a zero total or a missing payment row — both are absences an abandoned purchase also shows, and getting it wrong produces a proof of payment for a payment that never happened.
- [X] T019 [US2] Mount `GET /admin/orders/:id/receipt` in `backend/internal/notification/handler.go`, filename `receipt-<order_number>.pdf`, same response shape as T012.
- [X] T020 [P] [US2] Test `ReceiptDocument` in `backend/internal/notification/service_test.go`, including a registration refused with the numeric `400007` — not merely a non-200 (SC-006).
- [X] T021 [P] [US2] Test the route in `backend/internal/notification/handler_test.go`, mirroring T014.
- [X] T022 [US2] Add `useDownloadReceipt()` to `frontend/lib/queries.ts`.
- [X] T023 [US2] Add the receipt control to `frontend/app/(admin)/admin/orders/page.tsx`, shown only for a settled **non-registration** order. A registration row shows the e-ticket control and not this one — the asymmetry is the point, and the existing `is_registration` badge on that row already tells the operator why.

**Checkpoint**: Both documents downloadable; the registration asymmetry is enforced on both
the UI and the API.

---

## Phase 5: User Story 3 — Authenticated access only (Priority: P1)

**Goal**: Neither document is obtainable without a valid admin session, and no link to one
works outside the operator's own session.

**Independent Test**: Request each route with no session and with an expired session; both
refused, zero document bytes returned. Copy a download URL into a private window; it fails.

**Note**: T012 and T019 mount on the existing JWT-protected `adminAPI` group, so the 401 is
inherited rather than implemented. This phase is *verification* of a property the design
delivers structurally — which is exactly why it can be asserted rather than built.

- [X] T024 [P] [US3] Test in `backend/internal/notification/handler_test.go` that both routes without a token, and with a malformed one, answer 401 `UNAUTHORIZED` carrying **no PDF bytes** (FR-013).
- [X] T025 [P] [US3] Test that a request for a non-existent order id answers 404 disclosing nothing further (FR-015).
- [X] T026 [US3] **Verified:** the 401 path is `adminFetchBlob`'s reuse of `clearToken("expired")`, asserted in `frontend/lib/api-client.test.ts` ("clears the token on 401 so the next navigation goes to the login screen"). Confirm in `frontend/lib/queries.ts` that a 401 from either download runs the same expired-session path as every other admin action — the operator is returned to sign-in, not shown an unexplained failure (FR-014). This follows from `adminFetchBlob` reusing `clearToken`; assert it rather than reimplement it.
- [X] T027 [US3] **Verified:** no `window.open`, no token in any query string, and the only `anchor.href` in the frontend is `lib/download.ts` assigning an object URL. Audit that no download URL carries a credential: no token in a query string, no `window.open`, no `<a href>` at the API. The bytes travel over an authenticated fetch and the object URL is revoked after the save (FR-016, research R-001). Copy a request URL from the network tab into a private window and confirm it fails.

**Checkpoint**: All three stories complete.

---

## Phase 6: Polish & End-to-End Acceptance

- [X] T028 [P] **Updated.** One real divergence found and *the code* was fixed, not the contract: `deliverableOrder` applied the zero-ticket gate to both routes, but gate 5 reads "tickets only". A settled order whose tickets failed to issue still has a payment, and that anomaly is exactly when an operator needs the receipt — so the gate moved into `TicketsDocument`, the shared loader became `settledOrder` and no longer reads tickets at all, and `buildDocuments` split into `buildReceipt`/`buildTickets` because rendering both made the receipt fail on a document it never returns. The contract's gate list now records why. Update `contracts/api.md` if the implementation diverged from it in any detail — the contract is the artifact the next feature reads, and a stale one is worse than none.
- [X] T029 [P] **Confirmed:** `git status` shows no `SCHEMA.md` change and no file under `migrations/`. Confirm no `SCHEMA.md` change and no migration were introduced. This feature is read-only by design; if either appeared, something was implemented that the plan did not call for.

**End-to-end acceptance (Constitution Principle VIII) — NOT optional.** This is a new
user-visible admin flow, so per spec FR-020 it arrives with coverage in this same change.

- [X] T030 Add an e-ticket download scenario to `e2e/specs/admin-console.spec.ts`: arrange a settled order through the real purchase flow via `journey.ts` (never by writing order or ticket state to the database — Principle VIII), trigger the download from the real UI, capture it with `page.waitForEvent("download")`, and assert on the saved bytes with the suite's existing `isPDF` and `pdfPageCount` from `e2e/support/mail.ts`. `isPDF` checks the `%PDF-` magic number, which is precisely FR-017's "no truncated or empty file".
- [X] T031 Add a receipt download scenario to `e2e/specs/admin-console.spec.ts` comparing the downloaded document against the Mailpit attachment for the same order via `downloadAttachment`. **Compare rendered fields, not bytes** — the PDF library stamps a generation timestamp into metadata, so two renders of an unchanged order are never byte-identical (research R-004). A byte assertion will fail for a reason unrelated to what the document says.
- [X] T032 [P] Add a gating scenario to `e2e/specs/admin-console.spec.ts`: neither control appears on a pending/expired/cancelled order, and the receipt control is absent on a free registration while the e-ticket control is present.
- [X] T033 [P] Add an access-control scenario to `e2e/specs/admin-console.spec.ts`: both routes refused without a session, no document bytes returned.
- [X] T034 Add a read-only assertion to the US1 scenario: after several downloads, the order's status and `email_sent` are unchanged and **Mailpit shows no new message** (SC-005). A download that sends mail is the most damaging way this feature could be wrong — it would mail a buyer every time an operator inspected their order — and it is invisible without this check.
- [X] T035 **130 passed, 2 skipped (6.2m).** Run the full suite green: `cd e2e && npm test`.
- [X] T036 **115 passed, 16 skipped (6.0m)** — all five new scenarios ran; the 14 extra skips are `cache-refresh.spec.ts` self-skipping, which is the mode working. Run it again with the cache off: `cd e2e && E2E_CACHE_ENABLED=false npm test`. Nothing here reads or invalidates a cache key (research R-006), so this run must be identical — a difference is a real finding.
- [X] T037 **126 passed, 5 skipped (5.6m)** — all five new scenarios ran, none self-skipped. Run it again with throttling off: `cd e2e && E2E_RATE_LIMIT_ENABLED=false npm test`. Nothing here is throttled (research R-005), so no scenario should skip itself in this mode.
- [X] T038 **Walked.** §3/§4 driven against the real API through a real registration: a registration's receipt is `400`/`400007` while its e-ticket is `200 application/pdf` with the right attachment header; no session, a garbage token, and **the token passed as a query parameter** are each `401` with zero PDF bytes (the R-001 leak check — a copied address is not a working link); an unknown order is `404` disclosing nothing. §6's failure half became a sixth e2e scenario rather than an eyeball — "a failed download reports itself and saves nothing" asserts the *absence* of a download event, since a truncated file looks like success until someone presents it at a gate. §6's pending half is code-reviewed: one mutation per document, disabled list-wide while in flight, `Preparing…` only on the issuing row. Walk [quickstart.md](./quickstart.md) by hand, including the private-window URL check from T027 and the pending/failure states from T017.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: no dependencies.
- **Phase 2 (Foundational)**: depends on Phase 1. **Blocks every story.** T003 in particular is load-bearing for FR-006/FR-007.
- **Phases 3–5 (Stories)**: depend on Phase 2. Can then run in parallel if staffed.
- **Phase 6 (Polish + e2e)**: depends on the stories being complete.

### Story Dependencies

- **US1 (P1)**: after Phase 2. No dependency on another story. **This is the MVP.**
- **US2 (P2)**: after Phase 2. Independent of US1 — it touches the same files (`service.go`, `handler.go`, `page.tsx`), so if worked concurrently expect merge contention there rather than a logical dependency.
- **US3 (P1)**: after T012 and T019 exist to test. Mostly verification, since the JWT group delivers the property structurally.

### Within Each Story

Service → route → tests → client hook → UI → states. The backend and frontend halves of a
story can proceed in parallel once the contract is fixed, which it is: [contracts/api.md](./contracts/api.md).

### Parallel Opportunities

- **Phase 2**: T002, T005/T006, T007, T008, T009, T010 are independent — different files, no shared state. T003 and T004 are sequential and gate the rest.
- **Phase 3**: T013 and T014 in parallel after T011/T012.
- **Phase 4**: T020 and T021 in parallel after T018/T019.
- **Phase 5**: T024 and T025 in parallel.
- **Phase 6**: T032 and T033 in parallel; T035–T037 are sequential runs. T030 covers US1, T031 covers US2, T033 covers US3 — labels are omitted per the polish-phase convention, but the mapping is that.

---

## Implementation Strategy

**MVP = Phase 1 + Phase 2 + Phase 3 (US1).** That is a shippable increment: an operator can
rescue a guest whose email never arrived, which is the failure the console cannot handle at
all today. US3's protection is not deferred by this — it comes from mounting on the existing
JWT group in T012, so the MVP is authenticated from its first commit; Phase 5 only *verifies*
what T012 already delivers.

**Then US2**, which adds the receipt and the registration asymmetry.

**Phase 6 is not a wrap-up step.** T030–T034 are the acceptance gate, and T034 in particular
is the one assertion no unit test can make: that opening an order in the console does not
mail its buyer.

**The riskiest task is T003**, and its risk is not that it fails — it is that it silently
changes what buyers receive by email. T004 is its control, and the rule is explicit: the
existing email tests must pass **unmodified**. If they need editing, the refactor is wrong.
