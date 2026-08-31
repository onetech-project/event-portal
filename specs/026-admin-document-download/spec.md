# Feature Specification: Admin Receipt & E-Ticket Download

**Feature Branch**: `026-admin-document-download`

**Created**: 2026-08-31

**Status**: Draft

**Input**: User description: "tambahkan fitur untuk download receipt dan ticket di dashboard admin"

## Context

Since spec 016, a settled order produces two documents: a **Payment Receipt** (proof of
payment, itemized) and an **E-Ticket** document (proof of admission, every ticket in the
order merged into one file with "Ticket N of M" pagination). A free registration produces
only the second one — there is no receipt for a payment that never happened.

Today those documents exist in exactly one place: as attachments on the email sent to the
buyer's own address. The admin console has no way to obtain either. The only tool an
operator has is **Resend email**, which re-sends the whole email to the buyer's stored
address — an address the operator cannot change, and a delivery they cannot observe.

That single tool fails a whole class of ordinary support work:

- A buyer mistyped their address at checkout. Resending sends the documents to the same
  wrong address again. Nothing reaches the person on the phone.
- A buyer's mail provider is silently dropping or spam-filing the message. Resending
  produces no observable outcome; the operator cannot tell success from silence.
- A buyer needs the receipt forwarded to a finance department, or an operator needs it
  for a reconciliation or a dispute. Resending puts it in the buyer's inbox, not the
  operator's hands.
- An operator at a venue needs to reprint an admission document for a guest who arrived
  without a phone. Resending depends on that guest having working email, right now.

In every one of these, the operator knows exactly which document they need and has an
authenticated session in front of them — but the only route to the bytes is through
someone else's mailbox.

This feature gives the admin console a **direct download** of the same two documents, for
a given order, without sending anything to anyone. The documents are the ones the system
already produces: same content, same layout, same filenames. Nothing about issuance,
delivery, order state, quota, or money changes. This is an access route to existing
artifacts, not a new artifact.

