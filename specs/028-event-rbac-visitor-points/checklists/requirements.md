# Specification Quality Checklist: Event-Scoped RBAC, Tenant & Booth Point Capture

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

**Status: 16/16 pass.** No open product decisions remain.

*Two items — acceptance scenarios and primary-flow coverage — were unchecked on 2026-09-11 when
FR-228–FR-233 arrived without User Story scenarios, re-checked the same day once US4 gained
scenarios 15–26, and **unchecked again** when FR-234–FR-238 arrived the same way. The pattern is
worth naming rather than just repeating: a clarification session adds requirements faster than it
adds the scenarios that make them checkable, so the scenarios have to be written as part of closing
the session — not left to the implementation that follows.*

*On **2026-09-12** the session that added FR-240–FR-245 wrote US4 scenarios 35–40 before closing,
and neither item was ever unchecked. That is the rule above being followed rather than a third
repetition of it.*

## Structural integrity (re-verified 2026-09-12)

- **271 functional requirements, FR-001..FR-273.** Two numbers are unused: **FR-179** is retired
  deliberately — it was invented during implementation and never existed in this spec, and the
  retirement is recorded in place so a reader who finds the reference lands on the explanation.
  **FR-150** is an unreferenced numbering gap; nothing cites it. *(FR-260–FR-263 added 2026-09-14
  with the attendees page revision; FR-264–FR-265 the same day with the page header and the
  one date-picker component; **FR-266–FR-271 later the same day** with the design-led revision —
  tickets-only rows, the design's column set, `tickets.validated_by`, combobox filters, the
  narrowed search and the "Attendance Overview" rename; **FR-272–FR-273 in a third pass the same
  day**, matching the icons, colours and badge shapes to the design.)*
- **43 success criteria, 38 assumptions, 8 dependencies — all sequential, no gaps.**
  *(SC-026–SC-028 added 2026-09-11 with FR-228–FR-233. SC-029–SC-031 added 2026-09-12 with
  FR-240–FR-245; SC-028's surface revised the same day, its measure unchanged. SC-032–SC-033 added
  the same day with FR-246–FR-249. SC-036–SC-038 added 2026-09-14 with FR-260–FR-263;
  SC-039–SC-040 the same day with FR-264–FR-265; **SC-041–SC-042 later the same day** with
  FR-268–FR-270, and SC-037–SC-039 revised in place for the renamed labels; **SC-043 in the third
  pass** with FR-273.)*
- **Six requirements are partly superseded, and none is deleted.** FR-233 keeps its Super Admin
  list card and loses its event-detail half to FR-241/FR-242; FR-236 keeps everything except "a row
  EXPANDS in place", which FR-243 replaces with columns. **Three more were superseded WITHIN a
  single session on 2026-09-14**: FR-235's "the list still holds PENDING and EXPIRED bookings" by
  FR-266, FR-261's whole column set by FR-267, and FR-264's "Ticket List" heading by FR-271. Each
  carries the notice in place, so a reader arriving from an old cross-reference lands on the
  correction rather than on stale text. **FR-244 joins them on 2026-09-14**: its TICKET row is
  amended by FR-273 — `ACTIVE` blue becomes grey, `REVOKED` red becomes amber — while its orders
  and events rows, and its one-colour-per-status principle, stand. The concrete list is left as
  written with the amendment beside it, so the change is visible against what it replaced.
- **A same-session supersession is a shape worth naming.** The 2026-09-14 session settled the
  attendees page THREE times: from the written description (FR-260–FR-265), from the Figma design
  (FR-266–FR-271), and from the design's colours and icons (FR-272–FR-273). No pass is deleted,
  because the reasoning survives each time — why the cards count ticket holders, why the type column
  classifies rather than names, why one status keeps one colour. What changed is the surface.

  **The wording of one column moved twice in a day**: "Package"/"Single" → "Bundle"/"Single" →
  "Bundle"/"Day Pass". That is worth naming rather than hiding, because a reader meeting only the
  final form cannot tell which of the three a stale reference belongs to.
- Every `FR-xxx`, `SC-0xx` and `A-xx` cross-reference resolves to something that exists.
- 0 `[NEEDS CLARIFICATION]` markers.

*(This block read "128 functional requirements, sequential FR-001..FR-139" until 2026-09-11. It had
been stale since roughly FR-140 and was counting a spec about ninety requirements smaller than the
one it described.)*

## Clarifications resolved

