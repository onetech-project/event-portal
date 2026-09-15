# Quickstart: Validating Admin Document Download

**Feature**: 026-admin-document-download | **Date**: 2026-08-31

How to prove this feature works. Every check below is runnable; none require reading the
implementation.

## Prerequisites

The runner does not own the infrastructure — start it first. Mailpit is **not** optional
here: the identity check (R-004) compares a downloaded document against the real emailed
attachment.

```bash
REDIS_PORT=6380 docker compose up -d postgres redis mailpit
docker compose run --rm migrate up
```

No new migration ships with this feature, so `migrate up` is a no-op if the database is
already current — that is expected, not a sign the setup failed.

## The three tiers

```bash
# Go: unit + database-backed
cd backend && ./scripts/test.sh ./...

# TypeScript: logic + components
cd frontend && npx vitest run

# The acceptance gate (Principle VIII)
cd e2e && npm test
```

The suite must also pass with the cache off and with throttling off — that is how those
kill switches are actually verified rather than merely asserted:

```bash
cd e2e && E2E_CACHE_ENABLED=false npm test
cd e2e && E2E_RATE_LIMIT_ENABLED=false npm test
```

Nothing in this feature reads a cache or is throttled, so all three runs should be
identical. A difference between them is a real finding.

## Manual walkthrough

Watch the flow in a browser:

```bash
cd e2e && npm run test:slow -- admin-console
```

Or drive it by hand: sign into the admin console, open **Orders**, and open a settled
order's action menu (the three-dot button on its row). Below **Payment history** and
**Resend email**, past a separator, you should see two download items, each named
"Download …" (FR-005) — a download sends nothing; the resend mails the buyer.

## What to verify

### 1. The happy path (US1, US2)

- A settled paid order offers **both** downloads. Each saves a real PDF.
- The e-ticket document has one page per ticket in the order, paginated *Ticket 1 of N*.
- The receipt shows the itemized totals — same order number, line items, fees, and total as
  the emailed receipt.

### 2. Identity with the emailed document (FR-006, FR-007, SC-003)

Compare the downloaded file against the Mailpit attachment for the same order, using the
suite's existing helpers (`downloadAttachment`, `isPDF`, `pdfPageCount` in
[`e2e/support/mail.ts`](../../e2e/support/mail.ts)).

**Compare rendered fields, not bytes.** The two files are *not* byte-identical, and that is
expected: the PDF library stamps a generation timestamp into document metadata, so any two
renders differ there (research R-004). A test asserting byte equality will fail for a
reason that has nothing to do with what the document says.

The receipt's *"Last updated"* line may also legitimately be later on a re-downloaded copy
— it tracks the order record, which a resend touches — while every monetary figure stays
identical. Correct, not drift.

### 3. The gates (FR-003, FR-004, FR-018)

| Order | Receipt control | E-ticket control |
|---|---|---|
| Settled purchase | shown | shown |
| Settled free registration | **absent** | shown |
| Pending / expired / cancelled | absent | absent |

Requesting a registration's receipt directly (bypassing the UI) must return
`400` / `REGISTRATION_HAS_NO_RECEIPT` / `400007` — refused, never a zero-total receipt.

Check the numeric code, not just the string: a code registered as a constant but missing
from `apperr.Numeric` renders as `400000` and passes a string-only assertion.

### 4. Access control (US3, SC-004)

```bash
# No session at all
curl -i "$API/api/v1/admin/orders/$ORDER_ID/receipt"
# Expect 401 UNAUTHORIZED, envelope JSON, and zero PDF bytes

# A garbage token
curl -i -H "Authorization: Bearer nonsense" "$API/api/v1/admin/orders/$ORDER_ID/tickets"
# Expect 401
```

Then the one that matters most for FR-016: copy the download URL out of the browser's
network tab and open it in a private window. It must **fail**. If it returns a document,
the credential has leaked into the URL and the implementation took the rejected approach
from research R-001.

### 5. The read-only guarantee (FR-010, FR-011, SC-005)

Before and after downloading both documents several times, the order's status, its
`email_sent` flag, and its delivery record must be unchanged, and Mailpit must show **no
new message**. A download that sends mail is the single most damaging way this feature
could be wrong: it would mail a buyer every time an operator inspected their order.

### 6. Failure behaviour (FR-017, FR-019)

- While a download is in flight the item shows a pending state — reopen the menu to see it
  — and a second click does not issue a duplicate request for the same document.
- On a failure the operator sees an error and **no file is saved**. An empty or truncated
  PDF must never be written — `isPDF` checks the `%PDF-` magic number precisely because a
  truncated file looks like a success until someone presents it at a gate.

## Regression watch

The document-building step is extracted from `SendTicketEmail` so both paths share one
renderer. The existing email assertions — in
[`service_test.go`](../../backend/internal/notification/service_test.go) and the
guest-purchase e2e scenarios — must stay green **without being edited**.

If they need changes, the extraction altered email behaviour and is wrong. That is the
signal to watch for; those tests are the control on a refactor that otherwise has no
user-visible output of its own.