**Not in scope**: changing what the documents contain; changing who receives the email or
when; sending a document to an address an operator types in (that is a re-delivery
feature, not a download, and it changes the system's disclosure surface); bulk or
multi-order export; guest-facing download outside the existing email; any change to what
is stored in the database.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Download an order's e-ticket document (Priority: P1)

An operator is handling a guest who says their ticket email never arrived, or who has
arrived at the venue without it. From the order list, the operator finds the order and
downloads its e-ticket document to their own machine, then hands it over by whatever
channel actually works — a correct address, a messaging app, or a printout at the gate.

**Why this priority**: This is the failure the current console cannot resolve at all. A
guest with a wrong or broken address is presently unreachable through the admin console,
and admission — not the receipt — is the thing that is time-critical, because the guest is
at the door. Shipped alone, this story already turns an unrecoverable support call into a
resolved one.

**Independent Test**: Settle an order through the real purchase flow, open the admin order
list, download the e-ticket document for that order, and confirm the file that arrives is
the admission document for that order's tickets — every ticket in the order, and no
others.

**Acceptance Scenarios**:

1. **Given** a settled order with two tickets, **When** the operator downloads its e-ticket
   document, **Then** a file is saved carrying both tickets, paginated as "Ticket 1 of 2"
   and "Ticket 2 of 2", identical in content to the e-ticket attachment on that order's
   email.
2. **Given** a settled free registration, **When** the operator downloads its e-ticket
   document, **Then** the download succeeds and the document shows no money, exactly as
   the registration's email attachment does.
3. **Given** an order that is not settled (awaiting payment, expired, or cancelled),
   **When** the operator looks at its row, **Then** no e-ticket download is offered, for
   the same reason **Resend email** is not: no tickets exist to put in a document.
4. **Given** the operator downloads the same order's e-ticket document twice, **When** both
   files are compared, **Then** they are the same document, and the order's delivery state
   and email-sent record are unchanged by either download.

---

### User Story 2 - Download an order's payment receipt (Priority: P2)

An operator needs the itemized proof of payment for a settled purchase — to forward to a
buyer's finance department, to attach to a reconciliation, or to answer a dispute about
what was charged. They download the receipt for that order directly.

**Why this priority**: Real and recurring, but not blocking anyone at a door. It also
carries the one rule that distinguishes the two documents: a registration has no receipt,
so this story cannot simply mirror story 1.

**Independent Test**: Settle a paid order, download its receipt from the admin order list,
and confirm the file matches the receipt attached to that order's email, itemized totals
included.

**Acceptance Scenarios**:

1. **Given** a settled paid order, **When** the operator downloads its receipt, **Then** a
   file is saved whose contents are identical to the receipt attachment on that order's
   email — same order number, same line items, same fees, same total.
2. **Given** a settled **free registration**, **When** the operator looks at its row,
   **Then** no receipt download is offered, and if the receipt is requested directly the
   request is refused with a reason naming the registration — a proof of payment for a
   payment that never happened must not be producible.
3. **Given** an order that is not settled, **When** the operator looks at its row, **Then**
   no receipt download is offered.

---

### User Story 3 - Documents are reachable only by an authenticated operator (Priority: P1)

The two documents carry a buyer's name, masked contact details, what they paid, and — in
the e-ticket — the codes that admit someone to an event. They must be obtainable only by
someone holding a valid admin session, and a link to one must not be something that can be
shared, bookmarked, or guessed into working for anyone else.

**Why this priority**: Equal to story 1. Admission codes are bearer credentials; a
downloadable admission document that is reachable without a session is a way to walk into
an event. This story is not deferrable behind the convenience it protects.

**Independent Test**: Attempt each download with no session and with an expired session,
and confirm both are refused and no document bytes are returned.

**Acceptance Scenarios**:

1. **Given** no admin session, **When** either document is requested, **Then** the request
   is refused and no document content is returned.
2. **Given** an expired or invalid admin session, **When** either document is requested,
   **Then** the request is refused, and the console treats it as a session expiry exactly
   as it does for every other admin action.
3. **Given** a valid admin session, **When** a document is requested for an order
   identifier that does not exist, **Then** the request is refused with a not-found
   outcome that reveals nothing beyond the fact that the identifier resolved to nothing.

---

### Edge Cases

- **Order settled but holding no tickets.** A settled order with no issued tickets cannot
  produce an admission document. The request is refused with a message an operator can act
  on, rather than yielding an empty file that looks like a valid ticket.
- **Document generation fails.** If either document cannot be produced, the operator is
  told the download failed and nothing is saved. A truncated or empty file must never be
  presented as the document, because both are indistinguishable from a real one until
  someone tries to use it at a gate.
- **Registration receipt requested directly.** Covered by story 2 scenario 2: refused, not
  substituted with a zero-total receipt.
- **Repeated downloads.** Downloading is a read. It never marks the order delivered, never
  changes the email-sent record, and never re-arms or disarms the resend control.
- **Slow generation.** The console indicates the download is in progress and prevents a
  second identical request from being issued for the same document while the first is
  still running, so an impatient operator does not queue several generations of the same
  bytes.
- **Concurrent operators.** Two operators downloading the same order's documents at the
  same time both succeed and both receive the same document. Nothing about the order is
  serialized behind a download.
- **Non-Latin and unusual names.** The document carries whatever the buyer and event names
  actually are; the saved filename is derived from the order number, which is
  filesystem-safe by construction, so no name can produce an unsaveable file.

## Requirements *(mandatory)*

### Functional Requirements

**Availability and scope**

- **FR-001**: The admin console MUST offer, for each order in the admin order list, a
  direct download of that order's **e-ticket document**, alongside the existing
  **Resend email** control.
- **FR-002**: The admin console MUST offer, for each order that represents a paid
  purchase, a direct download of that order's **payment receipt**.
- **FR-003**: Both downloads MUST be offered only for **settled** orders. An order awaiting
  payment, expired, or cancelled MUST NOT present either control, matching the existing
  rule that governs **Resend email**.
- **FR-004**: A **free registration** MUST present the e-ticket download and MUST NOT
  present the receipt download. Requesting a registration's receipt directly MUST be
  refused with a reason that names the registration.
- **FR-005**: The controls MUST be distinguishable at a glance from **Resend email**, so an
  operator cannot mistake a download (nothing is sent) for a delivery (an email goes to the
  buyer).

**Document content and identity**

- **FR-006**: The downloaded receipt MUST be produced by the same renderer, from the same
  order data, as the receipt the system attaches to that order's email. There MUST NOT be
  a second receipt layout, a second set of totals, or an admin-only variant. Every field
  the document displays MUST be identical between the two routes.

  *Note (research R-004): "identical" is scoped to rendered content. The document format
  stamps a generation timestamp into its own metadata, so two renders of an unchanged
  order are not byte-identical. Forcing them to be would mean altering the emailed
  documents, which this feature must not do.*
- **FR-007**: The downloaded e-ticket document MUST likewise come from the same renderer
  and the same order data as the one attached to that order's email: every ticket in the
  order merged into one file, with the same "Ticket N of M" pagination and the same
  absence of any monetary figure. FR-006's note on rendered-content scope applies here
  too.
- **FR-008**: Downloaded files MUST carry the same names the email attachments carry, built
  from the order number, so a file downloaded by an operator and a file saved from an email
  are recognizably the same artifact and sort together in a folder.
- **FR-009**: The download MUST be presented by the browser as a file to save, not rendered
  in place, so the operator ends up with a file they can forward or print.

**Read-only guarantee**

- **FR-010**: A download MUST NOT send email to anyone.
- **FR-011**: A download MUST NOT change the order's status, its delivery record, its
  email-sent flag, its tickets, its quota, or any payment state. It is a read.
- **FR-012**: Downloading MUST be repeatable without limit and MUST return the same
  rendered document each time for an unchanged order. The receipt's own "last updated"
  line legitimately advances when the order's record is touched — by a resend, for
  instance — while every monetary figure stays identical; that is correct, not drift.

**Access control**

- **FR-013**: Both downloads MUST require a valid admin session and MUST be refused
  without one, with no document content returned on refusal.
- **FR-014**: A refusal caused by an expired or invalid session MUST be surfaced by the
  console the same way every other expired-session admin action is, so an operator is
  returned to sign-in rather than shown an unexplained failure.
- **FR-015**: A request naming an order that does not exist MUST be refused with a
  not-found outcome that discloses nothing further.
- **FR-016**: A document MUST NOT be obtainable through a link that works without the
  operator's own session — a copied address, a bookmark, or a link forwarded to someone
  else MUST NOT yield the document.

**Failure behavior**

- **FR-017**: If the document cannot be produced, the operator MUST be shown a failure
  message and MUST NOT receive a file. A partial, empty, or placeholder document MUST NOT
  be saved.
- **FR-018**: A settled order that holds no tickets MUST be refused for the e-ticket
  download with an actionable message, not answered with an empty document.
- **FR-019**: While a download is in progress the console MUST indicate it and MUST
  suppress a duplicate request for the same document until it settles.

**Verification**

- **FR-020**: This is a new user-visible admin flow, so under Principle VIII it MUST arrive
  with end-to-end acceptance coverage in the same change: at minimum a successful e-ticket
  download and a successful receipt download for a settled order arranged through the real
  purchase flow, the absence of both controls on an unsettled order, the absence of the
  receipt control on a registration, and refusal without a session.

### Key Entities

- **Order**: The unit both documents belong to. Supplies the order number that names the
  files, the settled/unsettled state that gates the controls, and the purchase-versus-
  registration distinction that gates the receipt.
- **Payment Receipt document**: The itemized proof of payment for a settled purchase.
  Exists today as an email attachment; this feature adds a second route to the same bytes.
- **E-Ticket document**: The proof of admission for every ticket in one order, merged into
  a single paginated file and carrying no money. Same as above.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An operator viewing an order in the admin console can obtain either of that
  order's documents in **under 10 seconds** and **without leaving the order list**.
- **SC-002**: **100%** of support cases whose obstacle is an unreachable buyer address —
  mistyped, filtered, or unmonitored — can be resolved from the console without sending
  email, where today **0%** can.
- **SC-003**: A document obtained by download and the same document obtained from the
  order's email are **indistinguishable to the person holding them**: every displayed
  field identical — order number, line items, fees, total, ticket count, pagination — and
  an identical filename. Document-format metadata timestamps are excluded, per FR-006.
- **SC-004**: **Zero** documents are obtainable without a valid admin session, verified for
  a missing session, an expired session, and a link opened outside the console.
- **SC-005**: Downloading any order's documents any number of times leaves the order's
  status, delivery record, and email-sent state **unchanged**, and sends **zero** emails.
- **SC-006**: **Zero** receipts are producible for free registrations, through any route.
- **SC-007**: **Zero** failed generations result in a saved file; every failure is instead
  reported to the operator as a failure.

## Assumptions

- **The orders list is the right surface.** Both documents belong to an *order*, and the
  admin order list is where an operator already identifies an order and already acts on it
  via **Resend email**. The attendees list is per-person, while the e-ticket document is
  per-order and merged, so putting a download there would offer a file broader than the row
  it sits on. Attendees-page downloads are therefore out of scope; the attendees search
  remains the tool for *finding* the order number, which then leads to the order list.
- **Documents are produced on demand, not stored.** The system already builds both
  documents at send time from current order data. Downloads reuse that, so nothing new is
  persisted and no stored copy can drift from the order it describes.
- **"Settled" means the same thing here as it does for Resend email.** The condition
  gating these controls is the one already gating resend, so the two controls appear and
  disappear together and an operator learns one rule, not two.
- **No audit record is introduced for downloads.** The project keeps no admin action log
  today; adding one for this feature alone would be a new subsystem justified by a single
  caller. If admin auditing is later introduced as its own feature, these downloads are
  expected to be among the actions it records.
- **Single-order only.** Bulk download or export across many orders is not part of this
  feature; nothing here forecloses it.
- **Existing admin authentication is reused unchanged.** No new credential, session type,
  or permission tier is introduced, and every existing admin operator can use these
  downloads.
- **Both documents are already correct.** This feature changes no document content. Any
  defect in what a receipt or an e-ticket says is a defect in spec 016's scope, not this
  one, and fixing it here would put the download's copy out of step with the email's.
