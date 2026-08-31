# Phase 0 Research: Admin Receipt & E-Ticket Download

**Feature**: 026-admin-document-download | **Date**: 2026-08-31

This feature adds no new document, no new data, and no new business rule. Every research
question below is therefore about **delivery**: how bytes the system already produces
reach an operator's disk, under the constraints the constitution and the existing code
already impose.

---

## R-001: How does an authenticated bearer-token client download a file?

**The problem.** [`api-client.ts:131`](../../frontend/lib/api-client.ts#L131) sends the
admin JWT as an `Authorization: Bearer` header, read from `localStorage`. A browser
download is normally an `<a href download>` or a `window.open` — and neither can carry a
custom header. So the obvious implementation of "download" cannot authenticate, and the
obvious way to make it authenticate (put the token in the URL) is exactly what spec
FR-016 forbids: a URL carrying a credential is a shareable link.

**Decision: fetch the bytes through `adminFetch`'s existing header path, into a `Blob`,
and save it with a temporary object URL.**

The download is an ordinary authenticated XHR — same header, same 401 handling, same
`clearToken("expired")` on rejection. The response body becomes a `Blob`; the client
creates an object URL, clicks a synthetic anchor at it, and revokes the URL. The object
URL is origin-scoped, single-document, and dead the moment it is revoked, so there is
nothing to copy, bookmark, or forward — FR-016 is satisfied structurally rather than by
policy.

**Alternatives rejected:**

- *Token in the query string* (`?token=…`). Rejected on FR-016 directly, and on a second
  ground worth stating: URLs are logged. The API's own request logging, any reverse proxy
  in front of it, and the browser's history would each retain a working admin credential.
  A convenience that writes credentials to three logs is not a convenience.
- *A short-lived signed download token*, minted by an authenticated call and redeemed by a
  plain link. This is a real pattern and it is what you would reach for if the file had to
  be handed to something that cannot set headers. Nothing here does: the console is a
  fetch client already. It would add a token type, a signing key path, an expiry policy,
  and a redemption endpoint — new security-relevant surface, to solve a problem the
  existing header already solves. Rejected as unjustified complexity. Recorded here
  because it is the natural second choice if a future requirement (an emailed admin link,
  a download from a context without the session) ever appears.
- *Cookie-based auth for this route only.* Would work with a plain link, but introduces a
  second authentication mechanism alongside the bearer token for one endpoint, and with it
  CSRF surface the API does not currently have anywhere. Rejected.

**Consequence for the UI.** Because the download is a fetch, it has an observable pending
state and an observable failure — which is what makes FR-017 and FR-019 implementable at
all. A plain link has neither: a failed `<a download>` navigates to an error page or
silently saves an error body. This is a real advantage of the chosen approach, not just an
accommodation.

---

## R-002: Does the response go in the `{code, message, data}` envelope?

**The problem.** Every endpoint in this API answers in one envelope
([`httpx/envelope.go`](../../backend/pkg/httpx/envelope.go)), and the frontend's
`apiFetch` unconditionally parses the body as JSON and returns `envelope.data`. A PDF is
not JSON.

**Decision: the success response is raw `application/pdf` bytes with a
`Content-Disposition: attachment` header. Errors keep the JSON envelope.**

The envelope's purpose is to give clients one shape to branch on for *outcomes*. A
successful file download has no outcome to report beyond the bytes; wrapping a PDF in JSON
would mean base64-ing it (≈33% larger, and the client must decode before saving) for no
gain. The precedent inside this repo is the error handler itself, which already answers
`HEAD` with no body at all rather than forcing an envelope — the envelope is the rule for
JSON responses, not a claim that every response is JSON.

Errors, by contrast, absolutely stay in the envelope: FR-017's "told it failed" and
FR-014's session-expiry handling both depend on the client reading a `code`, and
[`toApiError`](../../frontend/lib/api-client.ts) already does exactly that.

**Consequence.** `apiFetch`/`adminFetch` need a binary-capable path — they currently
always `JSON.parse` the body. The design is a sibling function
(`adminFetchBlob`) rather than a flag on `adminFetch`: the return type differs
(`Blob` vs. unwrapped `T`), and a boolean that changes a function's return type is worse
than two functions. It reuses `toApiError` and the same `clearToken` on 401, so error
behaviour is shared, not duplicated.

**Contract documentation.** Because this is the API's first non-JSON success response,
`contracts/api.md` must state the exception explicitly, or the next reader will treat it
as a bug.

---

## R-003: Which domain owns the endpoint?

**Decision: `internal/notification`, mounted on the existing admin JWT group.**

The two documents are produced by `RenderReceiptPDF` and `RenderTicketsPDF`, both in
`internal/notification`, from data assembled by that domain's `OrderForDelivery` and
`TicketDetailsForOrder` ports. The domain already owns the admin resend endpoint at
`/admin/orders/:id/resend-email` under the same JWT group
([`handler.go:28`](../../backend/internal/notification/handler.go#L28)).

Putting it in `internal/order` would require order to import notification's renderers or
duplicate them — a Principle II violation that `cmd/api/architecture_test.go` would fail.
Putting it in `internal/admin` would be worse: that domain owns authentication, not
documents.

**Route shape:**

```
GET /api/v1/admin/orders/:id/receipt
GET /api/v1/admin/orders/:id/tickets
```

Order-scoped and sibling to the existing `:id/resend-email`, so all three admin actions on
an order share one prefix. `GET` because FR-010/FR-011 make this a pure read — a `POST`
would misrepresent it and would defeat any future caching.

---

## R-004: How is "the same document" achieved and verified?

**The problem.** FR-006/FR-007 require the downloaded document to be *the same* as the
emailed one, and SC-003 says *indistinguishable: identical content and identical filename*.

**Finding — SC-003 as written is not achievable, and the spec must be corrected.**
`gofpdf` stamps `/CreationDate` and `/ModDate` into every document from `time.Now()` when
no explicit date is set ([`fpdf.go:4616`](../../backend/vendor/github.com/jung-kurt/gofpdf/fpdf.go#L4616)),
and neither renderer calls `SetCreationDate`. Two renders of an unchanged order therefore
differ in those two timestamp fields. A literal byte-comparison of a downloaded document
against an emailed one will fail, and it will fail for a reason that has nothing to do
with what the document says.

Worse, the receipt legitimately carries a *"Last updated"* line drawn from the order's
`updated_at`, and `updated_at` moves when `email_sent` is written — a fact spec 016
already records. So a receipt downloaded after a resend genuinely shows a later timestamp
than the one attached to the original email, with every monetary figure identical. That is
correct behaviour, not drift.

**Decision: keep one renderer, and state the identity requirement as *same renderer, same
inputs* rather than *same bytes*.**

- The download calls the **same** `RenderReceiptPDF` / `RenderTicketsPDF` with the **same**
  `OrderDelivery` / `[]TicketDetail` the send path builds. No second layout, no admin
  variant, no parameter that changes output. This is the requirement that actually
  prevents drift, and it is enforceable by construction — extract the "build the documents
  for this order" step the send path already performs into a shared function, and have
  both callers use it.
- Verification is therefore: **every rendered field is identical**, not every byte. The e2e
  assertion compares the semantic content (order number, totals, ticket count, page count,
  pagination) between the downloaded file and the Mailpit attachment, which is what
  "indistinguishable to the person holding it" actually means.

**Spec corrections required** (applied in this phase):

- SC-003 changes from *identical content* to *identical rendered content — every field the
  document displays — and identical filename*, with the PDF-metadata timestamp exclusion
  named.
- FR-006/FR-007 change from *byte-for-byte* to *produced by the same renderer from the
  same order data, with no admin-only variant*, which is the property that has teeth.
- FR-012's "same document each time" gains the same qualification.

**Alternative rejected:** pinning `SetCreationDate` to a fixed value to make renders
byte-identical. Tempting, because it would make the strong assertion true — but it changes
the **emailed** documents too, stripping a legitimate metadata field from every buyer's
receipt to satisfy a test. Spec 016 owns those documents; this feature must not alter them
(spec Assumptions, final bullet). Rejected.

---

## R-005: Does this need a throttle under Principle IX?

**Decision: no throttle, and this is a considered "no" rather than an omission.**

Principle IX governs throttles the API *enforces*; it does not require one on every
endpoint. The surfaces it protects are unauthenticated and each costs something real —
booking holds quota, checkout opens a paid gateway session, the guest resend sends mail.
This endpoint is behind the admin JWT, sends nothing, writes nothing, and costs one PDF
render against data already in memory. Its cost profile is that of the admin order list,
which is likewise unthrottled.

Adding one would incur the full Principle IX obligation — an env-settable threshold, a
per-surface kill switch, master-switch precedence, startup validation, and documented
blast radius — to bound an operator's ability to re-download their own order's receipt.

**Recorded risk:** an authenticated operator could loop the endpoint and spend CPU on
renders. Accepted: the trust boundary is the admin session, and an operator who wants to
burn CPU has cheaper ways. If admin-surface throttling is ever introduced, it should be
introduced as a class, not bolted onto this one route.

---

## R-006: Does the read cache (Principle VII) apply?

**Decision: no. The endpoint neither reads nor writes the cache.**

Principle VII's cacheable surfaces are a **closed enumeration**, and it lists high-volume
*list* reads. A per-order document download is neither high-volume nor a list, and adding
it would require a constitutional amendment for an endpoint an operator hits a handful of
times a day.

Consequently nothing here behaves differently under `E2E_CACHE_ENABLED=false`, which is
what the plan's Constitution Check row records. The new e2e scenarios pass identically in
both modes because they never touch a cached surface.

---

## R-007: How is a download tested end-to-end?

**Decision: Playwright's `page.waitForEvent("download")`, asserting on the saved bytes.**

The suite already reads real PDF bytes and inspects them —
[`e2e/support/mail.ts`](../../e2e/support/mail.ts) has `isPDF` (checks the `%PDF-` magic
number, which is precisely FR-017's "no truncated or empty file") and `pdfPageCount`
(counts page dictionaries in the uncompressed page tree). Both work on the shipped bytes
and are reused unchanged.

So the e2e assertion is: trigger the download from the real admin UI, capture the
`Download` object, read its bytes, assert `isPDF`, assert `pdfPageCount` matches the
order's ticket count, and — for R-004's identity requirement — compare against the
Mailpit attachment for the same order, which the suite already knows how to fetch via
`downloadAttachment`.

The suggested filename comes off the `Download` object, which covers FR-008 without
inspecting the filesystem.

**Note on arrangement.** Principle VIII forbids writing order or ticket state directly to
the database, so the settled order under test is arranged through the real purchase flow
via the existing `journey.ts` helpers — the same way `admin-console.spec.ts` already
arranges its orders.