| Question | Answer | Encoded in |
|----------|--------|------------|
| `(admin)` → `(super-admin)`? | Yes; today's admin *is* the Super Admin | FR-038, FR-039, A-15 |
| Sign-in credential | **Every role signs in by username & password except Super Admin**, who alone uses an email address | FR-007, FR-016–FR-020, FR-048, A-18–A-21 |
| Point rule | **Multiple only** — `floor(amount ÷ step) × pointsPerStep`, defaults Rp10.000 / 10 | FR-066, FR-067, SC-005, A-23 |
| Game master repeat awards | **Configurable**, "unlimited" expressible, default 1 | FR-071, FR-098, FR-099, A-22 |
| Tenant/Booth hierarchy | **Organisational entities** under an event, each owning users | FR-003–FR-008, A-24, A-25 |
| Admin console scope | Sign-in, tenant mgmt, booth mgmt, leaderboard mgmt — designs in draft | FR-118–FR-132, D-07 |
| Super Admin layout | Sidebar dashboard, design-system default palette | FR-133, A-29 |
| What mutates points | **Only** tenant sale, booth award, admin adjustment — never booking, registration, settlement, expiry, cancellation or gate admission | FR-102, SC-017 |
| Admin power over points | Change freely — any amount, either direction, no cap, no approval; every adjustment is a ledger entry naming its author | FR-109–FR-113, SC-018, A-31, A-32 |
| Staff onboarding | **Created directly, no email anywhere** — initial password shown once, handed over out of band; no invitation entity, token or expiry. Every user can change their own password | FR-041–FR-051, SC-020, A-17 |
| User-management scope | Admin is confined to their own event and can never create an Admin; Super Admin's authority is a strict **superset** across every event | FR-042, FR-043, FR-044, SC-021 |
| Revenue visibility | **Not a display rule — a storage rule.** The transaction amount is never persisted; only the derived points are. An organiser cannot see merchant revenue even with database access | FR-089, SC-006, A-28 |
| Point identity | Balances key on **(event, email)**, not on a ticket — several tickets sharing a holder address form one balance and one competitor. The ledger still records which ticket each interaction came through | FR-101, FR-105, FR-126, A-03, A-34, A-35 |
| Leaderboard storage | Per-email totals cached and updated on commit, but the **ledger stays authoritative** — rebuildable, flush costs only latency, outage never blocks awarding, drift reconcilable | FR-127, FR-134–FR-138, SC-022–SC-024 |
| Interaction limits | Tenant sales **unlimited** (no cap by ticket, email, tenant or day). Booth awards capped by a **per-booth setting** the admin edits — unlimited or a maximum, counted **per ticket, never per email** | FR-071, FR-089, FR-100, FR-122, A-06, A-22 |
| Multi-ticket holders | 5 tickets earn 5 booth awards. Sharing one holder email → all 5 land on one balance; 5 different emails → 5 balances. Both intended; the shared-email case means the leaderboard partly measures tickets bought | A-34, US3 scenarios 9–10 |
| **Fee scope** *(2026-09-11)* | **Two scopes, applied as a UNION.** A **global** fee is the Super Admin's and reaches every booking on every event automatically; an **event** fee is the Admin's own. No inheritance and no override — an event cannot opt out of a global fee, which is what makes it safe to give the Admin the Fee tab | FR-228, SC-026 |
| Fee migration | The two seeded rows stay **global**; nothing is copied per event, so the migration writes **no data statement**. A new event is priced `subtotal + globals`, never its subtotal alone | FR-228, US4 §15–17 |
| Fee uniqueness | **Two partial indexes**, not one composite — `NULL` is never equal to `NULL`, so `UNIQUE (event_id, name)` would not constrain the global rows at all. A name shared between a global and an event fee is refused at **write time**, since no index can express it | FR-228, US4 §18–19 |
| Event deletion | **Super Admin only.** The Admin's header renders no control AND the endpoint refuses them — absence from markup is presentation, not authorisation | FR-229, SC-027, US4 §24 |
| Admin's detail tabs | **All except Fee-editing of globals.** Only two things are withheld: deleting the event, and writing a global fee row | FR-230, FR-228, US4 §20–21 |
| Orders & attendees | **Standalone pages in BOTH workspaces**, not detail tabs. The Admin's carry no event column and no event filter — single-event by definition, scoped from the session | FR-231, US4 §25 |
| Global fee surface | **`/super-admin/fees` stays**, as the only editor of a global fee. The event detail's Fee tab edits globals for **no** role, the Super Admin included — editing PPN from inside one event reprices every event | FR-228, FR-230 |
| Revenue | **Two labelled figures**, gross and net. Both exclude free registrations, which are **derived** from an `order_items` line whose ticket type is `is_visible = FALSE` — never from the `PAID` status | FR-233, SC-028, US4 §26 |
| **List table shape** *(2026-09-12)* | Events, orders and attendees **copy the tenant list**: one card holding the table, search and filters inside the table header with no visible labels. The separate filter card is deleted; the summary card row is not | FR-240, US4 §35–36 |
| Event detail summary | **Deleted.** Status becomes a badge beside the event name; revenue moves to the orders page; `settled_orders` is not re-homed because the orders page's `PAID` card is the same number with its rows one click away. The two summary endpoints and their permission seeds go with it | FR-241, US4 §37 |
| Orders summary shape | A **tall revenue card** carrying `Total Gross` above a rule and `Total Net` below, beside a **2 × 2 grid** of the four status counts. The `PAID` count includes free registrations and the revenue figures exclude them — a disagreement that is correct on both sides | FR-242, SC-028, SC-029, US4 §38 |
| Inventory table | **Flat — no expanding row.** Four status count columns derived from `sold_by_status`, plus On sale and Admits as columns. The quota-holding/returned split is an **accepted loss**; no column may present a sum of the four, and `Available` stays the only figure labelled as remaining | FR-243, US4 §39 |
| Status colours | **Assigned by meaning, from one module**: settled green, waiting amber, lapsed grey, stopped red, issued blue. `EXPIRED` and `CANCELLED` must not match — one is recoverable, the other was a decision. Needs two new tokens beside `--success`; colour is never the only carrier | FR-244, SC-030 |
| **Ticket dialog** *(2026-09-12)* | **One reusable `TicketFormDialog`**, create or edit decided by whether a record is passed. Fields ONLY — the sold breakdown is dropped, retiring spec 025 FR-007's quota-holding split entirely. The quota field is labelled "Quota" and writes `ticket_types.quota` absolutely, so on a ticket type with sales it shows what REMAINS while saying "Quota", with nothing in the dialog saying otherwise | FR-246, SC-032, US4 §41 |
| Date ranges | **One `DateTimeRangePicker`**: the project's `Calendar` in `mode="range"` beside endlessly-wrapping Start/End time columns with the selection always centred. Sales may start before the event but not end after it; admission must fall inside it. Enforced in the picker AND at the API — a disabled day is presentation (FR-218) | FR-247, SC-033, US4 §42–44 |
| **Package dialog** *(2026-09-12)* | The ticket dialog's fields **minus the admission window and the quota** — a package has neither: it admits through its parts, and its availability is DERIVED from their remaining quota. Plus a ticket multiselect with bare chips and an overflow count, and an Active switch. **`package_tickets.quantity` is edited in the open dropdown** and must survive an edit that does not touch the list — checkout consumes that many seats per package sold | FR-249, SC-034, US4 §45–46 |
| **Detail back control** *(2026-09-12)* | The Super Admin's event detail carries **Back to events**, returning to the list with its page and filters intact — an operator working a filtered list opens several events in turn. A LINK, never `router.back()`: a deep link or reload has no history entry. **Absent for an event Admin**, who holds one event and has no list behind them | FR-250, US4 §47 |
| Event detail tabs | Activities, guest stars and guidelines **move onto the Event details tab** as separate labelled sections; **terms keeps its own tab**. The two save models stay visibly distinct — the form writes on Save, the three editors write per block — and are NOT folded into one submit, because each has its own endpoint and a partial failure could not say which half saved. Supersedes FR-230's grouping of the four | FR-251, US4 §48 |
| **Event form** *(2026-09-12)* | **One reusable `EventForm`** for create and edit, create-or-edit decided by whether a record is passed. Only CREATE is a dialog; the event detail renders it inline. One `DateTimeRangePicker` for the event's own dates, with NO bounds — those dates are what every other window is bounded by | FR-252, US4 §49 |
| Custom slug | A toggle over a field that is ALWAYS VISIBLE: off, the input is DISABLED and shows the slug derived from the Name live; on, the same input is ENABLED and stops following the Name. **On a PUBLISHED event a slug change must WARN that the existing address stops working** — nothing redirects the old one, so every shared link becomes a 404. The save is permitted, just never silent | FR-252, US4 §50 |
| **Form cancel** *(2026-09-12)* | Cancel restores **everything the form owns** — fields, the Custom Slug toggle, any chosen image and any error or success message — to the LAST SAVED state, not merely the registered fields. The chosen image is the one that matters: left behind it is still uploaded and attached by the NEXT save, a change the operator was told was cancelled | FR-252 |
| **Form reflow** *(2026-09-12)* | The form takes its column count from **its own width**, not the window's — two columns when it has room, one when it does not. Measured: the form sits in a column the side rail has narrowed, so a viewport rule read a wide WINDOW and gave each column ~250px, clipping the Status select and the date range. No nested fixed column count or unbreakpointed span may reintroduce it | FR-252 |
| Event banner | The URL field leaves the FORM; the banner becomes an upload on the existing brand-asset path (presigned PUT, claimed on save — `uploads.ref_id` is null until then, which is what allows a banner before the event exists). **`events.banner_url` is NOT dropped**: guest pages keep reading it as the FR-059–064 fallback, so events holding one keep their banner | FR-252 |
| **Others tab** *(2026-09-12)* | Brand colour, visitor prefix and the event LOGO share one tab called "Others", replacing the two separate tabs. **Logo upload already exists** — `events.logo_object_key`, seeded type `EVENT_LOGO` (id 3, a fixed schema contract), and `brand_assets.go` accepting either kind. What is missing is the SUPER ADMIN's upload route, which is missing for the banner too and arrives with it because the route takes `:kind` | FR-253, US4 §51 |
| **Order status cards** *(2026-09-12)* | Semibold title, one icon per status **chosen for meaning**, and the status colour on the icon. `EXPIRED` and `CANCELLED` differ in SHAPE as well as colour — colour alone fails a reader who cannot separate the hues, and FR-244 already made colour a second channel behind the word. **The icon's colour comes from `status-badge.tsx`'s own mapping**, which gains a lookup: a card hand-rolling it is the drift FR-244 closes | FR-254, SC-035, US4 §52 |
| **Summary always shown** *(2026-09-12)* | The orders and attendees card rows render unconditionally; an absent or failed summary reads as **zeros**, revenue included. Per-status zero-filling already held (FR-234/235) — what changed is the FAILURE path, which used to remove the row. **Recorded as a trade**: zeros on a failed read state "no paid orders" and "no revenue", claims the page cannot support. A dash-and-note treatment was offered and declined. The TABLE stays independent either way | FR-255, US4 §53 |
| **Tickets and packages SPLIT** *(2026-09-12)* | Two tables on **two tabs**, each over its own endpoint. The `Type` column goes — a table of one kind does not need it. **Supersedes FR-230's "one table of both" and FR-243's merged row**: the merge existed because an organiser thinks in "what can someone buy", and that reading is traded for two surfaces that each filter, page and sort properly. The RECORDS were always separate, so the data model does not move | FR-256, US4 §54 |
| **Price input** ⚠ *(2026-09-12, entry form revised 2026-09-22)* | Ticket and package prices reformat on every keystroke, so the 100x slip a stray decimal key produces cannot happen. **Entry is WHOLE RUPIAH** — digits left to right, `150000` reads `150.000`, no cents and no decimal key — which matches `formatCurrency`, whole-rupiah since spec 015. **Zero is shown and accepted** as a bare `0`: free registration is shipped and its ticket type is priced `0.00`, and the till formatter strips leading zeros, so reused unchanged it would open every free ticket with a BLANK price and then refuse to save it. **The box CLEARS back to empty**, which `0,00` did not — one backspace left `0,0`, digits `00`, padded straight back, pinning the field to a price. An empty box and a free ticket stay distinguishable, and empty stays refused. Seeding from the API is its own function: a dot is cents there and grouping in entry | FR-246, FR-249 |
| **Frozen actions column** *(2026-09-12)* | The actions column stays in view while the row scrolls sideways, on EVERY data table. A behaviour of the shared shell, not of each table — frozen per-table is a thing a new table silently does not get. These rows carry more columns than a narrow window fits, so the controls are the first thing to scroll out of reach | FR-257 |
| **Used-at timestamp** *(2026-09-14)* | **ADD `tickets.validated_at`** — NULL until admitted, stamped ONCE at the ACTIVE→USED transition (both `MarkUsed` and `MarkUsedAtGate`), never moved by revocation. The ticket DTO's `UsedAt` reads it, not `updated_at`, whose self-equals identity expired the moment a second write appeared. Migration + `SCHEMA.md` in the same commit. Sort: `validated_at DESC NULLS LAST`, then purchase date DESC, then name, then id | FR-263, SC-036 |
| Attendee summary cards ⚠ *(labels revised later the same day)* | **Renamed** to Total Tickets / Checked In / Not Checked In / Revoked — a rename, not a recount: the cards still count ticket holders (FR-235's rule). The TYPE filter narrows them; the STATUS filter still does not. Card "admitted / not yet admitted" language is gone | FR-260, US4 §30, §58 |
| Attendee table columns ⚠ *(SUPERSEDED by FR-267 later the same day)* | **Replaced** by Visitor (name + handle beneath), Ticket type, Purchase date, Email, Phone, Status. The **Order and Origin columns are removed**; search still matches order numbers, just with no column showing them. Purchase date is `tickets.created_at` (date above time); a row with no ticket draws a dash | FR-261, US4 §60 |
| Ticket type column | **A static label — "Single" or "Package"** — partitioned by `attendees.package_id IS NOT NULL`. No ticket-type name, no package name, no name lookup: the column classifies the kind; which specific package or type stays inside the order | FR-261, FR-262, US4 §58 |
| Attendee filters | Search + **type** (Package/Single) + **status** (Used/Active/Revoked) in the table header, each owning a URL parameter; the Super Admin's copy keeps its event filter. No-ticket rows appear ONLY under the status filter's "All" position. The list cache key grows by both new dimensions | FR-262, US4 §59 |
| **Page header** *(2026-09-14)* ⚠ *(heading renamed by FR-271)* | Page header reads **"Attendance Overview"** with the description **`Total Registrations — {event name} — {period}`**, the period a compact range pair ("3 Sep – 10 Sep") or the current month when unfiltered. A date-range picker sits ON THE PAGE HEADER (a deliberate deviation from FR-240's in-table placement), owns `start_date`/`end_date` URL params and filters on **`tickets.validated_at`** — NULL rows hidden when a range is applied. **The four summary cards narrow on the same window** (Active reads 0 in-window; Total = Used + Revoked) — the extra narrowing exception beside FR-260's status rule | FR-264, SC-039, US4 §61–62 |
| **ONE date picker** *(2026-09-14)* | `date-time-picker` and `date-time-range-picker` are **DELETED and merged into exactly one component** driven by `type` (single/range), `presets`, `time`. All four existing callers migrate with behaviour preserved (`event-time-dialog` single+time; event-form / ticket-form / package-form range+time); the Ticket List header is range+presets, no time. Presets — today, yesterday, this week, last week, this month, last month — sit in a column **left of the calendar**; this week is Monday–Sunday, this month the 1st to its last day; a preset click sets the range immediately | FR-265, SC-040 |
| **Sidebar logo** *(2026-09-12)* | The event Admin's rail wears the event's LOGO, read in the admin layout and passed down. `SidebarShell` already declared `logoUrl` and fell back to a generic mark; nothing ever passed one, so an uploaded logo never reached the rail. The session was rejected as the source — the brand COLOUR rides a cookie because it settles at sign-in, while a logo URL changes on upload and would be stale exactly when it matters. The Super Admin's rail keeps the generic mark: that role spans every event | FR-253 |
| **Visible column** *(2026-09-12)* | The ticket table's `is_visible` column is headed **Visible**, green check for true and red cross for false, replacing "Offered". **Chosen over the objection that the flag means PURCHASABLE** — a registration-only ticket is visible to whoever holds its link, and the cross marks a working ticket that is the only kind whose Copy link resolves. Header accuracy traded for a scannable column; each icon still carries text naming its state | FR-257 |
| **Ticket row menu** *(2026-09-12)* | The ticket table's two icon buttons become an ellipsis menu of Edit, Delete and **Copy link**. **Copy link only when `is_visible = false`** — visible means PURCHASABLE here, and the registration URL refuses a purchasable type, so the literal reading would copy a dead link every time and FR-012 makes that refusal indistinguishable from "no such ticket". Packages and fees keep their icon buttons: neither has a third action | FR-257 |
| Event-detail table shell | Tickets, packages and fees wear FR-240's shell. **Each table's filters take a PREFIX of their own** — the tab is already in the address, so a bare `?search=` would be read by whichever table is mounted and switching tabs would hand one a filter meant for another. Edit and delete become ICONS, each with an accessible name naming its row. Fee create/edit moves into a dialog; a GLOBAL fee stays read-only for every role | FR-257, US4 §55–56 |
| Fee badges | GLOBAL vs EVENT and PERCENT vs FIXED each get distinct colours — today they are two greys and the same chip twice. **They must NOT reuse the status palette's meaning**: scope and type are classifications, not states, and green GLOBAL would imply it is the good one. Same owning module as the status colours | FR-258, US4 §57 |
| **Rows are tickets only** *(2026-09-14, design pass)* | Every row is an ISSUED TICKET — the list reads `tickets` joined to `attendees`, not the reverse. Bookings holding no ticket (`PENDING`, `EXPIRED`) leave this page entirely and stay on Orders. **Supersedes FR-235's "the list still holds PENDING and EXPIRED bookings"**, FR-261's "No ticket yet" badge and FR-262's no-ticket-under-All rule. The cards and the rows now count one set, so the row total for a filter IS the Total Tickets figure | FR-266, US4 §63, SC-037 |
| **Table columns, from the design** | **Attendee** (name + `tickets.ticket_code` beneath — NOT the `attendees.username` handle FR-261 put there), **Ticket** ("Bundle"/"Single"), **Scan Time** (`validated_at`, date over time, hyphen when unadmitted), **Email**, **Scanner** (admitting user's display name), **Status**. Purchase date and Phone are REMOVED; `tickets.created_at` survives only as FR-263's second sort key. The design's "System (Auto)" scanner and its "Not Attended" badge are **NOT built** — every admission is a person's, and the master list holds three statuses | FR-267, SC-038, US4 §60 |
| **Who scanned it** | **New `tickets.validated_by`** referencing `users(id)`, `ON DELETE RESTRICT`, stamped ONCE beside `validated_at` by BOTH admission paths. **No backfill** — nobody recorded who scanned the existing rows, and inventing a scanner would be a false audit record. Migration + `SCHEMA.md` in the same commit | FR-268, SC-041 |
| **Scanner filter, and comboboxes** | The filter lists **every account holding an admitting role** — the event's Gate Keepers and every Super Admin — whether or not they have scanned; "only those who have scanned" was declined, because a keeper with no admissions should be findable and return an empty list. Options **lazy-load** on open, search on the server and page on scroll. **EVERY filter on this page is an `AsyncCombobox`**, closed sets (type, status) handed in inline. Retired accounts stay in the options. The filter narrows the cards, zeroing Not Checked In | FR-268, FR-269, SC-041, US4 §64 |
| **Search narrows to two fields** | **Name and ticket code ONLY** — email and order-number matching are REMOVED from this page, reversing the same session's earlier "search still matches order numbers". **Spec 022 FR-053's recovery route MOVES to Orders**, whose search already matches the buyer email and whose registration orders carry the registrant as buyer. Spec 022 FR-053 needs an annotation recording the move | FR-270, SC-042, US4 §65 |
| **"Attendance Overview"** | The page heading AND the sidebar entry both take the design's name, in both workspaces — replacing "Ticket List" (FR-264, same session) and "Attendees" (FR-218, FR-134). **The routes do NOT change**: `/admin/attendees` and `/super-admin/attendees` keep their addresses and their seeded permissions, because a route rename would need a fresh permission row and would break every saved link. The design draws the entry FIRST in MAIN MENU; **FR-218's order is deliberately left alone** — reordering the rail is a decision nobody has made | FR-271, US4 §66 |
| **"Day Pass", not "Single"** *(2026-09-14, colour pass)* | The Ticket badge and its filter read **"Bundle"** or **"Day Pass"**, and both stay a two-way partition on `attendees.package_id IS NOT NULL` — no name lookup, two filter values, URL values still `package`/`single`. **The cost is accepted and must not be "fixed"**: an event selling a VIP or Weekend Pass single shows "Day Pass" on those rows. Showing each type's real name was offered and declined; it would reverse FR-267 | FR-272, US4 §58, SC-037 |
| **One status, one colour** | Cards and badges: Checked In **green**, Not Checked In **grey**, Revoked **amber**, Total Tickets **red** and carrying no status meaning. **Amends FR-244's TICKET row only** — `ACTIVE` leaves blue, `REVOKED` leaves red — so `--info` is used by no ticket status and its documented meaning must narrow to a COMPLETED event. Grey and amber each carry two meanings across families, accepted because no surface renders both vocabularies at once. An amber card over a red badge was offered and declined | FR-273, SC-043, US4 §67 |
| Badge shapes and icons | Ticket badges **small radius**, status badges **pill**; icons are ticket / check-circle / clock / ban, each in a tile tinted its own colour. **`badge.tsx` gains NO shape prop** — the two Ticket badges override their radius where rendered; a shared shape option was offered and declined. **The design is deviated from once, deliberately**: it draws the third pill red and labels it "Not Attended"; the status is REVOKED and its colour is amber | FR-273 |
| Ticket & package controls | Create and edit **already** open in a dialog. **Delete does not exist on either workspace** — its services and the confirm dialog survive with no importers while the API routes stay mounted and seeded. Restored behind `ConfirmDestructiveDialog`, never `window.confirm` | FR-245, SC-031, US4 §40 |
| Permission shape | **A permission is a route** (`method` + `path`); `parent_id` groups for the picker and grants nothing; only leaves are grantable. `roles.label` dropped — the name is the label, human-readable | FR-014, FR-015, data-model.md |
| Seeder guard | Every registered route must have a permission row and vice versa, **enforced by a test** — a missing seed makes a route unreachable, since the middleware fails closed | FR-015 |
| Session handling | **Both carriers, session authoritative.** Cookie for browsers, JWT carrying the session id for a planned mobile app; the session is checked every request, so a JWT grants nothing alone. Redis may cache, PostgreSQL decides, a flush signs nobody out. `token_epoch` retired | FR-021, FR-024–FR-028, A-36 |
| Event brand assets | Banner **and** logo in object storage on a **public-read, non-listable** prefix; `banner_url` retained as fallback; a guest page may show them but must not fail without them | FR-059–FR-064, A-37 |
| Auth as a domain | **One domain named `auth`**, not split. Splitting would put the session lookup and actor resolution across a boundary Principle II forbids joining, costing **two** round trips per request. Other domains reach it only through an injected interface | Principle I/II, A-38 |
| Refunds | **Do not exist** in this system and the spec must not imply one — verified against `order_statuses`, the backend, the seeded terms and Principle VI | A-33, Out of Scope |
| Award limit reset | **Every limit carries a period**: LIFETIME, DAY, WEEK or MONTH, resetting at midnight **Asia/Jakarta** (the server runs UTC; a UTC boundary lands at 07:00 local). The event setting is a GLOBAL a booth overrides — read at award time, not copied at creation — and a booth's limit is a named mode (INHERIT/UNLIMITED/FIXED) rather than an overloaded NULL | FR-070, FR-071, FR-072, FR-100, FR-123, FR-124, A-22 |
| Upload metadata | **One `uploads` table for every purpose.** `proof_uploads` → `uploads`, `transaction_id` → `ref_id` (UUID, **no FK**, NULL until the owning change is saved), plus `type_id` → a seeded `master_upload_type`. `event_id`/`tenant_id` **dropped** — `ref_id` is the only identifier and means *what claimed this*, never *who owns this*; both survive in the object key. At most one live brand row per `(type_id, ref_id)`. Access policy derived from the type in code, never stored; the owning event is resolved, never read from a column or parsed from the key | FR-060, FR-064, FR-091, FR-093, FR-094, FR-095 |

### Non-obvious consequences the answers forced

- A username carries no event, so sign-in cannot disambiguate one → usernames must be
  **globally unique** (FR-009). Easiest thing to get wrong at schema time.
- A user attaches to exactly one Tenant or Booth (FR-008), which is what keeps username
  sign-in free of a context chooser the design does not have (A-25).
- The award limit had to move from *per game master* to **per Booth** (FR-095, A-22) — the
  hierarchy made per-user counting a farming hole: three operators at one booth would have
  tripled a visitor's take.
- There is **no invitation flow at all**: every account is created directly with an initial
  password shown once (FR-041, FR-045). That forced a companion requirement — any signed-in
  user can change their own password (FR-050) — because otherwise every credential stays known
  to whoever created it.
- The Figma "6-digit PIN" is a short secret → **lockout is mandatory**, not optional
  (FR-032, A-21). `input-otp` with `REGEXP_ONLY_DIGITS` is the purpose-built component (A-30).
- The Super Admin console is **re-laid out**, not merely relocated, so SC-013 asserts
  capability parity rather than markup parity.
- **Deleting a component deletes every surface only it rendered, and nothing in the toolchain
  says so.** Removing the ticket-type and package card sections (FR-236) silently took three
  controls with them: the stranded-ticket warning, the FR-005u-i drift notice, and Delete for both
  record kinds. Each left its logic intact and importable — `strandedTicketTypes` in `lib/`,
  `inventoryMoved` in `lib/`, `deleteTicketType`/`deletePackage` in `services/` — so a type-check,
  three green test tiers and a lint run all passed while the capability was unreachable. The first
  two were caught by acceptance tests; the third was caught by the user, four sessions later. FR-245
  now makes the pre-deletion audit a requirement rather than a habit.
- Moving every role except Super Admin onto usernames removed the **sign-in context chooser
  entirely** (FR-022): a username is bound to one scope, the Super Admin is bound to none, so
  no account ever has a choice to make. The cost is that a person administering three events
  holds three accounts (FR-052, A-25).

## Adversarial review — 2026-08-31

Ran 5 independent reviewers (consistency, constitution compliance, codebase reality,
testability, coverage) over the pre-hierarchy draft, then refutation-first verification.
30 findings raised; 8 verified; 3 survived; the remaining 22 were assessed directly.
**All findings that held are fixed.** The consequential ones:

| Finding | Fix |
|---------|-----|
| **A-12 was wrong**: pre-signed upload *does* breach Principle X twice — the browser fetches a non-application endpoint, and the object PUT is a write path that is not a server action | A-12 rewritten to concede both; Principle X added as blocker 3; D-01 extended |
| **A-15 was factually wrong**: `frontend/app/(super-admin)/` does not exist at all, and the other route groups are empty and **untracked** — no spec created them | A-15 rewritten from a direct working-tree check; the group must be created, and each needs a committed file since Git ignores empty directories |
| Booth award had no default, making "never unset" contradict the unconfigured-award handling | Event default seeded at 10 points (FR-069); the unconfigured state removed entirely (A-26) |
| `events` is a Principle VII cached surface, so the new brand-colour write path had no invalidation duty | FR-058, A-27 |
| Per-client throttling would key on the application server's single address, so one operator's failures would refuse the whole venue | FR-033 (address forwarding, per Principle X) |
| Gate Keeper was creatable but had no credential path — the role was unreachable | FR-049 (created with an email identifier, like an Admin) |
| Revocation SC allowed a 60-second window, contradicting "no waiting" | FR-031 and SC-010 both now assert refusal on the *next* request |
| Minimum amount was enforced only by a disabled browser control | FR-080 (independent API refusal) |
| Ledger omitted which rule produced an award, so SC-005 was unverifiable after any config change | FR-103 records the configuration in force |
| The request's literal UI strings were dropped | FR-075, FR-081, FR-083, FR-088 carry them verbatim |
| `attendees.email` is nullable and blank holder emails are an exercised path | FR-077 requires a placeholder |
| `admins` has no display-name or active column to migrate | FR-012 seeds both |
| Operator scan's binary valid/invalid appeared to contradict the ticket domain's five-outcome, window-aware validation | A-07 and FR-076 state it as a deliberately narrower question, not a redefinition |
| Timing criteria had no device, network or trial baseline | Stated once above the Success Criteria |
| Governance table listed 5 "blockers", but two were not blocking | Restructured into 4 blockers and 3 constraints that need no amendment |

Refuted and correctly left alone: the claim that FR-007's single-identifier rule breaks
multi-role accounts (FR-052 keys on the identifier, not the person); that SC-009 contradicts
the per-booth limit; and two claims that Principle IX forbids lockout (it does not — its only
use of the word is about a misconfigured throttle refusing startup).

## Resolved — A-28 (was the last open decision)

"Don't show the revenue" turned out to be a **storage** rule, not a display rule: the
transaction amount is never written to the database. It is received, validated against the
minimum, converted to points, and discarded (FR-089). Hiding revenue is therefore a property
of the data model — an organiser cannot see merchant takings even with direct database access,
and no future screen can surface it by accident.

Three consequences are recorded in A-28 as the price of that guarantee:

1. A points dispute is settled by the proof image, not by arithmetic against a stored figure.
2. SC-005 can only be verified in flight, by a test that knows the amount it submitted.
3. The proof image is a photo of a QRIS payment and often shows the amount — so the database
   holds no figure, but the object store holds a picture of one. FR-093 restricts proofs to
   staff of the owning event; the residual is stated rather than glossed over.

## Constitution — amended, no longer blocking

**v6.7.0 → v6.8.0** admitted the feature: Principle VI's scope carve-out (loyalty points,
leaderboards, multi-organizer), Principle I's domain set (`auth`, `points`), Principle X's
bounded object-transfer, and the Technology Stack's object store — plus **Principle XI (Points
as an Append-Only Ledger)** binding what was admitted.

**v6.8.0 → v6.9.0** then added per-email point totals and the ranking over them to Principle
VII's enumerated cacheable surfaces, and admitted incremental update on commit for that surface
alone. Four constraints keep it a cache rather than a second source of truth: update after
commit and outside the transaction, every total rebuildable from the ledger, a reconciliation
that reports drift, and the ledger winning any disagreement.

Propagated to `PRD.md` §1.6 (both amendments) and `ARCHITECTURE.md`'s domain set (6.8.0).
`SCHEMA.md` deliberately untouched — neither amendment defines a table, and the repository rule
is that SCHEMA.md moves with the migration that realises one (D-02).

**Nothing blocks `/speckit-plan`.**

