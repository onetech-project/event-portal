# Feature Specification: Event-Scoped RBAC, Tenant & Booth Point Capture

**Feature Branch**: `027-event-rbac-visitor-points`

**Created**: 2026-08-31

**Status**: Ready for `/speckit-plan` — clarified, and the constitution amended to v6.9.0

**Input**: User description: "i want to implement RBAC system, currently only super admin and visitor (is not a role), later i want to have a role based system, but different path … there'll be these roles: Tenant, Game Master, Admin, Gate Keeper, Super Admin (doesn't have event relations) … 1-4 will be event based roles … the role will be resolved on the jwt … different domain on the api and the frontend … on the event add new column, brand design as the primary color … each action on the transaction inside tenant will add a visitor point … there should be a point config that parameterized per event … the user invite currently only create user, drop the admin table, change it with user table, master_role table, role_permission, user_role, etc. use average RBAC system … for user upload we can leverage a minio upload system, use presign url system … visitor point will have a ledger table … the difference between game master and tenant is game master will have a fixed, but configurable point … for now focus on tenant and game-master"

---

## Clarifications

### Session 2026-09-23

- **Q: Does the Super Admin get a leaderboard, and with which of the Admin's capabilities?**
  → **A: YES — THE ADMIN'S SCREEN, ALL OF IT, ONE EVENT AT A TIME.** A **Leaderboard** page in the
  Super Admin console carrying everything the event Admin's has: the podium, the searchable and
  paged table, the live stream, "Set Event Time", the points adjustment and the username reset —
  plus an event picker, which only this console needs.

  **This closes a gap rather than granting a power.** FR-043 already made the Super Admin's authority
  a strict superset of the Admin's, and the RBAC seed already granted the role the Admin's leaderboard
  routes. They reached nothing: they take the event from the credential, and a Super Admin's
  credential names none (FR-005). (FR-277, FR-283)

- **Q: Should the picker offer "All events" — one ranking across every event?**
  → **A: NO. ALWAYS PER EVENT, NEVER OVERALL.** The picker has no row that clears the choice, and no
  cross-event ranking exists anywhere in the console. A ranking is points earned inside ONE event's
  window from that event's ledger (FR-127); a sum across events with different windows, rules and
  visitors ranks figures that were never comparable. (FR-278)

- **Q: Which event opens when a Super Admin arrives without choosing one?**
  → **A: THE PUBLISHED EVENT WITH THE LATEST START DATE.** Only a published event is eligible as the
  default: it is the one visitors can be scoring at now, where a draft has nobody on it yet and a
  completed event is history. The Super Admin events list already orders by start date, newest
  first, so its first published row is the answer and no second ordering exists to disagree with
  it. (FR-280)

- **Q: Does the picker then list only published events?**
  → **A: NO — EVERY EVENT: DRAFT, PUBLISHED AND COMPLETED.** Only the DEFAULT is limited to published
  events. A duration is routinely set on a draft before it opens, and a dispute is routinely settled
  on a completed event after it closes; both need that event's board. (FR-279)

- **Q: What does the page show when there are no events, and when events exist but none is
  published?**
  → **A: NO EVENTS → AN EMPTY STATE. EVENTS BUT NONE PUBLISHED → NO DEFAULT.** With no events at all
  the page says so, with no picker, podium, table, duration control or public link: there is nothing
  to pick and nothing to set a duration on. With events but none published, the page shows the
  picker with nothing selected and asks the Super Admin to choose an event. **It does NOT fall back
  to a draft**: that would open a board that looks broken because nobody can be on it yet. (FR-280)

- **Q: Should "Open Leaderboard" appear on every event's board?**
  → **A: ONLY FOR A PUBLISHED EVENT.** The public board serves published events only, so for a draft
  or completed event the link would open a not-found page in a new tab — and the Super Admin reaches
  those boards routinely, because the picker lists every event. The event Admin's board is not
  changed by this answer. (FR-282)

- **Q: How does the API learn which event a Super Admin's leaderboard request is for, and who may
  call those routes?**
  → **A: FROM THE PATH — AND ONLY THE SUPER ADMIN.** Four new routes name the event in the URL:
  `GET`/`PUT /api/v1/super-admin/events/:id/leaderboard`,
  `GET /api/v1/super-admin/events/:id/leaderboard/stream` and
  `POST /api/v1/super-admin/events/:id/points/adjust`. The username reset needs no fifth:
  `POST /api/v1/super-admin/events/:id/username-reset` already exists (spec 029 FR-041) and is
  reused. A malformed or unknown `:id` is `404 EVENT_NOT_FOUND` on each of the four new routes, and
  any event status is accepted. Migration `000061` grants the four to the Super Admin ONLY: they
  read the event from the URL, so an Admin holding them could address every event there is.
  (FR-283, FR-284)

### Session 2026-09-15

- **Q: Should "the copy button always stays Copy" apply only to the ticket table's Copy link, or
  also to the generated-password field in the staff account forms?**
  → **A: ONLY THE TICKET TABLE'S COPY LINK.** Its icon and label always read "Copy link"; the toast
  is the only report of a successful copy. Applying the same to the generated-password field was
  offered and declined — that field keeps its tick.

  **The label was stale, not merely redundant.** `useCopyToClipboard`'s `copied` is never reset for
  a row, so after one copy every later opening of that row's menu read "Link copied" with a tick —
  hours later, and for a copy the admin may since have overwritten. It sits in a menu that closes
  on click, so it was never the report of the copy it followed (FR-259 already said so); since
  2026-09-14 the toast is that report, and a second, lasting one only misstates the clipboard.

  **Why the password field differs.** Its button sits on a field that stays on screen beside the
  warning that the password cannot be recovered, and the tick is read at the moment it matters.
  Nothing in the create wizard keys on the tick — copying unlocks the step through the control's
  own callback, whatever the button shows. (FR-259)

- **Q: In the edit-user dialog, after the admin generates a new password, should "Save changes" stay
  disabled until the password has been copied, as the create wizard's Next button does?**
  → **A: YES — THE WIZARD'S RULE.** Once a password is proposed, Save is disabled until it has been
  copied; a REFUSED copy unlocks too, because the value stays on screen to select by hand; generating
  another re-locks. A save that proposes no password is unaffected. Showing the control with no gate
  was offered and declined.

  **The requester's instruction, recorded rather than asked: the edit dialog's generator MUST be the
  create wizard's component.** It was not. The dialog drew a bare read-only input, a "Generate
  another" link and its own warning sentence — and **no copy control at all**, although FR-196 has
  required one since 2026-09-08. So an admin could save a password they had no button to take, and
  the one sentence FR-210 insists must not drift between surfaces already read differently on this
  one ("…once you save").

  **Why the gate comes with the component.** Saving applies the password at once (FR-051) and it is
  never shown again: a password saved but never taken leaves an account nobody can sign into,
  recoverable only by another reset — the failure the wizard's gate exists for. Reusing the wizard's
  control without its rule would copy the look and not the protection. (FR-196, FR-210)

- **Q: Should the edit dialog take the create wizard's whole password field, label included, or only
  its control, labelled in the style of the dialog's other fields?**
  → **A: THE SHARED CONTROL, UNDER THE DIALOG'S OWN LABEL** — "New auto-generated password", in the
  same `Field` treatment as Username and Phone number. Importing the wizard's whole field, with its
  small uppercase "SYSTEM GENERATED PASSWORD" label, was offered and declined.

  **What is shared is everything that can drift in a way that matters**: the readonly value, the
  regenerate control, the copy control and the warning sentence. The label is typography, and the
  shared control's own contract already puts it with the caller — the profile page's change-password
  form reuses the control under a `Field` label on exactly this reasoning (FR-225). A lone uppercase
  label in a dialog of ordinary ones would read as a mistake rather than as reuse. (FR-196)

- **Q: Should the new password input with a show/hide (eye) button be used only on the staff sign-in
  screens, or also for "Current password" on the profile page?**
  → **A: THE STAFF SIGN-IN SCREENS ONLY.** The one sign-in form all five workspaces render gets a
  password input with an eye button that shows and hides what was typed. The profile page's "Current
  password" field keeps its plain masked input. Using the component in both places was offered and
  declined.

  **The requester's instruction, recorded rather than asked: it is a COMPONENT**, not a one-off
  toggle written into the form — so a second caller, should one be wanted later, adopts it instead of
  re-implementing it. (FR-276)

- **Q: Once a staff member has shown their password with the eye button, should it go back to hidden by
  itself when they press "Let's get started!", or stay visible until they press the eye button again?**
  → **A: HIDDEN AGAIN ON SUBMIT.** The button toggles freely while typing; pressing "Let's get started!"
  always returns the field to masked, whether the sign-in succeeds or is refused. Staying as toggled was
  offered and declined, as was hiding again after a timer.

  **The moment that matters is a REFUSED sign-in.** The form stays on screen with the password still in
  it, on a phone or tablet at a venue that the next operator may pick up — so a password left readable
  there is readable by whoever looks next. Re-masking on submit closes that, and leaves the person typing
  in control otherwise. A timer was rejected because it can hide the password while it is still being
  checked, which is the one thing showing it is for. (FR-276)

### Session 2026-09-14

- **Q: The attendees pages need a "recently validated" sort. `tickets` has no validation
  timestamp — `UsedAt` is today derived from `tickets.updated_at` (stamped at the admission
  moment), but `updated_at` also moves on ticket creation and revocation. Add a column, or
  reuse `updated_at`?**
  → **A: ADD `tickets.validated_at` — a new column, migration + `SCHEMA.md` in the same
  commit (repo rule).** NULL for every ticket that has never been admitted; stamped once at
  the ACTIVE → USED transition and never changed afterwards.

- **Q: What order should the attendees list use? "Sorted by recent validated ticket" puts
  checked-in rows first, but ACTIVE and REVOKED rows have no `validated_at`.**
  → **A: `validated_at DESC` (validated first), then purchase date `DESC`, then name, then
  id** — the id tiebreak keeps the total order deterministic across pages (spec 021
  research R4).

- **Q: What does a package row show in the Ticket type column, and how does the type filter
  group?**
  → **A: THE COLUMN SHOWS THE KIND ONLY — a static "Single" or "Package" label**, derived from
  `attendees.package_id IS NOT NULL`. No ticket-type name, no package name. The type filter
  offers the same two values, Package / Single, over the same partition — the column and the
  filter say the same thing.

- **Q: Does the new column set REPLACE the table's current columns?**
  → **A: YES — REPLACE.** The **Order** and **Origin** columns are removed. Search still
  matches order numbers (spec 022 FR-053), just with no column showing them; the
  bought-versus-registered split leaves this surface and lives on where order status is
  shown. *(Superseded later this session: search no longer matches order numbers or email —
  see the search question below and FR-270.)*

- **Q: What single timestamp is "purchase date" on a row?**
  → **A: `tickets.created_at` — the PAID/issue moment.** `orders.created_at` can predate
  settlement; a row holding no ticket shows a dash rather than a booking date.

- **Q: What does the page header's `start_date`/`end_date` range filter on? (The Ticket
  List / attendees surface.)**
  → **A: `tickets.validated_at` — the gate-admission stamp FR-263 introduces.** **When a range
  is applied, rows whose `validated_at` is NULL are hidden entirely** — the filtered list is a
  validated-ticket list, bounded by admission time. With no range applied, NULL-valued and
  no-ticket rows show as today.

- **Q: What renders in the `{{DATE MONTH}}` slot of the page header description?**
  → **A: THE APPLIED RANGE AS A COMPACT PAIR** — "3 Sep – 10 Sep". With no range applied, the
  current month name + year ("September 2026") fills the slot, so the caption always names a period.

- **Q: When a date range is applied, do the attendees summary cards narrow too?**
  → **A: YES — ALL FOUR narrow on the same `validated_at` window as the list.** The cards
  partition tickets validated within the window by their current status. **Active reads 0
  whenever a window is set** — a validated ticket was admitted, so nothing in-window is still
  un-used — and Total = Used + Revoked there. This is a second, deliberate exception beside
  FR-260's rule (status itself does not narrow; the date window does), so it is worth one line
  rather than an accident.

- **Q: Picker shape for the header's date range, and the shared component?**
  → **A: MAKE ONE GENERIC DATE PICKER.** The `date-time-picker` and `date-time-range-picker`
  components MERGE into a single component driven by props: **`type` (`single` | `range`)**,
  **`presets` (bool)** and **`time` (bool)**. The attendees header uses `type="range"`,
  `presets=true`, `time=false`. Existing call sites pass the equivalent props with
  `presets=false` and keep date + time exactly as today. When `presets=true`, the preset list
  — today, yesterday, this week, last week, this month, last month — sits in a column **on the
  left of the calendar**, and the existing time columns render ONLY when `time=true`.

- **Q: Does the one-picker merge extend to every existing caller?**
  → **A: YES — EVERYWHERE; EXACTLY ONE date-picker component exists after this change.** The
  single `date-time-picker` and the range variant are BOTH DELETED, and their four call sites
  — `event-time-dialog` (single+time), `event-form`, `ticket-form-dialog` and
  `package-form-dialog` (range+time) — migrate to the one component with `type`/`presets`/`time`
  props, behaviour preserved. No surface may pick a date outside it.

- **Q: Should the attendees list now contain only issued tickets, dropping the rows for bookings
  that are still pending or have expired?**
  → **A: TICKETS ONLY — each row is one issued ticket.** Pending and expired bookings no longer
  appear on this page at all; they stay visible on Orders. Every new column is a ticket property,
  the page is a list of tickets by content, and the status vocabulary has no "no ticket yet" value.
  FR-235's "the list still holds PENDING and EXPIRED bookings" and the no-ticket rules in FR-261
  and FR-262 are SUPERSEDED (FR-266).

- **Q: What should the Ticket column show, and what should the ticket filter offer: a static kind
  label, or the ticket type's actual name? (FR-261, FR-262)**
  → **A: STATIC KIND ONLY — the cell reads "Bundle" or "Single", and the filter offers exactly
  those two values.** The label "Package" becomes "Bundle" to match the design (node 2460-1445);
  the design's "Day Pass" cell — a ticket-type name on a single row — was offered as the
  alternative and DECLINED. No name lookup enters the query (FR-267).

- **Q: Which users should the "All Scanners" filter list as options?**
  → **A: EVERY ACCOUNT HOLDING A ROLE THAT CAN ADMIT TICKETS — the scoped event's Gate Keepers
  and every Super Admin — whether or not they have scanned anything yet; the options LAZY-LOAD;
  and EVERY filter on the page is a COMBOBOX.** The option as offered said "gate keepers and
  event admins"; the permission seeds and FR-142 make the admitting roles Gate Keeper and Super
  Admin, so the list is those two. "Only users who have scanned at least once" was offered and
  declined. The options are fetched when the control opens, searched on the server and paged,
  through the existing `AsyncCombobox` (FR-198, FR-208); the type, status and Super Admin event
  filters render in the same control (FR-268, FR-269).

- **Q: Should search still match a holder's email address and the order number, in addition to
  the attendee name and the ticket id? (FR-262)**
  → **A: NO — EXACTLY name and ticket id, as the design's placeholder says.** Email and
  order-number matching are REMOVED from this page. The additive option was offered and
  declined. Spec 022 FR-053's recovery route — find a registration by partial email — MOVES to
  the Orders page, whose search already matches the buyer email (FR-270).

- **Q: Which name should the page heading and the sidebar entry use: the design's "Attendance
  Overview", or the spec's "Ticket List" heading and "Attendees" sidebar entry? (FR-264, FR-218)**
  → **A: BOTH TAKE THE DESIGN'S NAME — "Attendance Overview" as the page heading AND as the
  sidebar entry, in both workspaces.** The routes are unchanged (`/admin/attendees`,
  `/super-admin/attendees`). "Ticket List", decided earlier in the same session, is GONE; the
  split option (design heading, "Attendees" in the rail) was offered and declined (FR-271).

- **Q: Should the Ticket badge and its filter show "Day Pass" as a fixed word for every non-bundle
  ticket, or show each ticket type's own name?**
  → **A: A FIXED WORD — "Day Pass" simply replaces "Single".** The column is still a two-way
  partition on `attendees.package_id IS NOT NULL`, still carries no ticket-type or package name,
  and the filter still offers exactly two values. Showing each type's real name was offered and
  DECLINED: it would reverse FR-267 and put a name lookup back in the query. **The consequence is
  accepted deliberately — an event selling a "VIP" or "Weekend Pass" single shows "Day Pass" on
  those rows** (FR-272).

- **Q: Should a revoked ticket be amber (warning) on the summary card but red (destructive) on the
  row badge, as the two lists specified?**
  → **A: NEITHER — AMBER IN BOTH PLACES.** A revoked ticket is `warning` on the card icon and
  `warning` on the row badge, so one status keeps one colour. The split (amber card, red badge) was
  offered and declined; so was red in both. **This moves `REVOKED` off red entirely, amending
  FR-244**, and it DEVIATES FROM THE DESIGN, which draws that pill red. Recorded as a deliberate
  choice rather than a reading of the mock (FR-273).

- **Q: Should a not-checked-in ticket be grey (outline) rather than the blue it uses today?**
  → **A: YES — GREY/OUTLINE, on the card icon and the row badge alike.** Keeping blue on the badge
  and greying only the card was offered and declined, as was keeping blue in both. **`--info` is
  therefore no longer used by any ticket status**, and its documented meaning narrows to a
  `COMPLETED` event. Grey now carries two meanings across families — "lapsed on its own" for an
  order that EXPIRED, and "issued, nobody has arrived yet" for a ticket — which is acceptable
  because no surface renders both vocabularies at once (FR-273).

- **Q: For the Total Tickets icon, does "Primary" mean the application's fixed brand crimson, or
  the event's own configurable brand colour?**
  → **A: NEITHER — `destructive`.** The Total Tickets tile takes the fixed `--destructive` token.
  The event's own brand colour was the alternative and is DECLINED, which also settles the
  collision the question raised: a fixed token cannot come to resemble the status colour beside it
  when an organiser picks a new brand.

  **IT IS THE ONE PLACE ON THIS PAGE WHERE COLOUR DOES NOT CARRY MEANING, and that is the trade.**
  `--destructive` means "stopped deliberately" everywhere else (FR-244), and Total Tickets is a
  neutral count of everything. It is available for this because FR-273 moved `REVOKED` to amber, so
  red is no longer spoken for on this surface — but a reader who assumes red means danger here will
  be wrong, which is why it is recorded rather than left to the stylesheet (FR-273).

- **Q: Should the badge shape be a reusable option on the shared badge component, or a one-off
  style on the Attendance Overview?**
  → **A: A LOCAL STYLE ON THIS PAGE.** `components/ui/badge.tsx` is NOT given a shape prop. The
  Ticket badge overrides its own radius where it is rendered; every other badge in the console
  keeps the pill it has. Adding a shared shape option was offered and declined (FR-273).

- **Q: The ticket table's Copy link says nothing when the copy WORKS. Should it toast?**
  → **A: YES — `toast.success("Ticket link copied")`, and this closes an existing gap rather than
  opening a new rule.** FR-259 has required both outcomes to be reported since 2026-09-12, and named
  this exact control as the surface that announced nothing on success. The refusal branch was
  built; the success branch was not.

  **THE INLINE `copied` STATE WAS NEVER THE REPORT IT LOOKED LIKE.** A successful copy set a flag
  that renders "Link copied" on the menu item, inside a menu that CLOSES on click — so the label
  rendered onto a surface already leaving the screen and no reader ever saw it. A green-looking
  implementation and no implementation were the same thing from the admin's seat.

  **THE SUCCESS TOAST CARRIES NO ADDRESS, unlike the refusal beside it.** FR-259 embeds the value
  only when the notice is the LAST remaining copy of it. On success the clipboard holds it, so
  repeating a registration URL in a toast would put it on a surface containment deliberately keeps
  it off (spec 022 FR-006). No new requirement text is added; FR-259 already says this.

- **Q: When a gate keeper scans a ticket that cannot be admitted right now, which cases stay on
  the scanner with an error toast instead of opening the `/gate-keeper/{code}` screen?**
  → **A: EVERY REFUSAL — the ticket screen opens ONLY for an admissible ticket.** A ticket
  outside its admission window (not yet valid, or expired), one already used, one revoked, and a
  code that is not a ticket for this event all return the gate keeper to the scanner with an error
  toast naming the reason; the already-used toast states WHEN it was used (FR-143). Keeping the
  used and revoked tickets on the status screen was offered and declined, as was keeping only the
  used one there.

  **This is the defect being fixed, not a new rule.** The page bounced back only for a code that
  did not resolve; a real ticket on the wrong day read back `admissible: false` and the page
  rendered its status screen anyway — so every scan navigated, whatever its answer. The till and
  the booth already refuse at the scan (FR-170); the gate now does the same.

  **The cost is the booth's, accepted again rather than discovered:** the used-at time is on
  screen for the life of a toast, not until the gate keeper leaves — the trade FR-161 made for a
  spent allowance. The status screen correspondingly loses its refused states (already admitted,
  not valid, not admissible) and its "SCAN THE NEXT TICKET" branch. (FR-143, FR-151)

- **Q: When a scanned ticket is on the wrong date, what should the error toast tell the gate
  keeper?**
  → **A: WHICH SIDE OF THE WINDOW, AND THE WINDOW ITSELF.** The toast says "not valid yet" or
  "expired" and names the ticket's admission window — e.g. "Valid from Sat 20 Sep 2026, 09:00 to
  21:00". Distinguishing the two without dates was offered and declined, as was one generic "not
  valid today".

  **A visitor on the wrong day asks "which day, then?", and the dates are the only answer the gate
  keeper can give.** The gate read already loads the ticket type's start and end to compute
  `admissible`; it now RETURNS them, with the reason, so the screen names the window rather than
  re-deriving it. The Super Admin's validation console already shows the same window for the same
  two results (spec 015), so nothing new is disclosed — the ticket belongs to the gate keeper's
  own event. (FR-151)

- **Q: After a scan is refused, how should the scanner stop the same QR code — still in front of
  the camera — from being read over and over?**
  → **A: IGNORE THAT SAME CODE FOR 3 SECONDS, AND UPDATE ITS TOAST IN PLACE.** The camera stays
  open and any OTHER code reads at once. Closing the camera after every refusal was offered and
  declined (a tap per refusal, at the gate too), as was pausing every read for 3 seconds whatever
  the code (the next visitor in the queue waits for nothing).

  **The loop was real and every operator workspace had it.** A refusal redirects to the workspace
  home with `?invalid=` or `?notAdmitted=`, and a bounce-back reopens the camera on all three
  workspaces (FR-146). The QR that was just refused is still in the frame, so it decoded again,
  was refused again and toasted again — once per round trip, for as long as the visitor held it
  up. The guard against a repeated toast was a ref, and the return to the home remounts the
  screen, so it never held. The Super Admin console's scanner closes its camera after one read and
  reports inline, so it never looped and is not changed.

  **Two mechanisms, because they fail differently.** Ignoring the code stops the repeated lookups;
  keying the toast on the code and reason stops a repeat from STACKING even when a slow round
  trip lets one through. The suppression has to survive the return to the home — that return is
  what defeated the old guard. (FR-274)

- **Q: When a tenant or game master scans a ticket outside the event's leaderboard window, what
  should happen?**
  → **A: REFUSED BEFORE THE WINDOW OPENS AND AFTER IT CLOSES — at the scan and again at the
  write.** The scan returns to the scanner with a toast naming the window; the sale or award
  re-checks on submit, so a scan at 15:59 submitted at 16:01 is refused. An unset bound is
  unlimited on that side. Refusing only after close was offered and declined, as was letting the
  till record a zero-point sale after close while the booth refused.

  **Found by changing a ticket type's dates after purchase.** The till and the booth ignore the
  ticket's admission window on purpose (A-07), so moving those dates changed nothing there — and
  nothing else ended earning either: points credited after the leaderboard closed moved a balance
  and were excluded from the ranking, which is a credit nobody is competing for. The leaderboard
  window, not the ticket's dates, is what decides when a visitor can still earn.

  **Two things deliberately unchanged.** Admin adjustments stay permitted after close (the
  2026-09-10 decision stands). And an event with no window set is never refused — `leaderboard_from`
  and `leaderboard_to` are nullable with no default, so refusing on NULL would stop every till on
  every new event until an admin found the dialog. (FR-126, FR-170, FR-275, A-07)

- **Q: When the gate keeper's success dialog closes itself and returns to `/gate-keeper`, should
  the camera already be open for the next visitor?**
  → **A: NO — IT LANDS ON "SCAN TICKET NOW" WITH THE CAMERA CLOSED, like the till and the booth.**
  Reopening by itself (with the just-admitted code ignored for 3 seconds) was offered and
  declined.

  **This withdraws the gate's arrival resume (FR-146, 2026-09-11), and the reason it existed is
  gone.** The gate reopened without a press because its only way home was a PRESS on "SCAN THE
  NEXT TICKET" — an intent. The redesign replaces that press with the same self-dismissing
  3-second success dialog the till and booth end on, and those two decided on 2026-09-03 that a
  dialog closing by itself must not drop the operator into a viewfinder. The gate now agrees. The
  cost is one tap per visitor at the gate. A side effect is welcome: the admitted visitor's QR,
  often still in frame, cannot be read straight back as "already used".

  **The rest of the gate redesign is the requester's instruction, recorded rather than asked**:
  "ADMIT VISITOR" raises a confirmation dialog in the till's shape, confirming shows the shared
  success dialog, and that dialog leaves by itself after 3 seconds. Its copy is provisional — the
  gate has no design. A bounce-back from a refused scan still reopens the camera, under FR-274.
  (FR-146, FR-151)

### Session 2026-09-12

- **Q: Where should the sidebar read the event's logo from?**
  → **A: READ IT IN THE ADMIN LAYOUT AND PASS IT DOWN.**

  **THE RAIL WAS BUILT TO WEAR THE LOGO AND NOTHING EVER PASSED IT ONE.** `SidebarShell` declares
  `logoUrl` with its purpose written out and falls back to a generic mark when it is absent;
  `AdminShell` constructs that shell with a workspace name, links, a profile href and a sign-out
  action, and no logo. The prop defaulted to `null`, so the fallback rendered — which reads as "the
  upload did not work" when the upload worked fine.

  **THE SESSION WAS REJECTED, and the brand COLOUR is why the question arose**: the colour rides a
  cookie because it is a six-character value settled at sign-in. A URL that changes whenever someone
  uploads is a poor fit for the same mechanism — it would go stale at exactly the moment it matters,
  the moment after an organiser uploads a new logo and looks at the rail.

  **The cost is accepted and stated**: one read per navigation in a layout that wraps every admin
  page. That layout is already a dynamic server component reading cookies, so nothing is opted out
  of prerendering that was not already.

  **The Super Admin's rail keeps the generic mark.** That role spans every event and has no single
  logo to wear — the same reason its workspace is not brand-coloured.


- **Q (raised by the user, not asked): the package table should use the same ellipsis menu as the
  ticket table.**
  → **A: ONE MENU SHAPE FOR BOTH, and a VERTICAL ellipsis on each.**

  **THIS REVERSES "packages keep their icon buttons", recorded earlier the same day.** The reason
  given then — a menu holding two items costs a click to reveal what was already visible — is real,
  and it is outweighed: the two tables sit one tab apart and offered the SAME two actions in two
  different shapes, which is the inconsistency an operator actually notices.

  **COPY LINK STAYS TICKET-ONLY.** It is a registration link and a package has no registration page
  to link to. The shared control takes the event slug as an OPTIONAL prop; absent, the item is not
  offered — so the package renders the same menu without it rather than a different menu.

  **BOTH TRIGGERS ARE VERTICAL.** The ticket menu shipped horizontal a few hours earlier; matching
  them was the point of the request.


- **Q (raised by the user, not asked): the form must match the sketch — balanced columns, and the
  Custom Slug toggle on the LABEL's line.**
  → **A: THE DRAWN LAYOUT IS THE REQUIREMENT, AND ONE EARLIER "FIX" HAD BROKEN IT.**

  - **Status and Scale SHARE the right column**, beside Event Start – End, exactly as drawn.
    Deleting that pairing to stop "PUBLISHED" clipping was the WRONG repair: the clipping came from
    a nested `grid grid-cols-2` with no gap and no breakpoint, which split one column in two at
    every width. The pairing was never the cause. It returns as a row that WRAPS.
  - **The Custom Slug toggle sits on the label's line**, not beside the input. That cell therefore
    cannot use the shared `Field`, which associates its label by NESTING the control — a switch on
    that line would leave one label wrapping two controls. It associates by `htmlFor` instead, so
    the label names only the input.
  - **The two columns are EQUAL.** A grid child defaults to `min-width: auto` and refuses to shrink
    below its content, widening its own track; every child is allowed to shrink so the tracks stay
    balanced.


- **Q: Should the ticket table's column be labelled "Visible", given the flag means purchasable?**
  → **A: YES — header "Visible", a GREEN CHECK for true and a RED CROSS for false.** Chosen
  explicitly after the objection below was put and considered.

  **THE OBJECTION, RECORDED RATHER THAN RE-ARGUED.** `is_visible` means PURCHASABLE — the two
  mirrored refusals in `registration_service.go` and `demand.go` are what fix that meaning. A
  registration-only ticket IS visible to whoever holds its invitation link; what it is not is for
  sale. So a red cross marks a ticket that works, that an organiser deliberately configured, and
  that is the only kind whose Copy link resolves. FR-244 also fixes red as "stopped deliberately",
  which this borrows for a legitimate state.

  **It was chosen anyway, and the reason it is survivable**: the column is read beside the row's
  name and price by someone who already knows which tickets they made invitation-only. The earlier
  header "Offered" was more accurate and is given up for a compact, scannable column.

  **THE ICONS MUST STILL ANNOUNCE THEMSELVES.** A cell holding only a glyph announces nothing to a
  screen reader, so each carries text naming the state — the same rule the icon row actions follow.


- **Q: Which ticket types should offer "Copy link" in the row menu?**
  → **A: ONLY `is_visible = false` — registration-only tickets.**

  **THE CONDITION AS FIRST STATED WAS INVERTED, AND THE FIELD NAMED DOES NOT EXIST.** There is no
  `is_invisible`; the column is `is_visible`, and in this system **VISIBLE MEANS PURCHASABLE**:

  - `registration_service.go` refuses the link outright — *"ticket type is purchasable, not
    registration-only"* — when `IsVisible` is true.
  - `demand.go` refuses the PURCHASE — *"cannot be purchased"* — when it is false.

  The two are deliberate mirrors of one seam. So `/events/<slug>/register/<ticket-id>` resolves for
  `is_visible = false` and for nothing else.

  **Offering the link on purchasable tickets would produce a dead link every time**, and the refusal
  is deliberately indistinguishable from "no such ticket" (FR-012) — so an organiser could not tell
  a mis-copied link from a withdrawn one. Offering it ONLY on registration-only tickets matches what
  the link is for: inviting someone to a ticket they cannot buy, where that URL is the only way in.

  **The URL is built from the browser's own origin**, not a configured base — the copy happens
  client-side and the console is served from the same origin as the guest pages.


- **Q: How should the price box show and accept a free (zero-price) ticket or package?**
  → **A: SHOW ZERO AND ACCEPT IT.** The box can express zero, and *(revised 2026-09-22)* it shows
  it as a bare **`0`**, not `0,00`.

  **ENTRY IS WHOLE RUPIAH** *(revised 2026-09-22)*. Digits go in left to right, so `150000` reads
  as `150.000` as it is typed. There is no decimal key and no cents, so the 100× slip a stray
  decimal key produces still cannot happen — that property came from having no decimal key, and
  removing the cents does not give one back.

  It was **cents-first** until 2026-09-22, shifting digits in from the right so `1000000` read as
  `10.000,00`. That is the till's formatting, and it was reused wholesale. Two reasons it stopped
  being right for a price:

  - **`formatCurrency` has rendered prices without a `,00` since spec 015**, on the grounds that
    prices are whole rupiah in practice. The entry box was the only surface in the product that
    disagreed with every display of the same number.
  - **THE BOX COULD NOT BE CLEARED once it had shown zero.** One backspace on `0,00` left `0,0`,
    whose digits are `00`, which the formatter padded straight back to `0,00`. Selecting all and
    deleting worked, so the defect only appeared on the keystroke a person actually reaches for —
    and an operator who opened the wrong dialog was pinned to a price. A lone `0` has one digit,
    and deleting it leaves none. Reported from use; this is the fix.

  **WHAT IS REUSED IS THE INPUT, NOT THE FIELD.** The till's `AmountField` hard-codes the label
  "Amount", the required marker and a till-specific hint about matching the money paid. The shared
  piece is the formatting input; it moves out of the tenant surface, because an event-detail dialog
  reaching into `components/tenant/transaction/` would be a dependency neither surface intends.

  **THE TILL KEEPS CENTS-FIRST ENTRY** (FR-153, unchanged). It reads an amount off a card terminal,
  where the cents are part of what was paid, and its formatter was never the one that got stuck —
  it refuses zero outright, which is what made it clearable all along.

  **ZERO IS WHY THIS NEEDED ASKING.** The till's formatter strips ALL leading zeros so an operator
  can clear a mis-key, which turns `0.00` into an EMPTY box. **Free registration is a shipped
  feature and its ticket type is priced `0.00`**, so reusing the till input unchanged would open
  every free ticket with a blank price and then refuse to save it — the ticket would become
  uneditable until someone invented a price for it.

  **SEEDING A DIALOG IS ITS OWN FUNCTION** *(added 2026-09-22)*, and dropping the cents is what
  forced them apart. A dot means CENTS in the API's decimal and THOUSANDS GROUPING to someone
  typing id-ID. One formatter served both only by coincidence: shifting the eight digits of
  `"150000.00"` in from the right happened to land on `150.000,00`. Read left to right the same
  digits are `15.000.000`, so every edit dialog would have opened at 100×.

  The round trip is therefore by VALUE, not by spelling: `"150000.00"` displays as `150.000` and
  returns as `"150000"`. A stored price that genuinely has cents keeps them on display —
  `"99.50"` ⇄ `"99,50"` — because `NUMERIC(12, 2)` still stores them and opening a dialog is not
  allowed to round someone else's price off. Retyping the field drops them, which is a deliberate
  keystroke rather than a side effect of looking. **Cents are no longer reachable from the UI**;
  that is a restriction on entry, not on the column or the API.

  **An empty box and a free ticket must stay distinguishable.** `0` is a price; an empty box is a
  field not yet filled in, and `priceString` still refuses it with "Enter a price." Reading empty
  as zero was offered and declined — twice, the second time on 2026-09-22 when the box became
  clearable — because it makes those two the same thing at exactly the moment the difference
  matters.

  `priceString` is used by the ticket and package forms and NOTHING else, so the representation
  change is contained to the two surfaces this asks about.


- **Q: Should the event form decide its column count from its own width or from the browser window's
  width?**
  → **A: ITS OWN WIDTH — a container query, not a viewport breakpoint.**

  **THE SCREENSHOT THAT PROMPTED THIS WAS NOT A NARROW WINDOW.** The form sits in a content column
  the side rail has already narrowed, so a viewport-based rule saw a wide WINDOW, applied two
  columns, and handed each about 250px — clipping the Status select to "PUBLISHEI" and truncating
  the date range. Every control would have to be individually defended against a width the layout
  should not have chosen in the first place.

  **THIS IS WHAT MAKES "KEEP THE LAYOUT" TRUE AT EVERY SIZE.** The drawn arrangement stays exactly
  as it is whenever the form has room for it, and collapses to one column when it genuinely does
  not, regardless of how wide the window happens to be.

- **Q: What should Cancel put back on the event edit form?**
  → **A: EVERYTHING THE FORM OWNS — fields, the Custom Slug toggle, any chosen image, and any
  error or success message — back to the last saved state.**

  **THE BUG THIS CAME FROM, STATED PLAINLY.** Cancel called the form library's `reset`, which knows
  only about registered FIELDS. The Custom Slug toggle, the chosen banner file and the alert banners
  are component state beside the form, so Cancel visibly restored the text boxes and silently left
  the rest.

  **THE CHOSEN IMAGE IS THE DANGEROUS ONE.** It survived Cancel and would still have been uploaded
  and attached by the NEXT Save — a change the operator had already been told was cancelled.

  "The last saved state" is deliberate rather than "the state at mount": after a successful save the
  form keeps showing the record that was just written, so a Cancel afterwards must return to THAT,
  not to what the event looked like when the screen opened.


- **Q: On a narrow screen the tab rail scrolls horizontally. When a deep link names a tab that sits
  off the right edge, should the rail scroll it into view?**
  → **A: YES, ALWAYS, on load.** The active tab is brought fully inside the visible area — nudged to
  the nearer edge rather than centred, so its neighbours stay visible as context.

  **This is FR-230 finishing its own sentence.** That requirement exists so a tab is linkable and
  survives a reload; a link that lands with its own selection off-screen is a link that looks broken.
  The rail would show six other tabs and no visible selection, and the reader's conclusion would be
  that the link went to the wrong place.

  **"Only when fully off-screen" was offered and declined**, and the reason is worth keeping: a tab
  clipped to two letters technically counts as showing, so that rule leaves the worst-looking case
  exactly as it found it.

  **Centring was also declined.** Centring the last tab strands empty space to its right and hides
  the tabs before it; nudging it inside the edge keeps the rail readable as a sequence.
  (FR-239, FR-230)

- **Q: How far should one press of the chevron scroll the rail?**
  → **A: TO THE NEXT CLIPPED TAB'S EDGE.** Each press brings the first partly-hidden tab on that side
  fully into view and aligns it to the edge.

  **Nothing ever comes to rest half-cut, which is the look the chevrons exist to remove.** Paging by
  a screen-width and stepping by a fixed distance both leave a tab bisected at the new edge — the
  same defect, moved to the other side.

  **It is also the only one of the three that can be ASSERTED.** "The clipped tab is now fully
  visible" is a statement about the rail; "the scroll position increased by 150" is a statement about
  an implementation detail, and it changes whenever a label does. (FR-239)

- **Q: Should the chevrons be keyboard-focusable buttons?**
  → **A: NO — real `<button>`s for pointer input, but `aria-hidden` and out of the tab order.**

  **A keyboard user already has this, and better.** Moving focus through the tabs makes the browser
  scroll each focused tab into view natively, so a focusable chevron would add two stops before every
  tab list that do nothing the arrow keys do not already do.

  **Hiding them is only safe because nothing is reachable by chevron ALONE.** Every tab is a link in
  the document, every one is focusable, and the scroll is a consequence of focus rather than a
  prerequisite for it. If a future change ever puts something behind the chevrons that is not
  otherwise reachable, this decision has to be revisited — that condition, not the control's
  appearance, is what makes it acceptable.

  **Pure decoration was declined**: a glyph that looks like a control and is not one is worse than no
  glyph, and a mouse user on a narrow window would be left dragging. (FR-239)

- **Q (raised by the user, not asked): what "Custom Slug" means, exactly.**
  → **A: THE FIELD IS ALWAYS VISIBLE AND ALWAYS SHOWS THE SLUG. The toggle decides whether it can be
  TYPED IN.**

  Off — the default — the input is **disabled** and displays the slug derived from the Name as it is
  typed, so an organiser sees the address they are about to create without being able to fumble it.
  On, the same input becomes **enabled** and holds whatever they type.

  **THIS SHARPENS FR-252 RATHER THAN CHANGING IT.** "Off, the slug follows the name" could be read as
  the field being hidden until the toggle is on, which would hide the very thing the toggle is
  about — an organiser turning it on would be editing a value they had not yet seen.

  **The derived value updates LIVE while the toggle is off**, because it is a preview of the name's
  consequence. It stops following the name the moment the toggle is turned on: the typed value is
  then the operator's, and silently overwriting it on the next keystroke in Name would be the worst
  possible behaviour.

- **Q: The inventory list merges ticket types and packages from two unpaged endpoints. Should its
  search and filters run in the browser or on the server?**
  → **A: NEITHER — SPLIT THEM.** *"After a thought I think ticket and packages should be different
  tables and different tabs."*

  **THIS DISSOLVES THE QUESTION RATHER THAN ANSWERING IT.** The merged list was the only reason
  server paging was awkward: one list built from two endpoints needs a UNION or two interleaved
  paged reads to stay ordered. Two tables each read their own endpoint, so each pages and filters on
  its own terms with nothing to reconcile.

  **IT ALSO RETIRES THE `Type` COLUMN**, which existed solely to say which of the two merged records
  a row was. A table of one kind does not need a column naming its kind.

  **WHAT THE MERGE WAS FOR IS WORTH RESTATING, BECAUSE IT IS NOW GONE.** FR-230 merged them because
  an organiser thinks in "what can someone buy" rather than in the two tables the schema keeps. That
  reading is given up in exchange for two surfaces that each filter, page and sort properly — and the
  records were always separate anyway (`order_items_line_kind_chk` refuses a line carrying both ids).

- **Q: Both tables sit on tabs of one page, and the tab already lives in the address. Where should
  their filters live?**
  → **A: NAMESPACED URL PARAMETERS**, one prefix per table.

  **A BARE `?search=` WOULD BE READ BY WHICHEVER TABLE IS MOUNTED.** The tab is already in the
  address (FR-230), so switching from Tickets to Fees would hand the fee table a search meant for
  ticket types — a silently wrong answer rather than an error.

  **It keeps FR-240's rule intact**: every control still owns a URL parameter, so a filtered view
  survives a reload and a shared link. Component state was declined for exactly that reason.

- **Q (raised by the user, not asked): "on fee all the badge type must have different color as
  well"**
  → **A: BOTH FEE BADGE FAMILIES GET DISTINCT COLOURS, FROM THE SHARED MODULE.**

  **THEY ARE INDISTINGUISHABLE TODAY.** Verified 2026-09-12: scope renders GLOBAL as
  `variant="secondary"` and EVENT as `variant="outline"` — two greys — and the fee TYPE renders both
  `PERCENT` and `FIXED` as `variant="outline"`, which is the same chip twice.

  **THEY MUST NOT BORROW THE STATUS VOCABULARY'S MEANING.** FR-244's palette is semantic: green is
  settled, red is stopped deliberately. A fee's scope and type are CLASSIFICATIONS, not states —
  colouring GLOBAL green would imply it is the good one. They take distinct colours that read as
  categories, and the mapping lives in the same module so nothing drifts.

- **Q: When the summary request fails, should the cards show 0 — or say the figure is unavailable?**
  → **A: ALWAYS 0, WHATEVER HAPPENED.** The card row renders unconditionally; an absent or failed
  summary reads as zeros.

  **MOST OF THIS WAS ALREADY TRUE.** The API zero-fills every status from the master list, so an
  event with no orders already shows `0` on all four cards rather than dropping the empty ones
  (FR-234). What changes is the FAILURE path: both list pages render the row as
  `{summary ? <Cards/> : null}`, so a summary that would not load took the whole row off the page.

  **THE TRADE IS RECORDED, NOT RE-ARGUED.** A failed read now reads as "no paid orders", and the
  revenue card reads Rp0 — statements the page cannot actually support, and more confident than
  silence. A dash-and-note treatment was offered and declined.

  **What does NOT change**: the summary is still a REPORT over the list, and a summary that fails
  must still not take the TABLE down with it. That half of the original reasoning stands — the rows
  an operator came for remain readable either way.

- **Q: Which icon should each order status carry on its summary card?**
  → **A: ICONS THAT ECHO THE MEANING** — a clock for waiting, a check for settled, a ban for stopped
  deliberately, a timer for lapsed on its own.

  **THE SHAPE CARRIES WHAT THE COLOUR CARRIES, FOR A READER WHO CANNOT SEE THE COLOUR.** FR-244 made
  colour a SECOND channel behind the word; an icon that is only a coloured dot adds a third channel
  that is really the first one again. `EXPIRED` and `CANCELLED` therefore take different SHAPES for
  the same reason they take different colours — one lapsed on a timer and is recoverable, the other
  was somebody's decision.

  **THE ICON AND ITS COLOUR MUST COME FROM THE SAME MODULE AS THE BADGE'S.** `status-badge.tsx` keeps
  its variant map PRIVATE today and exports only the component, so a card colouring an icon would
  have to hand-roll the mapping — which is the drift FR-244 exists to close. The module gains a
  lookup instead.

  **The card's status title also becomes semibold.** It is the card's heading and read first; the
  muted weight it had made the number look like the label's caption.

- **Q (raised by the user, not asked): brand colour, visitor prefix and logo upload should be one tab
  called "Others" — and does this project support an event logo upload?**
  → **A: YES, IT DOES — and the three tabs become one.**

  **THE LOGO PATH ALREADY EXISTS, END TO END.** Verified 2026-09-12: `events.logo_object_key` is a
  column; `master_upload_type` seeds id **3 = `EVENT_LOGO`** as a fixed schema contract beside
  2 = `EVENT_BANNER`; and `brand_assets.go` accepts `kind` of either, on the public-read `brand/`
  prefix (FR-059–FR-064). Nothing new is needed for the logo itself.

  **WHAT IS MISSING IS THE SUPER ADMIN'S HALF, AND IT IS MISSING FOR THE BANNER TOO.** The upload
  routes are `POST /admin/brand/:kind/upload` and `PUT /admin/brand/:kind` — event-Admin scoped,
  taking the event from the session. The Super Admin's only brand route sets the brand COLOUR. Both
  kinds are therefore un-uploadable from the Super Admin's workspace, which Phase 38 already covers:
  its new routes take `:kind`, so the logo comes with the banner rather than after it.

  **No question was asked** — the tab consolidation is a placement decision with no competing reading,
  and the logo question was a factual one this answers. (FR-253)

- **Q: The slug is the public event URL. Should the Custom Slug toggle appear when editing an
  existing event?**
  → **A: YES, IN BOTH MODES, BUT WARN WHEN THE EVENT IS LIVE.** Off, the slug follows the name; on,
  the operator types their own. On a `PUBLISHED` event, turning it on says plainly that the existing
  address stops working.

  **NOTHING REDIRECTS THE OLD SLUG.** `/event/<slug>` is what guests are given — shared, printed,
  messaged — and a changed slug turns every one of those into a 404 with no trace of where it went.
  The warning is the only thing standing between a rename and a silent outage on a selling event.

  **"No warning" was declined** for that reason, and **"create only" was declined** because the edit
  form already permits a slug change today: removing it would take away something that works, when
  the real problem is that it happens unannounced.

- **Q: What should the Banner dropzone do with the existing `banner_url` field?**
  → **A: THE UPLOAD REPLACES THE URL ENTIRELY** — the form offers a dropzone and no URL input.

  **THE COLUMN IS NOT DROPPED, AND THAT DISTINCTION IS LOAD-BEARING.** `events.banner_url` stays and
  guest pages keep reading it (FR-059–FR-064 made it the fallback). What goes is the FORM FIELD: an
  event whose banner is a URL still renders it, and changing that banner now means uploading a file.
  Dropping the column would need a migration and would blank every event holding one.

  **The upload is the existing brand-asset path**, not a new one: presigned PUT to the public-read
  prefix, then claimed. `uploads.ref_id` is deliberately NULL until the owning change is saved, with
  a sweeper for orphans — which is exactly the shape CREATE needs, since the event has no id while
  its banner is being chosen.

- **Q: The event form saves on a button; activities, guest stars and guidelines save as you add or
  delete them. How should one tab carry both?**
  → **A: SEPARATE SECTIONS, EACH LABELLED.** The event form keeps its Save; the three editors sit
  below it under their own headings, each visibly a list that writes immediately.

  **TWO SAVE MODELS ON ONE TAB IS THE RISK THIS ANSWERS.** An operator who fills the form, adds an
  activity and navigates away has saved one and not the other. Drawing the boundary is what makes
  which-is-which readable without a warning banner explaining it.

  **One Save for everything was declined**, and the reason is not preference: activities, guest stars
  and guidelines each have their own endpoint and their own permission rows. Driving three from one
  submit means a partial failure leaves the tab half-saved with nothing able to say which half —
  and it would put a write behind a button that the API models as three independent ones.

  **Collapsing them was also declined**: the content an organiser opened the tab to edit would be one
  click further away every time.

  **TERMS & CONDITIONS DOES NOT MOVE.** It keeps its own tab, which becomes Terms alone. This
  supersedes FR-230's grouping of the four together. (FR-251)

- **Q: The events list is paged and now carries filters. Where should Back return to?**
  → **A: THE LIST AS THEY LEFT IT.** The back control preserves the page and filters the operator
  came from, falling back to the bare list when the detail was opened from a fresh link.

  **AN OPERATOR WORKING A FILTERED LIST OPENS SEVERAL EVENTS IN TURN.** A bare link drops them on
  page 1 unfiltered every time, so they re-apply the status filter and re-page on every return —
  which is the whole reason they filtered.

  **`router.back()` was declined.** It preserves everything for free and costs nothing to write, but
  a deep link or a reload has no history entry to return to, so the control silently does nothing —
  and from a bookmark it can land somewhere unrelated to events entirely.

  **SUPER ADMIN ONLY.** An event Admin holds exactly one event and `/admin` redirects to it
  (FR-232); there is no list to go back to, and a control pointing at one would be a promise the
  workspace cannot keep. It sits beside the delete control, which is scoped the same way (FR-229).
  (FR-250)

- **Q: The drawing shows a Quota field, but a package has no quota of its own — what should it be?**
  → **A: DROP THE FIELD.** No Quota on the package dialog at all.

  **`packages` HAS NO QUOTA COLUMN, AND THAT IS THE DESIGN RATHER THAN A GAP.** Verified against
  SCHEMA.md on 2026-09-12: a package's availability is DERIVED from its constituents' remaining
  quota — a package of 2 × Day-1 with 24 Day-1 seats left can make 12 units, and that number MOVES as
  the parts sell. There is nothing here for an organiser to set.

  **A read-only figure was offered and declined.** The inventory table's `Available` column already
  carries the derived number one screen away, so a greyed field on this form would repeat it while
  looking like something that had failed to become editable.

  **An independent cap was also declined**, and its cost is worth recording: it would need a
  migration, a second counter for checkout to decrement inside the same row lock as the ticket
  quotas, and a number that can disagree with what the parts allow. (FR-249)

- **Q: The ticket chips show a name and a remove ×, but no quantity. Does a package still say how
  many of each ticket it contains?**
  → **A: QUANTITY IN THE DROPDOWN ONLY.** The chips stay bare as drawn; the open dropdown lists each
  selected ticket with a quantity stepper beside it.

  **`package_tickets.quantity` SURVIVES, AND IT HAD TO.** It carries `CHECK (quantity > 0)` and
  checkout consumes that many seats per package sold, so "family pass = 2 adult + 2 child" is an
  ordinary package rather than an exotic one. Dropping it would have made such a package
  inexpressible AND silently reset any existing row with `quantity > 1` to 1 the first time someone
  edited it for an unrelated reason.

  **The accepted cost:** a collapsed row does not show what it contains until it is opened. The chips
  name the ticket types and the quantities are one click away.

- **Q: "No need to show how many sold" would remove the last surface of the sold breakdown. Keep it
  or drop it?**
  → **A: DROP IT. Minimum text wins.** The ticket dialog shows fields and nothing else.

  **THIS RETIRES A GUARD COMPLETELY, AND THAT IS THE DECISION RATHER THAN AN OVERSIGHT.**
  `SoldBreakdown` split the buckets that still reserve quota from those that returned it, because an
  operator subtracted released seats from remaining quota a second time (spec 025 FR-007). FR-243
  already traded that split away in the table; the edit dialog was its last home, and dropping it
  here ends it.

  **What remains of the information:** the flat table's per-status columns (FR-243), which carry the
  same units without the split. What is gone is the visual separation that said "these two are
  already back in the pool".

  **The component is not deleted** — `sold-breakdown.tsx` keeps its own tests and the rules written
  on it, so the reasoning survives for whoever next needs it. Nothing renders it.

  **Recorded as a trade, not re-argued.** A future change that wants the guard back should read
  spec 025 FR-007 first. (FR-246)

- **Q: The sketch labels the field "Quota". The column is REMAINING quota. Which label ships?**
  → **A: "Quota".** *"On creation the quota is always 0, and the remaining quota edit is basically
  just editing the current quota."*

  **THE REASONING IS ACCEPTED AND IS CORRECT FOR CREATION.** A new ticket type has no history, so
  there is no original allocation for "remaining" to be distinguished from — the number typed IS the
  pool. Calling it "Remaining Quota" on a create form names a distinction that does not yet exist.

  **THE EDIT CASE IS THE ACCEPTED COST, AND IT COMPOUNDS WITH THE ANSWER ABOVE.** `ticket_types.quota`
  is the live counter checkout decrements, and this field overwrites it ABSOLUTELY. On a ticket type
  that has sold 40 of 50, the dialog now reads `Quota: 10` with nothing anywhere in it saying 40 were
  sold — because the sold breakdown went too. An organiser who means "50 seats in total" and types 50
  creates 40 seats that were never allocated, and no screen in the dialog contradicts them.

  **Nothing in this feature mitigates it.** The table's status columns do, one screen away. Naming
  the exposure here is the whole value of this entry. (FR-246)

- **Q: How should the time columns behave at their ends?**
  → **A: WRAP AROUND ENDLESSLY.** Scrolling past 12 continues at 01; neither direction ends.

  **The selected value stays CENTRED**, and the column scrolls under it rather than the selection
  moving down a list — which is what makes "always on center" an assertable property rather than a
  styling note.

  **A wrong overshoot costs one nudge instead of a full scroll back.** That is the difference a
  bounded list makes at the 12/01 and 59/00 boundaries, which are exactly where an hour or minute is
  most often corrected. (FR-247)

- **Q: With Pending, Paid, Cancelled and Expired as four side-by-side columns, how should the table
  stop someone reading them as a total to subtract from remaining quota?**
  → **A: FOUR FLAT COLUMNS.** No grouping, no spanning header, no visual split between the buckets
  that hold quota and the buckets that returned it.

  **This is a deliberate trade and it is recorded as one, not re-argued.** `SoldBreakdown`'s fourth
  rule splits the buckets precisely because expired and cancelled units went BACK into the pool and
  are already counted in `ticket_types.quota` — spec 025 FR-007 exists because an operator subtracted
  them a second time. Flat columns remove the visual cue that prevented that reading.

  **What survives the trade:** the columns are still DERIVED FROM `sold_by_status`, never from a list
  of status names written into the table. `SoldBreakdown`'s second rule is untouched — a status added
  to `master_ticket_status` appears as a column with no code change. Flat presentation and
  data-driven columns are independent, and only the first was traded away.

  **The `Available` column remains the only figure labelled as remaining**, and no column may be
  added that presents a sum of the four. (FR-243, supersedes FR-236's expanding row)

- **Q: When revenue moves off the event detail onto the orders page, does it join the status count
  cards there, or go into the table header?**
  → **A: A CARD BESIDE THE STATUS COUNTS**, and the user's sketch fixes its shape: a TALL card on the
  left carrying **Total Gross** above a rule and **Total Net** below it, beside a **2 × 2 grid** of
  the four count cards.

  **"Only the table" applies to the FILTER furniture, not to the summary.** The tenant-list pattern
  being adopted (FR-240) removes the separate card that used to hold search and filters, by moving
  them into the table's own header. The summary card row above the table is a different thing and
  stays.

  **Revenue belongs with orders because that is where the orders are.** It was on the event detail
  answering a question the detail page could not otherwise support — every order backing the figure
  lives on the page it is moving to, so the number and its evidence are now on one screen.

  **The two figures keep both labels and stay stacked** for the reason FR-233 already gives: two
  unlabelled money figures differing by roughly the fee rate read as a bug, and side by side they
  collide at ~400px. The sketch's horizontal rule between them is that separation made explicit.
  (FR-241, FR-242, supersedes FR-233's detail-page revenue)

- **Q: Which colour should each order status wear, so the same status looks the same on the orders
  list, the attendees list and the event table?**
  → **A: BY WHAT THE STATUS MEANS**, from ONE shared component: green settled, amber waiting, grey
  lapsed on its own, red stopped deliberately, blue issued-but-not-yet-used.

  **`EXPIRED` and `CANCELLED` MUST NOT look alike.** One lapsed on a timer and is recoverable by
  asking the buyer to rebook; the other was a decision someone made. An operator working a list of
  failed orders acts differently on each, and colour is what separates them before the word is read.

  **One component, because three surfaces rendering four statuses will otherwise drift.** The mapping
  lives in a single module; orders, attendees and events all render through it. A surface that
  hand-rolls a `<Badge variant=…>` for a status re-opens the drift this answer closes.

  **This requires two new tokens.** `--success` and `--destructive` exist; amber and blue do not, and
  `Badge` carries no `warning` or `info` variant. They are added as TOKENS beside `--success`, for
  the reason recorded there: a palette colour hard-coded in a component cannot be retuned, and an
  event whose brand is amber would otherwise collide with "waiting". (FR-244)

- **Q: When the expandable row goes away, where do the "on sale" and "admits" date windows live?**
  → **A: BOTH AS COLUMNS**, accepting a wider table that scrolls sideways on a narrow laptop.

  **Neither window has another surface, and that is the whole reason this was asked.** Deleting the
  card sections already took the stranded-ticket warning and the FR-005u-i drift notice with them
  (FR-236), both restored only because acceptance tests caught them. The expanded row is the date
  windows' only home today; removing it without a replacement repeats that failure a third time.

  **"On sale" is the one an organiser is usually hunting.** A ticket type selling nothing is most
  often outside its sales window, and that answer should not require opening a form that can save
  changes.

  **A package's admits cell is not blank — it says it admits through its parts.** A package has no
  admission window of its own, and an empty cell reads as missing data rather than as
  not-applicable. (FR-243)

- **Q: With the summary cards gone, how does someone landing on the event detail page see whether the
  event is published?**
  → **A: A BADGE BESIDE THE TITLE**, rendered through the same shared status component as the events
  list.

  **The colour must match the row that was clicked to get here.** That is the point of routing it
  through FR-244's component rather than writing a second badge in the header.

  **It costs no request.** `events.status` arrives with the event record the page already loads, so
  the summary endpoint can still be deleted — the status badge does not keep it alive.

  **`settled_orders` is the other figure the summary card carried, and it is NOT restored here.** The
  orders page's `Paid` count is the same number with its rows one click away, which the card never
  had. (FR-241)

- **Q (raised by the user directly, not asked): "the ticket and package edit and create should be a
  dialog, the delete should have dialog confirmation"**
  → **A: CREATE AND EDIT ALREADY ARE. DELETE IS GONE, AND THIS IS A REGRESSION TO REPAIR.**

  **`InventoryPanel` already opens both forms in a `Dialog`** — New ticket type, New package, and a
  row's Edit all do (FR-236). That half of the request describes what ships.

  **Delete does not exist on either workspace.** Verified 2026-09-12: `deleteTicketType` and
  `deletePackage` survive in `services/ticket/`, `ConfirmDestructiveDialog` survives in
  `components/shared/`, and NOTHING IMPORTS ANY OF THEM. The backend still mounts
  `DELETE /admin/ticket-types/:id` and `DELETE /admin/packages/:id` with permissions seeded, so the
  capability is live and unreachable.

  **This is the THIRD loss of the same shape from deleting the card sections**, after the
  stranded-ticket warning and the drift notice. Every one of them left its logic intact in a module
  and removed only the surface that rendered it — which is why a type-check, three green test tiers
  and a lint run all stayed silent. The pattern is now named in FR-245 so the audit is required
  rather than remembered. (FR-245, FR-185)

- **Q: Should copying always report its outcome, and should the hook own the toast?**
  → **A: ALWAYS REPORT BOTH OUTCOMES — BUT THE SURFACE OWNS THE WORDS, NOT THE HOOK.**

  **`useCopyToClipboard` KEEPS ITS WORDING-FREE CONTRACT**, for the reason recorded in the
  2026-09-08 session: the words depend on what was copied, and a hook that owned them would make one
  of its callers wrong. A password's failure sends the reader to a field still on screen; a
  registration link's failure has nowhere to send them, because containment keeps that address off
  every other surface (spec 022 FR-006). One sentence cannot do both jobs.

  **WHAT CHANGES IS THE OBLIGATION: IT BECOMES A RULE RATHER THAN A HABIT.** Audited 2026-09-12, the
  hook's only two callers were inconsistent in exactly the way a habit produces:

  - `generated-password-control.tsx` toasts both outcomes.
  - `ticket-row-actions.tsx` toasts ONLY the failure. Its success signal is a `copied` label inside
    a menu that CLOSES on click — so a copy that worked announced nothing at all. That is the gap
    this answer closes.

  A rule stated in FR-259 is checkable against a surface that does not exist yet; "remember to
  toast" is not. (FR-259, FR-045, FR-190, FR-257)

- **Q: What must a failed copy leave the reader able to do?**
  → **A: RECOVER THE VALUE BY HAND.** How is the surface's business; THAT it is possible is not.

  Once the clipboard has refused, hand-selection is the only route left — so a notice reading only
  "Could not copy" is a dead end dressed as a report. The obligation is stated as an OUTCOME because
  the two existing surfaces satisfy it oppositely and both are correct:

  - **The password stays on screen.** Its notice sends the reader to the field above it and may
    expire, because the value does not vanish with the toast.
  - **The registration link does not.** The menu CLOSES on click, and containment keeps that address
    off every other surface (spec 022 FR-006) — so the notice carries the URL itself and MUST NOT
    time out. A timer that removes the only copy of the address mid-selection reproduces the failure
    being reported.

  **THE VALUE IS NOT EMBEDDED UNCONDITIONALLY**, which is the uniform rule this answer rejects. A
  password placed in a toast description outlives the dialog that issued it, landing a live
  credential somewhere nobody chose to put it. Embedding is what a surface does when the notice is
  the LAST COPY — not what it does by default. (FR-259, FR-257)



### Session 2026-09-11

- **Q: Should "you cannot deduct more than the current total" be a guard on the dialog only, or a
  rule the endpoint enforces for every caller? (design node `2398-2992`)**
  → **A: BOTH — the endpoint enforces it. FR-110's "no cap" is AMENDED.** A deduction that would
  take the balance below zero is refused `400`, and the dialog refuses Save with the design's warning
  before the round trip.

  **This reverses a clause that was deliberate, and the clause is worth restating before it goes.**
  FR-110 read *"by any amount, in either direction, with no cap, no approval step and no restriction
  on magnitude"*, and the reasoning was that **the control is accountability — the entry names its
  author — rather than restriction.** `TestAnAdjustmentIsUnrestrictedInMagnitudeAndSign` exists to
  assert that ABSENCE, including that a balance may go negative while still equalling the ledger sum.
  That test inverts with this change.

  **Principle XI is NOT weakened by it.** The invariant it protects is *balance equals the sum of the
  entries*; a refusal prevents an entry from being written at all, which is different from clamping a
  stored balance. Nothing is ever adjusted after the fact — that would break the invariant, and this
  does not.

  **TWO OTHER PATHS STILL WRITE NEGATIVES, AND THAT INCONSISTENCY IS ACCEPTED RATHER THAN
  OVERLOOKED.** Voiding a tenant sale (FR-184) and removing a booth award (FR-186) each append a
  compensating negative entry and neither checks the current total, so a balance can still go below
  zero by those routes. Extending the rule to them was offered and declined: a void refused because
  of something that happened *after* the sale is a worse failure than a negative balance. The result
  is that "a balance never goes negative" is NOT a system invariant — it is a rule on one surface,
  and no test may assert the stronger claim. (FR-110, FR-184, FR-186, FR-223, Principle XI)

- **Q: Which total does the cap measure against — the visitor's all-time balance, or the in-window
  leaderboard figure the dialog displays?**
  → **A: THE BALANCE, at both layers. This SUPERSEDES yesterday's decision to display the in-window
  figure**: the number shown becomes the balance, because the number displayed must be the number the
  cap uses.

  **The balance is the only quantity a "must not go below zero" rule can measure.** It is what goes
  negative. Capping against the windowed subtotal would leave the rule not doing the thing it exists
  to do, on exactly the events that configure a window.

  **Displaying one number and capping on another was the alternative, and it is the worst option
  available**: an admin reads "Current points: 150", types 100, and is refused because the balance is
  80. A screen that states a number and then refuses arithmetic against it is worse than one that
  states nothing.

  **What this costs, recorded because it was argued the other way yesterday.** The in-window figure
  was chosen precisely because it is the number on the row behind the dialog and lets an admin check
  the result afterwards; the balance appears on no other console screen. That reasoning still holds
  — it is simply outweighed by a cap that has to be about the balance. On an event with no window
  configured the two are identical, which is most events.

  **`BalanceFor` already exists** in `points.sql`, described as *"one visitor's standing at one event,
  for the adjustment screen"*, keyed on `(event, email)` per FR-109 — written for this and never
  wired up. (FR-109, FR-110, FR-127, FR-223)

- **Q: Where does the profile page live, and which workspaces get one?**
  → **A: `/admin/profile` AND `/super-admin/profile`, and those two only — FR-224.** The Admin and
  Super Admin workspaces each carry it; Tenant, Game Master and Gate Keeper do not.

  **The address was `/admin/tenant` in the request and that was a slip worth recording, not just
  fixing.** `/admin/tenants` is Tenant Management (FR-180), and the 2026-09-04 clarification that
  kept that address PLURAL rejected `/admin/tenant` by name as an alternative. A profile page taking
  the singular would have sat one character from an unrelated screen, and every later reader would
  have had to re-derive which was which.

  **The other three workspaces are excluded deliberately.** Tenant, Game Master and Gate Keeper are
  scanning surfaces with no sidebar, so there is no footer card to reach a profile from and no second
  entrance to build. `ChangePasswordForm` remains shared (FR-050 applies to all five roles); what is
  scoped to two workspaces is the PAGE, not the capability. (FR-050, FR-180, FR-218, FR-219, FR-224)

- **Q: When a user changes their own password from the profile page, are they signed out of the
  browser they are sitting in, or only their other devices?**
  → **A: ONLY THEIR OTHER DEVICES. FR-050 STANDS EXACTLY AS WRITTEN, and the dialog's wording moves
  to match it.** The session doing the changing survives; the confirmation dialog MUST NOT say the
  user will need to sign in again, because on this device they will not.

  **The requested wording was what got corrected, not the behaviour.** The feature request asked for
  a dialog warning that "you will need to login again". That sentence describes a different system:
  `Service.ChangePassword` ends other sessions via `sessions.EndOthersFor` and keeps the caller's,
  and `internal/auth/service.go` states the reason at the call site — signing someone out of the
  browser they are currently typing in is a strange reward for good hygiene. Moving the control onto
  a profile page changes none of that.

  **This is the one requirement on the page that is wrong by default.** Everything else on the screen
  renders what the session already knows and fails visibly; an over-warning dialog fails invisibly, by
  training the user to dismiss dialogs, and by making them re-authenticate for no reason. (FR-050,
  FR-224, FR-225)

- **Q: The profile's "Last changed" row has no column behind it. Where does that date come from?**
  → **A: A NEW COLUMN, `users.password_changed_at`, STAMPED BY EVERY WRITE TO THE PASSWORD —
  FR-226.** Self-service changes (FR-050) and admin resets (FR-051) both stamp it. Migration and
  `SCHEMA.md` move in the same commit, per the standing rule.

  **`updated_at` was the no-migration alternative and it is the worst option available.** It moves on
  a display-name edit, a role-and-scope move (FR-193) and a deactivation (FR-053) — so a row labelled
  "Last changed" would confidently report the date someone renamed the account. A screen that states
  a date and means a different fact is worse than one that states nothing.

  **The column copies `last_login_at` deliberately, down to what it refuses to do.** Nullable, NO
  backfill, and rendered as ABSENT rather than invented — an account that has never changed its
  password renders **"Never changed"**, which is not a blank but a genuinely useful fact: it still
  carries the password its creator saw and handed over (FR-043). Inventing `created_at` as a
  stand-in would erase exactly that signal.

  **A reset stamps it too, and that is the only coherent reading of the label.** An admin resetting
  a password (FR-051) changes the password; a row that ignored it would say "never changed" about an
  account whose credential was replaced this morning. (FR-043, FR-050, FR-051, FR-226)

- **Q: Inside the collapsible, is the new password generated and read-only, or typed with a
  "Generate" aid — and is the current password still required?**
  → **A: GENERATED AND READ-ONLY, exactly as FR-196 ships it, AND the current password is still
  required — FR-225.** A readonly field, a REFRESH control that rerolls it, a COPY control, and the
  destructive-toned warning from FR-210: *"Ensure you copy this password. It will not be shown
  again."* The user cannot type a password of their own on this surface.

  **One generator, now three callers.** Create (FR-210), admin reset (FR-196) and self-service change
  all propose a system-generated value in the browser and commit it on save. The alternative — letting
  a user type their own here, on the grounds that FR-196's readonly rule was about a CREATOR choosing
  SOMEONE ELSE's credential — was offered and declined. Three surfaces sharing one mechanism beats a
  fourth rule that has to be justified every time it is read.

  **The API contract does not change.** `POST /api/v1/auth/password` keeps taking
  `{current_password, new_password}`, and the current password stays mandatory. It matters more here
  than it looks: the session survives the change (above), so without it an unlocked screen is a
  permanent account takeover rather than a temporary one.

  **WHAT THIS COSTS, AND IT IS NOT NOTHING.** A user who does not copy the generated value has lost
  the account — FR-020 leaves no self-service recovery, and only an admin reset (FR-051) gets them
  back. Because the current session SURVIVES (above), they will not find out now; they will find out
  whenever that session expires, on a day that looks unrelated. Forced re-login would have surfaced
  it immediately, and it was declined for good reasons; the consequence is recorded here rather than
  discovered later. **The FR-210 warning is therefore load-bearing on this screen, not decoration.**
  (FR-020, FR-050, FR-051, FR-196, FR-210, FR-225)

- **Q: What rows does the Profile Information card carry, given the design omits the username and
  leads with a nullable email?**
  → **A: USERNAME, NAME, EMAIL, COMMITTEE POSITION — the drawing plus the identifier it is missing
  (FR-224).** Phone is NOT shown.

  **The username row is an addition to the design, and it is a correction rather than a preference.**
  Node `1603-3433` draws `admin@vapefest.my` where the identity belongs because it predates
  2026-09-08: the email WAS the Super Admin's sign-in identifier then. FR-007 withdrew that, migration
  000033 dropped the constraint behind it, and `username` is now the only sign-in identifier in the
  system, held by all five roles. A profile page that cannot tell a user the name they sign in with
  is defective regardless of what the drawing shows.

  **Email stays, and stays second.** It is nullable and CONTACT ONLY — nothing authenticates on it and
  nothing looks an account up by it — so an account without one is ordinary, not broken, and the row
  MUST render a **plain hyphen `-` with an accessible label**, per FR-205, rather than an empty cell.
  *(Wording settled later the same day; it read "Not set" until then — see the entry below.)* Dropping the row outright was offered and
  declined: A-17 means the system never emails staff, but the address is still how a human reaches
  them.

  **Phone (FR-181) is NOT added**, so the card is the design plus exactly one row. Mirroring the
  create wizard's five-fact Access Summary (FR-210) was the alternative and was declined.

  **The red sub-line under the name is the SCOPE, and it needs no invention**: `SidebarShell`'s footer
  card already renders the workspace name over its `context` — the event, usually — and the profile
  is reached from that card. The drawing's "vapefest.my" is that second line. A Super Admin acts on no
  single event and therefore has none. (FR-007, FR-181, FR-210, FR-224, A-17, A-19)

- **Q: What happens to the standalone `/admin/password` and `/super-admin/password` screens, and
  does this change close the gap that three workspaces have no password screen at all?**
  → **A: BOTH PAGES ARE DELETED, and the three-workspace gap is NOT closed here — FR-227.** The
  Admin's footer card retargets from `/admin/password` to `/admin/profile`; the Super Admin's "Your
  password" NAV entry is removed and replaced by a footer-card link to `/super-admin/profile`.

  **Deleting rather than keeping follows a rule this feature already set.** FR-219 moved Branding and
  required that "the old path MUST NOT be left as a second live entrance to the same controls".
  Redirecting the old paths was offered and declined for the same reason: two addresses for one
  control is how the next reader ends up fixing a bug on the page nobody uses.

  **THE GAP IS REAL, PREDATES THIS CHANGE, AND IS LEFT OPEN DELIBERATELY.** FR-050 requires every
  signed-in staff user to be able to change their own password, and `ChangePasswordForm` documents
  itself as "shared by all five workspaces" — but only TWO routes to it have ever existed. Tenant,
  Game Master and Gate Keeper have no password screen today and still have none after this change;
  their accounts can only be re-credentialled by an admin reset (FR-051). Closing it here was offered
  and declined: folding an unrelated three-workspace fix into a profile-page diff hides a defect
  inside a change nobody would review for it.

  **Note what deletion does NOT do: `ChangePasswordForm` keeps a caller.** The collapsible is a
  presentation of the same control, not a replacement for it, and `POST /api/v1/auth/password` is
  untouched. (FR-050, FR-051, FR-219, FR-224, FR-227)

- **Q: What does the profile's Email row show when the account has no address — "Not set", or a dash?**
  → **A: A PLAIN HYPHEN `-`, WITH AN ACCESSIBLE LABEL. FR-224 is amended; the row read "Not set"
  until this change.**

  **FR-205 ALREADY SETTLED THIS FOR THE WHOLE FEATURE, and the profile had quietly broken it twice.**
  That requirement reads: *"A value nobody recorded MUST render as a plain hyphen `-`, not an em
  dash, with an accessible label carrying the meaning … One placeholder glyph across the feature: two
  read as two different kinds of nothing."*

  The row shipped as **"Not set"**, which was a third vocabulary. It was then changed to an **em
  dash**, which FR-205 forbids **by name** — the 2026-09-08 clarification behind it explains why the
  two are not interchangeable at this size: *"an em dash reads as a rule drawn across the cell where
  a hyphen reads as a value that is simply absent."*

  **The accessible label is the half that is easy to lose.** Neither glyph announces itself usefully,
  so the Email row would reach a screen reader as silence. `roster-columns.tsx` solves it with
  `aria-label="not recorded"`, and the profile now uses the same treatment.

  **THIS MUST NOT BE EXTENDED TO THE "LAST CHANGED" ROW, and the two rows now differ on purpose.**
  An absent email is MISSING DATA — nobody recorded one — and a dash says exactly that. A NULL
  `password_changed_at` is not missing data: it means the password has NEVER BEEN CHANGED since it
  was issued (FR-226), which is a fact about the account rather than an absence. Rendering it as a
  dash would destroy that meaning and is the reason FR-226 explicitly refuses `formatDate`'s own
  fallback.

  So the rule is not "absent renders as a dash" but "absent renders as a dash WHERE ABSENT IS ALL IT
  MEANS". A later reader making the two rows consistent would be removing information from one of
  them. (FR-224, FR-226, A-17, A-19)

- **Q: When fees become per-event, what happens to the two seeded global fees (PPN 11%, Admin Fee
  Rp1200), and what does a brand-new event start with?**
  → **A: The migration COPIES both rows onto every existing event; a NEWLY created event starts with
  an EMPTY fee list and charges its subtotal only.** The global `fees` master ceases to exist — there
  is no inherited default layer, and no event reads another event's fees.

  > **SUPERSEDED the same day by the two-scope decision below.** The global master is RETAINED, the
  > two seeded rows stay global rather than being copied per event, and a new event is priced at
  > `subtotal + active global fees` rather than at its subtotal alone. The paragraph immediately
  > below — recording an untaxed new event as an accepted cost — no longer describes the system;
  > that cost was removed, not accepted. **FR-038's listing of "fees" as a Super Admin console
  > surface also STANDS** — the paragraph below calls it false, and with the global master retained
  > it is not. What survives unchanged is the `order_fees` reasoning and the uniqueness trap, both of
  > which the new model still turns on.

  **Existing events are unchanged in what they charge, and that is the half worth stating.** `fees`
  is read at booking by `ListActiveFeesTx` and the computed lines are frozen into `order_fees`
  (migration 0010), so copying the two rows per event makes every live event's next booking price
  exactly as its last one did. Orders already in flight are untouched regardless: `order_fees` is
  deliberately NOT a foreign key onto the master row, so history cannot move under a fee edit or
  under this migration.

  **A new event charging no PPN is a KNOWN and ACCEPTED consequence, not an oversight.** The
  alternative — seeding every new event with PPN and an admin fee — was offered and declined. The
  cost is real and is recorded here: an organiser who publishes an event without visiting the Fee tab
  sells tickets with no tax line, and nothing on the booking path refuses that. The fee list is
  legitimately empty for a free or invitation-only event, so emptiness cannot be made an error
  condition. **Any surface that would present an empty fee list as merely "nothing configured yet"
  is therefore wrong**: it is a priced state, and the Fee tab MUST say so rather than render a bare
  empty table.

  **`fees.name` loses its global UNIQUE and gains a per-event one.** The column is
  `VARCHAR(100) NOT NULL UNIQUE` today, which after the copy would refuse the second event's `PPN`
  outright — the migration cannot copy at all until the constraint is re-keyed to
  `UNIQUE (event_id, name)`. A migration written in the obvious order fails on its second row.

  **Two statements elsewhere become false and MUST be corrected in the same change.** `SCHEMA.md`
  line 149 describes fees as "Admin-managed at `/admin/fees`", and FR-038 lists "fees" among the
  console surfaces moving wholesale to the Super Admin workspace. Both predate this decision.
  (FR-228, FR-038, SCHEMA.md `fees`, migration 0010)

- **Q: Should the delete-event button in the detail header be available to the event-scoped Admin, or
  reserved for the Super Admin?**
  → **A: SUPER ADMIN ONLY. The Admin's detail header renders NO delete control, and the API refuses
  the permission for the Admin role.**

  **This is the account-deletion rule applied to the event.** The contract already refuses one
  action to the Super Admin — deleting their own account — on the grounds that *"nothing creates a
  Super Admin, so it is not recoverable from inside the product"*. An Admin deleting their own event
  is the same shape and worse in reach: the cascade takes that event's tenants, booths, staff
  accounts, fee rows (FR-228), ticket types, packages and point ledger, and FR-042 reserves BOTH
  remedies — creating an event and creating an Admin — to the Super Admin. The Admin would be
  deleting the only thing their workspace can land on (FR-222), with no path back from inside their
  own console.

  **Not rendering it is required; disabling it is NOT sufficient.** A disabled control advertises a
  capability the role will never hold, and adds a disabled state to assert on a page every Admin
  sees. Per FR-218, rendering a link is not granting access and the API is what settles it — so the
  refusal MUST exist at the endpoint regardless of what the header draws. **Both halves are
  required**: absence in the markup is presentation, and presentation is not authorisation.

  **This does NOT weaken the confirmation rule.** Where the control IS shown — the Super Admin's
  header — it MUST still open the shared alert dialog rather than `window.confirm`, exactly as the
  existing destructive-action requirement demands.

  **The permission is not retroactive.** A delete route reached by a role whose permission row was
  never seeded is dead, not open — so the Admin's refusal must come from the role genuinely not
  holding `event.delete`, and the Super Admin's grant must be seeded for the route to work at all.
  (FR-229, FR-042, FR-218, FR-222, FR-025)

- **Q: On their own event's detail page, which of the detail tabs should an event-scoped Admin hold?**
  → **A: ALL OF THEM EXCEPT FEE.** The Admin runs their event end to end — edit event, the combined
  content tab, social media, tickets & packages, brand colour and prefix — and the
  **Fee tab is neither rendered for them nor reachable**: the fee endpoints refuse an Admin caller.
  With FR-229 that makes exactly two withholdings, Fee and Delete. *(Orders and attendees were tabs
  when this was answered; they became standalone pages later the same day — FR-231.)*

  > **SUPERSEDED the same day by the two-scope fee decision below.** The Admin DOES hold the Fee
  > tab: they manage their own event's fees and see the Super Admin's global rows read-only. The
  > exposure this answer was protecting against — an Admin deleting the PPN line and continuing to
  > sell — is closed by PPN being a global fee they cannot touch, not by withholding the tab. **Only
  > ONE withholding survives: Delete (FR-229).** The "read-only Fee was offered and declined"
  > paragraph below is likewise reversed: read-only is exactly what the Admin now gets for global
  > rows, and for the support reason it names.

  **Fees are the platform's commercial and tax terms, not the organiser's content.** FR-228 made an
  empty fee list a legitimate priced state — a free or invitation-only event has one, so emptiness
  can never be made an error — and **nothing on the booking path refuses it**. An Admin holding the
  Fee tab can therefore delete the PPN line and the admin fee and keep selling tickets, with no
  guard anywhere between that edit and a settled order. The exposure is not a mis-set number; it is
  a silent one.

  **Read-only Fee was offered and declined.** It would let an Admin answer "why is this total higher
  than the ticket price", which is a real support need, but it buys that with a second variant of
  the tab to build and to keep in step with the editable one. The same answer is already visible on
  the Admin's orders page (FR-231), where an order's frozen `order_fees` lines are what actually
  priced it — and those are the truthful ones, since the master rows may have changed since.

  **This is a permission decision, not a rendering one.** A tab the Admin does not hold MUST be
  absent because the role lacks the permission, and the route MUST refuse regardless of what the
  client draws (FR-218). The grant is never retroactive: the Super Admin's fee permission has to be
  seeded for the tab to work at all, and the Admin's absence of it has to be the genuine state of
  the role rather than a check in a handler.

  **The prefix gap recorded in FR-219 closes here.** That requirement accepted, explicitly and on
  the record, that the visitor handle prefix had NO console editor and that the seeded value stood.
  The Admin now holds the Prefix tab, which is what spec 028 FR-037 described all along.
  (FR-230, FR-228, FR-229, FR-219, FR-218, FR-025, spec 028 FR-037)

- **Q: Should orders and attendees be tabs on the event detail page, or standalone pages in the
  Admin workspace too?**
  → **A: STANDALONE PAGES, IN BOTH WORKSPACES. This REVERSES the same day's decision to tab them**
  into the Admin's event detail; the detail tab set drops from nine tabs to seven (FR-230).

  **The Admin's lists need no event control, and that is why they survive as pages rather than
  needing a detail page to scope them.** An Admin holds exactly one event, so `/admin/orders` and
  `/admin/attendees` are single-event by definition and MUST NOT render an event column or an event
  filter — the same rule the Admin's user roster already follows. Nothing is lost by lifting them out
  of the detail page, because the detail page was never what scoped them: the token is.

  **The two workspaces now differ only in filtering.** `/super-admin/orders` and
  `/super-admin/attendees` exist today, span every event and keep an event filter; the Admin's are
  the same screens with that filter removed and a `WHERE` clause the caller cannot widen. Scoping
  MUST come from the actor's own event, never from a query parameter a client supplies.

  **Both MUST use `components/ui/data-table`.** `ListPagination` is already slated for deletion once
  nothing uses it; adding two new lists on the old component would keep it alive and leave four
  list surfaces split across two paging mechanisms.

  **FR-218's sidebar table is AMENDED by this, not merely extended.** That requirement says the staff
  sidebar MUST hold *exactly* these entries — two more entries make it false as written, and a
  reader reconciling the two would otherwise have to guess which is current. The permission for each
  new route MUST be seeded: a staff route whose permission row does not exist is dead rather than
  open, and the grant is never retroactive. (FR-231, FR-230, FR-218, FR-025)

- **Q: What should the "revenue" summary card on the event detail count?**
  → **A: BOTH FIGURES — gross charged AND net to the organiser, on the same card.** Gross is the sum
  of `orders.total_amount`, net the sum of `orders.subtotal`; both count **settled purchases only**
  and both exclude free registrations.

  **The exclusion is a derivation, not a status check, and it is the part a plausible implementation
  gets wrong.** `PAID` has two origins — a gateway-settled purchase and a free registration — and the
  second is DERIVED: an order is a registration when it carries an `order_items` line for a ticket
  type with `is_visible = FALSE`. `SCHEMA.md` already states the duty — *"Any surface reporting
  revenue MUST apply that derivation; the status alone no longer implies money moved"* — and a card
  that sums `PAID` totals books giveaways as income.

  **One number could not have answered both roles.** The gap between the two figures is precisely the
  per-event fee rows (FR-228): gross is what buyers paid, net is what the organiser keeps, and PPN and
  the admin fee are the difference. A Super Admin reads the platform's take from the gap; an Admin
  reads their own from the net. Publishing only gross inflates an organiser's revenue by the tax rate;
  publishing only net hides what the buyer was actually charged.

  **The card MUST label which is which.** Two unlabelled money figures differing by ~11% read as a
  bug. It MUST also survive ~400px: two stacked labelled rows, not two columns that collide.

  **The accepted cost, recorded because the schema records it.** The registration derivation is not
  stable over time — making an invitation ticket type purchasable again retroactively reclassifies
  every historical order that used it, and both figures move with it. That is a property of the
  derivation, not of this card, and no test may assert that a past revenue figure is immutable.

  **Neither figure may be taken from the event's CURRENT fee rows.** What priced an order is its
  frozen `order_fees` snapshot (migration 0010); the master rows may have changed since, and
  recomputing gross from them would restate history. (FR-233, FR-228, FR-231, SCHEMA.md `orders`)

- **Q: Is a fee global or event-scoped — and if both exist, how do they combine?**
  → **A: BOTH SCOPES EXIST AND BOTH APPLY. A global fee is set by the Super Admin and is added to
  every transaction in every event automatically; an event fee is set by the Admin on their own
  event. An Admin CANNOT remove a global fee.** This SUPERSEDES both earlier fee answers of the same
  day — the per-event-only model, and the withholding of the Fee tab from the Admin.

  **The applied set is a UNION, and that is the distinction worth pinning.** The option rejected
  earlier was an *inheritance* model — global values as defaults an event may override — and this is
  not that. Nothing is overridden and nothing is shadowed: an event's lines are every active global
  fee plus every active fee of its own. There is no resolution step, no notion of an event "still on
  the defaults", and no way for an event to opt out of a global fee. That is precisely what makes it
  safe to give the Admin the Fee tab.

  **It removes the cost the first answer accepted rather than mitigating it.** That answer recorded,
  explicitly, that a new event would sell untaxed until someone visited the Fee tab, and that nothing
  on the booking path would refuse it. With PPN and the admin fee held globally, a new event charges
  them from its first booking and no one has to remember. **The accepted cost is gone, not
  smaller** — which is the reason to prefer this model, beyond the permission question that prompted
  it.

  **The Admin's Fee tab returns, read-only in half.** They create, edit, reorder, deactivate and
  delete their own event's fees, and they SEE the global rows without being able to touch them. The
  earlier reasoning for withholding the tab entirely — that an Admin could silently delete the PPN
  line and keep selling — no longer applies, because the PPN line is not theirs to delete. Support
  gains what the read-only option was offered for in the first place: an organiser can now explain a
  buyer's total.

  **Two traps come with the second scope, and neither is visible in the requirement as stated.**
  A plain `UNIQUE (event_id, name)` does not constrain the global rows at all — `NULL` is never
  equal to `NULL` in PostgreSQL, so any number of global `PPN` rows would be admitted, each applied
  to every booking everywhere. And an event fee named for an active global fee would put **two**
  `PPN` lines on one order and charge twice; it must be refused at write time, because `order_fees`
  freezes whatever was computed and nothing downstream can catch it.
  (FR-228, FR-230, FR-233, SC-026, SC-027)

- **Q: Where does the Super Admin manage the GLOBAL fees, now that event fees live on the event
  detail's Fee tab?**
  → **A: `/super-admin/fees` STAYS, as the global fee surface and nothing else.** It keeps its
  sidebar entry and is the only place a global fee is created, edited, reordered, deactivated or
  deleted. The Fee tab on an event's detail never edits a global row **for either role**.

  **Withholding that edit from the SUPER ADMIN too is the deliberate part.** The obvious reading —
  Admin read-only, Super Admin editable in place — was rejected: changing PPN from inside "Jazz
  Fest" reprices every event in the product, and a page scoped to one event cannot honestly present
  a control with that reach. Nothing on that screen would say what it just did. Keeping the two
  scopes in two places is what makes the blast radius legible at the moment of the edit.

  **It also makes the Fee tab ONE component rather than two.** Both roles see the same thing: global
  rows read-only, the event's own rows editable. The role difference on that tab collapses to
  nothing, which removes the role-conditional rendering FR-230's other tabs need.

  **This resolves a `MAY` that should not have been written.** FR-228 first said `/super-admin/fees`
  *may* remain, which left the acceptance suite with no route to drive and the product's only
  editor of PPN unowned. (FR-228, FR-230, FR-038)

- **Q: Can a prefix change affect previous lists?**
  → **A: NO. Handles already issued are never restamped, and every list that shows one reads the
  STORED handle rather than the event's current prefix.** An event that changes its prefix therefore
  holds handles of two shapes from that moment on, and that is the intended behaviour rather than
  drift to be cleaned up later.

  **This follows from WHERE the prefix is read, not from a rule the console applies.**
  `events.username_prefix` is consumed in exactly one place in the codebase — a subquery inside the
  attendee-slot `INSERT` — so `attendees.username` is a literal string from the moment a slot exists.
  The leaderboard, the attendee list and the ledger all read that column. None of them can see a
  prefix change, because none of them reads the prefix.

  **REVERSED by spec 029 FR-037** *(2026-09-16)*. The mechanism described above is still exactly how
  the column works — which is why the reversal is an UPDATE of the stored handles inside the same
  transaction as the prefix save, not a change to how any list reads. Chosen names are excluded by
  the same statement. See spec 029 FR-037 and its D-02.

  **A display name already shown to a visitor MUST NOT change under them.** A competitor who has been
  looking at `jive_04817263` on a leaderboard all afternoon must still find it there. That is the
  whole reason the handle is stamped rather than derived, and it is why "make the old ones match" is
  the wrong instinct: a backfill would rewrite identities people have already been shown, to buy
  cosmetic consistency in a list nobody is comparing across the change.

  **So the cost is real and accepted: one event can display two prefixes.** An organiser who renames
  mid-event sees old and new handles side by side and may read it as a bug. The alternative is worse,
  and the accepted version is pinned by a test — `TestChangingThePrefixLeavesHandlesAlreadyIssuedAlone`
  — specifically so that a later backfill, which would look like tidying, fails loudly instead.

  **The prefix editor is on its own route rather than on the event form**, for a related reason: that
  form saves name, dates, venue and status together, and a careless save there would change every
  FUTURE visitor's handle at the event — a change invisible until the next ticket is issued.
  (FR-230, FR-219, spec 028 FR-037, migration 000043)

- **Q: Should the order and attendee lists carry summary cards, and should the status counts respond
  to the list's filters?**
  → **A: YES to both lists, and the counts respect EVERY filter EXCEPT the status filter itself.**
  Search, event and any date filter narrow them; selecting a status does not.

  **The card must agree with the rows beneath it.** A summary that ignored the search box would sit
  directly above three rows while reporting sixty, with nothing on screen saying which answers the
  question being asked. That is the whole reason the counts are filtered at all.

  **The status filter is the exception because the cards are also NAVIGATION.** Clicking *Pending*
  is how an operator narrows to pending orders — and if that also narrowed the counts, the other
  three would collapse to zero, so the operator could no longer see what they would be switching
  TO. Three zeroes also read as missing data rather than as a filter's effect.

  **So one control on the page deliberately does not affect the numbers above it, and that asymmetry
  has to survive.** A later reader tidying "the counts respect the filters" into "the counts respect
  all the filters" would break the cards' second job without noticing they had one.
  (FR-234, FR-235)

- **Q: What should the attendee page's summary count?**
  → **A: ADMISSION PROGRESS — ticket holders, split into admitted, not yet admitted, and revoked.**
  Not a plain attendee total, and not the bought-versus-registered split.

  **"Attendee" and "ticket holder" are not the same set, and the gap is the point.** An attendee slot
  is created at BOOKING, so the list legitimately contains people whose order is still `PENDING` or
  has `EXPIRED` — they hold no ticket and nobody is coming on one. A card counting every attendee
  row would report them as expected guests, which is the single most misleading number this page
  could show. The summary therefore counts rows that resolved to an issued ticket.

  **Admission is the figure that MOVES.** It is what an organiser watches through a gate opening,
  where the bought-versus-registered split is fixed once sales close and is already a column on
  every row. A card should carry what the table cannot.

  **It costs a join the attendee query does not make today.** `ListAttendeesAdmin` reads `attendees`
  and `orders` and derives `is_registration`; ticket status lives in `tickets`, which only has rows
  for settled orders. That join is the implementation of "ticket holders" rather than an extra.
  (FR-235)

  > **⚠ SUPERSEDED 2026-09-14: the card labels by FR-260; the bought-versus-registered column this
  > rationale leans on by FR-261.** The "ticket holders, not attendee rows" count survives, which is
  > why the record stays.

- **Q: Should a free registration count as a `PAID` order in the status summary?**
  → **A: YES. The cards count TRANSACTIONS, not money.** A registration reached `PAID` and appears in
  the list below; excluding it would make the card contradict the rows it sits above.

  **THIS DELIBERATELY DIVERGES FROM THE REVENUE CARDS, and the divergence is recorded here so that
  neither side gets "corrected" into the other.** FR-233 excludes free registrations from both
  revenue figures, because those measure money and a giveaway moved none. These count orders, and a
  giveaway is an order. An event can therefore truthfully report **48 paid orders** and revenue drawn
  from **42** of them at the same time.

  **Anyone reconciling the two is comparing a count with a sum**, which is why the two surfaces are
  on different screens and neither labels itself simply "paid". A future change that made them agree
  would have to break one of them: either revenue starts counting giveaways as income, or the order
  list stops counting orders it is displaying. (FR-234, FR-233)

- **Q: The Tickets & packages tab renders the new table AND the old card sections. Which survives?**
  → **A: THE TABLE. `TicketTypesSection` and `PackagesSection` are DELETED, and the data table becomes
  the whole surface.** A row EXPANDS in place to show the sold breakdown and both date windows;
  **New ticket type** and **New package** sit above the table and open the existing forms in a
  dialog, which a row's Edit reopens prefilled.

  **The first implementation of FR-230 got this wrong and the screen showed why.** FR-230 says "ONE
  table of both, with a Type column"; what shipped was the table *plus* both card lists beneath it,
  so every ticket type appeared twice on one page — once as a row and once as a card, with the card
  carrying the controls. That is not a merged presentation, it is two presentations stacked.

  **The expanding row is what makes the deletion safe.** Each card carried about ten facts and the
  table holds five or six columns legibly, so something had to go somewhere. The five sold buckets
  are the part that could not simply be dropped: `sold_by_status` exists *because* an operator
  subtracted released units from remaining quota twice (spec 025 FR-007), and deleting the only
  surface that shows them would delete that guard with them.

  **Merging the presentation still does not merge the records.** Two buttons rather than one,
  `order_items_line_kind_chk` still refuses a line carrying both ids, and each kind is created,
  edited and deleted through its own form. The `Type` column is a LABEL, not a field, and nothing
  may start storing it. (FR-236, FR-230, spec 025 FR-007)

- **Q: What should the event detail's tab rail be built from?**
  → **A: The project's own `Tabs` component, `orientation="vertical"` with `variant="line"`** — not
  the hand-rolled list of links that shipped first.

  **It already exists and already does this.** `components/ui/tabs.tsx` carries a `line` variant and
  a vertical orientation with an animated active indicator; the first implementation reproduced a
  worse version of it in border utilities on a `<ul>`, which is the duplication the design system
  exists to prevent.

  **THE TAB MUST STAY IN THE URL, and adopting the component does not cost that.** FR-230 requires it
  — `/admin` redirects to this page (FR-222), so a tab held only in React state would put an Admin's
  whole workspace behind one unaddressable screen. The component is Base UI, whose parts take a
  `render` prop, so each trigger renders as a `Link` exactly as `Button` already does elsewhere.
  Presentation comes from the design system; the navigation stays an anchor.

  **A `Tabs` implementation that switched panels on click instead would satisfy the design and break
  the requirement** — and it would look correct in every screenshot. (FR-237, FR-230, FR-222)

- **Q: Should the event detail page keep a maximum width?**
  → **A: NO. It is full-width, and that is a decision rather than a default to be tidied back.**
  `EventDetailShell` renders `mx-auto w-full … px-6` with no `max-w-*`.

  **The page is a TABLE surface now, and that is what changed.** It shipped at `max-w-6xl`, inherited
  from the single-column page it replaced. Once the Tickets & packages tab became a data table with
  five or six columns — and the orders and attendees lists became tables of their own — a centred
  column throws away the width those tables need while leaving empty gutters either side.

  The side padding stays: `px-6` is what keeps the ~400px requirement satisfied, and removing a
  maximum width is not the same as removing a gutter. (FR-236)

- **Q: The new event-detail modules ship with no co-located tests. Is that acceptable?**
  → **A: NO. Every one of them needs a test, and `eslint-rules/untested-baseline.json` is NOT the
  route out for these.** The baseline exists for files where a unit test is the wrong tier; these are
  ordinary client components with branching worth asserting.

  **This was found by the project's own lint rule, not by a human reading the diff** — eight modules
  raised `contract/test-required`, and `content-block-form.tsx` raised
  `contract/one-component-per-file` for the two tab exports added to it. Both rules existed before
  this feature; the implementation simply never ran the linter.

  **The rule's own reasoning is why waiving it would be worse than it looks.** Coverage cannot see an
  untested module: it drops out of the report rather than counting as zero, so adding untested files
  RAISES the reported percentage. The gate would have gone greener as the tested share fell, which is
  exactly the failure mode Principle VIII's "withdrawing tests MUST be reported honestly" clause
  describes from the other direction.

  **`bun run lint` joins the checks this feature is verified by.** Type-checking and the three test
  tiers all passed while ten lint errors stood, which is the process gap worth recording: a green
  test run said nothing about them. (FR-238)

### Session 2026-09-10

- **Q: How should an admin set "a ticket may be awarded any number of times" on the Activity Base
  Points card, given the design draws only a number and a reset period?**
  → **A: A SWITCH, on BOTH surfaces — the event card AND the booth override editor.** The design
  draws no unlimited control at all; adding one is a deliberate departure, and it is required
  because FR-071 makes `UNLIMITED` a named state rather than a missing value. Matching the drawing
  literally would leave the state unreachable from the console and give an organiser no way to clear
  a limit once set.

  **The booth editor changes too, and that is the more valuable half.** It expresses UNLIMITED today
  as an **EMPTY limit box** with a placeholder reading "Unlimited". That is precisely the encoding
  FR-071 forbids: *"'unlimited' and 'follow the event' are different answers and must not share an
  encoding"* — and an empty box also shares its encoding with **"I have not typed anything yet"**.
  An admin who clears the box to retype a number is, for that moment, looking at a form that says
  unlimited. A switch says which state is chosen at every moment, including mid-edit.

  **One concept, one control, on both screens.** The event card and the booth editor sit one click
  apart and configure the same setting at two scopes; entering it two different ways — a switch here,
  an empty box there — is how two screens drift into disagreeing about what blank means.

  **The wording must not collide with the OTHER "unlimited" on the same row.** The reset dropdown
  reads **"Unlimited (no reset)"**, which is about the PERIOD never refilling. The switch is about
  the COUNT having no ceiling. They are independent — "5 per day" and "unlimited, never resets" are
  both configurations — so the switch names what it lifts rather than repeating the word: **"No limit
  on how many times"**. Two controls a foot apart both saying "Unlimited" about different things is
  the single most misreadable thing this card could ship with.

  **The number field is hidden while the switch is on**, as it is today: a number that is not in
  force must not be sitting on screen looking as though it is. (FR-070, FR-071, FR-123, FR-187,
  FR-217)

- **Q: Should the Social Media card carry the design's "maximum potential yield … points/day"
  footer, and is that figure points-per-upload × daily limit?**
  → **A: NO — the banner is REMOVED, and node `2347-1498` supersedes it.** The revised drawing has
  no footer at all: the card is a header plus **two side-by-side sub-cards**, "Points per Upload"
  (`150 PTS`) and "Daily Upload Limit" (`200 TIMES`), and nothing else.

  **The formula question is moot rather than answered**, which is the useful part of the record. The
  `150` that appeared in the old footer turns out to be the points-per-upload VALUE in the revised
  card, not a computed total — so the reading that it was a stale product of the two fields was
  wrong, and had it shipped it would have shown a derived number the design never intended.

  **No derived figure appears on this screen.** Every number on Point Management is a stored setting
  an admin typed. That is worth stating as a property rather than an omission: a computed preview is
  a second thing that can disagree with the configuration, and this card has no reader for one.
  (FR-216, FR-217)

- **Q: What else must change for Point Management to match the design?**
  → **A: SEVEN items, all drawn and none ambiguous — recorded here so the diff has a source.**
  Design nodes `2144-1396`, `2157-3818` and `2347-1498`.

  1. **The save bar becomes a FLOATING CARD, not a full-bleed bottom bar.** Node `2157-3818` draws
     it 672px wide inside an 835px column — a rounded panel, roughly centred, floating ABOVE the
     content rather than pinned edge-to-edge. It carries a circular icon, **"Save Changes"** over
     "Save your changes to keep your data up to date.", then **Discard** (ghost) and **Apply
     Changes** (primary). It still appears only while the form is dirty (FR-217): its absence is
     what says the screen matches what is in force.
  2. **The reset dropdown's options are relabelled** to the design's words (node `2082-4517`):
     `LIFETIME` → **"Unlimited (no reset)"**, `DAY` → **"Daily"**, `WEEK` → **"Weekly"**, `MONTH` →
     **"Monthly"**. The stored values are unchanged — this is wording, not a schema change.
  3. **It is rendered as the design system's Select**, a dark popover, rather than a native
     `<select>` whose list the browser draws in its own chrome.
  4. **Number inputs carry a UNIT CHIP** in a divided cell on their right: **PTS** for points,
     **Visit** for the visit limit, **TIMES** for the upload limit, **Rp** as a PREFIX on money.
     The unit stops being hint text under the box and becomes part of the control.
  5. **Rows are two-column**: heading and description on the left, the control on the right.
     Activity Base Points and the tenant rule both read this way; the stacked label-over-input the
     screen has today is not what any of the three nodes draw.
  6. **The Social card holds two side-by-side sub-cards** (item above), each a bordered panel with
     its own heading, description and unit-chipped input.
  7. **`MULTIPLY`'s editor is one inline row**: `Rp [amount] → + [points] PTS`, with the arrow
     between them — not two stacked fields labelled "Every" and "Earns".

  **One thing is deliberately NOT copied: the toggle reads "Multiply", not the design's
  "Multiplay".** That is a typo in the drawing, and it names a mode that the API, the column CHECK
  and the stored documents all spell `MULTIPLY`. Reproducing it would put a fourth spelling of the
  same word in front of an admin.

  **And one thing is deliberately ADDED: the unlimited switch** (see the entry above). The design
  draws no control for it; FR-071 requires one. (FR-070, FR-071, FR-212, FR-213, FR-216, FR-217)

- **Q: When the save card disappears — after Apply or Discard — should it animate out, or vanish
  immediately?**
  → **A: ANIMATE BOTH WAYS.** It flies up from below and fades IN when the form becomes dirty, and
  reverses OUT over roughly 150ms when it stops being dirty.

  **This is the option that costs something, and the cost is a second piece of state.** The card is
  conditionally rendered on `dirty`, so an exit animation means keeping it MOUNTED after `dirty`
  goes false — a `leaving` flag alongside it. Everything else on this screen has been careful to
  keep `dirty` the single answer to "does the screen match what is in force", so the two must not be
  able to disagree:
  - `leaving` is derived from `dirty` falling, never set independently.
  - Becoming dirty again mid-exit CANCELS the exit rather than queueing a second one — an admin who
    edits, saves, and edits again within 150ms must end with one card on screen, not two or none.
  - The card is **inert while leaving**: its buttons stop responding the moment `dirty` clears, so a
    click landing during the fade cannot fire a save of a form that is already clean.

  **Every other animated component here gets exit for free** from Base UI's `data-open` /
  `data-closed`. This card is plain conditional markup with no such state machine, so the exit is
  hand-rolled — which is exactly why the three rules above are written down rather than left to the
  implementation.

  **`tw-animate-css` is already a dependency** and supplies the classes (`animate-in` / `animate-out`,
  `fade-in-0` / `fade-out-0`, `slide-in-from-bottom-*`). No new package. (FR-217)

- **Q: Should the floating save card be centred on the whole viewport, or on the content area beside
  the sidebar?**
  → **A: ON THE CONTENT AREA — the sidebar inset — and it is a defect in what shipped.** The card
  positions itself `fixed inset-x-0 … justify-center`, which centres it on the VIEWPORT. The sidebar
  occupies 16rem of that viewport, so the card sits visibly left of the content it belongs to.

  **The mechanism is `sticky`, not a left offset**, and the reason is the collapsing rail. The
  sidebar is 16rem expanded and 3rem collapsed; a `fixed` element offset by `--sidebar-width` would
  be correct in one state and wrong in the other, and the collapsed state is expressed as a data
  attribute rather than by changing that variable — so the offset cannot follow it without being
  recomputed.

  A `sticky` positioner rendered INSIDE the content column needs no width arithmetic at all: the
  column is already a flex sibling of the sidebar and already carries `relative`, so it IS the
  inset, and the card inherits its horizontal extent whatever the sidebar is doing.

  **One behaviour changes, and it is acceptable.** A `fixed` card floats at the viewport bottom even
  on a page short enough not to scroll; a sticky one settles at the end of the form instead. Point
  Management is three tall cards and scrolls in every realistic viewport, so the floating behaviour
  is what an admin actually sees — and on the rare short page, a save control resting at the end of
  the form it saves is not a worse place for it. (FR-217)

- **Q: Should the `MULTIPLY` editor carry a sentence explaining that it rounds down?**
  → **A: NO — REMOVED, and the requirement goes with it.** It read *"Rounds down to the completed
  step: with 10.000 → 10, a sale of 19.999 earns 10 and 20.000 earns 20."* The design does not carry
  it, and on this screen the design is the authority.

  **This reverses a decision made hours earlier in the same session, and the reversal is the
  record.** The sentence was added on the reasoning that rounding down is the most surprising thing
  about the mode — true, but not a reason to put words on a screen the drawing does not have. It was
  then REMOVED by hand, RESTORED on the grounds that FR-217 required it, and is now removed again
  with the requirement corrected. The lesson is the one the middle step got wrong: when code and a
  drawing disagree about presentation, the requirement is the thing to check, not the thing to
  enforce.

  **The RULE is untouched.** `PointsFor`'s Go table test pins 15.000 / 19.999 / 20.000, and the
  acceptance suite drives the same trio through a real sale. What is gone is an on-screen
  explanation, not a behaviour — and nothing about pricing changed. (FR-212, FR-217, T415)

- **Q: In the new Activity design, does the switch mean "this limit is enabled" or "no limit"?**
  → **A: "THIS LIMIT IS ENABLED" — ON applies a limit, OFF is unlimited.** This INVERTS the switch
  that shipped, which read "No limit on how many times" and hid the number while ON.

  **Both states are drawn, which is what settles it** (nodes `2350-2095` on, `2187-7107` off):
  - **ON** — the switch sits at the far right of the heading row, and `[5 │ Visit]` with the reset
    dropdown appear on a SECOND line below the description.
  - **OFF** — the row collapses to heading, description and switch. No number, no dropdown.

  So the controls follow the switch rather than opposing it, and the state the design illustrates is
  internally consistent — a number visible beside a switch that means "no limit" would have been a
  contradiction.

  **What this changes in the data, stated because it is easy to get backwards.** `default_award_limit`
  is `null` for unlimited and a number otherwise (FR-071). Under the new reading the switch is ON
  when the value is a NUMBER and OFF when it is `null` — the exact opposite of the mapping that
  shipped. A switch wired the old way round would silently configure every non-overriding booth at
  the event with the wrong allowance.

  **The wording changes with the meaning.** FR-071 previously required the switch NOT to say
  "Unlimited", to keep it apart from the dropdown's "Unlimited (no reset)". That collision is gone:
  the switch now names the limit it turns on, not the ceiling it lifts, so the two controls no
  longer say the same word about different things.

  **The layout changes too**: the switch moves to the heading row's right edge, and the two controls
  drop to their own line. They were sharing one cramped flex row with the switch. (FR-071, FR-123,
  FR-217)

- **Q: How should the save card be pinned to the bottom of the content area, given the sidebar
  collapses from 16rem to a 3rem rail?**
  → **A: THE SHELL PUBLISHES THE INSET.** `SidebarShell` writes a `--content-inset-left` custom
  property from its own sidebar state — 16rem expanded, 3rem collapsed, 0 on mobile — and the card is
  `fixed` with its left edge at that value, centred in what remains.

  **`sticky` was tried first and is withdrawn.** It only pins while the form extends below the fold,
  so on a page whose content ends above the viewport the card settled mid-page with dead space
  beneath it. That is not a tuning problem; it is what sticky means.

  **The offset cannot be read from CSS where the card lives**, which is why the shell has to state
  it. `--sidebar-width` and `--sidebar-width-icon` sit on the wrapper, but `data-collapsible` is on
  the SIDEBAR element — not an ancestor of the card — so no `group-data-*` selector at the card can
  tell which of the two applies.

  **Rejected, with reasons, so they are not retried:** making the content column a scroll container
  (`h-svh` + `overflow-y-auto`) is the cleanest dashboard shape and would fix this structurally, but
  changes scroll behaviour for all five staff workspaces and the acceptance suite scrolls pages.
  Giving the column a containing block (`transform`, `contain`) is one property, but silently
  re-parents EVERY fixed descendant in that column. Measuring with a `ResizeObserver` works but
  re-measures on every frame of the sidebar's animation.

  **Layout knowledge belongs to the layout component.** The shell already knows its own state; this
  makes it say so once, where five workspaces can read it. (FR-217)

- **Q: What does the booth override dialog look like now?**
  → **A: TWO SWITCHES, THREE STATES — and they map exactly onto FR-071's `INHERIT` / `UNLIMITED` /
  `FIXED`.** Design nodes `2350-2629` (both off), `2350-2656` (points on, limit off) and `2350-2693`
  (both on) draw all three.

  | Use Special Points | Visitor Limit & Reset Period | Stored | What the dialog shows |
  |---|---|---|---|
  | OFF | — | `INHERIT` | Name and the switch. Nothing else |
  | ON | OFF | `UNLIMITED` | Adds **Points per Visitor** `[50 · pts]` and the limit switch |
  | ON | ON | `FIXED` | Adds `[5 · visits]`, the reset dropdown, and a helper line |

  **The limit switch reads the same way round as the Activity card's** (settled earlier today): ON
  means a limit APPLIES. This is the second surface to invert, and both inverted together on
  purpose — one concept must not read one way on the event card and the other way in the dialog.

  **Controls are HIDDEN when their switch is off, not disabled.** A greyed number is a value an
  admin reads as "in force but locked"; an absent one cannot be misread.

  **Naming follows the drawing for the two point fields** — **"Points per Visitor"** and **"Visitor
  Limit & Reset Period"** — with lowercase suffixes INSIDE the field (`pts`, `visits`), which
  differs from Point Management's divided `PTS` / `Visit` chips. Both drawings are followed as drawn
  rather than unified by guess; if that difference is unintended it is a design question.

  **BUT THE NAME FIELD STAYS "Booth name", NOT the drawing's "Tenant Booth".** *(Corrected: this
  entry first said to follow the drawing there, which was wrong.)* **FR-188 already rejected that
  exact label**, by name, as one of three pieces of tenant-screen text left in a booth screen — and
  it is the event Admin's workspace, where a booth is not a tenant. A drawing reproducing copy a
  requirement deliberately refused is the drawing repeating the mistake, not the requirement being
  out of date. `says booth everywhere — none of the design's tenant copy` is the test that holds it.

  **A helper line sits under the limit row**, and it is a RECONSTRUCTION: the drawing truncates it at
  *"If limit is reached, visitors get 0 points until t…"* in both the render and the node metadata.
  It is implemented as **"If limit is reached, visitors get 0 points until the next reset."** —
  flagged here rather than presented as read, because the last four words are inferred.

  **A number the admin typed MUST survive a switch being turned off and on again**, for the reason
  FR-211 gives about the tenant rule's modes: a switch is a choice about which state applies, never
  an instruction to forget the other one. (FR-071, FR-123, FR-187, FR-217)

- **Q: Should the Conditions / Multiply mode toggle be tabs rather than two buttons?**
  → **A: YES — the design system's `Tabs`.** It is a mutually exclusive choice between two editors,
  which is what tabs are for, and this repo already uses the same primitive for the same job in
  `booth-detail-tabs.tsx` and `tenant-detail-tabs.tsx`.

  **It is an accessibility gain, not only a styling one.** Two `<button aria-pressed>` elements in a
  `role="group"` offer no keyboard relationship to each other: a reader tabs into one, tabs out, and
  nothing says the pair is a choice. `role="tablist"` brings arrow-key navigation between the
  options and announces the selected one, which is what the control has always meant.

  **CONTROLLED, never tab-local state.** The mode is part of the saved configuration, not a view
  preference — it travels in `tenant_rule.mode` and takes effect only on Apply (FR-211, FR-217). So
  the tabs take `value` and `onValueChange` wired to the form, and MUST NOT hold their own selection:
  an uncontrolled tab would let the visible editor and the document being saved disagree.

  **The `Tabs` root has to wrap the WHOLE card.** The design puts the tab list in the card's header
  and the editor in its body, and those reach `SettingsSection` as two different props — so the root
  must be an ancestor of both for the context to reach them. That is a structural consequence worth
  stating: it is not a control that can be dropped into the header alone.

  **FR-211's preservation is UNAFFECTED, which is the thing worth checking and dismissing.** "A mode
  switch preserves what the other mode holds" survives because both branches live in one document in
  form state, never in the DOM — so it does not matter whether a tab panel unmounts its contents.
  Nothing about this change can lose a value.

  **Nine assertions select these by button role** in `point-settings-form.test.tsx` and become `tab`.
  No acceptance spec touches them. (FR-211, FR-217)

- **Q: How should the `default` tab variant be restyled to match the design, and should it use the
  palette or the drawing's literal hex?**
  → **A: EDIT `tabsListVariants`' `default` AND THE TRIGGER'S DEFAULT-VARIANT RULES IN
  `components/ui/tabs.tsx`, MAPPED TO PALETTE TOKENS.** The `line` variant is untouched.

  **The mapping** (design node `2157-3128`), nearest token in each case:

  | Drawn | Token | Value |
  |---|---|---|
  | track `#0a0c10` | `--background` | `#0b0d14` |
  | track border `#2a2f3d` | `--border` | white @ 8% |
  | active pill `#2a2f3d` | `--input` | `#262a36` |
  | inactive label `#6b7280` | `--muted-foreground` | `#9ca3af` |

  Each is within about three points per channel and imperceptible side by side. **Literal hex was
  rejected because staff can switch to LIGHT** — `ThemeToggle` sits in every staff header — and
  hardcoded near-black would render an almost invisible control there. Tokens also mean the next
  palette change reaches these tabs instead of silently skipping them.

  Geometry is taken as drawn: track `rounded-lg` with `p-1`, triggers `rounded-md` at `px-4 py-1.5`,
  label 14px medium, and the active pill's `0 1px 1px rgb(0 0 0 / 0.05)` shadow.

  ─────────────────────────────────────────────────────────────────────────────

  **THE TRAP, AND IT WOULD HAVE BROKEN THE VARIANT THIS CHANGE IS TOLD NOT TO TOUCH.**

  `TabsTrigger` carries `data-active:text-primary dark:data-active:text-primary` — a rule shared by
  BOTH variants, and it is FR-148/FR-166's requirement: the `line` variant's active label is the
  BRAND colour, matching the `bg-primary` indicator beneath it.

  The design's `default` variant wants the active label **white on a raised pill**, which is a
  different rule for the same state. Changing the trigger's active colour outright would repaint the
  `line` variant's label and silently drop a requirement two other screens depend on.

  So the default variant's rules MUST be scoped to it. `TabsList` already carries
  `group/tabs-list` and `data-variant={variant}`, so the trigger can target
  `group-data-[variant=default]/tabs-list:…` and leave `line` reading exactly as it does now.

  ─────────────────────────────────────────────────────────────────────────────

  **Blast radius is one screen.** Only `point-settings-form.tsx` uses the `default` variant;
  `booth-detail-tabs.tsx` and `tenant-detail-tabs.tsx` both pass `variant="line"`. So this changes
  the pricing-mode tabs and nothing else that exists today.

  **`components/ui/` is shadcn output, and this repo has been bitten by editing it** — the note in
  `sidebar-shell.tsx` records a fix rejected there because the next `shadcn add` would revert it.
  Accepted here for a reason that does not apply to that case: a VARIANT is where design-system
  styling belongs, and there is nowhere else to put it that every consumer would inherit.

  **No unit test can verify this.** It is colour and geometry; the suite asserts roles and
  behaviour. The existing tab tests keep passing whether this lands correctly or not, so the check is
  the screen and the `line` variant's two consumers. (FR-148, FR-166, FR-217)

- **Q: Should the transaction-value box in a `CONDITIONS` rule show grouped thousands the way the
  design draws them (`Rp20.000`), and if so where does the grouped form stop?**
  → **A: GROUPED AT THE BROWSER, PLAIN DIGITS ON THE WIRE.** The admin types and reads `20.000`, the
  client validator accepts that form, and the client parses it to `20000` before sending. The
  request body, the stored `tenant_rule` document and the database keep the plain digits they keep
  today.

  **Grouping is what the admin ENTERS, not only what they read.** A field that reformats on blur but
  refuses a dotted keystroke is a field that fights the person typing into it. So the dot is a
  legal separator all the way through the client — display, entry and local validation — and is
  removed at exactly one boundary, the submission.

  **Why it stops there, stated because storing the grouped string was the first answer given and is
  the one hazard here.** `TenantRuleCondition.Amount` is a `decimal.Decimal` with a plain
  `json:"amount"` tag (`internal/points/config.go`), so `json.Unmarshal` routes the stored string
  through `decimal.NewFromString`, **where a dot is a decimal point**. A document holding `"20.000"`
  therefore prices as **twenty rupiah**, not twenty thousand — every conditions rule would match
  almost every sale and award 1000× low, with nothing raising an error. Migration `000039`'s column
  comment already fixes the format for this reason: *"STORED AS STRINGS… one representation
  everywhere, so no reader has to know which form a given document used."*

  **This is the `≥`/`≤` decision applied to numbers.** FR-213 already keeps the operator GLYPH out
  of the stored value because a confusable character inside a stored operator is invisible in a diff.
  A locale's thousands separator inside a stored amount is the same class of defect and is kept out
  the same way.

  **`MULTIPLY` is unchanged and now differs deliberately.** Its inline row stays raw digits, because
  its own design (`2157-3818`) draws them raw. The two modes on one card formatting money
  differently is accepted rather than unnoticed: each follows its own drawing, and the stored
  document is identical either way. (FR-213, FR-220)

- **Q: Should the reward-points box in a `CONDITIONS` rule follow the event's brand colour, or stay
  a fixed accent on every event?**
  → **A: THE BRAND — it is `primary`, and it moves when an organiser picks a colour.** The tinted
  fill, the border and the figure itself all read from `--primary`, and the trailing `PTS` chip from
  the same token at reduced opacity.

  **The drawing is rendered in the DEFAULT brand, not in a bespoke pink.** `#cb1c4f` in node
  `2157-3121` is the literal value of `--brand` at `:root`, and inside `.staff-theme` `--primary`
  resolves to it until an event replaces it (FR-148). So "match the design" is satisfied exactly by
  using the token — on an unbranded event the screen is pixel-identical to the drawing, and on a
  branded one it follows, which is what every other accented admin control already does.

  **This repo keeps two accents OFF the brand, and the exclusion is reasoned rather than habitual.**
  `--highlight` marks second and third place, a scanned ticket, an attached proof; `--success`
  confirms a completed sale or award — *"an event whose primary is green would otherwise make
  'confirm this?' and 'done' look identical, on the two screens where confusing them costs the
  most."* Neither hazard applies to a reward figure: no meaning is lost if the emphasis is the
  organiser's colour, so a third fixed accent would be an exception without a reason.

  **What A commits to, stated because it is visible.** The same colour already fills **Apply
  Changes** on this screen, so a branded event shows the accent twice in one card. Accepted as
  consistency.

  **It is NOT `destructive`, and the distinction matters.** A permanently red-tinted field reads as
  an error, and the row carries a real error state of its own — refusals render as text beneath the
  row (FR-214). The two must not be confusable, which is a second reason the tint is the brand token
  rather than a hard-coded red-pink. (FR-148, FR-213, FR-214, FR-220)

- **Q: Should `UnitInput` gain a variant for the rule row's inline affixes, or should the row build
  its own affixed field?**
  → **A: A VARIANT ON `UnitInput`.** It grows an affix treatment (`divided`, today's, stays the
  default; `inline` is new), a compact size, and a tone that paints the field with `primary` for the
  reward column. The three existing call sites are untouched and keep rendering exactly as they do.

  **The two treatments both come from approved drawings, which is why one control has to carry
  both.** Activity, Social and `MULTIPLY` draw a figure as one bordered box split by a divider —
  `[ 200 │ PTS ]`, `[ 5 │ Visit ]`, `[ Rp │ 50000 ]` — at 44px. Node `2157-3121` draws the rule row's
  fields the other way: the affix sits INSIDE the field with no divider and no fill, at 38px. Neither
  drawing is wrong and neither is newer; they are different densities for a table row versus a
  settings row.

  **Extending it is not borrowing.** `UnitInput` lives in `components/admin/settings/`, not in
  `components/ui/` — it is already the Point Management figure-entry control rather than a design
  system primitive, and every one of its callers is a card on this one screen. A fourth caller on the
  same screen is what a variant is for.

  **The rule it keeps in one place is the one worth protecting.** `label` is REQUIRED and becomes the
  `aria-label`, because a chip is never a field's only name — three `PTS` chips can sit on one screen
  and would announce identically. Re-implementing the field locally puts that rule in two places on
  one screen, and the second copy is the one that drifts.

  **What was rejected:** moving `UnitInput` to the inline look for everyone. It would change three
  cards already signed off to fix a fourth. (FR-212, FR-213, FR-217, FR-220)

- **Q: The design outlines one rule row in the accent colour — does that mark the row being EDITED,
  or a row whose values still need attention?**
  → **A: EDITED — it is `focus-within`, and nothing about validation changes.** The row card and its
  operator trigger both take a `primary` border while any control inside them holds focus. It is
  presentation only.

  **What settles it in the drawing:** that row is the one with its dropdown OPEN, and its trigger
  carries the same accent border as the card around it. A state that travelled with focus is the
  only reading that explains both borders appearing together on exactly one of three rows.

  **The competing reading is rejected on behaviour, not on the drawing.** The same row shows `Rp0`
  and `0` in placeholder grey — which is precisely what **Add Rule** seeds — so it could have meant
  "this rule is unfinished". But `0` is a legal amount today (`wholeNumberProblem` admits `min: 0`),
  and flagging the seed would mean Add Rule produces a row the form immediately refuses. A control
  whose only action creates an error is a worse first interaction than an editable default.

  **The row's REAL error state is unchanged and stays textual** (FR-214): a refusal renders beneath
  the row it belongs to, prefixed `Rule N:`. It is deliberately NOT promoted to a second coloured
  outline — two accent states on one row is the confusion the `--success` note warns about, where a
  reader has to tell "being edited" from "wrong" by hue alone. (FR-213, FR-214, FR-220)

- **Q: What should a rule row do when the screen is too narrow to hold all five columns?**
  → **A: SCROLL HORIZONTALLY — one layout at every width.** The header row and the rule rows share a
  minimum width and sit together inside a single `overflow-x-auto` container, so they scroll as one
  and can never fall out of alignment.

  **The fixed widths are what force the question.** The design pins the operator column at 200px and
  the reward column at 140px, with a 32px arrow cell and a 40px delete cell between and after them —
  ~476px of the row is spoken for before the transaction-value field is given anything. Today's
  `minmax(…, 1fr)` grid compresses instead, so adopting the drawing's widths makes narrow behaviour
  strictly WORSE than what ships, and the admin sidebar has a mobile overlay mode, so these screens
  do get opened narrow.

  **Alignment is the property being protected.** A header labelling five columns is only useful while
  it sits above them; wrapping breaks that silently, and the reader is left with column headings
  pointing at the wrong controls — worse than a scrollbar, because nothing signals it happened.

  **What was rejected, and why each is a real option.** A separate stacked layout below a breakpoint
  is the only treatment that is genuinely good on a phone, and it was declined as a second layout to
  build and keep in step for a screen an event admin configures once. Keeping the proportions as
  `minmax()` floors is the cheapest and is what the code does today, but it means the row never
  quite matches the drawing at any width — which is the thing this session set out to fix.
  (FR-213, FR-217, FR-220)

- **Q: When the point history becomes a read-only table, what happens to the Adjust control and the
  payment-proof action the screen carries today?**
  → **A: BOTH GO, and neither becomes a gap — every action already has a home on the tenant and
  booth screens.** The screen is a LISTING and nothing else: no dialog, no row action, no control that
  writes. That is what the design draws (node `1254-6114`), which carries no action affordance of any
  kind — no chevron, no button, no menu.

  **Reversal already lives where the thing being reversed lives.** Voiding a tenant sale is on the
  tenant's Overview list (FR-184, `tenant-sales-table.tsx`); removing a booth award is on the booth's
  Activity list (FR-186, `booth-activity-table.tsx`). Both append the compensating `ADMIN_ADJUSTMENT`
  entry FR-111 requires, so US6 scenario 7's correction path is intact — and it is reached from the
  row that is actually wrong, rather than from a mixed history of every movement on the event.

  **The proof already lives there too.** `receipt-dialog.tsx` opens a sale's proof from the tenant
  Overview through `/admin/ledger/:id/proofs` — the same route and the same short-lived credential
  mint (FR-094). US6 scenario 6 is satisfied on that surface, and this screen does not need a second
  door onto it.

  **What IS dropped, deliberately: the ARBITRARY adjustment.** `AdjustDialog` is the only console
  surface for FR-110's *debit any visitor, credit any other, with a typed reason*, and this page is
  its only caller. After this change that capability has an API and no screen. Unlike the
  tenant-cashier gap of 2026-09-04 it is NOT recorded as a gap awaiting a screen: a free-hand balance
  edit detached from the sale or award that went wrong is the one correction nothing can be checked
  against, and the two anchored reversals cover the mistakes that actually occur.

  FR-110 to FR-114 are unchanged as RULES. The endpoint still refuses a Game Master or Cashier, still
  refuses another event, still writes append-only, and the acceptance suite still exercises all of
  it. Only the console surface goes. (FR-108, FR-110, FR-094, FR-184, FR-186, FR-221)

- **Q: The `ACTIVITY` column draws Game, Shopping and Story. Where do those words come from, given
  the ledger stores only `TENANT_SALE`, `BOOTH_AWARD` and `ADMIN_ADJUSTMENT`?**
  → **A: `ACTIVITY` IS `source`, relabelled for a reader. No new column, no migration.**
  `TENANT_SALE` renders as **Shopping**, `BOOTH_AWARD` as **Game**, `ADMIN_ADJUSTMENT` as
  **Adjustment**. The ledger already carries exactly one *what kind of movement is this* field, and
  `ledger-table.tsx` already renders it through a label map; the design re-words that map rather than
  naming a second concept.

  **`source` is a CLOSED `CHECK` of three values and stays closed.** A fourth would need a migration,
  a `SCHEMA.md` change in the same commit, a backfill for every existing row, and a revision to the
  source-scope `CHECK` that ties `tenant_id`/`booth_id` to it. None of that is bought by a column
  heading.

  **STORY IS DEFERRED TO A LATER SPEC, and MUST NOT be rendered here.** The design draws it because
  it draws Story Management in the sidebar; FR-218 already refuses that entry until a screen exists
  behind it, and the same reasoning governs the value. A word in this column with no source that can
  produce it is a filter option that always returns nothing. When the story source lands it adds its
  `source` value, its label and its row to this table together.

  **`ADMIN_ADJUSTMENT` rows ARE listed**, though the design draws no adjustment row. Excluding them
  would hide the compensating entries FR-184 and FR-186 write, leaving a voided sale showing its
  credit and not its debit — a history that does not sum to the balance beside it, which is exactly
  what US6 scenario 2 requires it to do. (FR-108, FR-218, FR-221)

- **Q: `CREATED BY` draws "+ VAPE SHOPPING", which reads as an organisation rather than a person.
  Does that column name the tenant or booth, the staff member, or both?**
  → **A: The STAFF MEMBER, by FULL NAME — `users.display_name`.** There is no separate `full_name`
  column; `display_name` is the full name, and it is what FR-191's "full name" column reads too. The
  design's placeholder string is an organisation only because the mock rows were filled that way; the
  slot is a person's.

  **The TENANT/BOOTH is therefore NOT on this screen, and that is the deliberate half of the answer.**
  Six drawn columns cannot hold US6 scenario 1's seven facts, and the one that goes is *where* the
  points came from. It is not lost: a tenant's movements are the tenant Overview list (FR-184) and a
  booth's are the booth Activity list (FR-188), each reached from the organisation itself rather than
  by filtering a mixed history down to it. `ListEventLedger` still returns `tenant_name` and
  `booth_name` — nothing is removed from the query, and a later column costs a render.

  **US6 scenarios 1 and 3 are AMENDED in this change rather than left standing.** Scenario 1 required
  "the tenant or booth" in the listing and scenario 3 required filtering it by organisation; this
  screen does neither, and leaving both as written would make the acceptance suite assert a surface
  the spec no longer describes. The capability behind them is untouched — `ListEventLedger` still
  takes `tenant_id` and `booth_id` — it simply has no control here.
  (FR-108, FR-113, FR-191, FR-221, US6)

- **Q: The search box reads "Search By Name Or Transaction ID". Which columns does it actually
  match?**
  → **A: The visitor's USERNAME and EMAIL, and nothing else** — the same declared set as the booth
  Activity list (FR-188), and the two columns an admin can see and copy off the row in front of them.
  The placeholder MUST say so: **"Search by name or email"**. FR-174 requires the box to name what it
  matches, and a box promising a transaction id that appears in no column is the failure that rule
  exists to prevent.

  **`ListEventLedger` gains the username it does not currently select.** The handle lives on
  `attendees.username`, reached by email through the lateral subquery three queries in
  `points.sql` already use for exactly this — the leaderboard, the booth Activity list and the tenant
  sales list. The search becomes `email ILIKE … OR username ILIKE …`, the shape those three share.

  **The adjustment REASON stops being searched.** It is one of the two columns the box matches today,
  and it goes: the reason is prose an admin typed, it appears in no column here, and matching it made
  one box answer two questions.

  **But the reason MUST still be SHOWN, and the design has no column for it.** US6 scenario 8 requires
  it alongside the movement, and dropping it would settle a dispute about a correction without showing
  what the correction was for. It renders as a MUTED SECOND LINE inside the `ACTIVITY` cell, on
  adjustment rows only — the one row type that has one — which keeps the six drawn columns and adds no
  seventh. **This was decided rather than asked**, as the minimal change that leaves scenario 8
  standing; a reviewer who wants it elsewhere is overruling a recorded choice, not filling a gap.
  (FR-174, FR-188, FR-221, US6)

- **Q: The screen was asked for as "visitor activity", but FR-218 lists it as Visitor History and the
  design's heading reads "Visitor history". Which name does the spec settle on?**
  → **A: VISITOR HISTORY — the canonical term, unchanged.** FR-218 is not amended, the design's
  heading stands, and "visitor activity" is recorded here as descriptive shorthand for the ledger
  rather than as a rename.

  **"Activity" is already spoken for three times in this console**, which is what settles it: the
  booth detail's **Activity** tab (FR-188), the **Activity Base Points** card (FR-217), and now the
  **`ACTIVITY`** column on this very table. A screen called Visitor Activity, containing an Activity
  column, in a console where Activity already means a booth's award list, gives one word three
  referents on adjacent screens.

  **"Visitor History" and "the point history" both remain in use and mean the same screen.** The
  first is the sidebar label and the page heading; the second is how US6 and FR-108 refer to it in
  prose. Neither is deprecated. **"Point history" as a SIDEBAR LABEL is deprecated** — it was renamed
  on 2026-09-09 by FR-218 — and MUST NOT return. (FR-218, FR-221)

- **Q: Where does an event Admin land after signing in, and should the spec say so at all?**
  → **A: `/admin/leaderboard`, recorded as a REQUIREMENT — FR-222.** It was `/admin/tenants` and
  changed on 2026-09-10. The destination is a fixed one written down with its reasoning, NOT a rule
  derived from the sidebar's order.

  **The spec already treats a workspace landing this way and this one was the exception.** `/tenant`
  lands on home rather than `/tenant/scan` because a live camera must not open unasked; the till's
  success modal dismisses to the same place for the same reason; `/game-master` follows it. Each is a
  recorded product decision. `/admin`'s destination appeared **nowhere** in this spec — which is how
  it moved with nothing to change alongside it, and took 17 acceptance assertions down with it.

  **Deriving it from FR-218's first sidebar entry was considered and rejected.** It would guarantee
  the landing is always something the admin can see, and it couples two things that are allowed to
  differ: a sidebar order is presentation, a landing is a product decision. Under that rule, inserting
  any new entry at the top of the rail would silently move where every admin lands.

  **The Super Admin is untouched.** `/super-admin` is a different prefix with its own root, landing on
  `/super-admin/events`; nothing here reaches it. (FR-218, FR-222)

- **Q: How should the 17 acceptance assertions that hard-code the old landing be updated?**
  → **A: REPOINTED, all 17, mechanically.** Each becomes `/\/admin\/leaderboard/`. The duplication
  is kept deliberately and the smallest diff wins.

  **What was rejected, and it is worth recording because the cost is real.** Seventeen call sites each
  restate one global fact, which is why a one-line redirect change broke seventeen tests — and, since
  `signInAs` ends in `waitForURL`, each failed as a **30-second timeout** rather than as an assertion
  naming the wrong URL. Two alternatives were offered: relaxing the sixteen incidental ones to a
  prefix match with a single dedicated scenario pinning the landing, or giving `signInAs` a
  per-workspace default landing with an explicit override kept for the operator redirect-out case.
  Both were declined in favour of the mechanical repoint.

  **The consequence, stated rather than discovered later:** the next change of this landing will break
  the same seventeen assertions the same way. Under this answer the landing is pinned seventeen times
  over, so no separate scenario is needed to assert it — those seventeen ARE the coverage.

  **One call site is NOT repointed**: `staff-rbac.spec.ts:116` signs a booth operator in at `/admin`
  and expects `/game-master`. That asserts a redirect OUT of a workspace the role does not own
  (FR-037), not a landing, and it is unaffected. (FR-037, FR-222)

- **Q: Where does manual point adjustment live, now that the ledger page is read-only?**
  → **A: ON THE LEADERBOARD — FR-223. This REVERSES FR-221's "not a gap to close", taken earlier
  the same day.** FR-221 deleted `AdjustDialog` and recorded the capability as deliberately
  screenless. It is now given a screen, on the surface that shows the number being corrected.

  **The reversal is recorded rather than tidied away**, because the reasoning that justified the
  removal was specific and is now overridden: *"a free-hand balance edit detached from the sale or
  award that went wrong is the one correction nothing can be checked against."* That objection stands
  — what changed is where the edit sits. On the ledger it floated free of any figure; on the
  leaderboard it is attached to the number an admin is looking at and disputing.

  **The Visitor History page gains NOTHING back.** It stays read-only exactly as FR-221 describes:
  no dialog, no row action. This moves the control to a third place, it does not restore the second.

  **Two placements, because the design draws only one.** Table rows carry the `···` overflow menu
  (node `1568-30759`); the **top three podium cards get a pencil**, which the design omits. Without
  it the three visitors most likely to be disputed are the three an admin cannot correct.
  (FR-110, FR-221, FR-223)

- **Q: Does the admin type a new TOTAL, or an amount to add or deduct?**
  → **A: AN AMOUNT TO ADD OR DEDUCT — a signed delta, chosen by a +/− selector beside a value box.**
  An earlier draft of this session had the dialog set a new total (design node `1568-31132`, "New
  Total Points"). That is WITHDRAWN and must not be built.

  **The withdrawal removed four problems rather than one**, which is why it is recorded:

  - *Which total?* The leaderboard shows points earned INSIDE the window (FR-127); the balance is
    all-time. A target had to name one and would miss the other. A delta moves both by the same
    amount and names neither.
  - *Concurrency.* A target is read-modify-write: an award landing between the dialog opening and
    Save left the result off the target with nothing reporting it. A delta is commutative.
  - *No API change.* `POST /admin/points/adjust` already takes `{email, delta, reason}`. A target
    would have needed a new field or mode and a subtraction computed under the balance row lock.
  - *No new arithmetic in the ledger.* The stored entry IS what the admin typed, signed.

  **The selector DEFAULTS TO `+`** *(decided against the recommendation, and the exposure is recorded
  rather than hidden)*. A pre-selected direction shares its encoding with *"I have not looked at this
  control yet"* — the same shape FR-187 withdrew when it removed "an empty number means UNLIMITED".
  An admin who means to deduct 500 and does not notice the selector adds 500 instead: a 1,000-point
  error on a live ranking, carrying a reason and an author, indistinguishable from a deliberate
  entry. Accepted for the click it saves on the common case.

  **The value box holds a POSITIVE number only; the direction comes from the selector and nowhere
  else** *(decided at clarification)*. Allowing a minus sign in the box would give "deduct 5" two
  encodings, and a negative typed under a `−` selector has no defensible reading at all.

  **The REASON is REQUIRED** — the sketch draws the field, and this is the one movement in the ledger
  that nothing else can explain. **FR-111 is amended**: its "MAY carry a free-text reason" becomes a
  MUST for this path. (FR-110, FR-111, FR-127, FR-187, FR-223)

- **Q: What happens when the event's leaderboard window has already closed?**
  → **A: THE ENTRY IS WRITTEN AT TODAY'S TIME, and the ranking does not move.** A closed window's
  ranking is final; the adjustment changes the balance and nothing on the board.

  **Backdating the entry to the window's end was considered and rejected**, and the cost was checked
  in code rather than argued: `ranking.go:43` uses `LastAt` — when an email last scored inside the
  window — as FR-129's tie-break, earlier ranking higher. An entry stamped at the window's end gives
  that visitor the latest possible in-window instant and loses them every tie against an equal score.
  It would also make Visitor History's TIME column show the window's end rather than when the admin
  acted, on the one surface a dispute is settled from.

  **This is NOT a refusal.** The edit succeeds, the ledger records it, the balance moves. Only the
  ranking is unaffected, because it is measuring a period that is over. (FR-126, FR-129, FR-221,
  FR-223)

- **Q: The adjustment dialog's design was updated (node `1568-31132`). What does its new "Current
  points" line show — the leaderboard figure or the all-time balance?**
  → **A: THE LEADERBOARD FIGURE — the same number on the row or podium card the dialog was opened
  from.** A SNAPSHOT taken when the dialog opens, not a live value.

  **The two differ by a time filter and nothing else.** Both are sums of that email's ledger entries
  ON THAT EVENT; the ranking additionally bounds them by `leaderboard_from`/`leaderboard_to`
  (FR-127). Those columns are nullable with no default, so on a fresh event the two numbers are
  IDENTICAL — they diverge only once an admin narrows the window with "Set Event Time" (FR-126),
  which is a button on this very screen.

  **Showing the row's figure is what keeps the arithmetic checkable.** The admin reads 150, deducts
  50, and the row behind the dialog becomes 100. Showing the balance instead would put a second
  points number in a console that has never displayed one — no admin screen shows the balance — and
  it could disagree with the row it is sitting on top of.

  **A snapshot rather than a live figure**, deliberately: the board holds an open stream and moves
  during an event, and a number that changes under the admin mid-edit is worse than one that is a
  moment stale. It does not affect correctness — the amount typed is a DELTA, so a movement arriving
  between open and Save changes the result by that movement and not by an error.

  **The rest of the updated design is adopted as drawn** *(design-matching, decided at
  clarification)*: `Action` and `Amount` as two separately labelled fields rather than one `Value`
  label spanning both; the selector reading **"Plus (+)"** and **"Minus (−)"** rather than bare
  glyphs; placeholders "Enter amount" and "Explain why points are changing…"; the reason labelled
  **"Reason for adjustment"** with a required marker; and the reason as a **multi-line box** rather
  than a single-line input — it is prose an admin writes, and a one-line field invites four words.
  (FR-126, FR-127, FR-223)

### Session 2026-09-09

- **Q: When the create wizard's post-creation confirmation screen is removed, where does its
  warning — that the password cannot be shown again and must be handed over — go?**
  → **A: Onto the ACCOUNT SETTINGS step, under the generated password field, in the destructive
  colour.** The wizard now ENDS at Confirm: a successful **Create User** closes the dialog and
  raises a toast, and there is no screen after it.

  **Design node 1439-3886 is the authority and was re-read on 2026-09-09.** It draws exactly that
  warning beneath the password field — *"Warning: Ensure you copy this password. It will not be
  shown again."* — where the code today carries the neutral caption "A secure password has been
  generated for this user." The warning is therefore not invented to fill the gap the removed
  screen leaves; it is what the drawing already asks for, and the removal is what makes its
  absence matter.

  **It moves to where the password is.** Read beside the value it describes, while reroll and copy
  are still on screen, it can still be acted on. Read after the account was written, it only
  reported a fact the reader could no longer change — an instruction arriving after the last
  moment it could be followed.

  **FR-045 is unaffected in substance.** The initial password is still disclosed exactly once, and
  that disclosure was ALREADY the Account Settings step. The retired screen repeated the USERNAME,
  which the creating admin typed (FR-194) and therefore already knew; it was never the disclosure.

  **The copy-gate STANDS unchanged.** Refusing to advance until the password is taken — and
  re-locking on reroll — is what makes the credential provably in hand, and it, not the retired
  screen, is what FR-045 leans on. **This REPLACES the earlier statement that the post-creation
  screen "shrinks to confirming the username": it is gone, not smaller.** (FR-045, FR-190,
  FR-210)

- **Q: Should the success toast name the account that was just created?**
  → **A: YES — "User created", with the username as its description.** The toast reads
  *"User created"* over *"`<username>` can sign in now."*

  **The username is the one fact the retired screen still carried,** and losing it would leave the
  Confirm summary — already clicked past — as the admin's last sight of it. It is not a secret:
  FR-194 has the creating admin TYPE it, so the toast repeats something they chose rather than
  disclosing something they did not know.

  **The PASSWORD stays out of the toast,** and so does a second reminder about it. The secret is
  shown once, on Account Settings, under the warning that now lives there (FR-210); a toast that
  mentioned it again would be the "shown twice" problem in a smaller box, and a toast that
  re-warned about it would be advice arriving after the only step where it could be followed.

  **The toast is also the confirmation that the WRITE landed.** With the dialog gone the moment
  the call succeeds, nothing else on screen distinguishes a completed create from a dismissed one
  until the roster finishes refreshing. (FR-045, FR-194, FR-210)

- **Q: Does removing the confirmation screen land with browser coverage, or is the component test
  enough?**
  → **A: BOTH tiers, and the browser one is new rather than updated.** The acceptance suite opens
  this wizard today only to measure its layout at 320, 375 and 768px; nothing green walks the four
  steps or submits. So this is Principle VIII's "a new user-visible flow arrives with coverage"
  case, not a tweak to something already guarded.

  **The e2e scenario is the only place the behaviour is observable.** In the component test both
  `sonner` and `createUser` are mocked, so it can prove the wizard CALLS for a toast and cannot
  prove a toast rendered, a dialog closed, or an account exists. The scenario walks Basic Info →
  Role & Access → Account Settings → Confirm, copies the password, submits, and asserts the dialog
  is gone, the toast names the username, and the roster carries the new row.

  **The component tests still earn their place** on the parts a browser makes expensive to isolate:
  that the warning renders on Account Settings, that the copy-gate still blocks Next, and that a
  FAILED create leaves the dialog open with its reason. Their assertions on the retired screen are
  deleted rather than adapted — there is nothing left for them to describe.

  *Per AGENTS.md the scoped run is evidence about this feature alone; the whole-suite run, and the
  cache-off and throttling-off modes, stay the maintainer's.* (FR-210, Principle VIII)

- **Q: When a tenant sale matches more than one rule in Conditions mode — Rp35.000 against
  "> Rp20.000 → 20 pts" and "> Rp30.000 → 30 pts" — how many points does it award?**
  → **A: HIGHEST REWARD WINS.** Every rule is evaluated, and the award is the largest
  `rewardPoints` among those whose operator and threshold the sale amount satisfies. Row order is
  presentation only and carries no meaning.

  **The card is a TIER ladder, and one tier applies.** The design draws thresholds ascending with
  rewards ascending beside them, which is the mental model a reader already brings: a spend reaches
  a tier and is paid at that tier. Summing matches would compound — Rp35.000 paying 50 for two
  rules that each describe the same spend — and a first-match rule would make ROW ORDER load-bearing
  data an admin can break by dragging, with no visible consequence until a sale is mispriced.

  **It is deterministic under every edit.** Adding an overlapping rule, reordering rows, or mixing
  `<` and `>` operators still yields exactly one answer, which is what makes the outcome assertable
  in an acceptance scenario. (FR-211, FR-213)

- **Q: Does the tenant point rule apply to every tenant at the event, or may an individual tenant
  override it with its own rules?**
  → **A: EVENT-WIDE ONLY.** One mode and one rule set govern every tenant sale at the event. A
  Tenant carries no point configuration of its own, and none is added.

  **This is the deliberate asymmetry with a Booth, and it is not an oversight.** FR-070 gives a
  booth three overrides because each booth is a different ACTIVITY and how often it may be replayed
  is a property of that activity. A tenant is a merchant, and what a Rupiah is worth does not change
  because the buyer walked to a different stall — an event-wide exchange rate is the thing being
  configured. The design agrees: it draws one *Tenant Spending Tiers* card on the event screen with
  no tenant selector, and tenant management (FR-121, FR-122) has never carried a points setting.

  **The cost is stated.** An organiser who later wants one tenant paying double has no way to
  express it, and gaining one means adding booth-style INHERIT/OVERRIDE state to every tenant, its
  editor and its API — the weight of FR-070 and FR-071 again. That is the trade accepted here.
  (FR-065, FR-121, FR-215)

- **Q: Should this feature ship the Social Media Validation card as working configuration, or leave
  it dead on the screen until the visitor upload flow lands?**
  → **A: THIS FEATURE OWNS THE SETTINGS AND THE CARD.** The points a submission awards and the
  upload limit join the event's point configuration here — stored, seeded, validated and editable
  on this screen. Spec 028 keeps the visitor upload flow and the atomic enforcement of the cap, and
  READS these values rather than defining its own.

  **Ownership was already here, and the split was the accident.** FR-065 and FR-074 make this
  feature the owner of *the event's point configuration*, complete from the moment an event exists.
  Spec 028's FR-037 says only that "an Admin MUST be able to set" these values and names no surface,
  because this is the surface. The shipped `point-settings` form already carries spec 028's
  **visitor handle prefix** for exactly this reason — the boundary had already been crossed once,
  correctly, and this records it rather than crossing it a second time by accident.

  **What does NOT move.** Enforcement stays with spec 028: the cap is the only control on an
  unverified source (Principle XII), and it MUST be applied atomically by the database at submission
  time. Configuring a limit here and enforcing it there is the same division the booth limit already
  uses — FR-070 configures, FR-100 and FR-101 enforce.

  **A fourth point source is NOT introduced by this.** Constitution Principle XI has admitted four
  since amendment 6.10.0 — tenant sale, booth award, admin adjustment, and a visitor's own
  self-service submission. **FR-103's "only three" is therefore STALE and is corrected below**; it
  predates that amendment and never described this feature's own writes, which remain three.
  (FR-216, FR-103, spec 028 FR-037 to FR-041, Principle XI, Principle XII)

- **Q: The redesign draws no field for the minimum transaction amount (FR-068) or the visitor handle
  prefix (spec 028 FR-037). Where do they go?**
  → **A: THE DESIGN IS FOLLOWED LITERALLY — both leave this screen — and the minimum goes further
  than that: a tenant transaction HAS NO MINIMUM AT ALL.**

  **The minimum transaction amount is WITHDRAWN as a rule, not hidden as a field.** FR-068, FR-079
  and FR-080 are retired. Removing only the control would have left the API refusing sales at a
  threshold nobody could see or change, which is the worse of the two outcomes; the rule itself is
  what is gone.

  **The rule set already subsumes it, which is why it can go.** Under **Multiply**,
  `floor(amount ÷ step) × pointsPerStep` already pays zero below one step. Under **Conditions**, an
  organiser who wants a floor writes it as a rule — the thresholds ARE the minimum, expressed where
  a reader can see them. A separate scalar was a second way to say the same thing, and the two could
  disagree.

  **What is NOT withdrawn: an amount must still be a valid amount.** Zero and negative are refused
  as malformed input, by the API and not only by the form. That is a data-validity rule, not a
  business floor, and FR-087 continues to govern the honest case — a small sale the rules pay
  nothing for is still RECORDED, with a zero-delta ledger entry.

  **The visitor handle prefix is REMOVED from this screen with no replacement yet.** It belongs to
  event management and moves there when that surface is next touched; until then the event's seeded
  value stands and is not editable from the console. This is a KNOWN GAP, recorded rather than
  papered over — spec 028's FR-037 names a prefix an Admin can set, and between this change and the
  event-management change there is no console route to setting it. The seeding requirement (FR-074,
  spec 028 FR-039) is what keeps every event usable in the meantime.
  (FR-068, FR-079, FR-080, FR-087, FR-213, FR-219, spec 028 FR-037)

- **Q: Besides "Points" → "Point Management", do the sidebar's other design-divergent labels change
  too, and what happens to Branding and Your password?**
  → **A: THE SIDEBAR IS RE-SPECIFIED IN FULL, and FR-218 is now the list.** The 2026-09-04 entry
  that made the hand-made menu authoritative over the design is **SUPERSEDED**. It settled three
  labels as a set, for one reason — "keep my changes" — and that reason no longer holds; leaving two
  of the three contradicting the frame this session cites would guarantee the question is asked a
  third time.

  **MAIN MENU**: Leaderboard Management, Tenant Management, Booth Management, Story Management
  *(later — not shipped by this feature)*, **Event Management** *(new)*.
  **SYSTEM**: User Management, **Point Management**, **Visitor History**.
  **Your password moves out of the sidebar entirely, under the PROFILE** — the footer card that
  already carries the signed-in user.

  **Note what did NOT move to the design's wording.** The design draws "Leaderboard"; the menu keeps
  **Leaderboard Management**. That is a deliberate exception, stated so a later reader does not
  "fix" it: the list above is authoritative, and the design is followed only where the list follows
  it.

  **Branding is REMOVED as a top-level entry and becomes part of Event Management** (FR-219).
  Nothing is deleted — FR-059 to FR-064 stand unchanged and every brand control keeps working;
  what changes is the route in. Event Management is also where the visitor handle prefix lands when
  it returns (see the FR-068 clarification above).

  **The rule the 2026-09-04 entry got right still stands: deleting a nav entry takes away the only
  route to a working screen.** It is why Branding is re-parented rather than dropped, and why
  "Your password" gets a new home rather than none. Story Management remains the one entry with no
  screen behind it, and MUST NOT be rendered until there is one. (FR-119, FR-217, FR-218, FR-219)

- **Q: Should the `CONDITIONS` rule list be a JSONB column on the settings row, or rows in a
  `tenant_point_rules` child table?**
  → **A: ONE JSONB COLUMN, `tenant_rule`, HOLDING BOTH MODES.** The child table planned on
  2026-09-09 is **withdrawn before it was built**, and `step_amount` and `points_per_step` are
  withdrawn as columns with it. One document carries the whole tenant rule:

  ```jsonc
  {
    "mode": "MULTIPLY",                                    // or "CONDITIONS" (FR-211)
    "multiply":   { "amount": "10000.00", "point": "10.00" },
    "conditions": [ { "operator": ">", "amount": "20000.00", "point": "20.00" } ]
  }
  ```

  **STORED IS NOT APPLIED, and the document must not be read as though it were.** Exactly one mode
  prices a sale — `mode` selects it, and the other branch contributes nothing (FR-211). Both
  branches sitting in one visible blob is a *retention* mechanism, not a combination: there is no
  configuration in which a sale is priced by `multiply` and `conditions` together, and no reading
  of this document that produces one.

  **Both branches are ALWAYS present, which is how FR-211's preservation stops being a rule anyone
  can forget.** The planned design kept the inactive mode alive by requiring every `PUT` to send
  columns it was not using — a discipline enforced by nobody, whose failure showed up only when an
  admin switched back and found the step reset. Here the inactive branch is simply part of the
  document; there is no payload that can omit it and no code path that can drop it.

  **The child table earned nothing.** No query filters on a rule's interior — the whole set is
  loaded with the settings row and resolved in Go (research Decision 11) — and no rule is ever
  addressed individually. Its rows were never queried, never joined and never referenced.

  **The CHECK-constraint argument for the table was overweighted, and that is the correction.**
  FR-214 requires a refusal to name WHICH rule was wrong — `tenant_rules[1].operator` — and a
  constraint violation yields a constraint name, not a row index. The refusal an admin reads had
  to come from Go under either design, so the table's constraints were a second line of defence
  behind validation that was doing the work anyway. Two cheap ones survive as JSONB CHECKs and are
  worth keeping: `tenant_rule->>'mode'` in the closed set, and `jsonb_typeof(tenant_rule->'conditions')
  = 'array'`.

  **Operators are stored as ASCII SYMBOLS** — `>`, `<`, `>=`, `<=`, `=` — not as spelled-out names.
  The symbol is what the rule means and what the design draws. `≥` and `≤` are rendering only.

  **The asymmetry that prompted this is inherent, not a smell.** `MULTIPLY` is ONE tuple and fits
  in columns; `CONDITIONS` is N tuples and cannot. Folding both into one document removes the
  asymmetry from the schema rather than explaining it.

  **Costs, stated because they are real.** `sqlc` types JSONB as `[]byte` — the
  `pg_catalog.numeric → decimal.Decimal` override maps columns and cannot reach inside a document
  — so the repository unmarshals by hand instead of scanning a generated struct. Values are stored
  as JSON **strings**, matching this project's wire rule for money and points. (Precision itself is
  safe either way: `shopspring/decimal` unmarshals from the literal text rather than through a
  float.) And the migration must COPY existing `step_amount`/`points_per_step` into the document
  **before** dropping them, or every event's rule is silently reset to the default.
  (FR-211, FR-212, FR-213, FR-214, research Decision 12 — superseded)

- **Q: Should `event_point_settings` be renamed to `event_settings`, split into per-section tables,
  or keep its current name?**
  → **A: KEEP `event_point_settings`, and MOVE `username_prefix` ONTO `events` INSTEAD.** The
  rename is rejected, and so is the four-way split. *(This reverses an answer given earlier in this
  same session, which chose the rename. The reversal is the better call and the reasoning is
  recorded rather than the flip being quietly applied.)*

  **The premise was right; the remedy was backwards.** The prefix genuinely did not belong in a
  points table — but the fix is to move the one column that does not fit, not to rename the table
  around it. **An event carries event settings; the point settings table carries only point
  settings.** After the move every column in `event_point_settings` is points: the tenant rule, the
  booth award and its limit and period, and the social-media award and cap.

  **This KEEPS Principle XI's severability signal instead of spending it.** The constitution
  justifies this whole subsystem on being severable — *"delete the two domains and the tables, and
  the ticketing product this constitution was written for is exactly what it was before."*
  `event_point_settings` says in its name that it goes with the subsystem. `event_settings` would
  not have, and once a generic setting landed in it the table could no longer be dropped. Moving
  one column costs a migration; the rename would have cost the guarantee.

  **The move also fixes a reach-across that already exists.** `internal/order` generates a visitor
  handle at ticket issue and today subqueries `event_point_settings.username_prefix` to do it
  (`internal/order/queries/order.sql:522`, and `internal/testsupport` does the same) — the order
  domain reading a points table. Reading `events.username_prefix` is the natural relationship it
  already has. **The move is a simplification of existing code, not only a tidier home for a new
  one.**

  **`internal/points` LOSES the prefix entirely, which is the tell that it never belonged.** The
  points domain today stores it, validates it, and returns it on the settings payload — and never
  *uses* it; the only consumers are `internal/order` and test support. So `UsernamePrefix` leaves
  `Settings`, `SettingsWrite`, `ValidateSettings`, both handler DTOs and the wire payload. The
  `^[A-Za-z0-9_-]{1,20}$` CHECK moves to the `events` column with it, and its Go-side validation
  becomes `internal/event`'s.

  **The four-way split is rejected on its own terms.** Booth, tenant and social settings are read
  together (three cards on one screen) and written together (one Apply — FR-211, FR-217). Splitting
  a row with one lifecycle across four tables buys a four-way read and a four-table transaction and
  no isolation.

  **Nothing else moves.** `events.brand_primary_color` stays where it is; FR-219 re-parents the
  branding SCREEN to Event Management and leaves the column alone. FR-219's statement that the
  prefix belongs on Event Management is now true at the schema level too — the column lives beside
  the event, and its editor arrives when that surface is built. (FR-065, FR-074, FR-219, spec 028
  FR-037, Principle II, Principle XI)

### Session 2026-09-08

- **Q: Should the combobox popover match the width of the control that opened it?**
  → **A: YES, with a readable floor.** The popup carried a constant `w-72`, so a full-width field
  opened a list visibly narrower than itself.

  Base UI's positioner publishes the anchor's measurements as CSS variables, so the popup sizes
  itself from `--anchor-width` rather than from a number. **Measured in a real browser**: a 420px
  trigger gives a 420px popup; a 114px one gives 224px, which is the floor.

  **The floor is `min-w-56` and it is not decoration.** The roster's tenant and booth filters are
  about 115px wide, and an organisation list at that width could not show a name over its code.
  Matching a WIDE trigger is the request; shrinking to a narrow one never was.

  **Only the combobox changes, not `PopoverContent`.** The date-time picker and the icon picker
  are its other callers, and both have a natural width of their own that a narrow trigger would
  squash.

  *No tier below a browser has an opinion about this — happy-dom does no layout and reports every
  box as zero — so the unit test asserts that the RULE is applied, and the measurement above is
  what says it works.* (FR-209)

- **Q: Should the event, tenant and booth pickers all lazy-load and support `query`, `page` and
  `limit`?**
  → **A: YES — all three, and the comboboxes PAGE as the reader scrolls.**

  **Tenants and booths were already lazy** and server-searched; what they lacked was `page`. The
  EVENT picker was the odd one out: a plain `Select` fed by an endpoint that returned the whole
  catalogue and took no parameters at all.

  **`GET /events/options` gains OPTIONAL `query`, `page` and `limit`, and the option is the
  point.** It was unpaginated deliberately, and that reason still holds for its original callers —
  the admin order and attendee filters render it into a plain select, and a truncated one would be
  a filter that quietly lies. Those callers send no `limit` and still receive every event. A
  caller that sends one gets that slice. *This replaces an assertion that a `limit` was ignored
  outright; the property it protected is now held by a test that exercises the request those
  filters actually make.*

  **The page is TEN, and the list fetches the next on scroll.** A single bounded slice has the
  same failure as the bounded prefetch FR-198 rejected, only further out: at page-size + 1 it
  silently stops offering the one being looked for. Paging removes the ceiling; a small page keeps
  the first request cheap on a control most opens never scroll.

  **One control for the event, two callers.** The roster's filter and the wizard's placement
  picker now share `EventCombobox`. They were an `AsyncCombobox` filtering in the browser and a
  `Select` fetching everything eagerly — the same question answered two ways, drifting on when
  they fetch and what they show for a value they have not loaded.

  A full page means there may be another; a short one is the end. No total is fetched to decide
  that — a count per keystroke would cost more than the page it describes. (FR-198, FR-199,
  FR-202, FR-208)

- **Q: Why does the edit form open empty instead of filled with the account being edited?**
  → **A: A state bug, not a missing feature — the dialog is mounted permanently and its fields
  initialised once, against nothing.**

  `user === null` is what CLOSES the edit dialog, so it is rendered at all times. `useState`
  reads its initial value on the FIRST render only, and that render always happened with
  `user = null`; the row arriving later was ignored. The form therefore opened blank for every
  account, which reads as "this account has no username" rather than as a bug.

  The fix is a `key` on the caller — React's own answer to "reset state when a prop changes". Its
  cost is the exit animation, since changing a key removes the element rather than letting it
  animate out; correct-and-abrupt beats animated-and-blank.

  **The ROLE and its scope are seeded too, which was impossible before FR-205.** The row named
  the role and nothing else, and resolving a display name back to an id is what migration 000019
  forbids. Now that `role_id` is on the row, the chip opens already chosen.

  **A MOVE is therefore sent only when the placement CHANGED.** `roleID` used to mean "null =
  leave the assignment alone"; seeded, it is the account's current role, and sending it every
  time would revoke and re-grant an identical assignment on every save — rewriting `user_roles`
  for an edit that only corrected a phone number.

  *The dialog's own unit tests mount it WITH a user, so they passed throughout. The regression
  test lives at the ROSTER level, where the dialog is mounted with null and handed a row later,
  because that is the only place the defect reproduces.* (FR-193, FR-195, FR-205)

- **Q: Should the Super Admin's EVENT step merge into Role & Access?**
  → **A: YES — a dropdown on top of the roles, and the roles are DISABLED until it is answered.**
  Both surfaces are now FOUR steps: `Basic Info | Role & Access | Account Settings | Confirm`.

  Same question, one screen earlier, beside what it governs: the tenant and booth options belong
  to the chosen event (FR-199), so a reader who changes their mind can see, without navigating,
  what that change resets. It SUPERSEDES FR-200's five-step flow and its "event step sits second"
  ordering — the ordering constraint survives inside the step, since the event sits above the
  roles for the same reason it used to sit before them.

  **Disabled rather than hidden.** A reader has to see what they will be choosing from; a control
  that appears out of nowhere reads as a bug in the form.

  **The EDIT dialog drew its own event picker and no longer does** — one control for one
  question. Two is how they end up clearing different things when the event changes. An existing
  account already names an event, so nothing is disabled there: the gate only bites where there
  is genuinely no answer yet. (FR-005, FR-044, FR-199, FR-200, FR-201, FR-207)

- **Q: What should the wizard's step bar do on a phone, where its labels do not fit?**
  → **A: Drop the labels below `sm` and keep the rules.**

  Measured at 336px: the four labels held the dialog's grid track open at 314px inside a 269px
  content box — 45px of content spilling out of the rounded box — and what did render read
  "Role & A…" and "Account …", which name nothing. `truncate` did not rescue it; a label clipped
  to nonsense is worse than no label, because it looks like information.

  **Nothing is lost.** The header directly above already reads "Step 1 of 4 — Basic Info", so the
  step is still named, once, where there is room. What the bar contributes on a phone is the part
  that still fits: how many steps there are and how far along this one is. Labels return at `sm`.

  *A residual 2–11px of overflow remains and is deliberate: the footer bleeds 1rem past the
  content box (`-mx-4`) so its background reaches the rounded corners. No element is responsible
  for it and it is 0 on a desktop. The acceptance assertion is therefore written against the
  VIEWPORT — nothing may spill past the SCREEN — rather than against the dialog's own
  scrollWidth, which that bleed would fail forever.* (FR-206)

- **Q: Should the roster's Role and Assignment columns carry the summary card's colour and icon?**
  → **A: YES (design node 2210-4643), and the placeholder for a missing value becomes a plain
  hyphen.**

  **ROLE becomes a pill** — the role's glyph and canonical name on that role's colour at 10%,
  with a light border. Sampled from the render and identical to the cards: Admin `#10B981`,
  Tenant `#0EA5E9`, Booth Op. `#F59E0B`. That identity is the whole point: a reader who learns
  "amber means Game Master" from the card at the top of the page must find the same amber on the
  row, or the colour is decoration rather than meaning. Both read `role-visuals.tsx`.

  **ASSIGNMENT gains the same role's glyph, IN THE SAME COLOUR** beside the organisation's name. A
  Tenant's assignment is a shop and a Game Master's is a booth, so the role already says which
  kind of thing the name denotes. Only the ICON is tinted — the name stays in the row's own
  colour, as the design draws it, because two coloured things in one cell compete rather than
  inform.

  *The colour has to be applied EXPLICITLY there, and the first implementation shipped without
  it: the shared glyph carries no colour of its own so that it can inherit the role pill's, which
  is right inside the pill and wrong in a table cell — where it took the row's grey. Every
  assertion that only checked "there is an icon" still passed. The unit test now asserts the
  colour class.*

  **The label is the CANONICAL name, not the drawing's.** The pill reads "Booth Op." in Figma;
  FR-039 makes surface naming normative and FR-202 already recorded that this denotes GAME MASTER
  rather than being a fifth name for it. Unchanged here.

  **What it obliges:** the roster row must carry `role_id`, which it did not. Colouring by
  `role_name` was the obvious shortcut and is the wrong one — migration 000019 makes the seeded
  ids the contract precisely so that renaming a role is a display change, and a pill keyed on the
  name would silently lose its colour the day someone edits `roles.name`. `ListStaff` therefore
  selects `r.id`, and it travels through `StaffMember` and `StaffResponse` to the row.

  **A PLAIN HYPHEN replaces the em dash** for a value nobody recorded, on the roster and in the
  create wizard's summary alike. At this size the two are not interchangeable: an em dash reads as
  a rule drawn across the cell where a hyphen reads as a value that is simply absent. The
  `aria-label` still carries the meaning, because neither glyph announces itself usefully.
  (FR-039, FR-181, FR-191, FR-202, FR-205)

- **Q: Should the username field reject spaces and check availability on blur?**
  → **A: YES to both — masked as typed, checked on blur, and the check is ADVISORY.**

  **Whitespace is stripped as it is typed, not refused on submit.** A space in a username is
  invisible on the roster, survives a copy-paste, and produces a sign-in that fails for a reason
  nobody can see. Masking means the field cannot go wrong; refusing at submit would mean
  discovering it after five more fields are filled. ALL whitespace, not just the space bar — a
  tab pasted from a spreadsheet is the same defect wearing a character nobody can see.

  **The availability check runs on blur and gates NOTHING.** Usernames are globally unique
  (FR-009); `POST /admin/users` already refuses a taken one with a 409 and the UNIQUE index
  refuses two concurrent creations. This only moves the news forward, from the wizard's last step
  to the moment the admin leaves the field. Blocking on it would be theatre — a check one round
  trip old can be wrong by the time the account is created — and would break the screen whenever
  the check cannot answer (Principle X: the API refuses regardless of what the console drew).

  **A check that could not answer SAYS so.** Claiming a name is free when the server never said
  so is the one wrong answer available here.

  **It reports RESERVED names, not live rows.** A soft-deleted account keeps its username
  (FR-192) because the ledger still names it, so a name freed by deletion is not free — the
  existing `CountLiveUsername` already counts deleted rows for exactly that reason, and the check
  reuses it rather than asking a friendlier question than the index will answer.

  **What it obliges:** `GET /admin/users/username-available` and its `/super-admin` twin, with
  permission rows in migration 000036. Uniqueness is global, so ONE handler serves both surfaces —
  there is nothing for the Super Admin's version to do differently, and two would only create
  somewhere for them to disagree. (FR-009, FR-192, FR-194, FR-204)

- **Q: Should the create wizard refuse to advance until the generated password has been copied?**
  → **A: YES, and copying raises a toast.** The password is shown once and is not recoverable, so
  advancing without taking it creates an account nobody can sign into — recoverable only by a
  reset, which is a different password and a second conversation with the person waiting for it.

  **Rerolling RE-LOCKS the step.** Copying one password and then generating another would hand
  over a credential the account does not have: the same failure, arrived at from the other
  direction.

  **A REFUSED clipboard unlocks anyway, and says so loudly.** `navigator.clipboard` is absent in
  an insecure context and refusable by permission, and this is the only step of the only screen
  that creates a staff account — blocking on it would make the console unusable in a browser that
  says no, while the value is on screen and can be selected by hand. The gate is against walking
  PAST the password without noticing, not against a hostile operator; it is not a security
  control and treating it as one would trade a real dead end for an imagined threat.

  The copying itself is `hooks/useCopyToClipboard.ts`, which resolves to a BOOLEAN and never
  rejects: `navigator.clipboard?.writeText(v).then(…)` throws a TypeError on an absent clipboard,
  in exactly the contexts the optional chain was meant to protect against. The hook owns no
  wording — a toast belongs to the surface, whose words depend on what was copied. (FR-045,
  FR-190)

- **Q: Should the staff phone field reuse the guest buyer form's `PhoneInput`, mask included?**
  → **A: YES — one control, one rule: digits only, capped at 15.** The staff create and edit
  dialogs use the same field the guest journey does, so a staff phone and a buyer phone are
  entered and stored the same way. An admin typing `+60 12-345 6789` stores `60123456789`.

  **The component moves to `components/shared/`,** which is where a control two workspaces both
  need belongs. It also changes SHAPE in the move: it took a react-hook-form `Control` and now
  takes `value` and `onChange`, because the guest journey is react-hook-form and the admin console
  is plain state — a component demanding a `Control` would have forced RHF into the staff dialogs
  to reuse fifteen characters of masking. The visitor's field is now a `Controller` wrapped around
  the shared one.

  **The mask cannot be left to validation.** `type="tel"` and `inputMode="numeric"` are keyboard
  HINTS, not filters: a physical keyboard types letters straight through both, so an unmasked
  field accepts anything until a schema complains on blur.

  **The cost, accepted rather than paid down:** existing staff rows keep whatever punctuation they
  were saved with until someone edits them, so the roster shows both forms indefinitely. A
  backfill migration was offered and NOT taken — it would be irreversible for the punctuation,
  and a phone number is contact detail (FR-181) rather than anything the system matches on, so
  mixed formatting costs display consistency and nothing else. The field must therefore SHOW a
  punctuated stored value rather than blanking it, or an admin opening the dialog to change
  something else would silently lose the number. (FR-181, spec 011 FR-006)

- **Q: Should the create wizard match the Figma for user create, including the password step
  that shows the credential BEFORE the account exists?**
  → **A: YES — match the design flow.** Nodes 1439-3304, 1432-12785, 1432-14465, 1439-1987,
  1439-3886 and 1439-818 are authoritative for this dialog. Six things change:

  1. **A NAMED STEP BAR.** Four labelled segments — `Basic Info | Role & Access | Account
     Settings | Confirm` — with the reached ones underlined in the brand colour. The header reads
     "Add New User" over "Step N of M — <step name>". A Super Admin's EVENT step (FR-200) is a
     FIFTH segment named `Event`, inserted after Basic Info; the drawing shows the Admin's
     surface and cannot show it.
  2. **The role picker becomes CHIPS, not a select.** One pressable card per creatable role,
     carrying that role's icon and its colour from FR-202 — Booth Op. amber, Tenant sky, and so
     on. The selected chip is tinted and outlined in that colour.
  3. **The organisation picker becomes an INLINE SEARCHABLE LIST**, not a popover combobox: a
     "Search Tenants…" / "Search Booths…" box above rows showing the organisation's NAME over its
     CODE, the selected row tinted in the role's colour. It MUST keep loading lazily and
     searching on the server (FR-198) — the control changes, the data rule does not. The code
     obliges `code` on the options payload, which it does not carry today.
  4. **Step 3 GENERATES AND SHOWS the password**, in a readonly field with a REFRESH control that
     rerolls it and a COPY control, under the caption "A secure password has been generated for
     this user." *(Re-read 2026-09-09: node 1439-3886 draws a DESTRUCTIVE-coloured warning in that
     position instead — "Warning: Ensure you copy this password. It will not be shown again." The
     warning supersedes the neutral caption; see FR-210.)*
  5. **Confirm becomes an ACCESS SUMMARY card** — Name, Email, Phone Number, Role, Assignment,
     with the role value in its own colour — under "Review the details above before creating the
     account.", and the primary button reads **Create User**.
  6. Field labels are UPPERCASE small text, as drawn.

  **Point 4 REVERSES the second half of FR-045 for the CREATE path, and the reversal is the part
  worth stating.** FR-045 had the server issue the password and the console disclose it exactly
  once AFTER creation; the step collected nothing, deliberately, so that the credential was never
  something the creator both chose and knew in advance. The design shows it generated and on
  screen before anything is written.

  **What makes this acceptable rather than a weakening:** the password is still SYSTEM-generated
  and never creator-typed — the field is readonly and the only controls are reroll and copy. This
  is exactly the mechanism FR-196 already ships in the EDIT dialog, where a proposed password is
  generated in the browser and committed only on save. Create and edit therefore share one
  generator and one rule instead of having two.

  **What is genuinely given up:** the credential now exists in the browser before the account
  does, so an admin who abandons the wizard has seen a password that was never used. That is
  harmless — nothing was created — but it is no longer true that the password appears only at the
  moment the account becomes real. The post-creation screen accordingly shrank to confirming the
  USERNAME, and was REMOVED outright on 2026-09-09 (FR-210) — the wizard ends at Confirm and
  announces the account in a toast. Showing the same secret twice would imply the second one is
  different, which is why the screen carried no password and, once the username was the only thing
  left on it, why it carried nothing worth a screen.

  **The drawing is incomplete in two places and is not followed there:** it shows no username
  field on Basic Info and no username row on the summary, but FR-194 makes the username typed
  rather than generated, so both stay. (FR-045, FR-190, FR-194, FR-196, FR-198, FR-200, FR-202)

- **Q: Must the summary cards match the design's icon colours, and what do the two roles the
  design does not draw use?**
  → **A: Yes — node 2215-8224's tile treatment, exactly.** Each glyph sits in a rounded tile
  filled with its own colour at 10%. Sampled from the render: **Admin `#10B981`** (emerald-500),
  **Tenant `#0EA5E9`** (sky-500), **Game Master `#F59E0B`** (amber-500).

  The two the drawing does not show are CHOSEN, and recorded as choices rather than readings:
  **Super Admin is `destructive`** — asked for as "red, destructive like", and taken as the
  project's own token rather than a raw `red-500` so it stays in step with the Inactive badge and
  the delete action. **Gate Keeper is violet-500** with a `ShieldUser` glyph: the guard that was
  asked for, and a colour picked because the other four take emerald, sky, amber and red. A plain
  second `Shield` was rejected — it would read as a variant of Super Admin rather than as its own
  role.

  **The colours MUST be whole class strings, never assembled by interpolation.** Tailwind scans
  source text, so `bg-${colour}-500/10` compiles to nothing — a tile with no colour at all, and
  only in a production build. (FR-191, FR-202)

- **Q: Should a role with no accounts show 0, or should its card be hidden?**
  → **A: Show 0. Every card in the set renders, always.** The count query is a `GROUP BY`, so a
  role nobody holds returns NO ROW; rendering only what came back made "this event has hired no
  gate keepers" and "there is no such role here" the same picture on screen. The first is a fact
  an admin needs.

  It follows that a card's NAME cannot come from the response — there may be no row to carry one.
  It is the canonical name (FR-039), which is where that name already lives. (FR-191, FR-202)

- **Q: Is Gate Keeper one of the summary cards?**
  → **A: YES — it becomes the fifth.** The set is Super Admin, Admin, Tenant, Game Master, Gate
  Keeper; an Admin's surface shows the last four (FR-191).

  This closes an asymmetry FR-191 recorded as flagged rather than settled. FR-182 makes this
  screen the only place an account is made and FR-049 makes Gate Keeper creatable here, so a
  Gate Keeper card's absence left the one role whose population the roster could not report —
  while offering to create more of them. (FR-049, FR-182, FR-191, FR-202)

- **Q: How many columns does the card grid use?**
  → **A: As many as there are cards — five for a Super Admin, four for an Admin.** The count is
  DERIVED from the surface, not fixed. Hardcoding four left the Super Admin's fifth card alone on
  a second row, which reads as a fault in the data rather than in the layout. (FR-202)

- **Q: Why does the roster scroll the page sideways, and what fixes it?**
  → **A: `min-width: auto` on the workspace shell's content column. It gets `min-w-0`.**

  **This was a defect in every staff workspace, not in this roster.** The content column beside
  the sidebar is a flex ITEM, so it carries the flex default `min-width: auto` and may not shrink
  below its content's min-content width — whatever `flex-1` says. A wide table therefore pushed
  the whole document sideways instead of scrolling inside its own container.

  Measured in a real browser at a 1039px viewport, on `/admin/user-management`:

  | Variant | `documentScrollWidth` | Content column |
  |---|---|---|
  | as shipped | 1295 | 1039px at x=256 |
  | `min-width: 0` | **1039** | 783px at x=256 |
  | `width: auto` (drop `w-full`) | 1424 | 1168px at x=256 |

  1295 − 1039 = 256 = the sidebar. **The third row is the trap:** `w-full` looks like the
  redundant property and removing it makes the overflow worse — it is what holds the upper bound.

  **The table itself is SUPPOSED to scroll horizontally** and keeps doing so: it has more columns
  than a laptop has pixels. What must not scroll is the page around it. The search box also gains
  a preferred width so the filter row WRAPS rather than crushing the search to nothing to keep
  every control on one line. (FR-174, FR-202)

- **Q: Should the roster's status filter be a dropdown rather than tabs?**
  → **A: YES — a SELECT, and the drawing is not authoritative for this control.** This
  SUPERSEDES the tabs decision taken earlier the same day (point 4 below) and the tabs bullet of
  FR-202.

  **The drawing is explicitly overridden here, not merely departed from.** Design node 2210-4079
  shows tabs; for the status control it no longer governs, so a future pass reconciling this
  roster against the Figma MUST NOT reinstate them. The other three points taken from that
  node — `bg-card`, the card order, the icons — are untouched and still bind.

  **The cost, which was the whole argument for tabs, is accepted and dropped rather than
  relocated.** Tabs put All users / Active / Inactive on screen together, so FR-192's "a deleted
  account appears under NONE of them" was visible: there was no fourth tab and a reader could see
  there was not. A select shows one state at a time and hides the rest, so nothing on the screen
  says that any more. No helper text replaces it — that was offered and not taken. FR-192 remains
  true and remains enforced by the server excluding deleted rows from every filter; it is simply
  no longer self-evident to someone looking at the control. (FR-192, FR-202)

- **Q: May an event Admin edit or deactivate another Admin from `/admin/user-management`?**
  → **A: NO, with exactly ONE exception — the signed-in Admin's OWN account.** Admin-on-Admin
  editing and deactivation is barred; acting on yourself is not.

  This EXTENDS FR-044 rather than restating it. FR-044 already forbids an Admin creating,
  editing or deactivating another Admin. What it never settled is whether an Admin may act on
  the Admin account that is THEIRS, and the answer is yes — otherwise correcting your own phone
  number would require a Super Admin.

  **The other Admins' rows are still LISTED, and inert.** Hiding them would make the roster lie
  about who holds the event. Visible-and-unavailable is the state; absent is not, and a control
  that draws as available and then fails on submit is not it either. (FR-044, FR-182, FR-189)

- **Q: Which roles should the create wizard's role picker offer, once Super Admin is removed
  from it?**
  → **A: All four of the others — Tenant, Game Master, Gate Keeper and Admin — with the Admin
  option offered ONLY to a Super Admin.** Super Admin is not creatable from this surface at all.

  **Gate Keeper is in because leaving it out strands the role.** FR-049 says a Gate Keeper with
  no creation route is unreachable, and with `/admin/user-management` being the ONE place an
  account is made (FR-182), "not on this screen" means "nowhere". The design draws only Tenant
  and Booth option steps and shows only Super Admin / Tenant / Booth Op. badges; that is the
  drawing being incomplete, not the role set being three.

  **Admin is in, but conditionally, because FR-042 already says who may create one.** Reserving
  it to the Super Admin is not a new rule invented for this screen — it is FR-042 and FR-047
  rendered. An event Admin's picker therefore carries three options and a Super Admin's carries
  four.

  **The consequence the wizard has to absorb:** Tenant and Game Master bind to a Tenant or a
  Booth, but Gate Keeper and Admin bind to the EVENT itself (FR-005). The Role & Access step
  therefore has nothing to ask an event-scoped role, and MUST NOT ask it — a Booth picker shown
  to a Gate Keeper has no correct answer. (FR-042, FR-047, FR-049, FR-190)

- **Q: Does user management live in the Admin workspace, the Super Admin workspace, or both?**
  → **A: BOTH, from ONE design.** `/admin/user-management` and `/super-admin/user-management`
  are the same screen; they differ by permission, never by implementation.

  This is what makes the answer above coherent. FR-042 reserves Admin creation to a Super
  Admin, and until now no Super Admin surface existed to do it on — the role picker would have
  carried an option nobody could reach. FR-043 already states the shape: the Super Admin's
  authority is a strict SUPERSET of the Admin's, so a superset of the same screen is the honest
  rendering of it.

  What differs: an Admin sees and acts on their own event only (FR-044) and picks from three
  roles; a Super Admin sees every event's accounts, picks from four, and therefore needs the
  event named on each row and filterable — a list spanning events that cannot say which event a
  row belongs to is not usable. Two implementations of one screen would drift on exactly the
  parts that must not, which is the same reasoning FR-036 applies to the five sign-in screens.
  (FR-042, FR-043, FR-044, FR-191)

- **Q: The design's row action and dialog say "Delete user", but the spec models user lifecycle
  as active/inactive. Does it erase the account?**
  → **A: A SOFT delete — `users` gains a `deleted_at` column.** Delete is a real, distinct
  action, not a second name for deactivation; the account leaves the roster and cannot sign in.
  What it does not do is remove the row.

  **This was forced by a check of the schema, and the check is worth recording.** Every column
  naming a user as an author is `NOT NULL … ON DELETE RESTRICT` — `tenant_transactions.recorded_by`
  (the cashier), `visitor_point_ledger.created_by`, `uploads.created_by`, `user_roles.user_id`.
  A cashier who has ever recorded one sale therefore CANNOT be hard-deleted: PostgreSQL refuses
  it. The two ways to make a hard delete possible were to null the author columns — which
  contradicts FR-113's "every entry names its author" and weakens Principle XI's append-only
  ledger, needing a constitution amendment — or to snapshot the name onto every row it wrote.
  `deleted_at` needs neither, and every FK stays `RESTRICT`.

  **Delete and deactivate are DIFFERENT states, and both survive.** Deactivating (FR-011,
  FR-053) is reversible and the row stays in the roster, greyed; deleting removes it from every
  roster for good. A screen that offered only one of them would lose a capability the spec
  already requires.

  The confirmation reuses FR-185's ONE shared dialog with the wording changed to delete — a
  second dialog component for the same job is what that requirement exists to prevent.
  (FR-011, FR-053, FR-113, FR-185, FR-192)

- **Q: When the edit form moves a user between a tenant and a booth, what happens to the
  account?**
  → **A: The SAME account is re-bound, and its username does NOT change.** Its role and scope
  move together; every session it holds ends immediately; the ledger entries and sales it
  already authored keep pointing at it.

  **This does not breach FR-052, and the distinction matters.** FR-052 forbids one account
  HOLDING a role in a second scope — it must not accumulate. Leaving one scope for another is a
  different act: the account still carries exactly one role in exactly one scope after the move,
  which is the invariant FR-052 exists to protect. What FR-052 rules out is a move that ADDS.

  **Ending the sessions is not optional.** A cashier moved off a tenant whose open till keeps
  working is precisely the window FR-031 forbids, and the credential names the old scope until
  it is replaced. (FR-008, FR-031, FR-052, FR-193)

- **Q: Where does a staff username come from, and can it be changed?**
  → **A: The admin TYPES it, at creation and on edit**, checked against FR-009's system-wide
  uniqueness. It is not generated.

  This differs from the initial PASSWORD, which the system issues and discloses once (FR-045,
  FR-036a). A username is read aloud, written on a card and typed at a till by someone who did
  not choose it, so a generated string is the wrong shape for it — where a generated password is
  exactly right.

  **The cost is accepted rather than hidden:** FR-009 makes usernames unique across every event,
  so obvious choices collide with other events' accounts and the admin meets a refusal while
  creating. The refusal MUST name the collision plainly. This also adds a field the design's
  Basic Info step does not draw — that step collects full name, email and phone only, and the
  drawing is incomplete here rather than authoritative. (FR-009, FR-048, FR-194)

- **Q: The edit dialog's Role select says "Booth" but never names WHICH booth. How is the
  destination picked?**
  → **A: A SECOND select appears once the role is chosen**, listing that event's Tenants or its
  Booths. Gate Keeper and Admin reveal none — they are held on the event itself (FR-005).

  FR-193's move cannot be written without a destination, and one select carrying only the role
  kind does not supply one. The alternative considered was collapsing role and assignment into a
  single grouped list ("Tenant → Cloud Kings"); rejected because that list grows with every
  tenant and booth on the event, and it makes the two event-scoped roles sit oddly among
  entries that are really organisations. (FR-193, FR-195)

- **Q: The generated password is shown before Save Changes is pressed. When does it take
  effect?**
  → **A: On SAVE CHANGES, never on Generate.** Generate only proposes; Cancel discards the
  proposal and the old password keeps working, with no session ended.

  This is what makes the regenerate icon beside the field coherent — an admin can spin a
  different value before committing — and it is the only reading under which Cancel is honest.
  Applying it on Generate would mean an admin who backed out had nonetheless locked the user
  out of an account the dialog appeared not to change.

  The consequence is that the dialog's "it will not be shown again" warning is true only AFTER
  the commit, which is why the copy control sits next to the value rather than after it. On
  commit FR-051 applies unchanged: old password dead, every session that user holds deleted.
  (FR-051, FR-196)

- **Q: Can a Super Admin edit or delete an Admin, or another Super Admin?**
  → **A: YES to both.** The dimmed Admin and Super Admin row controls in the drawing are the
  ADMIN's view of the shared surface, not a property of the screen.

  FR-189 barred Admin-on-Admin. Reading the drawing as barring it for everyone would contradict
  FR-043's strict superset and strand FR-042: a Super Admin creates Admins, and an Admin they
  can create but never edit, reset or remove is a dead end.

  **One exception: a Super Admin MUST NOT delete their OWN account.** No console surface creates
  a Super Admin (FR-190), so deleting yourself is not recoverable from inside the product.
  Editing your own is fine. (FR-042, FR-043, FR-189, FR-197)

- **Q: Does the list show every event's accounts when a Super Admin views it, and what is the
  Assignment column?**
  → **A: An EVENT column on the SUPER ADMIN's screen only; ASSIGNMENT is the Tenant or Booth
  and is empty for both admin tiers.**

  The direction settles a distinction the drawing blurs: **a Super Admin is bound to no event, an
  Admin IS.** So an Admin row shows no ASSIGNMENT because it sits on no tenant or booth — but it
  does name an EVENT. A Super Admin row shows neither. The Admin's own screen carries no event
  column at all, being single-event by definition; that column is the one structural difference
  between the two renderings of this surface. (FR-005, FR-191)

- **Q: Should every role sign in with a username, and should `contact_email` go?**
  → **A: YES to both. There is now exactly ONE kind of sign-in identifier, and ONE address
  column.** Every account — Super Admin included — signs in with a username and a password.
  `contact_email` is removed and its data merges into `users.email`, which stops being a
  credential and becomes optional, non-unique contact information.

  **This WITHDRAWS the two-kinds rule that stood from 2026-08-31**, and it takes four things with
  it: FR-010's sign-in-email uniqueness, FR-017's email sign-in, FR-018's second refusal
  direction, and the `users_exactly_one_identifier` CHECK constraint. It also makes research
  decision 8 MOOT — the edit dialog's identifier field was conditional only because a Super Admin
  had an email where everyone else had a username; now it is always Username.

  **The trigger was an ambiguity, and the ambiguity is the argument.** FR-191 declared its search
  set as "the EMAIL" and that resolved to neither column: matching the sign-in `email` would make
  a Super Admin findable by their credential and match nothing for the other four roles; matching
  `contact_email` was probably meant but unsaid. Two address columns existed ONLY because one was
  a credential. Remove the credential and the second column has nothing left to carry.

  **What it costs, recorded rather than glossed:** existing Super Admins sign in by email TODAY.
  FR-012 must now mint them a username from their email local part, uniquified on collision. Their
  password verifier is untouched, so nobody is locked out — but **what they type changes on deploy
  day**, they cannot discover it from the sign-in screen, and nothing in this system emails them
  (A-17). They must be told out of band. That is the price of the simplification and it is paid
  once. (FR-007, FR-010, FR-012, FR-016, FR-017, FR-018, FR-191, A-19)

- **Q: Where should the user list's "Last Active" column read from?**
  → **A: `users.last_login_at`, stamped on every successful sign-in.** NOT the session record, which
  is what FR-191 said until now and which could not have worked.

  **The column as specified went blank in normal use, not in an edge case.** `sessions` rows are
  deleted past their expiry by the sweeper on a schedule
  (`backend/internal/auth/sweeper.go`: "Sweeper deletes sessions past their expiry"), and deleted
  outright by a password reset (FR-051), a role-and-scope move (FR-193), a delete (FR-192) and a
  self-service password change (FR-050). So a cashier who signed in yesterday showed blank today,
  and one admin resetting one password blanked that row instantly. The design draws a durable
  historical timestamp; a table of live sessions cannot supply one.

  **It measures SIGN-IN, not activity, and that is the accepted trade.** The alternative — stamping
  a `last_seen_at` on every authenticated request — is more accurate for a long shift but puts a
  write on the hottest read path in the system. A stamp at session creation costs one write on a
  path that already writes, and answers what a roster is actually asked: is this account in use,
  and when was it last used. An account that has never signed in renders as absent, which is the
  state every freshly created account is in. (FR-191, FR-028, FR-051, FR-193)

- **Q: The design labels the role "Booth Op." but the spec calls it Game Master. Which is rendered?**
  → **A: GAME MASTER — the canonical role name, everywhere.** "Booth Op." denotes the same role and
  is not a fifth name for it.

  FR-039 already makes surface naming normative, for the same reason it applied to Admin and Super
  Admin: one concept, one word, in badges, cards, the role picker, the edit dialog's role select and
  the acceptance assertions alike. A screen reading "Booth Op." where the spec, the API and the
  seeded `roles` row all say Game Master teaches an operator a name no other surface uses.
  (FR-039, FR-190, FR-191)

- **Q: How should the create wizard and the edit dialog load their tenant and booth
  options?**
  → **A: LAZY, client-side, through TanStack Query — searched on the server, never a
  fixed `limit=100`.** The picker takes a query parameter and asks for matches as the admin
  types.

  **The first implementation fetched both lists on the server at `?limit=100` and passed
  them down as props.** That is wrong in two ways and both get worse with the event: it
  loads every organisation to render a control most opens never touch, and at 101 tenants
  it silently stops offering the one being looked for — a picker that is quietly incomplete
  is worse than one that is slow, because nothing on screen says so.

  **Through this application's own route handler, not the API.** A client component may not
  reach the ticketing API (Principle X): the browser has no API address, and the session is
  a cookie page script cannot read. So the hook calls a GET route handler under `app/api/`,
  which is exactly the caller `frontend/AGENTS.md` admits for "reads the browser must
  repeat" — the same shape `useAdminEvents` and its siblings already use.

  **A reusable component, because there is no combobox yet.** `components/ui/` has `select`
  but nothing that searches; the two callers here are the first, and a second copy is how
  the debounce, the empty state and the loading state end up differing between the create
  wizard and the edit dialog. It goes in `components/ui/` beside the primitives it composes.

  This does NOT change the Super Admin's limitation: `/admin/tenants` and `/admin/booths`
  take the event from the session, and a Super Admin has none. Lazy loading changes how the
  Admin's surface asks, not whether the Super Admin's can. (FR-195, FR-198)

- **Q: A Super Admin is bound to no event, so how do they place an account on a tenant or a
  booth?**
  → **A: They CHOOSE the event first, and that choice filters the tenants and booths.** The
  event picker is the Super Admin's first question; every organisation control below it is
  scoped by the answer.

  **This closes a limitation that was recorded rather than solved on 2026-09-08.** The first
  implementation had the Super Admin's surface simply decline the organisation move, on the
  grounds that `/admin/tenants` takes the event from the session and a Super Admin has none.
  That was an honest description of the code and a poor answer to the requirement: FR-042 has
  them creating Admins and FR-043 makes their authority a strict SUPERSET, so a surface that
  can do less than an Admin's on its own event is the one thing FR-043 says it must not be.

  **What it costs, stated plainly:** `GET /super-admin/tenants` and `GET /super-admin/booths`
  do not exist. The contract has always described the Super Admin prefix as holding every
  `/admin` route "with an explicit `event_id` where the Admin's version takes it from the
  credential" — these two are the first places that sentence has to be made true rather than
  quoted. The event list itself needs nothing new: `GET /super-admin/events/options` already
  exists and was what the deleted create-only Admins screen used.

  The Admin's surface gains no event picker. It has exactly one event and asking would be a
  question with a single possible answer. (FR-042, FR-043, FR-191, FR-198, FR-199)

- **Q: What are the create wizard's steps, now that a Super Admin must choose an event?**
  → **A: FIVE steps for a Super Admin, FOUR for an Admin.** The event step is inserted second
  and exists on the Super Admin's surface alone:

  | # | Admin | Super Admin |
  |---|---|---|
  | 1 | Enter information | Enter information |
  | 2 | Choose role | **Choose event** |
  | 3 | Password | Choose role |
  | 4 | Confirmation | Password |
  | 5 | — | Confirmation |

  **The event comes BEFORE the role, and the order is the requirement rather than a layout
  choice.** The role step asks which tenant or booth the account sits on, and those lists are
  the chosen event's (FR-199). Asking for a role first would either offer every organisation
  on every event — which is the cross-event confusion FR-030 exists to prevent — or offer none
  and make the reader go back.

  **The step COUNTER moves with it.** An Admin reads "step 2 of 4" where a Super Admin reads
  "step 2 of 5"; a fixed "of 4" on a five-step flow is a promise the wizard then breaks.

  *This supersedes the four-step flow taken from the design on 2026-09-08, which had no event
  step because the surface could not then place an account on another event's organisations.*
  (FR-190, FR-199, FR-200)

- **Q: May a Super Admin move an existing account to a DIFFERENT event from the edit dialog?**
  → **A: YES — the edit dialog carries the same event picker, on the Super Admin's surface
  only.** A move may cross events for them, and may not for an event Admin (FR-044).

  **This does not breach FR-052, for the reason FR-193 already gives.** That requirement bars
  one account HOLDING a role in a second scope; leaving one scope for another is a different
  act, and after the move the account still carries exactly one role in exactly one scope. An
  event is a wider scope than a tenant, but the argument is unchanged by the width.

  **The history stays where it happened, and that is a property of the schema rather than a
  promise.** `tenant_transactions` and `visitor_point_ledger` rows carry their own
  `event_id`, so a cashier moved from Event A to Event B leaves their Event-A sales attributed
  to Event A. The ACCOUNT moves; what it did does not.

  **Changing the event MUST clear an already-chosen tenant or booth**, in both the wizard and
  the dialog. Those lists belong to the old event, and submitting one against the new event is
  the cross-event pairing `user_roles_scope_columns_match_kind` refuses at the database —
  after the admin has filled in a form that looked complete. (FR-193, FR-199, FR-201)

- **Q: How closely should the roster match the Figma render (node 2210-4079)?**
  → **A: Four corrections, taken from the drawing.**

  1. **The summary cards use `bg-card`**, not the page ground. They read as raised
     surfaces in the render and the implementation had them on `bg-background`.
  2. **Card order is Super Admin, Admin, Tenant, Game Master** — role seniority, not the
     `roles` table's id order and not whatever the count query returned first. The Admin's
     surface shows the last three (FR-191); the order of what it does show is unchanged.
  3. **The icons are the design's**: a shield for Super Admin, a two-person glyph for Admin,
     a storefront for Tenant, a game controller for Game Master.
  4. ~~**The STATUS control is TABS** — All Users / Active / Inactive — not a select. Tabs put
     the three states on screen at once, which is what makes FR-192's "deleted is not inactive"
     legible: there is no fourth tab, and an admin can see that there is not.~~
     ***SUPERSEDED later the same day: the status control is a SELECT, and the drawing does not
     govern this one control. See the first entry in this session.*** The other three
     corrections above are unaffected.

  **The filter SET was then settled separately from the drawing, and is wider than it.** An
  Admin gets THREE: **tenant**, **booth** and **status**. A Super Admin gets those plus an
  **event** filter, which is what FR-191 already required of a cross-event roster. The search
  box sits alongside them and is not counted among them.

  **The row reads, left to right:**

  | Surface | Filter row |
  |---|---|
  | Admin | `search \| booth \| tenant \| status` |
  | Super Admin | `search \| event \| booth \| tenant \| status` |

  **`event` leads on the Super Admin's surface, ahead of the two it narrows.** The order first
  given was `search | booth | tenant | event | status`; it was moved because those two could not
  then load without an event, and it was KEPT once FR-203 removed that constraint — because the
  row still reads narrow-then-refine, which is how it is used even though nothing is ever
  disabled now.

  The cost is accepted and stated: the two surfaces do not share one row order. Nothing forces
  that any more — it is a choice about how the row reads, not a workaround for a dead control.

  *An earlier reading of this session's direction recorded "two filters, search and status" from
  the drawing alone. That is superseded: the tenant and booth filters answer "who works at this
  shop", which is the question a roster of sixty cashiers is actually opened with, and the
  drawing simply does not show them.*

  **The ROLE filter stays withdrawn.** The design draws none, nobody has asked for one, and a
  roster showing the role on every row does not also need narrowing by it. The API keeps
  `role_id` — it costs nothing and already ignores an unrecognised value — but no screen sends
  it. (FR-191, FR-202)

- **Q: Must a Super Admin choose an event before the booth and tenant FILTERS work?**
  → **A: No. Those two filters search ACROSS events; choosing an event NARROWS them.** The
  event filter becomes a narrowing, not a precondition.

  **This is the filter row only. Placement is unchanged.** Creating or moving an account still
  asks for the event FIRST and scopes the organisation picker to it (FR-199, FR-200, FR-201) —
  there, an unscoped list would let an admin place a cashier on another event's tenant, which
  is the cross-event write FR-030 forbids. A FILTER writes nothing, so the same caution buys
  nothing and costs the ability to answer "where does this person work" without knowing the
  answer already.

  **What it obliges:** `GET /super-admin/tenants` and `GET /super-admin/booths` take `event_id`
  as OPTIONAL rather than required. The requirement moves to where placement happens — it is
  already enforced there, by `POST /super-admin/users` refusing without an event.

  **And the cost, which the earlier reading named:** two events may each have a booth called
  "Ring Toss", and an unscoped picker shows them as one name twice. So an option in an UNSCOPED
  list MUST carry its event alongside the organisation name; once an event is chosen the
  qualifier is redundant and goes. (FR-199, FR-202, FR-203)

### Session 2026-08-31

- **Q: Should the current `(admin)` layout become `(super-admin)`?**
  → **A: Yes.** Today's administrator *is* the Super Admin. The existing console relocates
  wholesale, and the name `admin` is freed for the new event-scoped Admin role. (FR-038,
  FR-039, A-15)

- **Q: Which sign-in credential is authoritative — email, or the attached contract's
  username + PIN?**
  → **A (superseded, see next):** originally split with only Tenant and Game Master on
  usernames.

- **Q: Which roles sign in by username?**
  → **A: All of them except Super Admin.** Tenant, Game Master, Admin and Gate Keeper users
  all sign in with a **username and password**; the Super Admin alone signs in with an
  **email address and password**. *(SUPERSEDED 2026-09-08: every role, the Super Admin included,
  now signs in with a username — FR-007, FR-016.)* (FR-007, FR-016, A-18)

- **Q: Which point-rule shapes must be configurable?**
  → **A: Multiple only.** `points = floor(amount ÷ step) × pointsPerStep`, with `step` and
  `pointsPerStep` configurable per event and defaulting to Rp10.000 and 10 points.
  Thresholds, tiers and bonus bands are out of scope. (FR-066, FR-067)

- **Q: May a Game Master award the same visitor repeatedly?**
  → **A: Configurable per event**, with "unlimited" expressible. (FR-071, FR-100, A-22)

- **Q: How do tenants and booths relate to an event?**
  → **A: They are organisational entities, not roles on a user.** An event has many Tenants
  and many Booths (game master stations); each Tenant and each Booth has its own users. An
  Admin attaches directly to the event.

  ```
  Event
  ├── Tenant  (many per event)          → users
  ├── Booth   (many per event)          → users     [the "Game Master" station]
  └── Admin   (directly on the event)   → users
  ```

  This inserts a level the earlier draft did not have: a Tenant-role user is a cashier *at a
  named Tenant*, and a Game-Master-role user is an operator *at a named Booth*. (FR-003 to
  FR-008, A-24, A-25)

- **Q: What can cause a visitor's point balance to change?**
  → **A: Only three things** — a tenant sale, a booth award, and an admin adjustment. Buying a
  ticket does **not** award points, and neither does registration, settlement, expiry,
  cancellation, or admission at the gate. (FR-103)

- **Q: Are staff invited by email, or created directly?**
  → **A: Created directly — no email is sent anywhere.** The creator supplies the account's
  details, the system shows an initial password once, and it is handed over out of band. No
  invitation entity, no acceptance token, no expiry. This matches the system as it stands: the
  `admin` domain has only `Login`, and administrators exist solely because a migration seeded
  them. Every signed-in user can change their own password, so no credential stays known to
  its creator. (FR-041 to FR-051, A-17)

- **Q: Is an Admin's user management confined to their own event, and does a Super Admin have
  all of it?**
  → **A: Yes to both.** An Admin manages only their own event's tenants, booths and users, and
  can never create another Admin. A Super Admin's authority is a strict superset: everything
  an Admin can do, on every event, plus creating Admins — which only they can do. (FR-042,
  FR-043, FR-044)

- **Q: Why does tenant management hide revenue — is it a display rule or something stronger?**
  → **A: Stronger. The transaction amount is never stored.** It is received, validated against
  the minimum, converted to points, and discarded. Only the points are persisted. Hiding
  revenue is therefore a consequence of the data model, not a choice about which columns a
  screen selects. (FR-090, SC-006, A-28)
  **⚠ SUPERSEDED 2026-09-02** — the amount IS now stored on `tenant_transactions`. Hiding
  revenue is once again a property of the API surface rather than of the data model. See the
  Session 2026-09-02 entry and the revised FR-090.

- **Q: Are points keyed to a ticket or to a person?**
  → **A: To the visitor's email address**, per event. Several tickets sharing one holder
  address form one balance and one leaderboard competitor. The ledger still records which
  ticket each interaction came through, because the booth award limit counts tickets.
  (FR-102, FR-100, A-03, A-34, A-35)

- **Q: If the cache is flushed, is the leaderboard still correct?**
  → **A: Yes — the cache is a rebuildable accelerator, not a second source of truth.** Per-email
  totals are kept in the read cache and updated as each interaction commits, but every total is
  derivable from the ledger; a flush costs only latency, a cache outage never blocks awarding,
  and drift is reconcilable. (FR-128, FR-135 to FR-139)

- **Q: How often may a tenant and a booth award the same visitor?**
  → **A: Tenants are unlimited** — no cap by ticket, email, tenant or day. **Booths are
  capped by a per-booth setting** the event Admin edits: either "unlimited" or a maximum,
  counted **per ticket, never per email**. The event supplies only the default a new booth
  inherits. Five tickets therefore earn five awards from one booth; whether those five credits
  land on one balance or five depends on whether the tickets share a holder email. Both
  outcomes are intended (A-34). (FR-071, FR-089, FR-100, FR-122, A-06, A-22)

- **Q: Where do a booth's award value and award limit live?**
  → **A: The split stands — event-level defaults, per-booth overrides.** Moving both to the event
  would make every activity worth the same points and allow the same replays, which FR-070 and
  FR-071 exist to prevent. What changed is the name: the event-level home is now
  **`event_point_settings`**, so its columns read as the settings a booth may override rather
  than as a competing configuration. Behaviour unchanged. (FR-070, FR-071)

- **Q: Should a ticket's award count live on the ticket as one `game_count`?**
  → **A: No — enforcement stays per booth; the count is derived.** A single per-ticket counter
  would make one limit apply across every booth, so a visitor who played one activity would be
  refused at all the others (US3 scenario 7). The per-booth claim record remains the enforcement
  mechanism, and "games played" is exposed as the sum of it — computed on read, never stored, so
  it cannot disagree with the limit it summarises. (FR-097, FR-100)

- **Q: What shape should permissions and roles take?**
  → **A: A permission is a route.** `permissions` carries `id, name, parent_id, method, path,
  description, created_at, updated_at`. `parent_id` is a **grouping tree for the admin picker
  only** — granting a folder grants nothing, and only a leaf is grantable. `roles` loses its
  `label`: the `name` is the label, human-readable and without underscores (`Game Master`, not
  `GAME_MASTER`). Both names are safe as display strings precisely because FR-013 already
  forbids branching on them — authorization matches the route. **Every new API route must be
  seeded**, enforced by a test rather than a convention (FR-014, FR-015).

- **Q: Should sessions replace the JWT, or sit alongside it?**
  → **A: Both, with the session authoritative.** A browser carries a session cookie; a
  non-browser client carries a **JWT whose payload names the session**, and that session is
  checked on every request — so a JWT alone grants nothing and its expiry is a ceiling, not a
  grant. **The reason for keeping the JWT is a planned mobile app**, which wants a bearer token
  rather than a cookie; it is not kept for revocation, which the session gives more directly.
  Sessions MAY be cached in Redis, but PostgreSQL stays authoritative and a cache flush signs
  nobody out. `token_epoch` is retired — a password change or reset deletes the user's sessions
  instead. (FR-021, FR-024 to FR-028, FR-050, FR-051, A-36)

- **Q: Where do an event's banner and logo live?**
  → **A: In object storage, on a public-read prefix.** Both are uploaded by an Admin or Super
  Admin through the same credential mechanism as payment proofs, and served from a prefix that
  is read-only, non-listable, and scoped to brand assets alone. `banner_url` stays as a fallback
  so nothing needs re-uploading. A guest page may show them but must not fail without them.
  (FR-059 to FR-064, A-37)

- **Q: Should authentication be its own backend domain?**
  → **A: No — one domain, named `auth`.** Splitting it would put the session lookup and the
  actor resolution on opposite sides of a boundary, and Principle II forbids the cross-domain
  join, so every protected request would cost **two** round trips instead of one. `auth` owns
  users, roles, permissions, assignments, sessions and the operator organisations, because the
  single resolve query touches all of them. Other domains reach it only through an injected
  interface, never its tables — the pattern `admin.RequireAuth` already establishes at
  `backend/cmd/api/main.go:503`, where the composition root is the one package permitted to see
  every domain. (Principle I, Principle II, A-38)

- **Q: What can an event admin do to a visitor's point balance?**
  → **A: Change it freely** — any amount, either direction, no cap and no approval step. The
  control is accountability rather than restriction: every adjustment is an ordinary
  append-only ledger entry naming the admin who created it. (FR-110 to FR-114, A-31, A-32)

  **PARTLY SUPERSEDED — see the sessions of 2026-09-10 and 2026-09-11.** Two of the three freedoms
  named here are gone: a REASON is now required (FR-111), and a deduction may not take a balance
  below zero (FR-110). What survives unchanged is the rest: no approval step, unrestricted positive
  magnitude, and accountability through `created_by` on an append-only entry.

### Session 2026-09-01

- **Q: What runtime do this feature's acceptance specs run on — is Node a prerequisite?**
  → **A: Bun alone. Node is not required, and this feature inherits that.** FR-115 to FR-117
  add a large batch of new acceptance specs, and until now every contributor writing one had
  to have Node on `PATH` or the suite died parsing a valid type annotation. That prerequisite
  was a misdiagnosis: the cause was Playwright's CJS setup doing
  `Module._extensions[".ts"] = Module._extensions[".js"]`, which replaces Bun's native
  TypeScript loader, plus two `webServer` commands still invoking `node` and `npm`. With
  `"type": "module"` set and both commands moved to Bun, the suite is green in both cache
  modes with Node absent — 153 cache-on, 139 cache-off, both exiting 0, matching the Node
  baseline exactly. **No requirement in this specification changes**; the constraint its
  acceptance work runs under does. See spec 026 FR-078 and research R40, both rewritten.

### Session 2026-09-04

- **Q: Should a tenant or a booth be able to serve a ticket that has not been through
  the gate?**
  → **A: No. Admission is the precondition for earning anything.** The evening has an
  order — a gate keeper admits the holder, and only then may a till sell to them or a
  booth award them. Until now nothing expressed it: `tickets.status` was a free string
  with a CHECK, and neither the till nor the booth ever read it, so a code that had never
  been presented at the entrance — read off a confirmation email, forwarded, or belonging
  to someone still queueing outside — earned points at full value. The status becomes a
  seeded lookup (`master_ticket_status`: ACTIVE, USED, REVOKED) and USED is the only state
  that may earn. The refusal is a CONFLICT that names the entrance, not the 404 an unknown
  code gets, because the visitor is standing there with a valid ticket and the operator
  needs to send them to check in rather than turn them away. (FR-170)

- **Q: One address can hold several tickets, each slot stamped its own handle. Which
  username does the leaderboard show?**
  → **A: One address at one event has exactly ONE handle. The rule moves into the data,
  not into the read.**

  A balance is keyed on the ADDRESS and always was — several tickets on one email are one
  competitor, and their points merge into one row. FR-169 stamped a fresh
  `{prefix}_{8 digits}` per attendee ROW, so that one competitor arrived at the
  leaderboard wearing two different names depending on which row was consulted.

  The handle is still stamped at slot creation, so `attendees.username` is never NULL and
  no reader has to cope with one. Checkout then RECONCILES it: the statement that fills
  the identity (TX-D) makes the row adopt the handle already in use for that address at
  that event, or keep its own if it is the first. That is one extra write inside a
  transaction that is already writing the identity, and it is the only moment the address
  is known — the slot is created before the buyer has typed anything.

  Attendees with NO address keep their own handles and are NOT merged. They are not one
  person, and merging them would put every anonymous holder at an event under a single
  name. This mirrors `PlaceholderEmail`, which already refuses to merge them in the
  ledger. (FR-169, amended)

- **Q: Should the leaderboard's search and pagination run in the browser or at the API?**
  → **A: At the API — `GET /admin/leaderboard` gains `q` and `page`.** The search matches
  the username or the email, case-insensitively, on a substring. Ranks stay GLOBAL: a row
  found by search shows the position it holds in the whole ranking, not its position
  within the results.

  The cost is accepted and stated rather than discovered later. A substring search cannot
  be served from the Redis sorted set — the set is ordered by score and holds no text to
  match — so any request carrying `q`, and any page the cached window cannot cover, falls
  back to aggregating `visitor_point_ledger` and joining `attendees` for the handle. The
  accelerator therefore helps the unfiltered first page, which is the common read, and
  stops helping exactly when a search is running. An unfiltered first page MUST still be
  served from the cache when one is materialised.

  The search input MUST be debounced, and with a server round trip behind it the debounce
  is load-bearing rather than cosmetic: undebounced, one query per keystroke is one ledger
  aggregate per keystroke. (FR-171)

- **Q: Should a search find someone who is in the top three?**
  → **A: No. The top three appear ONLY on the podium.** The table starts at position 4
  whether or not a search is running, and a search matching only a top-three competitor
  reports no results in the table. The podium is unaffected by the search and always shows
  the true top three.

  The cost is real and accepted: an admin searching for the runner-up is told the table
  has no results while that person is visible on the podium directly above. The empty
  state MUST therefore say that the top three are on the podium, rather than "no visitor
  found" — the sentence is what stops the refusal reading as a bug. (FR-172)

- **Q: Should every staff table page, search and filter on the SERVER?**
  → **A: Yes, all of them, and the shared paging contract is renamed to match.**

  Scope is every ADMIN and SUPER-ADMIN list. Five spec-027 surfaces return unbounded
  arrays today — tenants, booths, an organisation's users, the ledger and the leaderboard
  — and they gain paging outright. The lists already paged (events, orders, attendees)
  gain search and filters where they lack them. Guest-facing lists are deliberately
  untouched: they are bounded by an event, cached, and rendered as cards rather than
  tables, so a pager there is a control nobody asked for.

  The wire keys become `page`, `limit` and `query`. This RENAMES `page_size` to `limit`
  across `httpx.BindPage`, the `Page[T]` envelope, every paged endpoint, `useListParams`,
  `lib/admin/list-params.ts` and the acceptance specs that assert the current names. The
  cost was stated before the choice was made and accepted. It contradicts no spec text:
  spec 021 FR-011 requires the page and page size to live in the address and never names
  the key.

  `query` is a case-insensitive SUBSTRING match. Each list declares which of its own
  columns it searches, because "name or code" on a tenant and "username or email" on the
  leaderboard are different questions and one shared column list could only be wrong for
  one of them. (FR-171, FR-174)

- **Q: Can a searched list still read the cache first and fall back to the database?**
  → **A: Yes — `query` goes INTO the cache key, and the read-through wrapper already does
  cache-first-then-database.**

  This is safe here specifically because invalidation is GENERATION-BASED: a write bumps
  one counter and orphans every entry derived from that scope in a single INCR, whatever
  the key contains. Nothing enumerates keys, so an unbounded variety of search terms
  cannot leave a stale entry behind. The only cost is memory, bounded by `CACHE_TTL`
  (10 minutes by default) and reduced by the debounce, which means settled searches are
  cached rather than every keystroke prefix.

  The LEADERBOARD is the one place where two caches must not be confused. Its ranking
  accelerator is a Redis SORTED SET in a separate database, and a sorted set holds no text
  to match — so a searched leaderboard read still aggregates the ledger (FR-171). The
  RESULT of that aggregation may then be stored in the ordinary list cache like any other
  list. Two different caches, two different answers, and the sorted set is the one that
  cannot help. (FR-175)

- **Q: Where does tenant management live, and what does its detail page show?**
  → **A: `/admin/tenants` keeps its address; the detail page is `/admin/tenants/[id]` with two
  tabs.** Overview lists this tenant's SALES (one row each — see the transaction-list entry
  later in this session, which revised an earlier per-visitor answer); Team & Access lists the
  tenant's own staff. The standalone `/admin/tenants/[id]/users` page is REPLACED by that
  second tab — one screen per tenant, not two.

  The list keeps its plural address rather than becoming `/admin/tenant`: renaming it would
  touch the sidebar, every internal link and the acceptance scenarios that navigate there,
  and would leave the console inconsistent with `/admin/booths`, which is not part of this
  change. (FR-180)

- **Q: Every admin list renders its own table. Which stack wins?**
  → **A: `DataTable`, and EVERY admin list moves to it in one change.**

  Two stacks exist today: `DataTable` + `data-table-pagination` (the leaderboard, one
  screen) and hand-rolled tables + `ListPagination` (nine screens). Moving only the tenant
  list would make it two against eight, which is the inconsistency the change exists to
  remove rather than a step towards fixing it.

  So all of them move: tenants, booths, the ledger, both organisation rosters, and the
  super-admin events, orders, attendees and fees lists. `ListPagination` is DELETED when
  the last one lands — a component nobody uses is a component someone will use again.

  **The search box is `SearchParamInput`, not a new one.** It already debounces, already
  writes `query` to the address, already resets the page, and wraps the write in a
  TRANSITION so rows stay on screen instead of blanking on every keystroke — which the
  leaderboard's bespoke box does not do. It drops into `DataTable`'s `headerContent`
  unchanged.

  That makes `LeaderboardSearch` redundant, so the leaderboard adopts `SearchParamInput`
  too. Leaving it would preserve exactly the two-components-one-job split this
  consolidation is for, and it gains the transition it currently lacks. (FR-183)

- **Q: The design shows "Tenant -01" but a tenant's code is free text. What is that column?**
  → **A: The CODE, shown as it is, under the header "Tenant number".**

  The column renders the code unchanged, and that half still holds.

  **The rest is SUPERSEDED (2026-09-04).** It said a code is whatever the organiser typed and
  that "an organiser who wants numbers can type them". Codes are now GENERATED and read-only —
  see the tenant-creation entries later in this session. What survives unchanged is the
  rejection of a per-event COUNTER, for exactly the reasons given here: it would need a
  backfill and a rule for what a deleted tenant does to the sequence. The generated code uses
  a random suffix instead, which needs neither. (FR-183)

- **Q: Who may create a staff account, and what can the Team & Access tab do?**
  → **A: The tab is VIEW ONLY — no create, no reset password, no deactivate.** Every staff
  account is created in one place, `/admin/user-management`. *(That screen did not exist when
  this was answered on 2026-09-04; FR-191 shipped it on 2026-09-08.)*

  Read-only means read-only. The design's own subtitle offers "controls for tenant staff
  passwords and active sessions", and the table it draws has no buttons at all; the
  drawing wins, because a roster that also administers accounts is two screens sharing one
  table.

  **The interim, REVISED 2026-09-04.** This paragraph used to say the standalone
  `/admin/tenants/[id]/users` page SURVIVES as a creation surface until user-management
  replaces it. That page has now been deleted, and the link the roster carried to it went with
  it — a link to a removed route is a 404 an admin finds by clicking. See the
  cashier-creation entry later in this session for what replaces this. (FR-180, FR-182)

- **Q: The design shows "Revenue Generated" and a per-visitor "Total Spent". FR-090 and
  FR-122 forbid both. Which wins?**
  → **A: NEITHER — the summary cards are removed entirely.** No revenue, no points total, no
  scanned count, on the detail page or on the list. The list's TOTAL VISITOR SCANNED column
  goes with them.

  This is not a compromise between the design and the rules; it is a third answer that
  needs neither. **The summary-card half of this answer STANDS**: there are no summary cards,
  no revenue figure, no points total, no scanned count, and no TOTAL VISITOR SCANNED column.

  **The table half of this answer is SUPERSEDED** by the Overview transaction-list entry
  later in this same session. It said the Overview shows one aggregated row per VISITOR with
  no money and no receipt, and flagged the one-row-per-visitor part as INFERRED rather than
  chosen — which is exactly what the later entry corrects. The Overview now lists
  `tenant_transactions`, one row per SALE, with the amount and the receipt. Read the two
  together in that order; nothing above this line about the table's contents is current.
  (FR-180)

- **Q: Team & Access shows a phone number, and staff accounts have no phone field. What
  should the column be?**
  → **A: Add one.** `users` gains a phone column: a migration, SCHEMA.md in the same commit,
  the create-and-edit forms, the API and its tests.

  It is OPTIONAL, and that is forced rather than chosen — every account that exists today
  has none, so a NOT NULL column could not be added without inventing a value for real
  people. The column therefore renders as absent rather than blank where it is unset, so a
  reader can tell "nobody recorded one" from "the system cannot hold one".

  The staff table's other two columns are the display name and the email — which is a
  reachable-at address and explicitly NEVER a credential (see `users` in SCHEMA.md). The
  username they sign in with is not the same thing and must not be labelled "email".
  *(2026-09-08: the column was `contact_email` when this was written; `contact_email` is removed
  and merged into `users.email`, which no longer signs anybody in — FR-007, A-19.)*
  (FR-181)

- **Q: Does the leaderboard need a visitor STATUS, and should `visitor_point_balances` go?**
  → **A: No status, and the table STAYS. Migration 000029 is reverted in full.**

  The status feature is withdrawn before it was ever specified. Everything it added on
  2026-09-04 goes: the `is_active` column and its index, the blocking gate on the sale and
  award paths, `PATCH /admin/leaderboard/visitor-status` and its permission, and the
  leaderboard's Status column, status filter and Block/Unblock action.

  Earning is therefore gated by ONE thing again — the ticket was admitted at the gate
  (FR-170). There is no way to stop an individual visitor earning, and that is the
  intended state rather than a gap.

  **The table stays, and the request to drop it rested on a wrong premise.**
  `visitor_point_balances` is not new: migration 000021 created it, and 000029 only added
  a column to it. It is also load-bearing on the WRITE path — `UpsertVisitorBalance` runs
  inside every credit transaction and its `RETURNING balance` is what produces
  `balance_after`, the figure the till, the booth and the adjustment screen all show.
  Dropping it would make every sale aggregate the whole ledger inside the transaction
  holding the balance row lock, which Principle IV exists to prevent.

  What DOES change is the leaderboard's read path: it no longer touches that table. The
  ranking derives from the ledger, accelerated by the Redis sorted set, and the display
  handle comes from `attendees` — so the leaderboard's sources are the ledger and Redis,
  as intended.

  **A process note, recorded rather than tidied away.** The withdrawn work cited "FR-179"
  throughout its code and migrations, and no such requirement was ever written into this
  spec — the number was invented during implementation. FR-179 is retired UNUSED and must
  not be reassigned, because the string appears in the git history of code that shipped
  and a reader finding it should land here. (FR-179, retired)

- **Q: How should the leaderboard update live, given Principle VI forbids Redis pub/sub?**
  → **A: An IN-PROCESS fan-out hub, pushed over SSE. No amendment is needed.**

  Principle VI puts "job queue, session store, distributed lock, **pub/sub**" out of scope,
  and lists "queue systems" among the excluded features — so the conventional way to fan
  an event out to open streams is unavailable. SSE itself is a transport and is not on any
  exclusion list.

  So a sale, an award and an adjustment notify a hub AFTER their transaction commits, and
  the hub pushes to every stream open on that event. This adds no infrastructure and no
  polling. It works because the deployment is a SINGLE PROCESS — Principle VI rules out
  orchestration platforms, so there is no second instance to miss the notification. That
  limit is the design's, and it is recorded rather than left to be discovered: the day a
  second API process exists, this stops working and needs the amendment we did not take.

  Published after COMMIT, never inside the transaction — the same rule Principle IV already
  imposes on the cache. A push inside would hold a row lock across a network write to every
  connected browser. (FR-176)

- **Q: Which leaderboard views stream live?**
  → **A: The podium always; the table only when it is UNFILTERED and on page 1.**

  Movement is only meaningful where the reader is looking at the live top of the list. On a
  searched or deep page, rows re-sorting under the cursor costs more than it tells — a
  result can vanish mid-read because its rank moved, which reads as the search breaking.
  Those views show a quiet "updated" cue and refresh when the operator asks.

  When a row is promoted INTO the podium, the table is left one row short. It stays short
  until the next fetch rather than the stream sending a replacement from a page the client
  never had — a row appearing at the bottom that the client cannot place is worse than a
  table that is briefly nine rows long. (FR-177)

- **Q: The animation is reused by the visitor leaderboard next. What is built now?**
  → **A: The presentation is reusable NOW; the transport is per surface.**

  The hook and the podium/row components take a RANKING and animate the difference between
  two of them. They know nothing about authentication, endpoints or which surface renders
  them, so the visitor spec reuses them by handing them its own data.

  The STREAM is not shared. This spec ships a staff-authenticated admin stream only. A
  public event-scoped endpoint would have to decide what a public board may expose —
  addresses, blocked visitors — and that is the visitor spec's decision to make, not one to
  pre-empt by publishing the admin shape at a public URL. (FR-178)

  The choreography is specified: for ranks 4-N, highlight → scale up → the row moves →
  the rest of the list follows. For a promotion into the podium, the row fades out as it
  moves up, the displaced podium place fades out downward, the promoted place fades in
  upward, and the table gains the displaced record fading in downward.

- **Q: What else on the leaderboard does not match the design?**
  → **A: Four things, all presentation.** The podium sits on its own background panel
  rather than floating on the page ground; second and third carry a SHIELD badge
  positioned absolutely so it overlaps the avatar, where first keeps its crown; the
  ranking table sits inside a card; and the pager matches the design exactly, which the
  shared `data-table-pagination` component may be changed to achieve. (FR-173)

- **Q: How should `ServerDataTable` let each table have a different header?**
  → **A: Only the TABLE and its PAGINATION are shared. The header is passed in as a prop.**

  The three tenant designs draw three different headers, and no set of named slots covers
  them without inventing a fourth shape: `/admin/tenants` (node 1109-9594) has a search box
  alone, with its title, description and button OUTSIDE the card entirely; the Overview tab
  (node 1148-59) has a title and description on the left of the search box, on one row; the
  Team & Access tab (node 1154-1137) has a title and description and NO search at all.

  So `ServerDataTable` stops composing the header. `searchLabel`, `searchPlaceholder`,
  `searchName`, `searchHint`, `query` and `toolbar` leave it, and each screen builds its own
  header and hands it over as a node. What the component still guarantees is the part that
  was actually being got wrong: `manualPagination`, the row count, the page state and the
  pager — the wiring that, repeated at seven call sites, eventually pages the page.

  **This narrows FR-183 rather than abandoning it**, and the narrowing is deliberate: a
  shared header could only have served three screens by growing an option per screen, which
  is divergence wearing a shared component's name. The search box each screen builds MUST
  still be `SearchParamInput` — the debounce, the address write and the page reset are not
  re-implementable per screen. (FR-183)

- **Q: Should `ServerDataTable` render the surrounding card, or should each page?**
  → **A: The PAGE owns the card.** `ServerDataTable` renders the header node, the table and
  the pager, and nothing around them. The tenant list puts its title and button outside the
  card while both detail tabs put theirs inside, and a component that owns the card cannot
  express both without a prop that means "actually, not like that". (FR-183)

- **Q: Which surface does `bg-card` belong to?**
  → **A: The table HEADER ROW only. The body is `bg-background`.** All three designs draw the
  header cells on the raised panel (`#151822`) and every body cell on the page ground
  (`#0c0e12`), inside one bordered, rounded container. Today `bg-card` is on the whole table
  wrapper, so header and body are the same tone and the header does not read as a header.
  This applies to EVERY table, not only the tenant screens. (FR-183)

- **Q: The Team & Access design draws three columns, but the roster has four. Which wins?**
  → **A: THREE — staff member, email, phone number. `Username` is dropped.** The roster's job
  is to say who is on the team, and the login handle is not part of that answer. It stays
  reachable where accounts are actually administered (`/admin/user-management`, FR-182), so
  nothing becomes unfindable — it stops appearing on a screen that cannot act on it anyway.
  (FR-180, FR-182)

- **Q: What does the Overview tab list, and where does it come from?**
  → **A: `tenant_transactions`, ONE ROW PER SALE** — username, email, AMOUNT, points gained,
  the receipt, and a delete action. This REPLACES the aggregated one-row-per-visitor answer
  earlier in this session, which had flagged its own row-grain as inferred rather than chosen.

  A tenant's Overview is the merchant's till roll, not a standings table. Aggregating it hid
  the thing an admin opens it to check — which sale, for how much, backed by which receipt —
  and made the delete action below impossible to express, because there was no single sale to
  point at. The receipt is read the way ledger proofs already are: a short-lived presigned
  credential minted when an admin asks for one row's proof, never a URL sitting in the list
  response for every row. (FR-180, FR-090, FR-122)

- **Q: Showing the amount reverses FR-090's "no screen may display it" — how far does the
  relaxation reach?**
  → **A: THIS ONE TABLE, and nothing else.** The tenant Overview transaction list returns and
  displays a per-transaction amount to an Admin. Everything else the rule covers is UNCHANGED:
  no revenue totals, no averages, no per-tenant money, no amount on the tenant LIST, no amount
  in any other response, and the ban on amounts in logs, metrics and traces is untouched and
  separately verified.

  FR-090's third bullet said "for now" and named no reader on purpose; this is that reader,
  named. Keeping it to one endpoint is what keeps the rule CHECKABLE — a short list of places
  to verify, rather than a principle nobody can test. The acceptance suite's deliberately
  broad assertion (`/amount|revenue|spent/i` over the whole overview response) MUST be
  narrowed to the responses that still may not carry it, and MUST keep failing for those.
  (FR-090, FR-122, SC-006)

- **Q: What does the delete action do to a transaction and to the visitor's points?**
  → **A: It VOIDS the sale and HIDES the row.** A compensating ledger entry is appended with
  source ADMIN_ADJUSTMENT and a delta of minus the points that sale awarded; the transaction
  is stamped voided (who, when); and the Overview list stops showing it.

  **Nothing is deleted, and this needs no constitution amendment.** Principle XI is explicit
  that entries are never updated and never deleted and that a correction MUST be a new
  compensating entry — this is that form. It also closes the set of things that may move
  points at four, and an admin adjustment is already one of them, so no fifth source is being
  introduced. The original sale entry stays; the balance falls because the two entries sum.

  The row disappearing is a DELIBERATE cost, chosen over showing it struck through: the list
  reads as current sales, and an admin who voids the wrong one cannot see that from this
  screen. The history remains in `tenant_transactions` and in the ledger, and the ledger view
  is where a void is visible as the adjustment it is.

  This requires a voided marker on `tenant_transactions` (who and when), and therefore a
  migration and the matching `SCHEMA.md` change in the same commit. Voiding an already-voided
  sale MUST be refused, not applied twice. (FR-180, FR-104, Principle XI)

- **Q: What goes in the leaderboard table's header?**
  → **A: The SEARCH INPUT alone** (node 1109-7764) — no title, no description, no filter. The
  board already carries its own heading and its podium above the card, so a second title
  inside the card would name the same thing twice. This is what the screen renders today, and
  it is recorded because the header-as-a-prop migration is otherwise free to invent one.
  (FR-183, FR-171)

- **Q: Displaying the amount contradicts Principle XI. Do we amend it?**
  → **A: YES — Principle XI is amended, and that amendment lands FIRST.** The constitution, not
  FR-090, is what forbids this: Principle XI (NON-NEGOTIABLE) says the figure "MUST NOT be
  copied onto a ledger entry, returned by any API, **displayed on any surface**, or written to
  a structured log, a metric, or a trace."

  **SATISFIED 2026-09-04.** Principle XI is now at **v8.0.0** and admits exactly one reader,
  with `PRD.md`, `ARCHITECTURE.md` and `SCHEMA.md` updated in that same change as AGENTS.md
  requires. This spec's FR-090, FR-122 and SC-006 revisions were CONTINGENT on that and are
  now in force. A spec cannot out-vote the constitution; it could only record what the
  constitution was being asked to permit, which has since been granted.

  Worth stating plainly: this is the SECOND weakening of the same bullet, after 2026-09-02
  moved it from "never persisted" to "stored but never shown". Each step is defensible and
  each was asked for; the pattern is recorded so the third is a decision rather than a habit.
  The logging half — no amount in any log, metric or trace — is untouched by both and is not
  on the table. (FR-090, FR-122, SC-006, Principle XI)

- **Q: What happens to the layout and menu changes already made by hand?**
  → **A: They are KEPT, not re-derived.** Specifically: no page carries a max-width container —
  admin pages fill the workspace, so `max-w-*` wrappers are removed rather than restored; and
  the sidebar labels match the design.

  **CORRECTED 2026-09-04.** This entry first recorded the renames the DESIGN implies —
  "Leaderboard Management" → "Leaderboard", "Points" → "Point Management", "Points history" →
  "Visitor history". That was written by reading the design against the tree, and it had the
  first one BACKWARDS: the hand-made change went the other way, and the direction "keep my
  changes" is what settles it.

  **SUPERSEDED 2026-09-09 — see FR-218.** The menu below is no longer what the sidebar holds, and
  the design is no longer overruled: "Points" became **Point Management**, "Points history" became
  **Visitor History**, Branding was re-parented into **Event Management**, "Your password" moved to
  the profile, and **Event Management** was added. Only "Leaderboard Management" survives the
  design's wording, deliberately. The entry is kept for the reasoning it records — that deleting a
  nav entry takes away the only route to a working screen, which is why nothing was dropped in the
  replacement either. What follows is history:

  **The menu is what the sidebar held when this was written, and was authoritative over the design here:**
  Leaderboard Management, Tenant Management, Booth Management, Branding; then under System,
  Points, Points history, Your password. Three of these deliberately differ from the design
  (which draws "Leaderboard", "Point Management" and "Visitor history"), and two items —
  Branding and Your password — have no counterpart in it at all. Nothing is removed: deleting
  a nav entry takes away the only route to a working screen. ("Story Management" appears in the
  design for a feature this spec does not ship. **User Management** did not ship when this was
  written either; it arrived on 2026-09-08 with FR-190 to FR-197, and FR-191 puts it in BOTH
  sidebars.) (FR-180, FR-183, FR-191)

- **Q: With `/admin/tenants/[id]/users` deleted and `/admin/user-management` not built,
  nothing in the console can create a tenant cashier. Is that acceptable?**
  → **A: YES — the gap is ACCEPTED and recorded rather than papered over.** Between this change
  and the one that ships `/admin/user-management`, there is NO console route to creating a
  staff account. This reverses the earlier answer in this same session, which kept the
  standalone page alive precisely to avoid this gap.

  What is NOT lost: the API endpoint `POST /admin/tenants/:id/users` is untouched and still
  serves the acceptance suite, so the capability exists and is exercised — it simply has no
  screen. An event that needs a cashier created before user-management lands can have one made
  against the API.

  The alternative considered and rejected was putting a create control back on the Team tab.
  That would reverse the view-only decision taken earlier today and add a button the design
  (node 1154-1137) does not draw. A recorded gap is better than a screen that quietly becomes
  two screens again. (FR-180, FR-182)

- **Q: How should an admin view a sale's receipt?**
  → **A: In a DIALOG, with a CAROUSEL when the sale has more than one proof.** Not a new tab.

  A receipt is checked AGAINST the row beside it — this amount, this visitor, this sale — and
  a new tab takes the reader away from the thing they were comparing it to, then leaves them
  to find their way back to the right page of a paged list.

  **The carousel is why the dialog matters more than it first appears.** A sale may carry
  SEVERAL proofs: `ProofUploads` is a list, one transaction owns a set of uploads, and the
  API returns all of them. The first implementation opened `proofs[0]` and silently discarded
  the rest, so a sale with two photos looked identical to a sale with one and an admin
  settling a dispute could be looking at partial evidence with nothing on screen to say so.
  The dialog shows every proof and says which of how many is on screen.

  Only `image/jpeg` and `image/png` are accepted uploads, so every proof renders as an image
  and no document-viewer fallback is needed. Links stay short-lived and minted on demand
  (FR-094) — the dialog asks when it opens, for one row, and holds no URL afterwards.
  (FR-180, FR-094)

- **Q: Does the point ledger get the same receipt dialog?**
  → **A: NO — the tenant Overview only, for now.** The ledger keeps its list of links.

  Recorded rather than left implicit, because it means two ways of viewing one object now
  coexist: a dialog on the Overview, new-tab links on the ledger. That is accepted for this
  change — the ledger is an audit list where opening a proof is rare, and unifying them means
  a shared component and a rewrite of the ledger's card list and its tests. The next change
  that touches proof viewing should unify them rather than add a third way. (FR-180)

- **Q: Why did the sidebar's active row render grey rather than the event's colour?**
  → **A: A TAILWIND MODIFIER MISMATCH, not a missing fallback.** FR-148's fallback worked —
  `--primary` resolved to `#cb1c4f` and the logo in the same screenshot proved it.

  `SidebarShell` styled the active row with `data-[active=true]:bg-primary/10` while the
  vendored `sidebarMenuButtonVariants` uses `data-active:bg-sidebar-accent`. Those compile to
  DIFFERENT selectors — `[data-active="true"]` against `[data-active]` — so `tailwind-merge`
  could not tell they were the same utility. Both classes survived, their specificity is
  equal, and CSS source order then decided in favour of the vendored grey.

  The rule this leaves behind: **a class that must beat a vendored component's own styling has
  to use the SAME modifier syntax that component uses**, or the merge cannot drop the loser
  and the outcome is decided by generated-stylesheet order rather than by the author. Nothing
  else caught it — the row was active, typed, linted, and every existing test passed; it was
  simply the wrong colour. (FR-148, FR-166)

- **Q: Does the active row carry a bar at its leading edge?**
  → **A: NO. The design does not draw one.** Node 1244-4670 contains that element with
  `h-0` — it is present in the Figma file and has zero height, so it renders nothing.

  An earlier implementation read the element's EXISTENCE as intent, gave it `inset-y-2`, and
  drew a 4px bar the design never showed. Worth recording as a reading error rather than a
  preference: a zero-sized node in a design file is not a component awaiting dimensions, and
  the spec's own description of this shell repeated the mistake in prose until now. (FR-166)

- **Q: The receipt dialog has a design (node 2149-2459). What does it change, and does it
  replace the carousel?**
  → **A: It sets the CHROME. The carousel stays, and the design is its single-proof state.**

  The drawing shows one framed image with no arrows and no counter — which is exactly what a
  one-proof receipt renders, because both are hidden when there is nothing to page. Reading
  the absence of arrows as "no carousel" would reverse the previous decision and restore the
  defect it fixed: a sale with two proofs looking identical to one with a single proof. So the
  design is adopted as CHROME and the multi-proof behaviour is unchanged.

  What the design fixes about the current dialog. **The HEADER and the FOOTER were named
  explicitly; the rest comes from the same node and is adopted with them:**

  - **A header BAR**, not floating text: the raised panel tone, a bottom border, the title
    "Receipt" alone, and the close control at the far right of that bar.
  - **A footer BAR with a Close button**, right-aligned, on the same raised tone as the
    header. The dialog currently has no footer and no explicit dismiss.
  - **No description line.** The title carries it; the sentence under it goes. With several
    proofs the "Proof 1 of 2" indicator takes that place, so the counter is not lost.
  - **448px wide** (`max-w-md`), not the 672px it has now. A receipt photo is portrait, and
    the wider box left the image floating in empty space.
  - **The image sits in a FRAME** — its own bordered, rounded container with an inner shadow,
    on a ground darker than the dialog. A photographed receipt is usually pale and bled into
    the dialog's own surface without it.

  (FR-180) 

- **Q: How is a tenant created, and what does the form ask for?**
  → **A: A MODAL with ONE field — the tenant's name (node 1452-4432).** No code field and no
  status field. Status is ACTIVE on creation, which the database already defaults to.

  The design draws a dialog headed "Create Tenant" with a single "Tenant Name" input, and
  Cancel / Create in a footer bar. Everything else about a new tenant is decided for the
  organiser: asking someone to invent a code before they have typed a name is asking them to
  solve a problem the system can solve, and asking whether a tenant they are creating should
  be active is a question with one sensible answer. (FR-180, FR-183)

- **Q: What is a tenant's code, now that nobody types one?**
  → **A: GENERATED from the name plus a RANDOM suffix, and READ-ONLY thereafter.**

  The name is slugged and a short random number appended — `VapeMaster MY` becomes something
  like `vapemaster-my-4821`. On the rare collision it regenerates and retries; `UNIQUE
  (event_id, code)` already exists and is what makes the retry safe rather than hopeful.

  **Random rather than a per-event sequence**, which the design's "Tenant -01" might suggest.
  A sequence needs a counter, a backfill for existing tenants, a locked read so two admins
  creating at once cannot both take `03`, and an answer to what a deleted tenant does to the
  numbering. That was weighed and rejected earlier in this spec for those reasons, and none of
  them have changed.

  **Read-only afterwards, on the edit form too.** This is the part that reverses the earlier
  answer rather than narrowing it: the code was free text an organiser could set, and it is now
  system-owned. The cost is stated rather than hidden — every code typed by hand before this
  change (`kopi`, `vapemaster-my`) is frozen as it is, editable by nobody, and the column will
  show a mixture of hand-written and generated forms until those tenants are gone. No backfill
  rewrites them: a code is a merchant's identifier and changing one under an organiser who has
  been using it is worse than an inconsistent column. (FR-183)

- **Q: What does the EDIT dialog ask for (node 1197-2897)?**
  → **A: The NAME, and nothing else.** Same shell as Create — header with the title and a
  close control, one "Tenant Name" field, footer with Cancel and "Save Changes".

  No code field, which confirms the read-only decision above rather than merely permitting it,
  and no status toggle: a tenant's status is changed by the Deactivate control on the detail
  header, not buried in a form about its name. Two ways to change one thing is how they end up
  disagreeing. (FR-180, FR-183)

- **Q: The confirm dialog says "Delete Tenant?" and "Yes, Delete". The system deactivates and
  never deletes. Which wins?**
  → **A: THE SYSTEM. The copy says DEACTIVATE; everything else about the design is kept.**

  The layout, the round destructive icon, the centred title and body, the two-button footer and
  the destructive treatment are all as drawn (node 1197-3095). Only the words change:
  "Deactivate tenant?" and "Yes, deactivate".

  The design's own BODY already describes deactivation — "immediately revoke access for all
  team members" — so the title and button are the parts out of step with it. And the schema is
  explicit: `tenants` is `ON DELETE RESTRICT` and an organisation with history is deactivated,
  never deleted, because its sales are a merchant's record. Shipping "Delete" would promise an
  erasure the system will never perform, and the tenant would still be in the list afterwards,
  marked inactive — the admin would reasonably think the action failed.

  Deleting only tenants with no history was considered and rejected: it puts two
  irreversible-sounding outcomes behind one control, needs a history lookup before the dialog
  can even choose its words, and still fails at the database when the check races a sale.
  (FR-180)

- **Q: How is a tenant's status shown in the list?**
  → **A: A BADGE — `success` when active, `destructive` when not.**

  `Badge` has a `destructive` variant already; `success` does not exist and is added, using the
  `--success` token that is already defined for exactly this purpose ("confirms a completed
  sale or award"). It is NOT a new colour: the token exists at `:root` precisely so an event
  whose brand colour is green cannot make "confirm this?" and "done" look identical.

  A badge rather than text because the list is scanned rather than read, and a deactivated
  merchant is the row an organiser is looking for when something has stopped working.
  (FR-180, FR-183)

- **Q: Which destructive actions must confirm, and how?**
  → **A: EVERY action that deletes or deactivates, through ONE reusable dialog.**

  The dialog lives in `components/shared/`, which the placement rule reserves for a component
  two workspaces both need — admin and super-admin both do. NOT `components/ui/`, which holds
  generated shadcn primitives and nothing else.

  Six call sites, in three states today:

  - **Nothing at all**: voiding a tenant sale (FR-184), deleting a fee. Both change money or
    points and neither asks.
  - **`window.confirm`**: deleting an event, a ticket type, a package. A native dialog is
    unstyled, blocks the thread, and — the part that matters — Playwright DISMISSES it by
    default, and this suite registers no `page.on("dialog")` handler. Those three are
    therefore not confirmed in any browser test; replacing them makes the guard testable for
    the first time rather than merely prettier.
  - **Already a designed dialog**: deactivating a tenant, built on 2026-09-04. It is folded
    into the shared component so the pattern has one implementation rather than two.

  **CORRECTED during implementation.** This entry first excluded "removing a social link, a
  guideline, a guest star or an icon from an event form" on the grounds that they edit an
  unsaved list and are undone by not saving. That was checked and is WRONG for four of the
  five: `activities-card`, `guidelines-card`, `guest-stars-card` and `social-links-card` all
  call `deleteContentBlock` / the social-link action, which are `"use server"` actions that
  persist and revalidate. They are real deletes and MUST confirm.

  The only genuine exclusion is **removing an icon** in `icon-field`, which calls
  `onChange("")` on a form value and is undone by not saving. A confirmation there would be
  friction on a reversible action, which is what teaches people to click through the
  irreversible ones.

  **Naming.** `components/tenant/transaction/confirm-dialog.tsx` already exists and stays: it
  is the till's last step before points move, with copy fixed by FR-083 and FR-084. The new one
  is a different thing — a generic destructive confirmation — and must not absorb it or be
  named so similarly that the next reader merges them. (FR-180, FR-184)

- **Q: What should hovering a sidebar link look like?**
  → **A: A FAINTER BRAND WASH than the active row — half its fill, no border, no glow.**

  The vendored `sidebarMenuButtonVariants` sets `hover:bg-sidebar-accent`, a neutral grey, and
  `SidebarShell` styled only the ACTIVE state — so hover had nothing overriding it and the
  vendored grey applied. A DIFFERENT mechanism from the active-row bug recorded above: there
  the caller had a rule `tailwind-merge` could not reconcile, here the caller had no rule at
  all. Both are the same family — the vendored component wins wherever the caller is silent —
  and the lesson is the same: styling a vendored component means overriding EVERY state it
  styles, not only the one being designed.

  **Half strength, deliberately.** The active row is a full brand wash with a border, brand
  text and a glow. A hover that matched it would make the "you are here" marker appear to
  follow the cursor down the list. Three states must stay distinguishable: idle, hovered,
  current.

  The design draws no hover state at all (node 1244-4670), so this is chosen rather than read
  off the drawing — recorded because the next reader will look for it there and not find it.
  (FR-148, FR-166)

- **Q: How does an admin filter the tenant list by status?**
  → **A: A `SearchParamSelect` BESIDE the search box, defaulting to ALL.**

  `SearchParamSelect` already exists and is the convention the orders and attendees lists use:
  the choice lives in the ADDRESS, not in component state, so a filtered view is shareable and
  survives a reload — the same property FR-174 gives the search box. It sits in the card
  header the tenant list already builds, to the right of the search input.

  **Defaulting to ALL, not to Active.** Filtering narrows from everything rather than starting
  narrowed. An "active only" default would make a tenant vanish from the page an admin lands
  on the moment it is deactivated, reappearing only if they notice a filter they never set —
  which is precisely the situation right after someone deactivates one by mistake. The status
  BADGE added earlier makes a mixed list readable at a glance, which is what allows the default
  to stay wide.

  **This is backend work as well as frontend.** `ListTenants` has no `is_active` predicate
  today — it filters on `query` alone — so the query, its params, the service and the handler
  all gain one. The filter MUST be applied in SQL beside the existing search, not by discarding
  rows after paging: filtering a page that the server already counted would leave the pager
  claiming a total it did not return. (FR-174, FR-180, FR-183)

- **Q: The status select shows a raw value on its trigger. What is wrong and how far does it
  reach?**
  → **A: A REAL DEFECT in `SearchParamSelect`, and it is not new.** Base UI's documentation is
  explicit: *"By default, the `<Select.Value>` component renders the raw value of the selected
  item."* A render function must be supplied to show the item's label instead.

  **This was misdiagnosed once already and the record is corrected here.** When the trigger
  rendered `__all__` in a unit test, that was attributed to happy-dom not resolving the label —
  a browser was said to render it correctly. It does not. The value is what renders everywhere,
  and a test comment asserting otherwise is wrong and must be fixed with the code.

  **It is a live defect on screens this spec did not touch.** The super-admin orders and
  attendees filters have used this component since spec 021. Their STATUS filter looks correct
  only by coincidence — its options are `{ value, label: value }` — while their EVENT filter
  maps `{ value: event.id, label: event.name }` and has therefore been showing a **UUID** on the
  trigger. Fixing the shared component fixes those without touching either page.

- **Q: Should a filter select show a visible label?**
  → **A: `label` becomes OPTIONAL, and an unlabelled select takes its accessible name from the
  search parameter it owns** — `status` → "Status", `event_id` → "Event". The tenant list
  simply omits the prop; the orders and attendees pages keep passing one.

  **This supersedes a `labelHidden` flag**, which is what the first answer here proposed, by
  analogy with `SearchParamInput`. The analogy does not hold. A text box hidden from view still
  has to say what it is, because it shows nothing but a placeholder — so the label must survive
  as a prop with its pixels removed. A select always shows its current value, and it always owns
  exactly one search parameter, which already names the axis being filtered. Deriving the name
  from that gives one prop instead of two and no way to leave the control anonymous by
  forgetting the second one.

  The orders and attendees pages put two selects side by side and read as labelled fields —
  hiding both there would leave a reader guessing which is which, so they pass a label. The
  tenant list's sits beside an already-unlabelled search box and passes none.

  **Omitting the label removes it from the PAGE, never from the accessibility tree.** A current
  value is not a label: it changes. `getByRole(…, { name })` must keep working either way, and
  no empty `Field` may be drawn in the label's place — a blank label span still occupies its
  row and pushes the select out of line with the search box beside it. (FR-183, FR-174)

- **Q: Should the search input's label be optional too?**
  → **A: Yes — `label` becomes optional on `SearchParamInput` as well, and `labelHidden` is
  DELETED.** One shape for both controls: pass a label and it is drawn, omit it and nothing is.

  **But an unlabelled search box takes its name from the PLACEHOLDER, not from the parameter.**
  The select's rule does not transfer, and the call sites are why: all three unlabelled search
  boxes own the parameter `query`, so deriving from it would name three different boxes
  "Query" — and on the tenant list a box called "Query" would sit beside a select called
  "Status". Each already carries a written description of what to type ("Search by tenant name
  or tenant number", "Search by username or email", "Search visitors by name or email"), and
  that is the better name. The order is `label` → `placeholder` → the parameter, so a box
  carrying neither is still not anonymous.

  **The name is set EXPLICITLY rather than left to the browser's last resort.** The
  accessible-name algorithm already falls back to `placeholder` for an input with no label, so
  this is belt and braces — deliberately, because the reason this spec keeps hidden labels in
  the accessibility tree at all is that a placeholder "is not reliably announced". The cost is
  stated rather than discovered: an `aria-label` equal to the placeholder can be announced
  twice, once as the name and once as the description. A duplicated name is preferred to one
  some assistive technology never produces.

  **A `hint` still requires a label.** It renders inside the `Field` the label draws, and no
  caller passes a hint without one. (FR-183, FR-174)

- **Q: Should REACTIVATING a tenant confirm first?**
  → **A: Yes, through the SAME shared dialog, completely unchanged** — destructive tone,
  warning triangle and all.

  **This REVERSES a decision made on 2026-09-04 and stated in FR-185's own closing line**,
  which held that confirming a safe action is the friction that trains people to click through
  an unsafe one, and in a code comment that read "one direction revokes every cashier's access
  mid-event and the other restores it". The reversal is deliberate and the reasoning is that
  reactivation is not the safe half of a pair: it GRANTS till access to every cashier at that
  tenant, mid-event, and a merchant put back online can take points again immediately. What
  makes a confirmation pointless is an action that undoes itself by doing nothing — an unsaved
  form edit — and this is not one.

  **The cost is chosen, not overlooked.** The shared dialog leads with a warning triangle in a
  destructive-tinted circle, so a constructive action now wears a danger signal, and
  `ConfirmDestructiveDialog` names an action it no longer only serves. A `tone` prop, with or
  without a rename, was offered and declined: one call site does not justify a second shape,
  and a dialog that asks "are you sure" is doing the same job in both directions. If a third
  non-destructive confirmation ever appears, that is the moment to revisit — one exception is a
  choice, two is a pattern.

  Reactivation is the ONLY constructive action that confirms. Nothing else gains a dialog, and
  the eleventh call site does not widen FR-185 beyond it. (FR-185, FR-180)

- **Q: Should the Deactivate control itself stay destructive-coloured?**
  → **A: No — the button takes the DEFAULT variant.** Reactivate keeps `success`; only the
  destructive direction changes.

  This follows from the answer above rather than contradicting it. With a confirmation now on
  BOTH directions, the danger signal lives in the dialog — read at the moment it matters,
  beside the name of the tenant it applies to — instead of in a permanently red button that
  colours the page's resting state around an action nobody has taken.

  **A second reason given here has since been withdrawn**, and is recorded rather than deleted
  because it was written and acted on: that the header also carried a status badge in the same
  tone two lines above, making two red things ambiguous. That badge was removed within the hour
  (see the entry below), so the argument no longer describes anything. The decision stands on
  the first reason alone, which never depended on the badge. (FR-180, FR-185)

- **Q: Should the tenant DETAIL header show a status badge?**
  → **A: No — it carries no status at all.** Neither "Active" nor "Inactive". A deactivated
  tenant's page differs from an active one only in that its button reads "Reactivate".

  **The badge requirement was never about this screen.** FR-183 requires one in the LIST, for a
  reason specific to a list: it is scanned rather than read, and a deactivated merchant is the
  row an organiser is looking for when something has stopped working. A detail page is read, and
  read with the control right there — a button whose verb is "Reactivate" says the tenant is
  off, in the place the reader will act on it.

  An "Active" badge is the weaker half of the pair regardless: it marks the DEFAULT state, which
  is what a badge is worst at. A quiet inactive-only marker was offered and declined; if a
  deactivated tenant is ever taken for a live one on this screen, that is the evidence to
  revisit with. (FR-180, FR-183)

### Session 2026-09-07

- **Q: When an admin removes a visitor's booth award from the booth Activity list ("Delete
  Point?"), how does the system record the reversal?**
  → **A: As an append-only reversal that NAMES the entry it cancels.** The award IS a
  `visitor_point_ledger` row and that table is append-only by trigger, so nothing is deleted.
  Removing one appends a compensating `ADMIN_ADJUSTMENT` entry for minus the award, carrying a
  new `reverses_ledger_entry_id` column — nullable, UNIQUE, referencing the reversed entry. The
  Activity list hides any award named by that column, so the row leaves the table as the design
  draws it, and a SECOND removal of the same award is refused by the unique index rather than by
  a read-then-write in Go.

  **A booth award has no per-award table to stamp, which is why this differs from FR-184.** A
  tenant sale is a `tenant_transactions` row and its void is recorded in `voided_at`/`voided_by`
  on that row. A booth award exists only as a ledger entry plus a counter in
  `booth_ticket_awards`, so there is nowhere to put a void marker without either mutating
  history — which Principle XI and the append-only trigger both forbid — or inventing a
  per-award table that duplicates the ledger. The reversal pointer is the smaller of the two,
  and it makes the compensating entry self-describing: "has an adjustment that happens to cancel
  this award" becomes decidable, which is exactly the problem FR-184's two columns exist to
  solve.

  The compensating entry still carries `booth_id IS NULL`, because
  `visitor_point_ledger_source_scope` requires that of every `ADMIN_ADJUSTMENT`; the link back to
  the booth is the entry it reverses. (FR-186)

- **Q: When a booth award is reversed, does the ticket get its allowance back at that booth?**
  → **A: No — the claim stands.** `booth_ticket_awards` is untouched by a reversal. The
  reversal corrects POINTS; it does not assert that the visitor never played. A ticket whose
  award was reversed still counts against that booth's per-ticket limit for that period, and
  the derived games-played total (`SUM(awarded_count)`) is unchanged.

  **Three reasons, and one accepted cost.** Releasing the claim would rewrite games-played
  after the fact, which is the kind of silent history edit Principle XI exists to prevent; it
  would hand a capped allowance back, so award-reverse-award becomes a way past a limit the
  booth set; and it would put a decrement beside the guarded `INSERT ... ON CONFLICT ... DO
  UPDATE` that the limit relies on for concurrency (FR-101), which is the one statement in this
  feature that must stay a single verdict-returning write.

  The cost is stated rather than hidden: an award granted against the WRONG ticket leaves that
  ticket unable to earn at the booth for the rest of the period. If that turns out to happen in
  practice, the evidence to revisit with is a mis-scan, not a hypothetical. (FR-186)

- **Q: The booth Create/Edit dialog draws one "Use Special Points" toggle and no field for the
  award count. How are the three overrides actually entered?**
  → **A: One switch for the whole block, and the LIMIT is a number beside a period.** The
  override block is `Point` (the award), then `Limit` — a small number input and a period
  dropdown side by side, read as one sentence: "5 / Daily" is five awards per ticket per day.

  The three states of `award_limit_mode` are entered without ever being named:

  | Editor state | Stored |
  |---|---|
  | switch OFF | `award_override`, `award_limit`, `award_period` all NULL / `INHERIT` — the booth follows the event |
  | switch ON, Limit input EMPTY | `award_limit_mode = 'UNLIMITED'`, `award_limit` NULL |
  | switch ON, Limit input filled | `award_limit_mode = 'FIXED'`, `award_limit` = the number |

  **INHERIT is therefore all-or-nothing, and that is the deliberate change.** FR-123 asked for
  each of the three to return to inheriting on its own; this collapses that into one switch,
  because a per-field "follow the event" beside a per-booth number is three inherit affordances
  on a dialog with three fields. A booth that wants the event's period but its own count now
  states both. FR-123 is revised accordingly; the SCHEMA is not — all three columns stay
  independently nullable, so nothing about the stored model narrows and a later editor can widen
  the affordance again without a migration.

  Zero stays refused, per the existing `booths_award_limit_matches_mode` CHECK: an empty input is
  unlimited and `0` is not a limit anyone can have meant. (FR-123, FR-187)

- **Q: The sketch's period dropdown reads Daily / Weekly / Monthly / Annually. Does the stored
  vocabulary change?**
  → **A: No. The four that exist stay, and the dropdown offers all four.**
  `Unlimited (no reset)` / `Daily` / `Weekly` / `Monthly` — `LIFETIME`, `DAY`, `WEEK`, `MONTH`,
  unchanged on both `booths.award_period` and `event_point_settings.default_award_period`.

  **The `LIFETIME` label reads "Unlimited (no reset)"** *(settled 2026-09-07; an earlier draft of
  this answer said "Never (whole event)")*. It is the wording the design carries, and it puts a
  SECOND "unlimited" on a row where an empty Limit number already means unlimited awards. That
  collision is accepted rather than unnoticed: the parenthetical is what separates the two, since
  it speaks about RESETTING and not about the cap. If an admin is ever observed reading the row
  wrong, that is the evidence to revisit with.

  **"Annually" is read as a sketch slip, and at event scale it is not a distinct setting.** A
  festival runs for days; a limit that refills once a year and a limit that never refills are the
  same limit to everyone who will ever use this event. Adding it would cost a migration on two
  CHECK constraints, a SCHEMA.md change in the same commit, and a new year bucket in the
  `period_start` computation — for a control indistinguishable in operation from the one already
  there.

  **Dropping `LIFETIME` from the dropdown was the real risk, and it is refused.** It is the
  event-level DEFAULT every booth inherits, it is the `'0001-01-01'` sentinel the claim table
  already stores, and "five plays per ticket for the whole event" is the setting a two-day
  festival most obviously wants. A dropdown without it could not restore what a booth started
  with. (FR-187)

- **Q: FR-124 requires the booth list to show awarded-point totals, the award in force and the
  limit with its period. The design draws none of them. Where do they go?**
  → **A: Nowhere on the list, and no total anywhere. The header carries a FLAG, and the figures
  are read by opening Edit.**

  The list is the tenant list: booth, booth number, status badge, View. The DETAIL HEADER gains
  one thing the tenant header does not have — a marker saying this booth OVERRIDES the event's
  points. Not the value, just that there is one. An admin who needs the number opens Edit, where
  the switch and the two controls state it exactly (FR-187).

  **The awarded-point TOTAL is withdrawn, deliberately.** It is not relocated and not deferred:
  no booth surface renders one. The Activity tab lists every award this booth granted with the
  points beside it, which is the figure an organiser checks; a rolled-up total answers a
  different question that nothing in this feature asks. If one is wanted later it arrives as its
  own change, with a place drawn for it.

  **Why a flag and not the value:** "10, inherited" and "10, set here" are the two states FR-123
  requires be distinguishable, and a flag distinguishes them. Printing the resolved number on the
  header would put a second copy of a setting on a screen that cannot edit it, and a stale one
  the moment the event's default moves. (FR-124, FR-187, FR-188)

- **Q: `/admin/booths/[id]/users` is the last creation-only staff screen. Does it go now?**
  → **A: Yes, and the dead code behind it goes with it.** The page is DELETED in this change, not
  when `/admin/user-management` lands. The console can then create no staff account at all, which
  is the state FR-182 already accepted for tenants; there is now one accepted gap rather than one
  gap and one exception to it.

  **Four files, not one.** Deleting the page orphans `components/admin/staff/booth-staff.tsx`,
  and `components/admin/staff/tenant-staff.tsx` has been orphaned since the tenant page went on
  2026-09-04 — `tenant-detail-tabs.tsx` renders the read-only `tenant-staff-table.tsx` instead.
  With both wrappers gone, `components/admin/staff/staff-manager.tsx` — the component that
  carries the create, reset-password and deactivate controls FR-182 forbids on a roster — has no
  importer left. All four go, with their tests, the `route-modes.json` pin, their entries in the
  frontend client-component census, and `createTenantUser`/`createBoothUser` in
  `services/admin/staff.ts`.

  **The API endpoints stay.** `POST /admin/booths/:id/users` is how the acceptance suite arranges
  a game master (`frontend/__test__/support/staff.ts:209`), exactly as its tenant counterpart is.
  Removing the screen removes the console's ability to create staff; removing the endpoint would
  remove the system's, and take the suite's arrangement with it. (FR-182, FR-188)

### Session 2026-09-02

- **Q: How should an error reach the operator?**
  → **A: A toast at the top of the page.** Mounted on every staff surface, top-centre —
  an operator holds a phone one-handed with a visitor watching, and the bottom corner is
  under the thumb and behind the submit button. Field-level problems (an amount below the
  minimum, a rejected file) STAY inline beside the control they refer to; whole-operation
  failures toast. This had ONE exception — a spent booth allowance kept an inline notice,
  because it names the booth, the count and the period — and that exception was removed
  on 2026-09-03 with the notice itself. Every whole-operation failure now toasts,
  including that one; see FR-161 for what it costs. (FR-152)

- **Q: How should the amount field behave as the cashier types?**
  → **A: Cents-first, like a card terminal.** Digits shift in from the right, so
  `1000000` reads as `10.000,00`. There is no decimal key and therefore no decimal to
  mis-key — the 100× error a stray comma produces cannot be made. The cost is stated: an
  operator typing `50000` and meaning Rp50.000 gets `500,00`, which is wrong but visible.
  The field MUST also be clearable — deleting the last digits empties it rather than
  settling on `0,00`, because an operator who mis-keys has to be able to start again.
  Required is enforced by validation, not by refusing to let the box go empty. (FR-153)

- **Q: Should the proof upload offer camera and file separately?**
  → **A: One control, and it asks for the CAMERA.** `accept="image/*"` with
  `capture="environment"`. The plain-input version was tried first, on the reasoning that
  it lets the phone's own picker offer Camera beside the gallery; it was rejected on
  2026-09-03 in favour of going straight to the camera. The cost is accepted and stated:
  on most Android builds `capture` opens the camera DIRECTLY, so an operator who already
  photographed the receipt has to back out of it to reach their gallery. Photographing
  the visitor's phone screen is the job the panel describes, and this makes it one tap.
  (FR-081)

- **Q: How should the sale's confirmation dialog read? (design node 628-5168)**
  → **A: "Confirm Sales Details?" — WITHOUT the "Title:" prefix.** The design file
  carries that word as a label for the slot, not as copy, and it had already been
  transcribed into the product once. The amount is set in bold white inside the
  otherwise-muted sentence: this is the last moment a mistyped figure can be caught, and
  the eye must land on the number rather than read a paragraph to find it. A shield icon
  in a soft primary disc heads it; the two actions are equal-width, "Not anymore" on the
  event's dark ground and "Sure, let's go!" in the primary colour.

- **Q: How should the success dialog read? (design node 1777-2410)**
  → **A: A green-bordered card with a tick, "Success!", and the FR-088 sentence — no
  points figure and no button — dismissing itself after 3 seconds to the workspace home.**

  Three consequences follow, and each is deliberate:

  - **The timer is the only exit.** The design draws no control, and the modal sets
    `disablePointerDismissal` with no close button, so without the timer it is a hard
    lock on the till. It is not a flourish; the design does not work without it.
  - **It lands on `/tenant`, not `/tenant/scan`.** The scanner opens a live camera on
    arrival, and a dialog that closes by itself would drop the operator into a viewfinder
    they never asked for. Home carries "SCAN TICKET NOW", so the next customer is one tap
    away and the camera still opens on an intent. This narrows FR-085.
  - **The points figure is gone.** It was the one number this screen was permitted to
    state, and the design does not state it. FR-090 is unaffected — it forbids the
    AMOUNT, and the amount was never here.

  The green is its own token, deliberately not `--primary`: an event whose brand colour
  is green would otherwise make "confirm this?" and "done" look identical, on the two
  screens where confusing them costs the most. (FR-159)

- **Q: Where does the leaderboard's username come from?**
  → **A: A new `attendees.username`, stamped `{prefix}_{8 digits}` when the slot is
  created (migration 000025).**

  It came from nowhere: `attendees` carries `name`, `email`, `phone`, `dob` and a gender,
  and `users.username` belongs to STAFF accounts. The screen was deriving a handle from
  the email's local part, which leaks the address it was meant to replace and collides
  for two people at different domains.

  Four decisions:

  - **The prefix is PER EVENT and admin-set**, living on `event_point_settings` beside
    the point rules — the same per-event configuration of the same feature, seeded at
    event creation and edited on the same screen. `user` is the fallback, and it is the
    column's DEFAULT as well as the validator's, so an organiser with no opinion is never
    blocked by the field.
  - **Stamped at slot CREATION, not at checkout.** Every attendee row therefore has a
    handle from the moment it exists, so no reader handles a NULL and no later path can
    forget to fill it. The prefix is reached through the ticket type, because `attendees`
    deliberately carries no `event_id`.
  - **NOT unique, deliberately.** It is a display handle; the ledger keys on email and
    always did. A UNIQUE constraint would turn a random collision into a refused booking,
    which is a worse failure than two visitors sharing a label at one event.
  - **The prefix applies FORWARD.** Handles already stamped keep what they were given —
    a visitor who has seen their own handle should not find it renamed. That matches how
    every other setting on that screen behaves (FR-072).

  The prefix pattern `[A-Za-z0-9_-]{1,20}` is enforced three times on purpose: the
  column's CHECK makes it true, the service names the offending field so the message
  reaches the form, and the browser repeats it so the refusal arrives beside the box
  rather than as a 500. (FR-169)

- **Q: The admin console did not look like the Figma. Why, and what changed?**
  → **A: It never wore the staff palette.** The dark design is scoped to
  `body:has(.staff-theme)`, and `/admin` and `/super-admin` never carried that marker —
  so the console rendered in the light design system while its frames are dark. Both
  shells are now wrapped in `StaffTheme`, and `SidebarShell` was rebuilt to node
  1109-7764: labelled sections with icons, the active row in the event's colour on a wash
  of itself, an identity card at the foot, and a header carrying the page title, the theme
  switch and sign-out. *(This read "with a bar at its leading edge" until 2026-09-04; see
  the sidebar entries later in this session for why that bar was never in the design.)* Super Admin and Admin share it
  entirely — same layout, different destinations. (FR-166)

- **Q: What should the theme switch do, and what is the default?**
  → **A: Dark by default, light as a choice, and the OS is not consulted.** Every staff
  screen was designed dark and the acceptance suite asserts that ground colour; following
  the system setting would make the shipped appearance depend on the machine it is opened
  on, and the same run pass or fail on a CI image's preference. The staff palette was
  split for it: the brand mapping and radii apply to every staff screen, while the dark
  colours moved under `.dark`. The switch sits in both the console header and the
  operator bar. (FR-167)

- **Q: The collapsed sidebar looked wrong — off-centre icons, an overflowing header.**
  → **A: Three fixes, and the centring one is not obvious.** The rail centres its icons by
  ARITHMETIC rather than by `justify-center`: it is 48px wide, the group's own `p-2` takes
  8px a side, and the button collapses to exactly `size-8`. A `px-2` added to
  `SidebarContent` stole another 16px, so the button no longer fitted and every icon sat
  left of centre. The header hides outright when collapsed — a wordmark in a 48px rail
  overflows — and the footer card becomes its avatar inside a `SidebarMenuButton`, so it
  lands on the same centre line and recovers the name as that button's tooltip. Each nav
  label is wrapped in a `span`, because the rail collapses by hiding `span` children and
  a bare text node is not hidden. (FR-168)

- **Q: A wrong address inside a workspace showed the guest 404. Fix how?**
  → **A: A `not-found.tsx` AND a `[...missing]` catch-all in every workspace.** Both are
  needed, and knowing why matters because the obvious half-fix does nothing.

  Next resolves `not-found.tsx` up the segment tree, but only for a `notFound()` thrown
  by a page INSIDE that segment. A URL matching no route never enters the segment at all,
  so it renders the ROOT `app/not-found.tsx` — the guest page, with the site header and
  footer. A signed-in operator who mistyped an address was shown the public site and
  offered links to the event listing.

  The `not-found.tsx` files answer the first case; the catch-all answers the second by
  matching and immediately calling `notFound()`, which pulls the address back into the
  workspace's own layout. The catch-all sits alongside the single-segment ticket route
  without shadowing it: Next prefers the more specific match, so one segment is still a
  ticket code.

  **Dropping the root 404 and moving it under `(visitor)` was considered and rejected.**
  It does not remove the need for the catch-alls — an unmatched URL still reaches no
  segment — and it would make Next fall back to its unstyled built-in page for anything
  in no group at all, such as `/foo`. `app/(visitor)/not-found.tsx` already exists and is
  not what the root one duplicates.

  **The root 404 did give up its chrome.** It imported `SiteHeader` and `SiteFooter` so a
  mistyped URL still looked like this site — right while it was the only 404 anyone could
  reach, wrong once every area grew its own. It is now the last resort for addresses
  belonging to NO area, staff paths included, and dressing those in the guest site's
  chrome asserts they are part of the guest journey. `app/(visitor)/layout.tsx` already
  supplies that chrome to every visitor page, so nothing moved; this one stopped claiming
  a chrome it does not own. What it still owes is the way OUT, which is the part the
  acceptance suite pins. (FR-165)

- **Q: How should a date and time be entered? (design node 1583-314)**
  → **A: A `DateTimePicker` — shadcn's calendar for the date, a `<input type="time">`
  beside it.** It speaks the SAME `YYYY-MM-DDTHH:mm` string an
  `<input type="datetime-local">` produces, so it drops in where one was and no call site
  gains a timezone conversion: `toApiDateTime` / `toDateTimeLocal` already convert
  between that shape and the API's. An empty string means UNSET and stays reachable,
  because for the leaderboard window an empty bound is a real setting. Two things it must
  do that are easy to get wrong: the TIME survives a date change (the calendar hands back
  a `Date` at midnight, so passing it through wholesale silently resets an 18:00 end time
  to 00:00), and nothing goes through `Date.toISOString()` — that converts to UTC, so a
  local 09:00 in Jakarta would come back as 02:00 and only break for people off UTC.
  (FR-163)

- **Q: Should the Super Admin console have its own layout?**
  → **A: No — it is the SAME layout as `/admin`, differing only in where its links
  point.** Both already rendered `SidebarShell`; what differed was that the console
  excluded its login screen by comparing the pathname inside the chrome, which is what
  forced that chrome to be a client component. Its pages now sit in a `(workspace)` route
  group with `/super-admin/login` outside it — the structural version of the same check,
  and the move `/admin` had already made, leaving no exception to forget.

  **`not-found.tsx` had to move with them.** Left one level up it fell outside the group
  the layout wraps, so a missing record rendered with no sidebar and an admin mid-task
  was stranded. The acceptance suite caught that; nothing else could, because the thing
  that went wrong was a directory. (FR-164)

- **Q: The leaderboard is served from Redis. Should it share the cache's database?**
  → **A: No. db0 for the read cache, db1 for the ranking, and the API refuses to start
  if they are equal.**

  The two have OPPOSITE disposability, and one operation proves it. Everything in the
  read cache can be recomputed from Postgres on the next request, so `FLUSHDB` there
  costs latency and nothing else — that is Principle VII, stated as a rule. The ranking's
  sorted sets are not that: they are materialised once per window and then moved
  incrementally by each award, so flushing them drops every increment since. The totals
  come back WRONG rather than slow, and nothing reports it.

  Sharing one database would therefore make the operational move that is SAFE for the
  cache silently corrupt the leaderboard. Two databases make the blast radius match what
  is actually safe to lose.

  Refused rather than warned about, because a shared database is the exact failure the
  split exists to prevent and the one nobody would attribute to a config typo. A
  different SERVER counts as separation too — the guard is about them being the same
  store, not about the number. The two connections are also independent at start-up: a
  ranking that cannot be reached leaves the read cache running and the leaderboard
  deriving from the ledger, which touches no guest path. (FR-162)

- **Q: What should the game master see after pressing "GIVE POINTS & FINISH"?**
  → **A: The same confirmation dialog the till shows, dismissing itself after 3 seconds
  to the workspace home.** It used to be an inline green alert plus a "Scan the next
  ticket" button. The two workspaces do the same job, and an operator moving between them
  should not have to learn two endings.

  The modal moved to `components/operator/` for the reason `VisitorCard` and
  `BackHeading` live there: more than one workspace shows it, and what must not drift is
  what they share. The COPY is a prop — the till confirms a sale, the booth an award —
  while the timer, the absence of any control, and the green that is deliberately not the
  brand colour are fixed in the component so one cannot drift from the other. Like the
  till it lands on `/game-master`, not `/game-master/scan`: the scanner opens a live
  camera on arrival, and a dialog that closes by itself would drop the operator into a
  viewfinder they never asked for.

  **A SPENT ALLOWANCE does not use it** — it toasts instead (decided 2026-09-03, after
  the inline `LimitNotice` and the button-swap were both removed as off-design). This
  REVERSES the carve-out FR-152 made for it, and the cost is recorded rather than
  quietly dropped: the refusal names the booth, the count and the period, and a toast
  shows all of that for a few seconds instead of holding it on screen until the operator
  leaves. It is the one refusal an operator most needs to read. The alternative was
  worse — with the notice gone the message had nowhere to render at all, so the press
  would have done nothing visible.

  Two further consequences of removing the notice:

  - **The button stays and stays pressable.** It used to be replaced by "Scan the next
    ticket" once refused; with nothing else on the screen, hiding the only control would
    leave a dead page.
  - **The scan's own counts no longer pre-empt the press.** A `spent` flag derived from
    the scan used to hide the button before the operator could reach it. That was always
    the less truthful order — the API decides, and two operators scanning one wristband
    at the same instant would both have passed a check made in the browser. (FR-161)

- **Q: The booth panel no longer shows "games played". Intended?**
  → **A: Yes, removed 2026-09-03, and FR-097 is narrowed to match.** The field is still
  on the scan response and still summed on read, so a test now asserts it ABSENT — that
  is the only thing stopping it being restored by someone reading the DTO and taking the
  omission for an oversight.

- **Q: The helpdesk note is now hidden on the Super Admin's sign-in screen. Intended?**
  → **A: Yes.** There is nobody above a Super Admin to escalate to, so the note would
  tell the person who runs the deployment to contact themselves. The cost is stated
  rather than discovered: this is the one sign-in surface that now says nothing about
  recovery, so FR-020's "every surface" narrows to every surface with someone to
  escalate to. Its test asserts the ROUTE OUT — a human named, no self-service
  affordance — rather than the wording, because pinning the sentence verbatim made a
  copy edit look like a regression.

- **Q: Why does signing out always land on the Super Admin's login screen?**
  → **A: It was hard-coded, and it is now derived from the workspace. Sign-out also
  revokes.** Reported from the field.

  `logout()` redirected to `ADMIN_LOGIN_PATH` unconditionally, and one action serves
  five surfaces — the console, the Admin shell and all three operator headers. A cashier
  signing out was shown the Super Admin's screen and asked for credentials it would
  never accept. It was a leftover from the per-role login split: the gatekeeper was moved
  onto `loginPathFor` and this was not.

  Two decisions:

  - **The workspace is passed IN, not read from a cookie.** `logout` calls `endSession`,
    which deletes the workspace cookie, so reading it there would mean racing our own
    teardown and needing a fallback for a case that should not exist. Each layout knows
    its own prefix as a literal, so there is nothing to guess and no fallback hole. The
    cost is that `OperatorHeader` gains a required prop and four call sites change —
    which the type checker enforces rather than leaving to memory.
  - **Signing out now ENDS the session** (`POST /api/v1/auth/logout`, migration 000024).
    Deleting the cookie was the whole of it before, and the gap was recorded rather than
    hidden: a token copied before sign-out kept working until it expired. The revocation
    is best-effort on purpose — if the API is unreachable the cookies still go and the
    operator still lands on the login screen, because a sign-out that fails visibly and
    leaves someone signed in at a booth is worse than one that silently fails to revoke.
    It ends ONE session, deliberately: a colleague at another till must not be signed out
    by this one. (FR-160)

- **Q: The guest header's logo linked to `/events`. Removed?**
  → **A: Removed, and the cost accepted.** The acceptance suite refused it first — five
  scenarios, which is the gate working rather than a nuisance:

  - Four in `dead-ends.spec.ts` asserted a 404, a missing event and a missing order each
    still say whose site it is. They now assert the logo IMAGE; the "Browse events" exit
    beside them was always separate and still works.
  - `hydration.spec.ts` was USING the logo as its client-side hop to the listing. There
    is no longer any client-side link to `/events` inside a booking journey, because
    `SiteNav` hides itself there — so on every screen of a booking the header offers no
    way back, only the Help link. That is the accepted cost, decided 2026-09-03. The
    scenario now navigates by history and asserts, with a window sentinel, that both hops
    stayed in one document — a thing it previously took on faith from a `<Link>`.

  Note the ticket-validation entry this was grouped with had already gone under FR-140.
  The logo's link was a separate affordance pointing at `/events`, not at the removed
  ticket page.

- **Q: What is the full shape of the upload pipeline?**
  → **A: Presign, direct upload, then an object event onto a queue that verifies the file.**

  ```
  Frontend ──POST /tenant/upload-credential──▶ API   (auth, permission, validation, presign)
      │                                         │
      │◀────────── presigned POST ──────────────┘
      │
      └──── multipart POST (the bytes) ────▶ S3 / MinIO
                                               │
                                         object-created event
                                               │
                                               ▼
                                        Queue (Postgres)
                                               │
                                               ▼
                                     verify the real file type
  ```

  The first three hops already existed; the event, the queue and the verification are
  new. Four decisions fix the parts the diagram leaves open:

  - **"Scan" means verifying the REAL file type**, by reading the object's leading bytes
    and confirming they are a JPEG or a PNG. This closes a hole the presign cannot: the
    policy pins `Content-Type` from a value the CLIENT supplied, so a non-browser caller
    can upload anything at all under `image/jpeg`. No antivirus, no OCR — those were
    considered and are not this. (FR-156)
  - **The queue is a Postgres table**, fed by a MinIO webhook. Redis was rejected on
    Principle VII: the cache is disposable by rule, and a queue whose loss silently
    leaves objects unverified is not disposable. Doing the work inline in the webhook was
    rejected because a failed notification is then simply lost. The existing sweepers are
    the model for the worker. (FR-157)
  - **Thumbnails leave the pipeline entirely.** The reader is the OPERATOR, checking what
    they just attached before they submit — so the preview is rendered in the browser
    from the `File` it already holds. A queue cannot beat a local `blob:` URL to the
    screen, and nothing server-side ever displays a proof. (FR-158)
  - It extends this spec rather than opening a new one.

  **As built (migration 000023):** the queue IS the `uploads` table — `scan_state = 1`
  is the backlog — because Principle VI rules out a broker and the work item is a row
  that already exists. `POST /v1.0/objectstore/events` takes MinIO's notification behind
  a shared secret and is mounted outside every group, the same shape as the payment
  gateway's callback; it fails CLOSED when no secret is configured, since it enqueues
  work for an unauthenticated caller. A second sweeper drains the queue on a one-minute
  tick, separate from the orphan sweep because a landed object should be checked in
  minutes while the orphan window is a retention policy in hours. `Proofs.ReadPrefix` is
  the only method that ever moves object bytes into the API, and it is bounded to eight —
  the length of the longest signature it recognises.

  **Two failure modes are deliberately NOT verdicts.** An unreadable object and an
  unconfigured store both leave the row PENDING rather than rejecting it: a rejection
  deletes the object, so answering on the strength of a network blip or a missing setting
  would destroy evidence. **And a rejected proof does not unwind its sale** — the browser
  uploads and records inside one confirmation, so the notification can arrive after both.
  A sale is a financial record; reversing one because its evidence turned out to be a zip
  archive is a decision for a person, and `scan_state` is what makes it findable.

  **Unrelated to any of this, and the actual cause of the failure that prompted it:**
  `OBJECTSTORE_PUBLIC_BASE_URL` defaults to the endpoint the API DIALS
  (`backend/pkg/objectstore/minio.go`). A phone reaching the app through a tunnel is
  handed a presigned URL pointing at `objectstore:9000`, which it cannot resolve — the
  mint returns 200 and the upload dies on the next hop. It must be set to an address the
  browser can reach. No part of the pipeline above changes that.

- **Q: When should the payment proof actually be uploaded?**
  → **A: When the sale is confirmed, never when the file is picked.** Picking a file used
  to mint a credential and push the bytes to the object store immediately. Every till
  session an operator started and walked away from therefore left an `uploads` intent row
  and an object behind — precisely the orphan the sweeper exists to clean up, manufactured
  on purpose — and an operator who picked the wrong photo had already spent the upload
  before they could look at it. The order within the confirmation is forced and cannot be
  flipped: the sale cites an upload id, so the object must exist before the sale is
  recorded. The residue that remains is the honest one — an upload that lands and a sale
  that then fails leaves an unclaimed object, which is the case the sweep was built for,
  and it now happens only when a sale was genuinely attempted. (FR-155)

- **Q: The "attach the payment proof" notice is not in the design. Remove it?**
  → **A: Removed.** With it goes the only thing that explained the dead submit button to
  an operator whose amount is already valid. The rule is unchanged and still tested; what
  is gone is the explanation, and the proof panel's own heading is what carries it now.

- **Q: What should the visitor card be built from?**
  → **A: shadcn's Accordion, matching design node 628-4953.** It was hand-rolled first.
  The accordion brings what is easy to omit and hard to notice missing — `aria-expanded`,
  `aria-controls`, keyboard handling, a reduced-motion-aware transition. The design's cyan
  accent applies to the card border, the avatar, the ticket line and the chevron.

- **Q: The card and the scan frame have a coloured glow in the design. Where does
  that colour come from?**
  → **A: The palette, never a literal.** Both glows are now written as a
  `color-mix` over the token that already colours the border beside them —
  `--highlight` for the visitor card, `--primary` for the scan frame. The scan
  frame had `rgba(203,28,79,.45)` hard-coded, which is the crimson FALLBACK: any
  event with another primary colour got a correctly-coloured border sitting
  inside a crimson halo. A shadow is a colour like any other and belongs to the
  palette. (FR-154)

- **Q: Should the gate keeper follow the same shape as the tenant and game master?**
  → **A: Yes — scan, then a status screen with an action.** The gate keeper gets the same
  operator chrome, the same camera-only scanner (FR-146, FR-147) and the same
  `/gate-keeper/{ticket_code}` route (FR-145). *(2026-09-11: the gate is the one workspace
  that reopens its camera without a press, and only where the permission is already granted —
  FR-146. It scans continuously, so the alternative is a tap per visitor. 2026-09-14: withdrawn —
  the gate now lands with the camera closed after its success dialog, like the till and booth.)* That screen SHOWS the ticket's status and
  carries a button that updates it. *(2026-09-14: the screen now renders ONLY an admissible
  ticket; every refusal stays on the scanner as a toast — see that session and FR-151.)*

  This resolves a divergence that was recorded rather than resolved earlier the same day:
  the gate keeper had kept manual entry because it had no design, and its scanner fed an
  action directly rather than navigating. Splitting it into a read and an action is also
  what makes the route safe — the page only READS the status, and the admission is a button
  press, so a refresh, a prefetch or a restored tab cannot admit anybody. (FR-151)

- **Q: Should the tenant and game-master ticket screens move to path parameters?**
  → **A: Yes.** `/tenant/transaction?ticket=CODE` becomes `/tenant/[code]`, and
  `/game-master/award?ticket=CODE` becomes `/game-master/[code]`. The segment carries the
  ticket **CODE**, not a database id: the code is what the QR encodes and what a scan
  resolves, and an id in the URL would be a second identifier for one thing. (FR-145)

- **Q: The scan design shows only a viewfinder. Does the manual code entry go?**
  → **A: Yes — camera only.** The scan surface offers no way to type a code. *(It opened the
  camera on arrival until 2026-09-11; it now opens it from the press, on the workspace home,
  because Chrome remembers a refusal forever — see FR-146.)* **Two consequences are accepted deliberately**: an operator whose
  camera is denied, missing or broken cannot work at all, with no in-product fallback; and
  the acceptance suite can no longer drive the flow by typing, so it drives a real decoded
  scan through Chromium's fake video capture instead. (FR-146, FR-147)

- **Q: Where does the primary colour come from on a screen that has no session yet?**
  → **A: The design's crimson is the fallback; the event's colour overrides it.** `#cb1c4f`
  is the default everywhere, and `events.brand_primary_color` replaces it once a session
  names an event. A login screen therefore always looks deliberate, and an event that sets
  no colour is indistinguishable from one that has not been reached yet. (FR-148)

- **Q: How far does the dark treatment reach?**
  → **A: Every staff workspace.** Tenant, Game Master, Gate Keeper and Admin all adopt it,
  including the Super Admin console. **The guest journey stays light** — it has its own
  designs and its own acceptance coverage asserting its appearance, and FR-103's promise
  that the purchase flow is untouched by this feature is easier to keep than to re-establish.
  Only tenant and game-master have designs; the other staff surfaces adopt the same tokens
  without a mockup to follow. (FR-149)

- **Q: Is the staff credential a 6-digit PIN or a password, and should every workspace have
  its own sign-in screen?**
  → **A: A 12-character password, on ONE generic static login page.** Two corrections in one.

  **The credential.** The API has always issued a **12-character** password from
  `randcode`'s unambiguous alphabet (`23456789ABCDEFGHJKLMNPQRSTUVWXYZ` — no O/0, no I/1),
  because it is read aloud or written on a slip and handed over. The Tenant and Game Master
  sign-in screens rendered a **6-slot, digits-only** entry, so those two roles **could not
  type their own credential at all** — not a wording problem but a defect that made two of
  the five workspaces unreachable through the UI. The design's "Enter your 6-digit PIN"
  placeholder is stale copy; its `PASSWORD` field label is the accurate part. The PIN input
  is removed outright rather than widened, so there is no second way to type a secret.

  **The page.** One login route **per workspace**, each **static**, all rendering one shared
  component. The routes stay separate because each NAMES the role it admits — "Please log in
  to access your game master" — and a single generic page cannot: it does not know which role
  is about to sign in, and the role is what signing in establishes. The path grants nothing;
  opening `/admin/login` makes nobody an admin.

  *(This settled in two steps. A single generic `/login` was built first, then reversed once
  the consequence was visible: role-specific wording is impossible on a page that knows no
  role. The record is kept because the second answer only makes sense next to the first.)*

  All five are now **static**, where they were dynamic before. `next` and `reason` are read in
  the BROWSER behind a Suspense boundary rather than from `searchParams` on the server, and
  three of them additionally needed a `(workspace)` route group so the login screen escapes a
  layout whose cookie read was opting it out of prerendering — and whose sidebar was wrapping
  a signed-out visitor in destinations they cannot reach.

  The button reads **"Let's get started!"**, matching the design. (FR-016, FR-032, FR-036,
  FR-045)

- **Q: Should the transaction amount be stored after all?**
  → **A: Yes — stored, never shown, still never logged.** This **reverses FR-090's storage
  ban**, which is a design pillar rather than a detail, so what replaced it is stated
  precisely: `tenant_transactions` gains ONE amount column; **no API returns it and no screen
  displays it**; and the prohibition on it reaching any log, metric or trace **stands
  unchanged**. Those are different exposures. A column is access-controlled, auditable and
  deletable; a log line is copied to wherever logs ship and read by anyone with dashboard
  access. Keeping the figure out of the second while allowing the first is the whole point of
  the distinction. The consequence worth naming: "the organiser cannot see revenue" is no
  longer a property of the data model. It is now a property of the API surface, which is a
  weaker guarantee held by a smaller number of decisions. (FR-090, FR-104, FR-122, SC-006)

- **Q: Who validates a ticket, and does the public ticket page survive?**
  → **A: The Gate Keeper validates; the public page and its API are removed.** A visitor
  MUST NOT be able to validate their own ticket. `/tickets` and `/tickets/:code` are deleted
  outright, and so is the unauthenticated `GET /api/v1/tickets/:code` behind them — deleting
  only the page would leave the same capability reachable without a UI, on an
  unauthenticated endpoint with no remaining caller. Nothing else depends on it: the QR
  encodes the **bare ticket code**, not a URL, so the e-ticket email and the PDF are
  unaffected. This **reverses A-02**: the Gate Keeper's validation console is now in scope
  for this feature rather than deferred. (FR-140 to FR-144)

- **Q: Does the Super Admin keep the ticket validation it has today?**
  → **A: Yes — both roles validate.** The Gate Keeper validates within their **own event**;
  the Super Admin keeps today's console (spec 003) as the cross-event operator. Nothing is
  removed from an existing surface, so `admin-console.spec.ts`'s validation scenarios stand
  as they are and FR-038's "without loss of any capability" is preserved. (FR-142)

- **Q: What happens when a Gate Keeper scans a ticket that is already used?**
  → **A: Refused, and the response says when it was used.** A ticket passed back over a
  fence is the case this exists to catch, so the refusal has to be visible and actionable at
  the gate rather than a silent success. Idempotent re-acceptance was rejected for admitting
  two people on one ticket while reporting nothing. (FR-143)

- **Q: Should `proof_uploads` become one general `uploads` table that brand assets share?**
  → **A: Yes.** `proof_uploads` becomes `uploads`, `transaction_id` becomes `ref_id`, and the
  foreign key to `tenant_transactions` is dropped — a column that must point at a transaction
  *or* an event cannot be constrained to one of them. FR-060 already required brand assets to
  use the same upload MECHANISM as proofs; this extends that to the same metadata table, so
  there is one lifecycle, one sweeper and one place object metadata lives. The cost is stated
  rather than hidden: dropping the FK also drops its `ON DELETE RESTRICT`, so the database no
  longer refuses to delete a transaction that still has proofs attached. (FR-060, FR-091 to
  FR-095)

- **Q: With `ref_id` no longer a foreign key, how does a row say what kind of upload it is?**
  → **A: A `type_id` column referencing a new `master_upload_type` table**, and `ref_id` stays
  a **UUID**. The PAIR identifies the owner: a proof is `(TENANT_PROOF, transaction_id)`, a
  banner is `(EVENT_BANNER, event_id)`. The master table follows `master_social_media` exactly
  — `smallint GENERATED ALWAYS AS IDENTITY`, **seeded ids fixed as a schema contract**,
  `is_active` to retire a type rather than deleting the row, `created_by` = `'SYSTEM'`.
  Encoding the type inside `ref_id` as `<type>_<uuid>` was considered and rejected: it stores
  the same fact twice with nothing keeping the two in step, it forfeits the UUID type and
  index, and it buys no unique-index simplification because **one transaction may carry
  several proofs**, so `ref_id` is not unique for proofs under any encoding. (FR-091, FR-093)

- **Q: When an admin uploads a banner, at what point is `ref_id` filled in?**
  → **A: Only when the change is saved**, exactly as a proof is claimed by a sale. It is minted
  NULL, the object is uploaded, and the reference is written when the admin commits. This keeps
  `ref_id IS NULL` the **single orphan test for every type**, so one sweeper rule covers proofs
  and brand assets alike and an admin who picks a file then walks away leaves nothing behind.
  Setting it at mint time — tempting, since the event id is already in hand — would make brand
  rows permanently non-NULL and therefore invisible to the sweep. (FR-095)

- **Q: An event has one current banner. How does replacing it work?**
  → **A: One live row per `(type_id, ref_id)`, enforced by a partial unique index**, with the
  superseded row deleted and its object removed from the store after the transaction commits.
  That makes FR-064's "no unreferenced object behind" a database constraint rather than a
  discipline. The index is **partial and type-scoped**: it applies to the brand types only,
  because a tenant sale legitimately carries several proofs. (FR-064)

- **Q: One table now holds private proofs and public brand assets. How does a read path know
  which is which?**
  → **A: Derived from the type, in code — never stored on the row, and never read from the
  master table.** The type decides the object-key prefix at mint time, and the bucket policy on
  that prefix is what actually enforces access. A stored `visibility` column, or a
  `master_upload_type.is_public` flag, would be a second source of truth that can disagree with
  the first — and a master table invites exactly that. The failure mode is a payment proof
  served publicly, so the mapping stays in
  application code. (FR-061, FR-094)

- **Q: Should `event_id` and `tenant_id` stay as their own columns alongside `ref_id`?**
  → **A: No — they are dropped, leaving `ref_id` as the table's only identifier.** Three id
  columns was one too many. What `ref_id` means is settled by the same stroke: it is **what
  CLAIMED the upload**, not who owns it — a transaction id for a proof, an event id for a brand
  asset. The distinction is not cosmetic. "Who owns this" is known when the credential is minted
  and is therefore never NULL, so putting it in `ref_id` would blind the orphan sweep (FR-095) and
  leave a sale unable to name its own proofs, which `contracts/http-api.md` returns as an array.
  Nothing is lost by dropping the two columns: the event and the tenant remain in the
  server-chosen object key, which is what the storage prefix policy reads anyway. The cost is
  that FR-093's and FR-094's "staff of the owning event" check now RESOLVES the event from the
  type — for a brand asset `ref_id` is the event; for a proof it is reached through the
  transaction — instead of reading a column. (FR-091, FR-093, FR-094, FR-095)

- **Q: Should a booth's award limit reset on a period rather than counting forever?**
  → **A: Yes — every limit carries a reset period of LIFETIME, DAY, WEEK or MONTH.** "5 games per
  day" means the allowance is spent for that day and available again the next. LIFETIME is the
  behaviour that exists today and stays expressible, as an explicit enum member rather than as
  another NULL: this row already carries two nullable columns whose NULLs mean opposite things,
  and a third would compound a trap the schema comments already warn about. (FR-071, FR-100)

- **Q: When exactly does a period roll over?**
  → **A: At midnight Asia/Jakarta** — a calendar day, a Monday-start week, or a calendar month in
  that zone. It is a fixed application zone rather than a per-event one, because `events` carries
  no timezone and adding one would put a timezone picker on event setup before this feature could
  work at all. Asia/Jakarta is not an arbitrary pick: it is the zone every displayed time in this
  product is already rendered in (`internal/notification/time.go`, and the acceptance suite
  asserts a WIB suffix), so an admin setting "5 per day" and a visitor counting their games agree
  on when tomorrow starts. **The server runs `TZ=UTC`**, so this conversion is explicit and
  must not be left to the process clock — a UTC boundary would reset allowances at 07:00 WIB,
  during an event. (FR-071)

- **Q: Is the event configuration a DEFAULT that a new booth copies, or a GLOBAL that a booth
  overrides?**
  → **A: A global that a booth overrides**, for all three settings — points, limit and reset
  period. This CHANGES the limit's behaviour: it was copied at creation, so an event-level edit
  never reached an existing booth. Now a booth that overrides nothing follows the event, and
  FR-072's "forward only" narrows accordingly — a change still never re-evaluates an award
  already granted, but it does move what every non-overriding booth grants next. The points
  override already worked this way, so the three settings now behave alike rather than two of
  one kind and one of another. (FR-070, FR-071, FR-072)

- **Q: With a blank booth limit now meaning "inherit", how does a booth say "unlimited"?**
  → **A: An explicit mode — INHERIT, UNLIMITED or FIXED** — with the number read only when
  FIXED. The alternative considered and rejected was a sentinel: `0` for unlimited, which would
  invert the meaning of a value the current CHECK rejects precisely because "zero would be a
  booth that can never award". The mode column is the same shape as the period decision above,
  and for the same reason: name the state rather than overload a NULL. (FR-071)

- **Q: Where does the rename land, given migration 000021 created `proof_uploads` on this same
  unmerged branch?**
  → **A: Edit 000021 in place.** The table was introduced by this feature and has never
  shipped, so rewriting it leaves one coherent migration instead of a table created and
  immediately renamed. Every development database needs a down-then-up through 000021, and the
  cycle is verified against real PostgreSQL as the other migrations in this feature were.
  `SCHEMA.md` moves in the same commit, per the standing rule. (D-02)

---

## ✅ Governance Prerequisite — SATISFIED (Constitution v6.9.0, 2026-08-31)

> ✅ **THE SECOND PREREQUISITE IS ALSO SATISFIED, as of 2026-09-04.** Everything below concerns
> Constitution v6.8.0–v6.9.0 and is shipped. One more was needed and has since landed: showing
> a per-sale AMOUNT on the tenant Overview (FR-090, FR-122, SC-006, FR-180) was forbidden by
> **Principle XI** at v7.0.0, and **Principle XI is now at v8.0.0**, admitting exactly one
> reader — an event Admin's view of one tenant's own sales, one row per sale, never aggregated.
> `PRD.md`, `ARCHITECTURE.md` and `SCHEMA.md` moved in that same change, as AGENTS.md requires.
> Those four revisions are in force and may be implemented.
>
> **What that amendment does NOT permit**, because it is the whole of what still keeps takings
> invisible: any aggregate over amounts — a revenue figure, a total, an average, a roll-up — on
> that surface or any other; another tenant's amounts; or an amount to a non-Admin.
>
> **Recorded because it compounds:** this was the SECOND weakening of the same bullet in three
> days. v6.8.0 discarded the figure in flight (absence of a column). v7.0.0 stored it (absence
> of a reader). v8.0.0 shows it in one place (the shape of one response). A third proposal
> should be read as a pattern, not judged only on its own merits. The heading immediately below
> names v6.9.0 and is left as the historical record of what that version resolved.

This feature could not be built under Constitution v6.7.0: four rules forbade it outright.
**The amendment has landed.** Rather than granting four exemptions, v6.8.0 admits the feature
and adds **Principle XI (Points as an Append-Only Ledger)**, which binds it more tightly than
the blanket bans did.

| # | Rule under v6.7.0 | How v6.8.0 resolved it |
|---|-------------------|------------------------|
| 1 | **Principle VI** named `loyalty points`, `leaderboards` and `multi-organizer` as out of MVP scope. | All three leave the list as a **bounded carve-out**. Still barred without a further amendment: spendable, redeemable, transferable or expiring points; monetary value attaching to a point; a visitor-facing account; and a second organiser *tenancy*. |
| 2 | **Principle I** fixed a closed domain set, enforced at `backend/cmd/api/architecture_test.go:18`. | The set gains `auth` and `points` and stays closed. Tenant/Booth placement is left to architecture, since Principle II governs the boundary either way. |
| 3 | **Principle X** permitted browser fetching only against this application's endpoints, and admitted no write path but a server action. | One further destination is admitted: a direct object transfer under a server-minted, time-limited, single-purpose credential scoped to one key, type and size. The row giving those bytes meaning is still written by a server action; an unreferenced object must be unreachable and swept. |
| 4 | **Technology Stack Requirements** carried an explicit **"No object storage"** rule — a hard prohibition, not merely silence. | Replaced by "Object storage, admitted narrowly". Everything the old rule protected is restated and NOT relaxed: on-demand QR generation, empty `tickets.qr_code_url`, `events.banner_url` as a plain string with no upload endpoint. |

### Checked and deliberately unchanged

- **Principle VII** (cache) **was** amended, in v6.9.0, once the leaderboard's read cost was
  described precisely. Per-email point totals and the ranking over them join the enumerated
  cacheable surfaces, and incremental update on commit is admitted for that surface alone —
  as a cache, not a second store. Four constraints keep it one: update after commit and
  outside the transaction, every total rebuildable from the ledger, a reconciliation that
  reports drift, and the ledger winning any disagreement (FR-128, FR-135 to FR-139). Separately,
  the new brand-colour column is a new *write path* to `events`, already on the list, so the
  existing invalidation duty covers it (FR-058).
- **Principle VIII** (acceptance coverage): accepted in full (FR-115 to FR-118), never a conflict.
- **Principle IX** (throttling): satisfied by FR-032 and FR-033 as written.

### What Principle XI now requires of this feature

Several spec requirements are no longer merely this spec's choices — they are constitutional:
the ledger is the record (FR-104) and a balance is its sum (FR-106); entries are never edited
and corrections are compensating entries (FR-105); exactly three sources may move points and
the purchase journey is not one of them (FR-103); every entry names its author (FR-104);
rankings derive from the ledger (FR-128); the transaction amount is stored on the transaction
but never on the ledger and never in a log (FR-090);
and concurrency is enforced by the database rather than by read-then-write (FR-100, FR-107).

**Next**: `/speckit-plan`.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Scoped staff sign-in and role routing (Priority: P1)

A person who has been given a role signs in with the username and password issued to them —
a cashier at a tenant, an operator at a booth, an event admin, a gate keeper, **and the Super
Admin, who signs in the same way** *(revised 2026-09-08; they used to be the one email sign-in,
and FR-007 withdrew that)*. The system resolves which role they hold and which tenant, booth or
event they hold it on, and lands them in the one workspace that role owns.

**Why this priority**: Every other story is gated on knowing who the signed-in person is and
what they act on behalf of. Nothing else can be built or tested first.

**Independent Test**: Create one event with two tenants and one booth, one user under each.
Sign in as each. Confirm each reaches only its own workspace, sees only its own
tenant's or booth's context, and that a direct request for another role's workspace is
refused before any of that workspace's content is transmitted.

**Acceptance Scenarios**:

1. **Given** a user attached to Tenant "Uwell" on Event A, **When** they sign in with the
   username and password issued to them, **Then** they arrive in the tenant workspace, and
   both the event name and the tenant name "Uwell" are shown to them.
2. **Given** that signed-in tenant user, **When** they request the game master workspace
   directly, **Then** the request is refused and no game master content is transmitted.
3. **Given** a user attached to Tenant "Uwell", **When** they attempt to record a transaction
   on behalf of Tenant "Kopiku" on the same event, **Then** the request is refused.
4. **Given** a signed-out visitor, **When** they request any staff workspace, **Then** they
   are sent to that workspace's sign-in screen without any protected content being
   transmitted.
5. **Given** a user whose role was revoked, **When** they present a credential issued before
   the revocation, **Then** the very next request is refused — with no window in which it is
   still honoured.
6. **Given** a person who administers two events, **When** they sign in, **Then** they are
   never asked to choose one: they hold a separate username per event, and each resolves to a
   single event (FR-008, A-25).
7. **Given** a tenant or game master user, **When** they sign in, **Then** they are never
   asked to choose anything, because their username resolves to exactly one account attached
   to exactly one tenant or one booth.
8. **Given** the Super Admin, **When** they sign in with their **username** and password
   *(revised 2026-09-08 — there is no email sign-in in the system)*, **Then** they reach the
   super-admin workspace and are not required to select an event.
8a. **Given** any sign-in surface, **When** an **email address** is presented instead of a
   username, **Then** it is refused, and the refusal discloses nothing about whether any
   account exists (FR-018).
8b. **Given** an administrator who existed before the username-only change, **When** they sign in
   with the username derived from their email local part and their **unchanged** password,
   **Then** they reach the super-admin workspace (FR-012).
9. **Given** a tenant username, **When** it is presented to the Admin or Super Admin sign-in
   surface, **Then** it is refused, and the refusal discloses nothing about whether the
   username exists.
10. **Given** a Tenant that has been deactivated, **When** any of its users signs in, **Then**
    they are refused, even though their own account is still active.

---

### User Story 2 - Tenant cashier records a sale and credits visitor points (Priority: P1)

A cashier at a merchant tenant scans a visitor's e-ticket, sees who the visitor is, enters
the amount the visitor spent, attaches a photo of the payment proof, confirms, and the
visitor is credited the points the event's rule awards. The sale is recorded against the
tenant, not merely against the cashier.

**Why this priority**: This is the feature's revenue-adjacent core and the flow the attached
API contract describes. It is the reason the tenant role exists.

**Independent Test**: With one event, one tenant, one cashier, one point rule and one issued
ticket, drive the whole flow in a browser: scan (or key in) the ticket, enter an amount,
attach an image, confirm, and verify the visitor's balance and the ledger both moved by the
amount the rule predicts and that the entry names the tenant.

**Acceptance Scenarios**:

1. **Given** a signed-in cashier on the scanner screen, **When** they press "SCAN TICKET NOW"
   and present a ticket belonging to their event, **Then** the transaction form opens showing
   the visitor's name and ticket identifier.
2. **Given** the same scanner, **When** an unrecognised code, a revoked ticket, or a ticket
   belonging to a different event is presented, **Then** an "Invalid Ticket" message is
   shown, and the amount-entry step is not reachable.
3. **Given** the transaction form, **When** the cashier expands the visitor detail toggle,
   **Then** the visitor's registered email is disclosed, or a placeholder when the ticket
   carries none.
4. **Given** the transaction form, **When** the entered amount is below the event's minimum
   transaction amount, **Then** the submit control is disabled and an inline explanation of
   the minimum is shown.
5. **Given** a submission below the minimum sent directly to the API, bypassing the browser,
   **When** it is received, **Then** it is refused — the disabled control is not the
   enforcement.
6. **Given** a valid amount, **When** the cashier attaches a JPG, JPEG or PNG of at most
   5 MB from the "Select Document" area, by camera or by device gallery, **Then** the file is
   accepted; any other type or a larger file is rejected with a reason before submission.
7. **Given** a complete form, **When** the cashier presses "SEND & GIVE POINTS", **Then** a
   confirmation dialog reads "Confirm sale of Rp[amount] and award points to [visitor name]?"
   and offers "Not anymore" and "Sure, let's go!".
8. **Given** that dialog, **When** the cashier presses "Not anymore", **Then** nothing is
   recorded, no points move, and the form retains what was entered.
9. **Given** that dialog, **When** the cashier presses "Sure, let's go!", **Then** the
   transaction is recorded against their tenant, the points the rule awards are credited, a
   success message reading "The transaction has been saved and the points have been credited
   to the visitor's account" is shown, and the workspace returns to the scanner.
10. **Given** the shipped default rule (step Rp10.000, 10 points per step), **When** the
    cashier submits Rp12.000, **Then** exactly 10 points are credited; **and when** they
    submit Rp25.000, **Then** exactly 20 points are credited.
11. **Given** a submission whose recording fails, **When** the failure is reported, **Then**
    no points are credited, no ledger entry exists, and the cashier is told the transaction
    was not saved.
12. *(added 2026-09-14)* **Given** an event whose leaderboard window runs 07:00–16:00, **When**
    a cashier scans an admitted ticket at 16:05, **Then** they stay on the scanner with a toast
    naming the window; **and when** a ticket scanned at 15:59 is submitted at 16:01, **Then**
    the sale is refused, nothing is recorded and no points move (FR-275).

---

### User Story 3 - Booth operator credits a fixed activity award (Priority: P2)

A game master running an activity at a booth scans a visitor's e-ticket and awards that
booth's fixed point value. There is no amount to enter and no payment proof to attach. How
many times one booth may award one visitor is set per event.

**Why this priority**: It reuses the scan-and-credit spine proven by User Story 2 with a
simpler award path, so it delivers a second operator surface at a fraction of the cost —
but it is not the flow with money attached.

**Independent Test**: With one event, one booth, one operator, and one issued ticket, scan
the ticket and confirm the booth's award is credited and appears in the ledger attributed to
both the operator and the booth; then scan again and confirm that booth's award limit applies.

**Acceptance Scenarios**:

1. **Given** a signed-in booth operator, **When** they scan a valid ticket for their event,
   **Then** the visitor's name, the ticket identifier, the booth name and the award that will
   be granted are shown.
2. **Given** that confirmation, **When** the operator confirms, **Then** the award is
   credited and a ledger entry attributed to that operator and that booth is written.
3. **Given** an invalid, revoked, or foreign-event ticket, **When** it is scanned, **Then**
   an "Invalid Ticket" message is shown and no award is possible.
4. **Given** a booth that overrides the event's default award, **When** its operator awards a
   visitor, **Then** the booth's own value is credited, not the event default.
5. **Given** a booth whose award limit is 1 and a ticket it has already awarded, **When** any
   operator *of that same booth* scans that ticket again, **Then** the ticket still resolves as
   valid, the award is refused with a message naming the limit, no ledger entry is written, and
   the balance is unchanged.
6. **Given** a booth whose award limit is set to unlimited, **When** it awards the same ticket
   repeatedly, **Then** every award is credited.
7. **Given** two booths each with a limit of 1 and a ticket already awarded by Booth X,
   **When** Booth Y scans that ticket, **Then** the award is granted, because the limit is
   counted per booth.
8. **Given** a booth staffed by three operators and an award limit of 1, **When** a visitor
   presents one ticket to each operator in turn, **Then** only the first award is credited.
9. **Given** a booth with a limit of 1 and 5 tickets that all carry the **same** holder email,
   **When** each ticket is presented in turn, **Then** all 5 awards are credited and all 5 land
   on that one email's balance — the limit bounds a ticket, not a person (A-34).
10. **Given** a booth with a limit of 1 and 5 tickets that carry 5 **different** holder emails,
    **When** each ticket is presented in turn, **Then** all 5 awards are credited and each
    lands on its own email's balance — 5 separate competitors, one award each.
11. **Given** a Booth that has been deactivated, **When** its operator attempts an award,
    **Then** the award is refused.
12. *(added 2026-09-14)* **Given** an event whose leaderboard window has not opened or has
    closed, **When** a booth operator scans an admitted ticket, **Then** they stay on the
    scanner with a toast naming the window, and an award submitted after the window closes is
    refused without consuming the booth's allowance (FR-275).

---

### User Story 4 - Event admin configures tenants, booths, rules and branding (Priority: P2)

The admin of an event creates the tenants and booths that operate at it, chooses how a sale
converts into points — either a step amount and points-per-step, or a list of threshold rules
(FR-211) — sets the default booth award and any per-booth override, sets each booth's award limit,
sets the points and limit for social-media submissions, and sets the event's brand primary colour.

**Extended 2026-09-11 (FR-228–FR-233).** The same admin now also **runs the event itself**: they land
directly on their own event's detail page — no list, no picker — and manage it through one tab set
covering the event's own details, its terms and content, social media, tickets and packages, brand
colour and the visitor handle prefix, plus **its own fees**. They read that event's orders and
attendees as pages of their own. Two things are not theirs: **deleting the event**, and editing the
**global** fees the Super Admin sets, which apply to every event and which they can see but not
change.

Their orders and attendees pages each carry a **summary**: how many orders sit in each status, and
how far admission has got. The two count different things on purpose — the first counts transactions
including free registrations, the second counts only people holding an issued ticket.

**Why this priority**: User Stories 2 and 3 are inert without an admin to create the tenant
or booth they belong to. It is P2 only because a seeded fixture can stand in while Stories
1–3 are proven.

**Independent Test**: Create a tenant and a booth, change the step amount and the brand
colour, then run one sale and one booth award and confirm both match the new configuration
and the workspaces render in the new colour.

**Independent Test for the 2026-09-11 extension**: Set a global fee and an event-specific one, book on
two events, and confirm each order carries the globals plus only its own event's fee. Then sign in as
that event's admin and confirm they land on the detail page, can edit their own fees but not the
global rows, and are refused deleting their own event **at the API** as well as on screen.

**Acceptance Scenarios**:

1. **Given** an event admin, **When** they create a Tenant and then a user under it, **Then**
   that user can sign in and record sales attributed to that tenant only.
2. **Given** an event admin on the point configuration screen, **When** they save a valid
   rule, **Then** awards granted after that moment use it and awards already granted are
   untouched.
3. **Given** an event admin, **When** they set the brand primary colour, **Then** the tenant
   and game master workspaces for that event render their primary elements in that colour,
   every other event is unaffected, and any cached event list reflecting the change is
   refreshed.
4. **Given** an event admin, **When** they attempt to save a step amount of zero, a negative
   points-per-step, a negative award, an award limit below 1 that is not "unlimited", a rule with a
   negative transaction value or negative reward points, or a negative social-media award or limit,
   **Then** the save is refused with a reason naming the offending value.
5. **Given** an event with no brand colour set, **When** an operator workspace renders,
   **Then** it falls back to the product's default primary colour rather than failing.
6. **Given** a newly created event, **When** an admin creates a tenant and a booth and their
   users sign in before the configuration is touched, **Then** the seeded defaults are already
   in force and both flows work.
7. **Given** a tenant sale that credited a visitor, **When** the event admin voids it from the
   tenant's Overview list, **Then** the visitor's balance falls by exactly the points that
   sale awarded, the leaderboard reflects it live, the original sale and its ledger entry are
   both still present, a compensating admin adjustment naming that admin has been appended,
   and the row no longer appears in the Overview list.
8. **Given** a sale that has already been voided, **When** the admin attempts to void it
   again, **Then** the attempt is refused and the visitor's balance is unchanged.
9. **Given** an event in `CONDITIONS` mode with rules "> Rp20.000 → 20 pts" and
   "> Rp30.000 → 30 pts", **When** a cashier records a Rp35.000 sale, **Then** the visitor is
   credited **30** points — the highest matching reward, not 50 and not 20 — and the ledger entry
   records 30.
10. **Given** that same event, **When** a cashier records a Rp5.000 sale that matches no rule,
    **Then** the sale is RECORDED with a zero-delta ledger entry and the balance is unchanged.
11. **Given** an event in `MULTIPLY` mode at Rp10.000 → 10 points, **When** sales of Rp15.000,
    Rp19.999 and Rp20.000 are recorded, **Then** they credit 10, 10 and 20 points respectively.
12. **Given** an event in `MULTIPLY` mode, **When** the admin switches to `CONDITIONS`, adds rules,
    applies, then switches back to `MULTIPLY`, **Then** the step amount and points-per-step they
    left are unchanged and in force again, and the rules they added are still there on switching
    forward.
13. **Given** an event admin with unsaved edits on the Point Management screen, **When** they press
    **Discard**, **Then** no part of the configuration changed and the next sale is priced by what
    was in force before; **When** they press **Apply Changes** instead, **Then** the whole change —
    mode and rules together — takes effect at once.
14. **Given** a tenant sale of Rp1, **When** it is submitted, **Then** it is ACCEPTED and recorded
    (there is no minimum, FR-068 withdrawn); **When** a sale of Rp0 or a negative amount is
    submitted, **Then** the API refuses it as malformed.
15. **Given** a global fee `PPN 11%` created before an event exists, **When** an admin creates a new
    event, adds a ticket type and a guest books on it, **Then** the order carries the `PPN (11%)`
    line and `total_amount` is `subtotal + 11%` — on an event whose own fee list is empty and which
    did not exist when the fee was created.
16. **Given** event A with an event fee `Service 5%` and event B with none, **When** the same ticket
    quantity is booked on each, **Then** A's order carries the global lines **plus** `Service (5%)`,
    B's carries the global lines only, and neither carries the other's line.
17. **Given** an event with no fees of its own, **When** a guest books on it, **Then** the order is
    priced `subtotal + active global fees` — not its subtotal alone — and the event's Fee tab
    presents its empty event-fee list as a priced state rather than as an error or a
    misconfiguration.
18. **Given** an active global fee named `PPN`, **When** anyone attempts to create a second **global**
    fee of that name, **Then** it is refused. (Without this every event in the product silently
    double-charges PPN from that moment.)
19. **Given** an active global fee named `PPN`, **When** an admin or a super admin attempts to create
    an **event** fee of that name on any event, **Then** it is refused — because both would be
    applied and the order would carry two `PPN` lines.
20. **Given** an event admin, **When** they open the Fee tab, **Then** the global rows are visible
    without edit or delete controls and their own event's rows are editable; **When** they call the
    API directly to edit or delete a global fee, or send a fee create carrying an `event_id`, **Then**
    each is refused rather than ignored.
21. **Given** an event admin signing in, **When** the workspace loads, **Then** they land directly on
    their own event's detail page with no list step and no event picker; **When** they open a tab,
    copy the address and reload it in a fresh browser context, **Then** they land on that same tab.
22. **Given** a super admin, **When** they open Event Management, **Then** they see a table of every
    event — name, quota, start and end dates — above summary cards counting total, published and
    ended events from the stored status; **When** they use the row's open-event control, **Then** the
    event's **public** page opens, distinctly from the row's own navigation to the console detail.
23. **Given** an event with both single ticket types and packages, **When** the Tickets & packages tab
    renders, **Then** both appear in **one** table with a Type column reading `Package` or `Single`,
    and each remains separately creatable and separately deletable.
24. **Given** an event admin, **When** the event detail header renders, **Then** it carries **no**
    delete control, and a delete request naming **their own event's id** is refused; **Given** a
    super admin, **When** they delete an event, **Then** a confirmation dialog names it first, and an
    event that still has ticket types is refused with that as the stated reason.
25. **Given** an event admin, **When** they open Orders or Attendees from their sidebar, **Then** each
    is its own page listing only their event's records, with no event column and no event filter, and
    no request they can make widens it to another event's.
26. **Given** an event carrying one settled purchase and one free registration, **When** the detail's
    summary cards render, **Then** revenue appears as two labelled figures — gross and net — **both**
    excluding the free registration, and gross minus net equals exactly the sum of that order's
    frozen fee lines rather than a figure recomputed from the event's current fee rows.
27. **Given** an event with orders in several statuses, **When** an operator opens the orders page,
    **Then** a summary row reports how many ORDERS sit in each of `PENDING`, `PAID`, `CANCELLED` and
    `EXPIRED`, and a status holding none reports **0** rather than being absent from the row.
28. **Given** that page, **When** the operator narrows it with the search box or an event filter,
    **Then** the counts narrow with it so the cards agree with the rows beneath them; **When** they
    filter by a STATUS instead, **Then** the counts do NOT change — all four stay readable, because
    the cards are also how an operator switches between statuses.
29. **Given** an event with one settled purchase and one free registration, **When** the orders
    summary renders, **Then** BOTH are counted under `PAID` — the cards count transactions, and a
    registration is an order that settled — even though the event detail's revenue figures exclude
    the registration because those count money.
30. **Given** an event whose attendee list includes people on a settled order and people on an order
    that expired, **When** the attendees page renders, **Then** its summary counts only those holding
    an issued ticket, split into total tickets along with used, active and revoked — while the list
    below still shows everyone, because an attendee slot exists from the moment someone books.
31. **Given** the Tickets & packages tab, **When** it renders, **Then** ticket types and packages
    appear in ONE table and nowhere else on the page; **When** a row is expanded, **Then** it shows
    that row's sold breakdown and both its date windows; **When** the operator adds inventory,
    **Then** separate controls create a ticket type and a package, each opening its own form.
32. **Given** any tab of the event detail, **When** its address is copied and opened in a fresh
    browser, **Then** that same tab is shown — the rail is built from the shared tabs component and
    still navigates by link rather than by client state.
33. **Given** a narrow screen where the tab rail is wider than the viewport, **When** the detail page
    opens, **Then** the rail shows no scrollbar, the active tab is fully visible, and a faded edge
    with a chevron appears on each side the rail can still scroll towards — and on neither side it
    cannot; **When** a chevron is pressed, **Then** the next partly-hidden tab is brought fully into
    view rather than the rail moving by a fixed distance.
34. **Given** a wide screen, **When** a long tab body is scrolled, **Then** the tab rail stays in
    view beside it rather than scrolling away.
35. **Given** the events, orders or attendees list, **When** it is opened, **Then** there is one card
    on the page holding the table, the search box and every filter sit inside the table's own header
    carrying no visible label, and a screen reader still announces each filter by the parameter it
    owns.
36. **Given** a filter set from that header, **When** the page is reloaded or its address shared,
    **Then** the same rows come back — each control owns a URL parameter and the page is still
    rendered on the server.
37. **Given** the event detail, **When** it opens, **Then** there is no summary card row, and the
    event's status is a badge beside the event name wearing the same colour it wore on the list row
    that was clicked to reach it.
38. **Given** the orders page for an event with at least one settled purchase and one free
    registration, **When** it opens, **Then** a revenue card shows `Total Gross` above a rule and
    `Total Net` below it beside a 2 × 2 grid of `Pending`, `Paid`, `Cancelled` and `Expired` counts;
    **And** the `Paid` count includes the registration while neither revenue figure does.
39. **Given** the Tickets & packages tab, **When** it opens, **Then** no row expands, and each row
    shows its on-sale window, its admission window, its remaining quota and one column per order
    status; **And** a package's admission cell says it admits through its parts rather than sitting
    empty; **And** a status added to the master list appears as a further column without a code
    change.
40. **Given** a ticket type nothing has ordered, **When** its row's Delete is pressed, **Then** a
    confirmation dialog names it and the ticket type is gone once confirmed; **Given** one that HAS
    been ordered, **When** the same is done, **Then** the delete is refused and the API's own
    sentence is what the operator reads.
41. **Given** the Tickets & packages tab, **When** New ticket type is pressed and then a row's Edit,
    **Then** the same dialog opens both times — empty the first time and filled the second — and it
    shows fields only: no sold breakdown and no remaining-versus-sold figure.
42. **Given** that dialog, **When** the sales range is opened, **Then** a range calendar and two time
    columns appear together, no day after the event's end can be chosen, and a day before the event
    starts still can.
43. **Given** the admission range on the same dialog, **When** it is opened, **Then** only days
    inside the event can be chosen at either end; **And** submitting a window outside the event by
    any other route is refused by the API.
44. **Given** a time column, **When** it is scrolled past its last value, **Then** it continues from
    the first rather than stopping, and the chosen value stays in the centre of the column.
45. **Given** the package dialog, **When** it opens, **Then** it offers Name, Price, Remark,
    Tickets, one Sales Start–End range and an Active switch — and NO admission window and NO quota,
    because a package has neither.
46. **Given** a package containing two of one ticket type, **When** it is reopened and saved without
    touching the tickets, **Then** it still contains two — the quantity is preserved, not reset to
    one.
47. **Given** the Super Admin's events list filtered to one status and paged, **When** an event is
    opened and Back is pressed, **Then** the list returns with that filter and page intact; **And**
    the event Admin's own detail carries no back control at all.
48. **Given** the event detail, **When** the Event details tab is opened, **Then** the event form
    appears with its Save, followed by Activities, Guest stars and Guidelines as separate labelled
    sections; **And** the Terms tab holds the terms editor and nothing else.
49. **Given** the events list, **When** New event is pressed and then an existing event is opened,
    **Then** the same form appears both times — in a dialog for the first and inline on the Event
    details tab for the second — differing only in whether it was given a record.
50. **Given** a PUBLISHED event, **When** its slug is changed, **Then** the form says the existing
    address will stop working before the change is saved; **And** the save is still permitted.
51. **Given** the event detail, **When** the Others tab is opened, **Then** the brand colour, the
    visitor prefix and the logo upload are all on it; **And** there is no separate Brand colour or
    Visitor prefix tab.
52. **Given** the orders page, **When** its summary cards are read, **Then** each status card shows a
    semibold title, an icon, and that icon carries the status's own colour; **And** EXPIRED and
    CANCELLED differ in shape as well as colour.
53. **Given** an orders or attendees page whose summary request fails, **When** the page renders,
    **Then** every summary card is still shown reading 0, and the table below it still lists its
    rows.
54. **Given** the event detail, **When** its tabs are read, **Then** Tickets and Packages are
    separate tabs each holding one table, and neither carries a Type column.
55. **Given** the Tickets tab filtered by a search, **When** the Packages tab is opened, **Then** the
    packages table is unfiltered — each table's filters are its own — and each filtered view
    survives a reload.
56. **Given** the Fees tab, **When** a fee is created or edited, **Then** it happens in a dialog;
    **And** a GLOBAL fee offers no edit control to any role.
57. **Given** the fee table, **When** its badges are read, **Then** GLOBAL differs from EVENT in
    colour and PERCENT differs from FIXED, and neither borrows a status colour's meaning.
58. **Given** the attendees page for an event with both single tickets and packages, **When** it
    opens, **Then** every row's Ticket column reads exactly "Day Pass" or "Bundle" and nothing
    else; **When** the type filter is set to one of the two and the address reloaded, **Then** only
    rows of that kind remain.
59. **Given** the attendees page, **When** a ticket is admitted at the gate, **Then** it appears at
    the top of the list; **When** the status filter is set to Used, **Then** only used tickets show,
    and a booking holding no ticket appears under no status value, the "All" one included (FR-266).
60. **Given** the attendees page, **When** a row is read, **Then** Attendee shows the name with
    the ticket code beneath it, Scan Time shows the admission date above its time or a hyphen for
    a ticket not yet admitted, Scanner shows the admitting user's display name or a hyphen, and the
    Status badge reads "Checked In", "Not Checked In" or "Revoked"; **And** no Order, Origin,
    Purchase date or Phone column exists, no handle line exists, and no row exists for a booking
    holding no ticket (FR-266, FR-267).
61. **Given** the attendees page, **When** its header is read, **Then** the page title says
    "Attendance Overview" and the description reads "Total Registrations — {event name} — {period}", the
    period being the applied range as a compact pair or the current month when none is applied;
    **When** the header's date picker is opened, **Then** presets appear in a column left of the
    calendar — today, yesterday, this week, last week, this month, last month — with this week
    running Monday–Sunday and this month the 1st to its last day; **When** a preset is clicked,
    **Then** the range is set immediately and the address gains `start_date` and `end_date`.
62. **Given** the attendees page with a date range applied, **When** the list renders, **Then** it
    shows only tickets whose `validated_at` falls inside the range — every NULL-valued row is gone,
    no-ticket rows included — and the four summary cards read against that same window, with Not
    Checked In at 0 and Total equal to Checked In plus Revoked; **When** the range is cleared,
    **Then** the full list and FR-260's whole-event cards return.
63. **Given** an event holding a settled order, a pending booking and an expired booking, **When**
    the attendees page opens under "All", **Then** only the settled order's tickets are listed, the
    pending and expired bookings appear under no status position, and the list's row count equals
    the Total tickets card (FR-266).
64. **Given** the attendees page, **When** the Scanner filter is opened, **Then** nothing was
    fetched before the open, the list offers the event's gate keepers and the super admins
    whether or not they have scanned, and it searches as the reader types; **When** one is
    chosen, **Then** the rows narrow to tickets that person admitted, the address gains
    `scanned_by`, Not Checked In reads 0 on the cards, and after a reload the control shows that
    person's name rather than an id; **And** the type, status and (Super Admin) event filters open
    the same combobox control, each offering a row that clears it (FR-268, FR-269).
65. **Given** the attendees page, **When** part of a ticket code is typed into search, **Then**
    that ticket's row is found; **When** the holder's email address or the order number is typed,
    **Then** the list reads "No attendees match." — and the same address typed into the Orders
    page search finds the order (FR-270).
66. **Given** either workspace, **When** the sidebar is read, **Then** its MAIN MENU entry says
    "Attendance Overview"; **When** that entry is followed, **Then** the address is unchanged
    (`/admin/attendees` or `/super-admin/attendees`) and the page heading says the same words
    (FR-271).
67. **Given** the Attendance Overview showing a checked-in, a not-checked-in and a revoked ticket,
    **When** the cards and the rows are read together, **Then** each status wears ONE colour across
    both — Checked In green, Not Checked In grey, Revoked amber — Total Tickets is red and carries
    no status meaning, and no ticket badge anywhere on the page is blue; **And** the Ticket badge
    reads "Bundle" or "Day Pass" with a smaller radius than the pill-shaped status badges
    (FR-272, FR-273).

---

### User Story 5 - Creating and retiring staff and organisations (Priority: P2)

The Super Admin creates the Admin of an event. That admin creates the tenants and booths,
then creates users under them, and creates gate keepers. The creator TYPES each account's
username (FR-194); the system generates the initial password and shows it once, handed over out
of band — nothing is emailed. Anyone signed in
can change their own password. Users, tenants and booths can each be deactivated.

**Why this priority**: Needed to populate the hierarchy without direct database writes, but a
seeded fixture can stand in while Stories 1–3 are proven.

**Independent Test**: As Super Admin, create an admin on an event and note the password shown;
sign in as that admin; create a tenant and a user under it; sign in as that user, change the
password, and confirm the original stops working; deactivate the tenant; confirm the user can
no longer act.

**Acceptance Scenarios**:

1. **Given** the Super Admin, **When** they create an Admin for Event A, **Then** the username
   they typed is bound to Event A, an initial password is shown to them exactly once, and that
   person can sign in as Admin of Event A only.
2. **Given** any account just created, **When** the creator leaves or reloads the screen,
   **Then** the initial password is no longer retrievable by anyone, and the only remedy is a
   reset.
3. **Given** an event admin on Event A, **When** they create a user under one of their tenants
   or booths, **Then** the username they typed is accepted only if unused system-wide, and an
   initial password is generated and shown exactly once.
4. **Given** an event admin on Event A, **When** they create a Gate Keeper, **Then** the
   username they typed is bound to Event A and that gate keeper can sign in, on the same
   create-and-hand-over path as every other account.
5. **Given** any signed-in staff user, **When** they change their own password, **Then** the
   new one works, the one their creator saw stops working, and no one else is shown the new
   one.
6. **Given** an event admin on Event A, **When** they attempt to create an Admin, or to act on
   Event B, **Then** the attempt is refused.
7. **Given** an event admin, **When** they attempt to create a user whose username is already
   in use anywhere in the system, **Then** the attempt is refused with that reason.
8. **Given** a cashier who has forgotten their password, **When** their event admin resets it,
   **Then** a new password is shown to the admin once and the old one stops working
   immediately.
9. **Given** an active staff user, **When** their role is revoked or their account
   deactivated, **Then** their next request is refused.
10. **Given** an active Tenant or Booth, **When** it is deactivated, **Then** every user
    attached to it is refused, and its historical ledger entries remain readable.
11. **Given** a person who already holds a role on Event A, **When** they are given a role on
    Event B, **Then** a second account with its own username is issued, because a username is
    bound to one scope (FR-008, A-25). Only the Super Admin spans events.
12. **Given** any account creation, **When** it completes, **Then** no email is sent to anyone.
13. **Given** the Super Admin, **When** they create a tenant, a booth or an operational user
    on any event, **Then** it succeeds — their authority covers everything an event Admin can
    do, on every event.
14. **Given** an event admin on Event A, **When** they attempt to reset the password of, or
    deactivate, a user belonging to Event B, **Then** the attempt is refused.

*Added 2026-09-08, covering the user-management surface (FR-189 to FR-197):*

15. **Given** a cashier who has already recorded sales, **When** their account is DELETED,
    **Then** it disappears from every roster and from all three status tabs, its next request is
    refused, it can no longer sign in, and the sales and ledger entries it recorded remain
    readable and still name it (FR-192).
16. **Given** a Game Master on Booth X, **When** an admin changes their role to Tenant and names
    Tenant Y, **Then** the SAME account moves, its username is unchanged, every session it held
    is ended, and the booth awards it granted earlier still point at it (FR-193).
17. **Given** an admin editing a user, **When** they pick a tenant-or-booth role but name no
    Tenant or Booth, **Then** the dialog cannot be submitted (FR-195).
18. **Given** an event admin on the user-management list, **When** they view another Admin's row,
    **Then** its edit and delete controls are unavailable and the API refuses the write even if
    the request is made directly; their OWN row remains editable (FR-189).
19. **Given** a Super Admin, **When** they edit or delete an Admin or another Super Admin,
    **Then** it succeeds; **When** they attempt to delete their own account, **Then** it is
    refused (FR-197).
20. **Given** an admin editing a user, **When** they generate a new password and then Cancel,
    **Then** the user's existing password still works and no session of theirs was ended
    (FR-196).
21. **Given** an admin editing a user, **When** they generate a new password and Save Changes,
    **Then** the new password works, the previous one does not, and every session that user held
    is gone (FR-051, FR-196).
22. **Given** an admin editing a user, **When** they change the username to one already in use
    anywhere in the system, **Then** the change is refused with that reason (FR-009, FR-194).

---

### User Story 6 - Event admin reviews the point ledger (Priority: P3)

The admin of an event reviews the history of every point movement on that event — which
visitor, which tenant or booth, which staff user, how many points, under which rule, and when.

**Why this priority**: An audit surface over data the earlier stories already write. Its
absence does not block operation; its presence is what makes disputes settleable.

**Independent Test**: Run several sales and booth awards, then open the ledger as the event
admin and confirm every movement is listed, attributed, and totals to the visitor's balance.

**Acceptance Scenarios**:

1. **Given** an event admin, **When** they open the point history, **Then** every point
   movement on their event is listed with the visitor's username and email, the activity, the
   staff user who recorded it by full name, the point delta and the time.

   *(Amended 2026-09-10: this required "the tenant or booth" too. The screen of FR-221 draws six
   columns and cannot carry seven facts; an organisation's own movements are read on its own page
   — the tenant Overview list and the booth Activity list.)*
2. **Given** that history, **When** the admin filters by visitor, **Then** the listed
   movements sum to that visitor's current balance for the event.
3. **Given** a tenant or a booth, **When** the admin opens its own page, **Then** only that
   organisation's movements are listed — the tenant Overview list (FR-184) and the booth Activity
   list (FR-188).

   *(Amended 2026-09-10: this asked the point history to filter by organisation. It has no such
   control (FR-221), and the endpoint's `tenant_id`/`booth_id` filters are what those two pages
   already use.)*
4. **Given** an admin of Event A, **When** they open the point history, **Then** no movement
   belonging to Event B is visible.
5. **Given** a tenant sale recorded before a configuration change, **When** the admin reads its
   row, **Then** the rule that was actually applied is shown beneath the activity, not the rule in
   force today.

   *(Amended 2026-09-10: "opens it" described a detail view. FR-221's table has no row action, so
   the applied rule is a muted second line in the `ACTIVITY` cell.)*
6. **Given** a tenant-sourced movement, **When** the admin opens it, **Then** its payment
   proof image is retrievable and no transaction amount is shown — the figure is stored on
   the transaction, and no API returns it (FR-090).
7. **Given** a cashier who awarded points against the wrong ticket, **When** the admin removes
   that award from the booth's Activity list (FR-186) — or voids the sale from the tenant's
   Overview list (FR-184) — **Then** the compensating movement appears in the history as a new
   entry naming that admin, and the original erroneous entry is still there, unaltered.

   *(Amended 2026-09-10: this described a free-hand debit-and-credit through the Adjust dialog,
   which FR-221 removes from the console. The rule survives — FR-110 to FR-114 still govern the
   endpoint — but the correction an admin actually performs is anchored to the sale or award that
   went wrong.)*
8. **Given** an adjustment carrying a written reason, **When** the admin opens the history,
   **Then** the reason is shown alongside the movement.
9. **Given** an admin of Event A, **When** they attempt to adjust a balance on Event B,
   **Then** the attempt is refused.
10. **Given** a game master or cashier, **When** they attempt to adjust a balance directly,
    **Then** the attempt is refused — only Admins and Super Admins may adjust.

---

### User Story 7 - Event admin runs the leaderboard (Priority: P3)

The admin of an event sets the window the leaderboard covers and watches the ranking of
visitors by points earned inside it.

**Why this priority**: It reads data Stories 2 and 3 already write and changes nothing about
how points are earned, so it can land last without blocking anything. It is in scope rather
than deferred because its designs exist and the admin needs it to run the promotion.

**Independent Test**: Credit three visitors different point totals inside a window and one
outside it, open the leaderboard, and confirm the ranking order, the exclusion of the
out-of-window movement, and that changing the window re-orders without altering any balance.

**Acceptance Scenarios**:

1. **Given** an event admin, **When** they open leaderboard management, **Then** visitors are
   ranked by points earned within the configured window, highest first.
2. **Given** a visitor credited before the window opens, **When** the ranking is shown,
   **Then** those points are excluded, while their overall balance is unchanged.
3. **Given** an event admin, **When** they change the leaderboard duration, **Then** the
   ranking re-derives, and no balance, ledger entry or granted award is altered.
4. **Given** two visitors on identical in-window totals, **When** the ranking is shown,
   **Then** the one who reached that total earlier ranks higher, and the order is the same for
   every viewer at that moment.
5. **Given** a booth award credited to a visitor, **When** the admin refreshes the leaderboard
   within 5 seconds, **Then** the new total is reflected.
6. **Given** a window in which nothing was earned, **When** the admin opens the leaderboard,
   **Then** an explicit empty state is shown rather than a blank or broken table.
7. **Given** an admin of Event A, **When** they open the leaderboard, **Then** no visitor's
   points from Event B appear.


### User Story 8 - Gate keeper admits a ticket holder (Priority: P2)

*(Added 2026-09-02 by clarification; supersedes A-02.)*

The person on the gate scans a visitor's ticket and admits them, and a ticket that has already
been through the gate is caught rather than waved past.

**Why this priority**: P2 because it is now load-bearing rather than optional. Removing the
public ticket page (FR-140) leaves the gate keeper as the only party who can validate a ticket
at all — an event that ships Stories 1–7 without this one can sell, brand and score, but cannot
let anybody in.

**Independent Test**: Sign in as a gate keeper, scan a valid ticket for their own event and see
it admitted; scan the same ticket again and be refused with the time of the first use; scan a
ticket belonging to a different event and be refused as not found; and confirm an
unauthenticated request for a known-good ticket code is refused.

**Acceptance Scenarios**:

1. **Given** a gate keeper signed in on their event, **When** they scan an admissible ticket for
   that event, press "ADMIT VISITOR" and confirm the dialog, **Then** the ticket is marked used,
   a success dialog shows for 3 seconds, and they return to `/gate-keeper` with the camera
   closed. *(revised 2026-09-14; pressing "Not anymore" instead admits nobody)*
2. **Given** a ticket already marked used, **When** it is scanned again, **Then** the gate
   keeper stays on the scanner and an error toast states when it was first used; the ticket
   screen is never shown.
3. **Given** a ticket belonging to another event, **When** a gate keeper scans it, **Then** it
   is refused as not found — the response never reveals that the code exists on another event.
4. **Given** a revoked ticket, **When** it is scanned, **Then** the gate keeper stays on the
   scanner with an error toast saying it is not valid.
5. **Given** anyone with no session, **When** they request a known-good ticket code from the
   API, **Then** the request is refused: there is no public way to learn a ticket's status.
6. **Given** a super admin, **When** they validate a ticket from their own console, **Then**
   it works exactly as it does today — the gate keeper's console adds a surface and removes
   none.
7. *(added 2026-09-14)* **Given** an active ticket whose admission window has not opened or has
   closed, **When** a gate keeper scans it, **Then** they stay on the scanner with an error toast
   saying "not valid yet" or "expired" and naming the ticket's admission window, and
   `/gate-keeper/{ticket_code}` is never rendered.


### User Story 9 - Super Admin runs any event's leaderboard (Priority: P3)

*(Added 2026-09-23 by clarification.)*

A Super Admin opens Leaderboard from their own console, lands on the event most likely to be live,
and can switch to any other event to see its ranking, set its duration, correct a visitor's points
or reset a username — everything that event's Admin can do on its board.

**Why this priority**: P3, as Story 7, whose capabilities it reuses: it changes nothing about how
points are earned. It exists because the Super Admin's authority is a superset of the Admin's
(FR-043), and this was the one Admin screen the role could not reach.

**Independent Test**: With two published events and a draft, sign in as a Super Admin and open
Leaderboard: the later-starting published event opens. Switch to the other published event, set a
duration and adjust a visitor there, and confirm the first event's board and balances are
untouched; switch to the draft and confirm its board works and offers no public link.

**Acceptance Scenarios**:

1. **Given** several published events, **When** a Super Admin opens Leaderboard, **Then** they land
   on the board of the published event with the latest start date.
2. **Given** a Super Admin on one event's board, **When** they open the picker, **Then** every event
   is listed — draft, published and completed — and there is no "All events" option.
3. **Given** a Super Admin on page 3 of a searched ranking, **When** they choose another event,
   **Then** that event's ranking opens at its first page with no search carried over.
4. **Given** a Super Admin on an event's board, **When** they set its duration, adjust a visitor's
   points or reset a username, **Then** the change applies to that event and no other, and the
   duration and the adjustment name the Super Admin as their author.
5. **Given** a Super Admin on an event's board, **When** a visitor is credited at that event,
   **Then** the podium moves live, exactly as it does on the Admin's board (FR-176, FR-177).
6. **Given** a draft or completed event's board, **When** it renders, **Then** the ranking,
   duration, adjustment and reset all work, and no "Open Leaderboard" link is offered; a published
   event's board offers it.
7. **Given** events exist but none is published, **When** a Super Admin opens Leaderboard, **Then**
   no event is chosen for them: the picker shows nothing selected and they are asked to choose an
   event.
8. **Given** no events at all, **When** a Super Admin opens Leaderboard, **Then** an empty state
   says there are no events yet, with no picker and no board controls.
9. **Given** an address naming an event that does not exist, or an id that is not well formed,
   **When** it is opened, **Then** the console's not-found page is shown.
10. **Given** an event Admin, **When** they call any of the Super Admin's per-event leaderboard
    routes — naming their own event included — **Then** the request is refused.

---

### Edge Cases

- **A Super Admin opening Leaderboard with no events in the system.** *(added 2026-09-23)* An empty
  state says there are no events yet. There is no picker, because there is nothing to pick, and no
  board, because a ranking belongs to an event (FR-280).
- **Events exist, but none is published.** *(added 2026-09-23)* No default is chosen and no draft is
  opened in its place: the picker is shown with nothing selected and the Super Admin is asked to
  choose (FR-280).
- **Two published events that start at the same moment.** *(added 2026-09-23)* The default is the
  one the Super Admin events list puts first, which breaks the tie by id — so every Super Admin lands
  on the same board (FR-280).
- **An address naming an unknown event, or an id that is not well formed.** *(added 2026-09-23)* The
  page renders the console's not-found page. Each of the four new per-event routes answers
  `404 EVENT_NOT_FOUND`, the stream included — refused before it opens, never a `200` that carries nothing and that
  `EventSource` reconnects to for ever (FR-281, FR-283).
- **A draft event's board.** *(added 2026-09-23)* It is served: a duration is typically set before
  an event opens. It usually ranks nobody yet, which is FR-133's empty state rather than a fault, and
  it offers no "Open Leaderboard", because the public board would not answer (FR-279, FR-282).
- **A completed event's board.** *(added 2026-09-23)* Still readable and correctable — it is the
  record of who won. The public link is absent for the same reason as a draft's. An adjustment made
  now carries today's time, so once the window has closed it moves the balance and not the ranking,
  exactly as on the Admin's board (FR-223, FR-282).
- **A Super Admin and the event's Admin working the same board at once.** *(added 2026-09-23)* They
  write through the same service. The duration is last write wins and records who saved it;
  adjustments are separate ledger entries, each naming its own author; both boards see the other's
  movements on the live stream (FR-283).
- **A refused QR held in front of the camera.** *(added 2026-09-14)* The refusal returns the
  operator to a reopened camera with the same code still in frame. It is read once, toasted once,
  and ignored for 3 seconds; a different ticket presented in that interval reads immediately
  (FR-274).
- **A user who generates a new password on the profile and never copies it.** They are NOT
  locked out now — the session doing the changing survives (FR-050) — and that is precisely the
  trap. They are locked out of every OTHER device immediately and out of this one whenever the
  session expires, on a day that will look unrelated to the change. FR-020 leaves no self-service
  recovery, so only an admin reset (FR-051) returns the account. This is why FR-225 makes the
  "copy it, it will not be shown again" warning load-bearing rather than decorative.
- **An account whose password has never been changed since it was issued.** `password_changed_at`
  is NULL and the profile renders **"Never changed"** — a fact, not a blank. It says the account
  still carries the credential its creator generated and handed over (FR-043, FR-226). It MUST NOT
  be filled in from `created_at`, which would erase exactly that signal.
- **A staff account with no email address.** Ordinary, not broken: `email` is nullable and contact
  only, and nothing in the system emails staff (A-17, A-19). The profile's Email row renders **"Not
  set"** rather than an empty cell, and the account signs in on its username as every account does
  (FR-007, FR-224).
- **A Super Admin opening the profile page.** The scope sub-line is empty, because a Super Admin
  acts on no single event (FR-134). The page MUST render without it rather than inventing an event
  name or showing a blank where a value is expected.
- **A voided sale that an admin tries to void again.** Refused, not applied twice. Two
  compensating entries for one sale would deduct double the points the sale ever awarded, and
  the balance would no longer be reconstructible as the sum of honest movements (FR-184).
- **A voided sale whose visitor has since spent their way up the leaderboard.** The reversal
  is a normal ledger write: the balance falls by the sale's points and the ranking moves with
  it, live, by the same path a sale or award uses (FR-176). A void is never a special case in
  the ranking.
- **A void that would take a visitor's balance below zero.** Permitted. The ledger's delta is
  signed and a balance is the sum of its entries, so a negative total is an honest reading of
  history rather than an error to suppress — the alternative is a balance that no longer
  equals its entries, which Principle XI forbids outright.
- **A ticket that has not been admitted at the gate yet.** A visitor may reach a booth before
  passing the gate. See A-07 — the operator scan deliberately does not apply the admission
  window, which is a different question from gate validation.
- **The same ticket scanned twice by the same tenant.** Repeat purchases at one shop are
  ordinary. Each is a separate transaction and each earns points.
- **A booth at its award limit for a ticket.** The scan MUST still resolve the visitor so the
  operator knows the ticket is good; the *award* is refused with a reason naming the limit —
  never presented as an invalid ticket.
- **A visitor queueing to a second operator at the same booth.** Refused: the limit is per
  booth, not per operator (A-22).
- **A booth's award limit lowered below what it has already granted.** Existing awards stand;
  only further awards are refused. A limit change never reverses a credit.
- **A visitor at their daily limit returning tomorrow.** Awarded again: a periodic limit resets
  at midnight Asia/Jakarta, so the day's count is spent, not the ticket. The refusal an operator
  sees today MUST say so ("5 today"), or they will tell the visitor never to come back.
- **An event spanning a period boundary.** A multi-day event with a DAY limit gives each ticket
  its allowance on each day. That is the intent; an organiser wanting one allowance for the whole
  event chooses LIFETIME, which is exactly what the seeded default is.
- **The reset period changed mid-event.** Forward only (FR-072). Counts already accrued are not
  re-bucketed into the new period, so a visitor at their limit under DAY who is switched to WEEK
  is measured against the week from that moment — which may hand them an extra allowance. That is
  accepted rather than reconciled: re-bucketing history would be the retroactive re-evaluation
  FR-072 forbids.
- **A period boundary crossed mid-scan.** A visitor scanned at 23:59:59 and again at 00:00:01
  falls in two periods and is awarded twice. Correct by definition, and worth stating because it
  looks like a defect in a log: the boundary is a boundary, and one that "nearly" passed is
  indistinguishable from one that did.
- **A booth override removed after awards were granted under it.** Past awards keep the value
  they were granted at; the ledger records it (FR-104).
- **A sale the rules pay nothing for.** With no minimum (FR-068, withdrawn), a Rp7.000 sale against
  a Rp10.000 step, or a sale matching no `CONDITIONS` rule, awards zero. The transaction MUST still
  be recorded with a zero-delta ledger entry, because the sale happened (FR-087).
- **A sale matching several `CONDITIONS` rules.** Rp35.000 against "> Rp20.000 → 20" and
  "> Rp30.000 → 30" awards **30** — the highest matching reward, never their sum, and never
  whichever row sits first (FR-213).
- **An empty `CONDITIONS` rule list.** Permitted, not an error. Every sale awards zero and every
  sale is still recorded (FR-214, FR-087).
- **Overlapping rules with mixed operators.** "< Rp5.000 → 50" and "> Rp1.000 → 10" both match
  Rp3.000; it awards 50. The rule is arithmetic on the matching set, not intent, and an organiser
  writing a set that pays more for less is not corrected by the system.
- **A mode switched, edited and switched back.** The values of the mode left behind MUST be found
  unchanged on return; a switch changes which rule applies, never what the other one holds (FR-211).
- **A rule set saved while a sale is in flight.** FR-072 governs: the sale is priced by the
  configuration in force when it was recorded, and MUST NOT be re-evaluated.
- **An amount that is an exact multiple of the step.** Rp10.000 awards exactly one step's
  points, not two; Rp20.000 awards exactly two.
- **A ticket whose holder has no email.** `attendees.email` is nullable and blank holder
  emails are an exercised production path, so the visitor detail toggle MUST render a
  placeholder rather than an empty field or an error.
- **A point rule changed while a transaction is mid-flight.** The rule in force when the
  transaction is confirmed decides the award, and the ledger records which rule applied.
- **A proof image uploaded whose transaction was then never recorded.** The object is
  unreferenced and MUST be swept; no surface may present an unreferenced object as a sale.
- **A proof upload that never completes.** The transaction MUST NOT be recorded, and the
  cashier MUST be told which step failed.
- **A visitor whose ticket was issued through free registration** (spec 022, zero-total
  order). A real ticket; scannable and creditable exactly like a purchased one.
- **Two cashiers crediting the same visitor at the same instant.** Both credits land; no
  balance is lost to a concurrent read-modify-write.
- **Two operators of one booth scanning the same visitor at the same instant against a limit
  of 1.** Exactly one award lands.
- **A username colliding with one on another event.** Creation is refused: sign-in carries no
  event, so a username that is not globally unique cannot be resolved. The same refusal applies
  when a username is CHANGED on the edit form (FR-194), where the collision is ordinarily with an
  account the acting admin cannot see.
- **A staff account deleted while its holder is signed in.** Its next request is refused, not its
  next expiry — the delete takes the sessions with it (FR-031, FR-192).
- **A staff account deleted after it recorded sales.** The row survives with `deleted_at` set and
  the sales and ledger entries it wrote keep naming it. Every author column is
  `ON DELETE RESTRICT`, so removing the row was never available without nulling an author the
  ledger is required to carry (FR-113, FR-192).
- **A username freed by deleting its account.** It is NOT freed. The uniqueness index spans
  deleted rows, so the name cannot be handed to a different person while the ledger still points
  at the original holder (FR-192).
- **A cashier moved from one tenant to another mid-shift.** The move commits and every session
  ends with it, so an open till stops working on its next request rather than at the end of the
  shift. That is the intent: the credential still names the old tenant until it is replaced
  (FR-031, FR-193).
- **An admin who generates a new password and then closes the dialog.** Nothing changed — the
  proposal is discarded and the old password still works. Only Save Changes commits a reset
  (FR-196).
- **The only Admin on an event trying to remove themselves.** Refused. They may edit their own
  account but not delete or deactivate it, or the event's administration locks itself out
  (FR-189).
- **A cashier who forgets their password.** No self-service reset; the event admin reissues,
  and the sign-in screen says so.
- **A brand colour with insufficient contrast** against the workspace surface. The workspace
  MUST remain legible.
- **A staff credential presented after the event has ended.** See A-09.
- **Repeated wrong-password sign-in attempts.** The surface is unauthenticated and guards a
  short secret, so it is both throttled and lockout-capable (FR-032).
- **Every operator at a venue behind one application server.** Without address forwarding a
  single operator's failed attempts would refuse everyone else (FR-033).
- **A ticket code typed rather than scanned** (damaged screen, no camera permission). Manual
  entry reaches the same outcome as a scan.
- **An admin debiting more points than a visitor holds.** The balance goes negative and the
  spec permits it (A-31) — clamping would break the ledger-sum invariant. The ranking orders
  negative totals last.
- **An admin adjusting a visitor mid-purchase at a booth.** Both entries land; the ledger sum
  is still the balance, because neither path reads-then-writes a total.
- **An adjustment dated inside a closed leaderboard window.** It counts, by its own timestamp
  (FR-113) — which is the point: an admin fixing a mis-keyed award fixes the ranking too.
- **An order cancelled or expired after its holder earned points.** The points stand. They
  came from spending at a booth, not from holding the order — and quota restoration, the one
  thing those transitions do touch, has nothing to do with a balance (FR-103).
- **An operator searching the Attendance Overview page for someone whose booking never settled.** Nothing is
  found, and that is the answer: the page lists issued tickets only (FR-266). The booking is on
  the Orders page under `PENDING` or `EXPIRED`, which is the surface that can act on it.
- **An operator holding only a registrant's email address.** The Attendance Overview page will not find them:
  its search matches name and ticket code only (FR-270). The Orders page search matches the buyer
  email, and a registration's buyer is the registrant, so the recovery route spec 022 FR-053
  requires runs through Orders now.

---

## Requirements *(mandatory)*

### A. Identity, organisation and role model

- **FR-001**: The system MUST replace the single-table administrator identity with a general
  role-based access model comprising users, roles, permissions, the assignment of
  permissions to roles, and the assignment of roles to users.
- **FR-002**: The system MUST define exactly five roles: Tenant, Game Master, Admin, Gate
  Keeper and Super Admin. A visitor is not a role and MUST NOT be represented in this model.
- **FR-003**: **Tenant** and **Booth** MUST be first-class organisational entities owned by an
  event. One event MAY have many tenants and many booths.
- **FR-004**: A Tenant or Booth MUST belong to exactly one event and MUST NOT be shared
  between events.
- **FR-005**: The Tenant role MUST be held *on a named Tenant*; the Game Master role *on a
  named Booth*; the Admin and Gate Keeper roles *on a named Event*; the Super Admin role on
  nothing, being usable across all events.
- **FR-006**: A Tenant or Booth MAY have many users, and an event MAY have many admins and
  many gate keepers.
- **FR-007** *(rewritten 2026-09-08; the two-kinds rule is WITHDRAWN)*: Every staff account MUST
  sign in with a **username** and a password. **All five roles, Super Admin included.** There is
  exactly ONE kind of sign-in identifier in the system and no account carries a second.

  *This replaces "one of two kinds — a username for four roles, an email address for the Super
  Admin alone", which stood from 2026-08-31 to 2026-09-08. Everything that rule forced is
  withdrawn with it: FR-010's sign-in-email uniqueness, FR-017's email sign-in, FR-018's
  wrong-kind refusal, the `users_exactly_one_identifier` CHECK constraint, and research decision
  8's conditional identifier field. The email address survives ONLY as optional contact
  information (A-19).*
- **FR-008**: A username-identified account MUST be bound to exactly one scope — one Tenant,
  one Booth, or one Event — matching the role it holds (FR-005). That binding is what makes
  its acting context unambiguous without a chooser (FR-022).
- **FR-009**: A username MUST be unique across the whole system, not merely within its event,
  tenant or booth, because the sign-in surface that accepts it carries none of them.
- **FR-010** *(WITHDRAWN 2026-09-08)*: ~~A Super Admin's email address MUST be unique across the
  whole system.~~ No sign-in email exists any more (FR-007), so there is no credential to keep
  unique. `users.email` survives as OPTIONAL, NON-UNIQUE contact information: uniqueness only ever
  followed from its being an identifier, and enforcing it on an address book entry would refuse two
  cashiers at one shop who share a manager's address. This matches how FR-181 already treats the
  phone number — optional, non-unique, deliberately unindexed, explicitly never a credential.
- **FR-011**: Users, Tenants and Booths MUST each carry an active/inactive state.
- **FR-012** *(revised 2026-09-08)*: Every existing administrator MUST be migrated into the new
  model as a Super Admin with no manual re-enrolment, retaining their **password verifier**
  unchanged and their email address as CONTACT information. The `admins` table carries neither a
  display name nor an active flag, so the migration MUST seed both — active, and a display name
  derived from the email address.

  **It MUST also mint them a username, because they no longer sign in with an email (FR-007).**
  The username is derived from the **email local part** — `someone@example.com` becomes
  `someone` — and uniquified on collision with a random suffix, the same way tenant and booth codes
  are generated (FR-188, research decision 7). *(This cited FR-183 until 2026-09-08; FR-183 is the
  `DataTable` requirement and has nothing to do with generated identifiers.)*

  **The cost is real and is not hidden: what an existing Super Admin TYPES changes on deploy day.**
  Their password still works, so "no manual re-enrolment" holds in the sense that matters — nobody
  is locked out and no secret is reset. But the identifier is different, they cannot discover it
  from the sign-in screen, and nothing in this system emails them (A-17). They MUST be told out of
  band, exactly as a newly created account's credentials are (FR-041).
- **FR-013**: Roles MUST derive their authority from named permissions rather than from
  hard-coded checks on the role name, so a permission can be moved between roles without
  changing any access check.

### B. Authentication and authorization

- **FR-014**: A permission MUST name the route it guards — an HTTP method and a route pattern —
  so authorization is resolved from the request itself rather than from a permission string named
  in each handler. Permissions MAY be organised into a grouping tree for the admin picker;
  grouping MUST NOT grant anything, and only a leaf may be granted to a role.
- **FR-015**: Every route the API registers MUST have a permission row, and every permission row
  MUST name a route the API registers. This correspondence MUST be enforced by an automated test
  comparing the router's registered routes against the seed, so that **adding an endpoint without
  seeding its permission fails the build**. Rationale: the middleware fails closed, so a missing
  seed does not open a route — it makes the route unreachable for everyone including a Super
  Admin, which is a confusing failure to debug at runtime and a trivial one to catch at build time.

- **FR-016** *(widened 2026-09-08)*: **Every** staff user — Tenant, Game Master, Admin, Gate
  Keeper and Super Admin — MUST authenticate with their username and a password, and MUST NOT be
  able to authenticate with an email address. No sign-in surface may accept an address.
- **FR-017** *(WITHDRAWN 2026-09-08)*: ~~Super Admin users MUST authenticate with their email
  address. Theirs is the only email sign-in in the system.~~ Superseded by FR-016: there is no
  email sign-in in the system at all. The Super Admin's sign-in screen takes a username like the
  other four, and the five screens now differ by exactly one sentence rather than by field type,
  which is what FR-036's shared component already assumed.
- **FR-018** *(narrowed 2026-09-08)*: A sign-in surface presented an **email address** MUST refuse
  it, and the refusal MUST disclose nothing about whether any account exists. *This used to say
  "an identifier of the other kind", which had two directions to guard while two kinds existed.
  Only one direction survives: an address is never an identifier anywhere.*
- **FR-019**: The minimum length and composition of a staff password MUST be deployment
  configuration. The shipped default MUST be a minimum of 6 characters, matching the 6-digit
  PIN the operator sign-in design specifies (A-21).
- **FR-020**: **No** staff account MUST have self-service password recovery, of any kind, since
  the system sends no email to recover over (A-17). A forgotten password is reset by an admin
  (FR-051), and every sign-in surface MUST say so rather than offering a dead "forgot
  password" link. This is distinct from FR-050's change-your-own-password, which requires
  knowing the current one.
- **FR-021**: On successful sign-in the system MUST create a **session record** and issue a
  credential that names it. Two carriers are supported and both resolve to the same session: a
  browser receives a session cookie; a non-browser client (a future mobile app, an integration)
  receives a **JWT whose payload carries the session id**. The credential also conveys the acting
  role, the event, and the Tenant or Booth where the role is held on one.
- **FR-022**: A credential MUST name exactly one acting context, and **no sign-in surface may
  present a context chooser**. Every username account is bound to one scope by FR-008, and the
  Super Admin is scoped to nothing by FR-005, so no account has a choice to make. A person who
  needs two contexts holds two accounts (A-25).
- **FR-023**: Every protected request MUST have its role and scope resolved from that
  credential before the request reaches any business logic, by a single shared mechanism
  rather than per-endpoint checks.
- **FR-024**: **PostgreSQL is authoritative for sessions.** A session MAY be cached for speed,
  but no session may exist only in the cache: a cache miss MUST fall through to PostgreSQL and
  succeed, and flushing the cache entirely MUST sign nobody out — it may cost only latency.
- **FR-025**: Every protected request MUST resolve its session before any business logic. A
  request whose session is absent, expired or revoked MUST be refused, whichever carrier
  presented it.
- **FR-026**: Revoking a session MUST remove it from PostgreSQL **and** from the cache in the
  same operation, so the next request is refused with no window. A cached session that outlived
  its row is the one failure this design must not have.
- **FR-027**: A JWT MUST NOT be honoured on its own. Its payload names a session, and that
  session MUST be live for the request to proceed; the token's own expiry is a **ceiling on**
  its usefulness, never a grant of access. A JWT whose session was revoked is refused even
  though its signature verifies and its expiry has not passed.
- **FR-028**: A session record MUST carry the user it belongs to, its expiry, when it was
  created and last used, and the client address and user agent that created it, so an admin can
  see and end a user's active sessions.
- **FR-029**: A request whose credential names a role that does not carry the permission the
  endpoint requires MUST be refused, and MUST disclose nothing about the resource it was
  denied.
- **FR-030**: A request MUST be refused when its credential names an event, tenant or booth
  other than the one whose data it addresses.
- **FR-031**: Revoking a role, deactivating a user, or deactivating the Tenant or Booth a user
  is attached to MUST cause the **next** request bearing an already-issued credential to be
  refused. There MUST be no window in which a revoked credential is still honoured.
- **FR-032**: Every staff sign-in surface MUST be throttled and MUST support account lockout
  after repeated failures, per Principle IX: each with its own switch, each threshold settable
  from the deployment environment, and each defaulting to the value the system ships with.
  The shipped defaults MUST be stated in the configuration documentation alongside what
  disabling each one leaves exposed. Lockout is mandatory rather than optional here because
  the operator secret is short (A-21).
- **FR-033**: The application server MUST forward each operator's originating address to the
  API, and the API MUST accept that assertion only from the application server, per Principle
  X. Without this, every operator at a venue arrives from one address and one person's failed
  attempts refuse everybody.
- **FR-034**: The staff credential MUST be held where page script cannot read it, MUST be
  withheld from cross-site writes, and every staff write MUST verify its origin, per
  Principle X.

### C. Separated role domains

- **FR-035**: The API MUST expose each role's surface under its own path prefix:
  `/tenant/…`, `/game-master/…`, `/gate-keeper/…`, `/admin/…`, `/super-admin/…`.
- **FR-036**: The application MUST expose each role's workspace under the matching
  browser-facing path prefix, one workspace per role — **including its sign-in screen**, so
  that screen can name the role it admits. The screens MUST share one component: they differ
  by a single sentence, and five copies would drift on the parts that must not, notably the
  refusal message and the absence of a recovery link. The path decides nothing about access:
  the API settles the role, and where a person lands afterwards follows from that.
- **FR-036b**: Every sign-in route MUST be **statically rendered**. `next` and `reason` are
  read in the browser, and no workspace layout that reads at request time may enclose one.
- **FR-036a**: The staff credential is a **password**, entered in an ordinary password field
  on every workspace. It MUST NOT be constrained to digits or to a fixed short length: the
  API issues 12 characters from an alphanumeric alphabet, and an input that admits fewer, or
  digits only, makes the account unusable by the person holding its credential.
- **FR-037**: A request for a workspace the signed-in user's role does not own MUST be
  refused before any of that workspace's markup, data or code is transmitted.
- **FR-038**: The existing administrator console MUST continue to function throughout, moving
  under the Super Admin prefix without loss of any capability it has today. Today's
  administrator *is* the Super Admin: the console that exists now — event authoring, orders,
  attendees, fees, social media, ticket validation, sign-in — moves wholesale to the Super
  Admin workspace, and the name "admin" is freed for the new event-scoped Admin role. The
  move carries a re-layout (FR-134), so **capability parity is required and markup parity is
  not**.
- **FR-039**: The `admin` name MUST NOT refer to two different things after this change.
  Every surface meaning "the operator who owns everything" MUST read as Super Admin, and
  every surface meaning "the operator who owns one event" MUST read as Admin — in paths, in
  workspace grouping, in navigation labels, and in the credential's claims.
- **FR-040**: The guest purchase journey MUST remain reachable without any account, exactly
  as it is today; no route in this feature may gate it.

### D. Organisation and staff lifecycle

- **FR-041**: Staff accounts MUST be **created directly**, never invited. There is no
  invitation, no acceptance token, no expiry and no email: the creator supplies the account's
  details, the system issues an initial password, and the creator hands it over out of band.
  This feature MUST NOT send email to any staff member (A-17).
- **FR-042**: A Super Admin MUST be able to create an Admin user bound to a named event,
  issuing the username that identifies it. Creating an Admin is the one user-management action
  reserved to the Super Admin alone.
- **FR-043**: A Super Admin MUST hold **every** user-management permission an event Admin
  holds, on **every** event — creating and editing Tenants and Booths, creating Tenant, Game
  Master and Gate Keeper users, resetting passwords, and deactivating any of them — in
  addition to FR-042. The Super Admin's authority is a strict superset of the Admin's, never
  a different set.
- **FR-044**: An event Admin's user management MUST be confined to a single event: the one
  their Admin role names. Every subject they can create, edit, reset or deactivate MUST belong
  to that event, and a request naming any other event's Tenant, Booth or user MUST be refused
  (FR-030). An Admin MUST NOT be able to create, edit or deactivate another Admin, a Super
  Admin, or any user outside their event.
- **FR-045**: Creating **any** staff account MUST disclose its initial password to the creator
  exactly once, at the moment of creation, after which the password MUST NOT be retrievable by
  anyone — only replaceable (FR-050, FR-052). *(Clarified 2026-09-09: in the create wizard that
  disclosure is the **Account Settings** step, which also carries the warning that the password is
  unrecoverable. There is no post-creation screen — FR-210.)*
- **FR-046**: An event Admin MUST be able to create, rename and deactivate Tenants and Booths
  on their own event, and MUST NOT be able to act on another event.
- **FR-047**: An event Admin MUST be able to create users under any Tenant or Booth of their
  own event, and MUST NOT be able to create an Admin.
- **FR-048**: Creating any Tenant, Game Master, Admin or Gate Keeper user MUST issue a
  globally unique username (FR-009) bound to that user's scope (FR-008). *(Clarified 2026-09-08:
  "issue" means the creating admin TYPES the username and the system enforces its uniqueness —
  it is NOT generated. The initial PASSWORD is generated; the username is not. See FR-194.)*
- **FR-049**: An event Admin MUST be able to create a Gate Keeper user bound to their own
  event, issuing the username that identifies it. Without a creation route the role would be
  unreachable.
- **FR-050**: Every signed-in staff user MUST be able to change their own password. Because
  every account begins with a password its creator has seen (FR-043), a user who cannot replace
  it has no credential the creator does not also hold. Changing it MUST end every other session
  that user holds.
- **FR-051**: A Super Admin MUST be able to reset any staff user's password, and an event
  Admin those of their own event's users. A reset MUST show the new password once and
  invalidate the previous one immediately. Invalidation is concrete: the reset MUST delete every
  session that user holds, so an open workspace stops working on its next request.
- **FR-052**: Because a username is bound to one scope (FR-008), giving a person a role in a
  second scope MUST issue a **second account** with its own username, not add a role to the
  first. One account therefore carries exactly one role in exactly one scope. Only the Super
  Admin, being unscoped, is a single account spanning everything.
- **FR-053**: A Super Admin MUST be able to deactivate any staff user, Tenant or Booth; an
  event Admin MUST be able to deactivate only those of their own event.
- **FR-054**: Deactivating a Tenant or Booth MUST refuse every user attached to it, and MUST
  leave its historical transactions and ledger entries readable.

### E. Event branding

- **FR-055**: An event MAY carry a brand primary colour. The field is optional, so that the
  unset state FR-057 handles is reachable.
- **FR-056**: Operator workspaces MUST render their primary elements in the brand colour of
  the event the signed-in user is acting on.
- **FR-057**: An event with no brand colour set MUST render in the product's default primary
  colour rather than failing or rendering unstyled.
- **FR-058**: Writing the brand colour MUST invalidate every cached list holding that event,
  after the transaction commits and outside it. `events` is a cached surface under Principle
  VII, and this is a new write path to it.

- **FR-059**: An event MUST be able to carry a **banner** and a **logo**, both held in object
  storage. Either may be absent.
- **FR-060**: An Admin MUST be able to upload and replace both for their own event; a Super
  Admin for any event. Uploads MUST use the same server-minted, single-object, size-and-type
  constrained credential the payment proofs use — no second upload mechanism — and MUST be
  recorded in the **same `uploads` table**, distinguished only by their `type_id`. One table,
  one lifecycle, one sweeper (FR-091).
- **FR-061** *(amended by spec 032, 2026-09-24)*: Brand assets MUST be readable only through a
  signed link; the bucket grants no anonymous access. The link MUST be **read-only** and MUST
  NOT include listing: an enumerable bucket would expose every payment proof, which FR-086
  forbids. Keys MUST be unguessable, and the content type MUST be pinned at upload so the store
  cannot serve markup or script from the product's own origin. *This replaces a public-read
  prefix scoped to brand assets alone, which spec 032 FR-001 withdraws.*
- **FR-062**: A guest-facing page MAY reference a brand asset, but MUST NOT **fail** when the
  object store is unavailable. The event detail page and the event grid already render a
  placeholder when no banner is authored; an unreachable store MUST degrade to that same
  placeholder, and the purchase journey MUST complete regardless.
- **FR-063**: `events.banner_url` MUST be retained as a fallback for events whose banner is
  still an admin-supplied URL. Where an object key is present it wins; where it is absent the
  URL is used. No event needs re-uploading for this change to ship.
- **FR-064**: Replacing a brand asset MUST leave no unreferenced object behind, and MUST
  invalidate every cached list holding that event, after the transaction commits and outside it.
  "No unreferenced object" MUST be enforced by the database, not by discipline: at most **one
  live `uploads` row per `(type_id, ref_id)`** for the brand types, so a replacement deletes the
  superseded row in the same transaction and its object is removed from the store after commit.
  The constraint is deliberately **not** applied to payment proofs, which are many per sale.

### F. Point configuration

- **FR-065**: Each event MUST carry its own point configuration; no configuration may be
  global or shared between events.
- **FR-066** *(revised 2026-09-09)*: A tenant transaction MUST be priced by the event's tenant
  **rule set**, which carries a MODE (FR-211). In `MULTIPLY` mode it MUST award
  `floor(amount ÷ step) × pointsPerStep` points, where `step` and `pointsPerStep` are configured
  per event and default to Rp10.000 and 10 points respectively. In `CONDITIONS` mode it MUST award
  what FR-213 computes. *The formula is unchanged; it is now one of two modes rather than the only
  rule.*
- **FR-067**: With the shipped defaults **in `MULTIPLY` mode**, Rp10.000 MUST award 10 points,
  Rp12.000 MUST award 10, Rp20.000 MUST award 20, and Rp25.000 MUST award 20.
- **FR-068** — **WITHDRAWN 2026-09-09.** *The configuration carried a minimum transaction amount a
  cashier could submit. A tenant transaction now has NO minimum: the rule set expresses any floor an
  organiser wants, and a separate scalar was a second way to say the same thing that could disagree
  with the first. The seeded column and its editor are removed. See FR-080 for what replaces its
  enforcement, and FR-087 for the unchanged treatment of a sale worth zero points.*
- **FR-069**: The configuration MUST carry the event's default booth award, defaulting to
  10 points, so no event ever has an unconfigured award (A-26).
- **FR-070**: The event configuration is the **global setting** for all three booth award
  controls — the award value, the limit and the reset period — and a Booth MAY override any of
  them independently. Where a booth overrides nothing, the event's value applies and continues to
  apply: the relationship is **inheritance read at award time, not a copy taken at creation**, so
  an event-level change reaches every non-overriding booth.
- **FR-071**: The award limit MUST express **how many times, and over what period**, one ticket
  may be awarded at one Booth. It MUST be counted **per ticket** — never per email (A-34).
  - **How many**: one of `INHERIT` (follow the event), `UNLIMITED`, or `FIXED` with a number of
    at least 1. The three are named states, not values of one nullable — "unlimited" and "follow
    the event" are different answers and must not share an encoding.
  - **Over what period**: one of `LIFETIME`, `DAY`, `WEEK` or `MONTH`. `LIFETIME` never resets and
    is the behaviour that existed before this requirement gained a period. The others reset, so
    "5 per DAY" means a ticket spent at that booth today may be awarded again tomorrow.
  - **A period boundary is midnight Asia/Jakarta** — a calendar day, a Monday-start week, or a
    calendar month in that zone. It MUST NOT be derived from the server's clock, which runs UTC:
    a UTC boundary lands at 07:00 local and would reset allowances during an event.
  - The event configuration carries the global value for each, seeded at a limit of 1 for
    `LIFETIME`; a booth MAY override either independently, in either direction.
  - **THE LIMIT MUST BE ENTERED THROUGH A SWITCH, on the event card AND the booth editor**
    *(2026-09-10)*. It MUST NOT be expressed as an EMPTY number box: blank is indistinguishable
    from an unfinished edit, and "unlimited" would then share an encoding with "I have not typed
    anything yet" — the very collision this requirement's three named states exist to prevent.
  - **The switch is ON when a limit APPLIES** *(direction settled 2026-09-10 against design nodes
    `2350-2095` and `2187-7107`, which draw both states)*. ON shows the number and the reset period;
    OFF hides them and stores `UNLIMITED` — so the switch is ON exactly when the stored value is a
    number and OFF when it is null. **The opposite wiring is the mistake to watch for**: it reads
    plausibly and silently gives every non-overriding booth the wrong allowance.
  - Rationale for the booth-level override: each booth is a different activity, and how often one
    may be replayed is a property of that activity. Rationale for the event-level global: an
    organiser sets a house rule once rather than on every booth.
- **FR-072**: A configuration change MUST apply only to awards granted after it is saved, and
  MUST NOT retroactively alter, reverse, or re-evaluate any award already granted. Because
  FR-070 makes the event setting an inherited global rather than a copied default, an event-level
  change DOES move what every non-overriding booth grants next — that is forward application, not
  retroaction. A change to the reset period likewise takes effect from the next award: counts
  already accrued under the previous period are not re-bucketed, and the visitor's next award is
  measured against the new period from that moment.
- **FR-073** *(revised 2026-09-09)*: The system MUST refuse a configuration whose step amount is
  zero or negative, whose points-per-step is negative, whose booth award is
  negative, or whose award limit is neither "unlimited" nor at least 1 — whether that limit is
  the event default or a booth's override. The refusal MUST name the offending value.
  *The "minimum amount is negative" clause is removed with FR-068.* FR-214 adds the rule-set
  refusals and FR-216 the social-media ones; all of them MUST name the offending value the same way.
- **FR-074** *(revised 2026-09-09)*: Every event MUST have a complete, usable point configuration
  from the moment it exists, seeded with every default above rather than left partly unset. **This
  now covers the tenant rule set and the social-media settings**: a new event MUST arrive in
  `MULTIPLY` mode at the FR-066 defaults, with an empty `CONDITIONS` rule list, and with the
  FR-216 social-media values seeded. No event may exist in a state where a tenant sale, a booth
  award or a visitor submission has no rule to price it.

- **FR-211** *(added 2026-09-09)*: The event's tenant rule set MUST carry a **mode**, one of
  `MULTIPLY` or `CONDITIONS`, and **exactly one mode is in force at a time**. The two are
  alternatives, never combined: a sale is priced by the active mode alone, and the inactive mode
  contributes nothing.
  - Switching mode MUST **preserve** what the other mode holds. An admin who moves to `CONDITIONS`,
    edits rules and returns to `MULTIPLY` MUST find the step and points-per-step they left. A mode
    switch is a change of which rule applies, not a deletion of the one that does not.
  - The mode and its rules MUST be saved together, as one change. A configuration that is half
    saved — a new mode against the previous mode's rules — MUST NOT be reachable.
  - FR-072 governs the change as it governs every other: it applies to sales recorded after it is
    saved and MUST NOT re-evaluate a sale already priced.
- **FR-212** *(added 2026-09-09)*: `MULTIPLY` mode MUST be entered as exactly two values — the step
  amount in Rupiah and the points that step earns — and MUST round DOWN to the completed step.
  With a step of Rp10.000 earning 10 points: Rp15.000 earns 10, Rp19.999 earns 10, and Rp20.000
  earns 20. Partial steps earn nothing; there is no proportional credit.
- **FR-213** *(added 2026-09-09)*: `CONDITIONS` mode MUST be entered as a LIST of rules, each
  carrying an **operator**, a **transaction value** in Rupiah, and the **reward points** it grants.
  - The operator MUST be one of `>`, `<`, `>=`, `<=` or `=`, and the set is closed. **The stored
    value is the ASCII symbol**, not a spelled-out name: it is what the rule means, it is what the
    design draws, and it needs no translation table to read. The screen MAY render `≥` and `≤` for
    `>=` and `<=`; those are presentation glyphs and MUST NOT be stored, because a confusable
    character in a stored operator is a bug nobody can see in a diff.
  - A rule MATCHES when the sale amount satisfies its operator against its transaction value.
  - **The award is the HIGHEST reward points among all matching rules.** Every rule is evaluated;
    rewards are never summed; row order is presentation only and carries no meaning.
  - **No matching rule MUST award zero**, and the sale MUST still be recorded per FR-087.
  - An admin MUST be able to add a rule and remove a rule individually.
- **FR-214** *(added 2026-09-09)*: The system MUST refuse a tenant rule set whose mode is not one
  of the two named, whose `MULTIPLY` step is zero or negative, whose `MULTIPLY` points-per-step is
  negative, or which carries a `CONDITIONS` rule with an operator outside the closed set, a
  negative transaction value, or negative reward points. The refusal MUST name the offending value
  and, for a rule, which rule it was. A `CONDITIONS` rule set with NO rules MUST be permitted and
  MUST award zero for every sale — an organiser clearing the list is not an error state, and
  FR-087 already says such a sale is recorded.
- **FR-215** *(added 2026-09-09)*: The tenant rule set MUST be **event-wide**. Exactly one mode
  and one rule set govern every tenant sale at the event, and a Tenant MUST NOT carry a point
  configuration, an override, or an inheritance state of its own. This is the deliberate asymmetry
  with FR-070's booth overrides, and its cost is recorded in the clarification of 2026-09-09.
- **FR-216** *(added 2026-09-09)*: The event point configuration MUST carry the **social-media
  submission settings** — the points one validated submission awards, and the limit on how many
  submissions one visitor may make — stored, seeded (FR-074), validated and editable on this
  screen. The system MUST refuse a negative award or a negative limit, naming the offending value.
  - **This feature owns CONFIGURATION only.** The visitor upload flow, the ledger write, and the
    atomic enforcement of the limit belong to spec 028 and are unchanged by this; spec 028 READS
    these values. The division is the one FR-070 and FR-100 already use for booths.
  - **The limit is DAILY, and the period is FIXED** *(settled 2026-09-09; this was an open item)*.
    One visitor may make at most that many submissions **per day**, and the allowance refills the
    next day. The boundary is **midnight Asia/Jakarta**, per FR-071's rule and for FR-071's reason:
    the server runs UTC, and a UTC boundary lands at 07:00 local and would refill allowances during
    an event.
    - **The design settles it, twice.** Node `2144-1396` labels the field *"Daily Upload Limit —
      Maximum times a user can claim social media points per day"* and states the yield as
      *"points/day"*. It draws **no period selector**, so the period is not configurable: there is
      one number to set, and it is a daily one.
    - **Spec 028's FR-024 — "a maximum number of submissions per visitor", with no period — is
      SUPERSEDED by this** and is updated in the same change. It was written before this surface
      existed and named no period because it named no screen.
    - **This does NOT weaken Principle XII.** The cap is still the only control on an unverified
      source, and it is still enforced atomically by the database (spec 028 FR-025). A daily
      allowance is a smaller allowance per day and a larger one per event; an organiser who wants a
      once-only cap sets a daily limit and runs a one-day event, and one who wants a true lifetime
      cap is not served — that is the cost, and it is what the design asks for.

### G. Tenant transaction capture

- **FR-075** *(revised 2026-09-02, again 2026-09-11)*: The tenant workspace MUST offer a
  control reading "SCAN TICKET NOW", and that control MUST open the camera **on the same
  screen** (FR-146) rather than navigating to a scan route. It MUST NOT accept a ticket
  identifier entered by keyboard — the manual fallback this requirement previously mandated
  is withdrawn, with the cost recorded in FR-147.
- **FR-076**: A scanned identifier MUST be resolved against the signed-in user's event and
  MUST yield exactly one of: valid, or invalid. "Valid" means the code names an issued ticket
  of that event which is not revoked. This is deliberately a different question from gate
  validation, which has five outcomes and applies the admission window (A-07). *(A valid ticket
  can still be refused as a conflict: not yet admitted, FR-170; outside the leaderboard window,
  FR-275.)*
- **FR-077**: A valid scan MUST display the visitor's name and ticket identifier, and MUST
  disclose the registered email address only behind an explicit expand control, rendering a
  placeholder when the ticket carries no email.
- **FR-078**: An invalid scan MUST show a not-recognised notice and MUST NOT permit the
  amount-entry step to be reached. *(Wording aligned 2026-09-14 with what ships: the notice is a toast
  titled "Ticket not recognised" that names the scanned code (FR-152). It read "Invalid Ticket"; no
  surface has used that phrase since the toast replaced the inline notice. An invalid scan reads as not
  recognised whatever the leaderboard window's state — FR-275's precedence.)*
- **FR-079** — **WITHDRAWN 2026-09-09** with FR-068. *The form disabled submission below the
  configured minimum. There is no minimum, so there is nothing to disable for: the form accepts any
  well-formed Rupiah amount.*
- **FR-080** *(revised 2026-09-09)*: The API MUST independently refuse a transaction whose amount
  is **zero or negative, or not a well-formed Rupiah amount**. This is a data-validity refusal, not
  a business floor — the business floor (FR-068) is withdrawn. Any positive amount MUST be accepted
  and priced by the rule set, however small. As before, a disabled or validating control on the
  form is a convenience and never the enforcement.
- **FR-081**: The form MUST require a payment-proof image, offered from a "Select Document"
  area, accepting JPG, JPEG and PNG only, at most 5 MB, sourced from either the device camera
  or the device gallery.
- **FR-082**: A file failing the type or size constraint MUST be rejected with the reason
  before any submission is attempted.
- **FR-083**: Pressing "SEND & GIVE POINTS" MUST raise a confirmation dialog reading
  "Confirm sale of Rp[amount] and award points to [visitor name]?", offering "Not anymore"
  and "Sure, let's go!".
- **FR-084**: "Not anymore" MUST record nothing, move no points, and preserve what was
  entered.
- **FR-085**: "Sure, let's go!" MUST record the transaction against the user's Tenant, credit
  the points the event's active rule set computes (FR-066, FR-211), write a ledger entry, and
  return the workspace to the scanner.
- **FR-086**: Recording the transaction and crediting the points MUST be all-or-nothing: a
  failure MUST leave no transaction, no ledger entry and no balance change.
- **FR-087** *(revised 2026-09-09)*: A transaction the rule set awards zero points for MUST
  still be recorded, with a zero-delta ledger entry. *The qualifier "at or above the minimum" is
  removed with FR-068; every accepted sale is now in scope, whether it earns nothing because it
  falls short of a `MULTIPLY` step or because no `CONDITIONS` rule matches it.*
- **FR-088**: On success the cashier MUST be shown "The transaction has been saved and the
  points have been credited to the visitor's account".
- **FR-089**: Tenant transactions MUST be **unlimited**. No cap of any kind applies — not per
  ticket, not per email, not per tenant, not per day. A tenant records as many sales as the
  visitor makes, and each one credits points. There is deliberately no tenant equivalent of the
  booth limit (A-06).

- **FR-090** *(revised 2026-09-02)*: The transaction amount MUST be stored on the tenant
  transaction it produced, and MUST NOT escape it. Specifically:
  - It MUST be persisted in exactly ONE place: an amount column on `tenant_transactions`. It
    MUST NOT be copied onto the ledger entry (FR-104), which is a points record.
  - It MUST NOT appear in any structured log, metric, trace or audit record. This half of the
    original rule is **unchanged** and is separately verified: a stored column is
    access-controlled and deletable, while a log line is copied to wherever logs ship.
  - **In force: Principle XI reached v8.0.0 on 2026-09-04.** Exactly ONE response and ONE
    screen may return or display it *(revised 2026-09-04)*: the
    tenant detail **Overview transaction list**, to an Admin, as a per-transaction figure. The
    "for now" in the original wording anticipated this; the reader is now named rather than
    absent. Every other response and every other screen MUST NOT carry it — no revenue total,
    no average, no per-tenant money, and no amount on the tenant list. The exception is
    deliberately a single endpoint so the rule stays checkable: a short list of places to
    verify beats a principle nobody can test.

  Rationale for the change: the amount is worth keeping. The cost is stated rather than
  hidden — "the organiser cannot see revenue" used to be enforced by the absence of a column
  and is now enforced by the absence of a reader, which is a weaker guarantee that more
  decisions can erode.

### H. Payment-proof storage

- **FR-091**: Uploaded images MUST be stored in durable object storage, outside the database,
  with their metadata in **one `uploads` table serving every purpose** — payment proofs and
  event brand assets alike.
  - The owning record is named by the pair **(`type_id`, `ref_id`)**, and `ref_id` is the table's
    **only** identifier — there is no separate `event_id` or `tenant_id` column. It is a UUID
    holding a transaction id or an event id, and `type_id` references `master_upload_type`, which
    says which. `ref_id` carries **no foreign key** — a column that must point at a transaction
    *or* an event cannot be constrained to one of them — and the lost `ON DELETE RESTRICT` is
    recorded as the price rather than glossed over.
  - `ref_id` names **what CLAIMED the upload, never who owns it.** An owner is known at mint time
    and would therefore never be NULL, which is what FR-095's sweep depends on. The event and the
    tenant survive in the server-chosen object key, which is what the storage prefix policy reads.
  - `master_upload_type` follows the `master_social_media` shape: `smallint GENERATED ALWAYS AS
    IDENTITY`, **seeded ids fixed as a schema contract**, `is_active` to retire a type instead
    of deleting the row, `created_by` = `'SYSTEM'`.
  - The type MUST NOT carry access policy as data. See FR-094.
- **FR-092**: The browser MUST upload the image directly to that store using a time-limited,
  single-purpose credential the application server issues; the image MUST NOT be relayed
  through the ticketing API.

  **COMPRESSED IN THE BROWSER since spec 029 FR-076** *(2026-09-16)*: a payment proof, a till
  proof, an event banner and a story screenshot are re-encoded to JPEG at 70% quality BEFORE that
  upload, so the bytes crossing a venue's mobile connection are the compressed ones. The 5 MB
  ceiling still applies to the file **as picked**, so a refusal happens at the picker rather than
  after a wait. **Event logos are exempt and keep their original format**: they carry transparency,
  and a JPEG has none — a re-encoded logo gains a white box on every dark surface it sits on
  (spec 029 FR-077).
- **FR-093**: That upload credential MUST be issued only to a signed-in tenant user, MUST be
  bounded in lifetime, and MUST constrain the object key, content type and maximum size it
  can be used to write.

  **EXTENDED by spec 029 FR-052** *(2026-09-16)*: the same credential is now minted for a
  **visitor** as well, against their own asserted identity rather than a staff session, so a story
  screenshot travels browser → object store like every other image (Principle X). The constraints
  are unchanged and are what make that safe: the key, the content type and the size ceiling are all
  fixed by the server at mint time, so a visitor credential can write exactly one object in one
  prefix. "Signed-in tenant user" therefore reads as "the actor the credential was minted for";
  it is not a fourth access regime.
- **FR-094**: A stored proof MUST be readable only through a time-limited credential issued to
  a signed-in staff user of the event that owns it, and MUST NOT be reachable at a public or
  guessable address. With no `event_id` column on `uploads`, the owning event MUST be **resolved**
  rather than read: for a brand asset `ref_id` is the event; for a proof the event is reached
  through the transaction. It MUST NOT be parsed out of the object key — the key exists to be
  unguessable and to select a storage prefix, and treating it as a parseable authorization record
  would make a naming change a privilege change. Now that one table holds objects under two access regimes — proofs
  read through a per-read, five-minute signed link, brand assets through a reusable one (FR-061)
  — **which regime applies MUST be derived from the upload's type in application code, and MUST
  NOT be stored on the row or configured in `master_upload_type`.** The type selects the
  object key's top-level folder at mint time, and the folder decides which kind of link a
  file gets; a stored flag would be a second source of truth whose disagreement with the first
  is silent until a payment proof is handed out as a shared link. The mapping lives in
  application code, where a database row cannot edit it. *(amended by spec 032, 2026-09-24: no
  bucket policy grants anonymous access any more, so the folder no longer selects a policy.)*
- **FR-095**: An object whose `uploads` row has a NULL `ref_id` MUST be unreachable from every
  application surface, and MUST be deleted by a sweep after a bounded period. **`ref_id IS NULL`
  is the single orphan test, for every type**: a row is minted NULL, the object is uploaded, and
  the reference is written only when the owning change is saved — a sale claiming its proof, or
  an admin committing a brand asset. Writing `ref_id` at mint time, though the event id is
  already in hand for a brand asset, is forbidden precisely because it would make those rows
  permanently non-NULL and therefore invisible to the sweep.

### I. Booth award capture

- **FR-096** *(revised 2026-09-02)*: The game master workspace MUST offer the same
  camera-only ticket resolution (FR-146, FR-147) and the same invalid-ticket handling as the
  tenant workspace.
- **FR-097**: A valid scan MUST display the visitor's name, the ticket identifier, the booth
  name and the award that will be granted. It no longer shows the ticket's **games
  played** (removed 2026-09-03); the figure is still computed on read for the ledger and
  the leaderboard, and is simply not part of this screen.
- **FR-098**: On confirmation the award MUST be credited and a ledger entry written,
  attributed to both the awarding user and their Booth.
- **FR-099**: A game master user MUST NOT be able to enter an amount, alter the award, or
  attach a file.
- **FR-100**: The booth's own award limit (FR-071) MUST be enforced on the server, counted
  **per Booth, per ticket, per period** — not per user, so a booth's several operators cannot
  multiply one visitor's take, and not per email, so a holder of several tickets is limited once
  per ticket. At the
  limit the scan MUST still resolve the visitor, and the award MUST be refused with a message
  naming the limit **and its period** — "5 today", not "5" — writing no ledger entry. An operator
  who cannot tell a spent day from a spent lifetime cannot tell the visitor when to come back.
  When the limit is "unlimited", no award may ever be refused on this ground. Note the deliberate asymmetry with FR-102: the **limit** counts
  tickets, the **balance** accrues to an email (A-34).
- **FR-101**: Two concurrent awards from one Booth to one visitor MUST NOT both pass a limit
  that admits only one.

### J. Visitor points and ledger

- **FR-102**: The system MUST maintain, per event, a point balance keyed on the **visitor's
  email address**, not on a ticket. One person holding several tickets to the same event has
  one balance, and every credit earned through any of those tickets accrues to it. The
  balance carries the visitor's name as captured at issue for display.
- **FR-103**: Buying a ticket MUST NOT award, create or change any points. No transition of
  the purchase journey may mutate a balance or write a ledger entry — not a booking, a free
  registration, a payment settlement, a hold expiry, a cancellation, nor a ticket's admission
  at the gate. **Corrected 2026-09-09:** this said points move only through a tenant sale, a booth
  award, or an admin adjustment. Constitution Principle XI has admitted **four** sources since
  amendment 6.10.0 — those three plus a **visitor's own self-service submission**, which spec 028
  owns and Principle XII bounds. Three remains the count of sources THIS feature writes, which is
  what the sentence was describing; it was never a claim that no fourth could exist. The
  prohibition itself is untouched and absolute: no transition of the purchase journey moves points
  through any of the four. Rationale: the purchase journey is guest-first and untouched by this feature,
  and wiring points into it would put a loyalty write inside the order-writing transaction
  that Principle IV keeps free of extra work.
- **FR-104**: Every change to a balance MUST be recorded as an append-only ledger entry
  carrying the visitor, the event, the point delta, the resulting balance, the source — one of
  **tenant sale, booth award, or admin adjustment** *(FOUR since spec 029 FR-051, which adds the
  visitor's own story submission — the source Constitution Principle XI has admitted since v6.10.0
  and nothing wrote until now)* — the Tenant or Booth it came from where
  it came from one, **the staff user who created it**, the reference to the originating
  transaction where one exists, the configuration values in force where a rule produced the
  figure, and the time. A ledger entry MUST NOT carry the transaction amount, which lives on
  the tenant transaction alone (FR-090).
- **FR-105**: A ledger entry MUST NEVER be updated or deleted. A correction MUST be a new,
  compensating entry — which for staff is the admin adjustment of FR-115.
- **FR-106**: A balance MUST always equal the sum of the ledger entries for that email on that
  event, and MUST be reconstructible from the ledger alone.
- **FR-107**: Concurrent credits to the same email MUST all be recorded, with no credit lost —
  including credits arriving through different tickets of the same holder at the same moment.
- **FR-108**: An event Admin MUST be able to read the ledger for their own event and no other,
  filtered at least by visitor, by tenant, by booth and by source.

  **Those four filters are the ENDPOINT's, and only one of them has a control** *(clarified
  2026-09-10, FR-221)*. `GET /admin/ledger` takes all four and keeps them. **Visitor History draws a
  search box and nothing else**: the `email` filter arrives from a LINK rather than a control, and
  there is no tenant, booth or source selector on the screen — the design draws none, and an
  organisation's own movements are read on its own page (FR-184's tenant Overview, FR-188's booth
  Activity list). This requirement is not a licence to add three `SearchParamSelect` controls to that
  screen; a change that wants them is overruling FR-221, not satisfying this.
- **FR-109**: Points MUST be scoped to an event: the balance key is (event, email). The same
  email's balance on one event MUST NOT be visible to, or affected by, another event.
- **FR-110**: An event Admin MUST be able to change any visitor's balance on their own event
  by any amount, in either direction, with no approval step. A Super Admin MUST be able to do the
  same on any event. No other role may adjust a balance.

  **An adjustment MUST NOT take a balance below zero** *(amended 2026-09-11, FR-223)*. A deduction
  greater than the visitor's current balance is REFUSED — at the endpoint, so the rule holds for
  every caller, and at the dialog, so an admin is told before the round trip. Deducting exactly the
  balance is allowed: the design's wording is *must not EXCEED* the current total, and landing on
  zero is a legitimate correction.

  *This replaces "with no cap … and no restriction on magnitude".* That clause was deliberate — the
  control is accountability, the entry names its author, rather than restriction — and
  `TestAnAdjustmentIsUnrestrictedInMagnitudeAndSign` existed to assert the absence. **Magnitude in
  the POSITIVE direction is still unrestricted**; only the negative direction gained a floor.

  **This is a rule on THIS surface, not a system invariant.** Voiding a sale (FR-184) and removing a
  booth award (FR-186) still append compensating negatives without checking the total, so a balance
  can still go below zero by those routes — accepted 2026-09-11. No requirement, test or comment may
  claim that balances are never negative.

  **This capability is API-ONLY, deliberately** *(FR-221, 2026-09-10)*. `AdjustDialog` was the one
  console surface for it and was DELETED with the read-only rebuild of Visitor History;
  `POST /admin/points/adjust` keeps its route, its `points.adjust` permission and every refusal
  above. **This is NOT a recorded gap awaiting a screen** — unlike the tenant-cashier gap of
  2026-09-04. A free-hand balance edit detached from the sale or award that went wrong is the one
  correction nothing can be checked against; the two anchored reversals (FR-184, FR-186) cover the
  mistakes that actually occur. The rule above is unchanged and still enforced at the endpoint.
- **FR-111**: An adjustment MUST be written as an ordinary append-only ledger entry with
  source *admin adjustment*, naming the admin who created it (FR-104). It MUST carry a free-text
  reason, which MUST be stored and displayed *(amended 2026-09-10: this said MAY. An adjustment is
  the one movement built from nothing but an admin's judgement, and the reason is the only thing that
  explains it afterwards — FR-223)*. No adjustment may exist outside the ledger.
- **FR-112**: An adjustment MUST NOT alter, reverse or delete any existing entry. FR-105
  applies to it unchanged: an adjustment is a new entry that moves the balance, never an edit
  of the entry that caused the problem.
- **FR-113**: An adjustment MUST count toward the leaderboard on exactly the same terms as
  any other entry, by its own timestamp (FR-127). An admin correcting a mis-keyed award
  therefore corrects the ranking too.
- **FR-114**: An adjustment MUST target an **email**, and MUST be refused for an email that
  holds no ticket on that event — a balance exists only for someone who attended (FR-102).

### K. Verification and observability

- **FR-115**: Both operator flows MUST arrive with end-to-end acceptance coverage driving a
  real browser against the real API, per Principle VIII, covering at least: username sign-in
  and role separation, cross-tenant refusal, a valid sale through to a credited balance, the
  FR-067 award arithmetic, an invalid-ticket refusal, a below-minimum refusal at the API, a
  rejected file, a cancelled confirmation, a booth award, a booth award refused at the limit,
  a deactivated Tenant refusing its users, an admin creating a tenant and a booth with users
  under each, a leaderboard ranking that excludes an out-of-window movement, an admin
  adjustment appearing in the ledger with its author, and a completed purchase leaving every
  balance untouched.
- **FR-116**: Each new acceptance spec file MUST present its own client address so no two
  scenarios share a throttling allowance.
- **FR-117**: The suite MUST pass with the read cache enabled and disabled, and with
  throttling enabled and disabled.
- **FR-118**: Staff authorization decisions and every point movement MUST emit a structured
  record carrying the route, the outcome and correlation identifiers, and MUST NOT carry
  visitor names, email addresses, usernames, or credentials.

### L. Admin console surfaces

- **FR-119** *(revised 2026-09-09)*: The Admin workspace MUST be a sidebar dashboard: a persistent
  navigation rail listing the admin's sections, a content area, and a collapse control. **FR-218 is
  the authoritative list of what that rail holds**, and supersedes the menu recorded in the
  clarification of 2026-09-04.
- **FR-120**: The Admin workspace MUST offer a sign-in page of its own at the admin prefix,
  taking a **username** and password (FR-016). *Corrected 2026-09-01: this said "an email
  address and password (FR-017)", which predates the clarification that moved every role
  except Super Admin onto usernames. A-18 records that move and A-21 already flagged this
  sentence as stale; FR-016 names Admin explicitly, and the `users` CHECK constraint then in force
  allowed one identifier per account, so an email-based Admin sign-in could not have worked.*
  *(2026-09-08: FR-016 now covers every role including Super Admin, and that CHECK constraint —
  `users_exactly_one_identifier` — is dropped by migration 000033. This requirement is unaffected:
  the Admin took a username before and takes one now.)*
- **FR-121**: The Admin workspace MUST offer **tenant management**: list the event's tenants,
  create one, edit its name and code, deactivate it, and manage the users under it.
- **FR-122** *(revised 2026-09-04; the amount exception is permitted by Principle XI
  v8.0.0)*: Tenant management MUST NOT display revenue, totals,
  averages, or any other AGGREGATE monetary figure — the organiser's view of a merchant is a
  points view. The single exception is the tenant detail **Overview transaction list**, which
  MUST show each sale's own amount beside the points it awarded (FR-090); a per-sale figure is
  what an admin checks a receipt against, and it is not a revenue view. Everywhere else —
  the tenant list, every summary, every other response — carries points and no money. Since
  2026-09-02 the amount IS stored, so this is enforced by the API returning no such field
  except on that one endpoint, rather than by there being nothing to return (FR-090, A-28).
- **FR-123** *(annotated 2026-09-10)*: The Admin workspace MUST offer **booth management**: list
  the event's booths, create one, edit its name, code, award override (FR-070), award limit and
  reset period (FR-071) — including setting the limit to unlimited and returning to inheriting the
  event's values — deactivate it, and manage the users under it.

  **The editor enters the three states through TWO SWITCHES** (design nodes `2350-2629`,
  `2350-2656`, `2350-2693`), and they map onto FR-071's states exactly:

  | Use Special Points | Visitor Limit & Reset Period | Stored |
  |---|---|---|
  | OFF | — | `INHERIT` |
  | ON | OFF | `UNLIMITED` |
  | ON | ON | `FIXED`, with the number and period shown |

  **Unlimited MUST NOT be an emptied number box.** The editor expressed it that way until
  2026-09-10, which made unlimited indistinguishable from an unfinished edit and contradicted
  FR-071's own rule that the three states must not share an encoding.

  **A control whose switch is off MUST be hidden, not disabled**, and a value the admin typed MUST
  survive the switch being turned off and on again — a switch chooses which state applies and never
  instructs the form to forget the other one. Each override
  MUST show whether it is set here or inherited: "10, inherited" and "10, set here" are
  different states, and an editor rendering them identically cannot be used to clear one.
  *(Revised 2026-09-07: "returning ANY OF THE THREE to inheriting" is superseded by FR-187 —
  the editor returns all three together, through one switch.)*
- **FR-124** *(revised 2026-09-07)*: The booth LIST MUST NOT show awarded-point totals, the
  award value in force, or the award limit. It carries the booth, its number, its status badge
  and a link to the detail page, exactly as the tenant list does. The booth DETAIL HEADER MUST
  carry a FLAG stating that this booth overrides the event's points — the fact of an override,
  not its value — so "10, inherited" and "10, set here" stay distinguishable without the header
  restating a setting it cannot edit. The award value, the limit and the reset period are read by
  opening Edit (FR-187).

  **No booth surface renders an awarded-point TOTAL.** The requirement to show one is withdrawn
  rather than moved: the Activity tab lists every award with its points, and a rolled-up figure
  answers a question this feature does not ask.
- **FR-125**: Creating a tenant or booth user from these surfaces MUST surface the initial
  password exactly once, per FR-045. *(Clarified 2026-09-08: the username needs no such reveal —
  the creator typed it and already knows it (FR-194). Only the generated password is
  show-once.)*

- **FR-217** *(added 2026-09-09; presentation revised 2026-09-10)*: The point configuration surface
  MUST be titled **Point Management**, live at `/admin/point-settings`, and present the
  configuration as **three cards**, in this order (design nodes `2144-1396`, `2157-3818`,
  `2347-1498`, `2082-4517`):
  1. **Activity Base Points** — the event's default booth award (FR-069) and the global visit limit
     and reset period (FR-070, FR-071). These are the event-level GLOBALS a booth may override; the
     card MUST NOT imply they are the only values in force, since FR-070 makes them inherited
     rather than copied. It MUST also carry the **unlimited switch** below.
  2. **Social Media Validation** — the points a submission awards and the submission limit
     (FR-216), as **two side-by-side sub-cards** (node `2347-1498`). It MUST NOT carry a derived
     figure of any kind: every number on this screen is a stored setting an admin typed, and a
     computed preview is a second thing that can disagree with the configuration.
  3. **Tenant Spending Tiers** — the mode selector and the active mode's editor: the rule table with
     add and per-row delete in `CONDITIONS` (FR-213, presented per FR-220), the inline row in
     `MULTIPLY` (FR-212). The INACTIVE mode's values MUST NOT be shown, and MUST NOT be lost
     (FR-211).

     **The selector MUST be TABS** *(2026-09-10)*, not a pair of pressed buttons — it is a mutually
     exclusive choice between two editors, and `role="tablist"` is what gives it arrow-key
     navigation and announces which is selected. It MUST be **controlled** by the form: the mode is
     saved configuration, so tabs holding their own selection could let the visible editor and the
     document being saved disagree.

     It wears the design system's **`default` tab variant**, restyled to node `2157-3128`: a dark
     track with a raised pill behind the active tab (`background` / `border` / `input` /
     `muted-foreground`, not literal hex — staff may switch to light). **The `line` variant MUST be
     left exactly as it is**, including FR-148/FR-166's brand-coloured active label, so the default
     variant's rules MUST be scoped by the list's `data-variant` rather than applied to every
     trigger.

  Editing MUST be **explicitly committed, not saved per field**: while the form is dirty a
  **floating card** offering **Discard** and **Apply Changes** MUST be present, and no change
  reaches the configuration until Apply is pressed. Rationale: these values price every sale and
  award at the event, and a half-entered rule taking effect on keystroke is a mispricing nobody
  asked for. Its ABSENCE is equally load-bearing — it is what tells a reader the screen shows what
  is in force.

  **Presentation, drawn rather than invented** (node `2157-3818` for the save card, `2082-4517` for
  the dropdown):
  - The save card **floats over the content**, narrower than the column — not a full-bleed bar
    pinned to the viewport edge. It is **`fixed` to the viewport bottom**, offset by a
    `--content-inset-left` custom property the SHELL publishes from its own sidebar state
    *(2026-09-10)*. `sticky` was tried and withdrawn: it pins only while the form extends below the
    fold, so a short page strands it mid-screen. It carries an icon, "Save Changes" over "Save your changes to keep
    your data up to date.", then Discard and Apply Changes.
  - It is **centred on the CONTENT AREA beside the sidebar, never on the viewport** *(2026-09-10)*.
    Centring on the viewport puts it visibly left of the content, because the sidebar occupies part
    of that width. It MUST NOT be positioned by offsetting a fixed element by the sidebar's width:
    the sidebar collapses from 16rem to a 3rem rail, so any such offset is correct in one state and
    wrong in the other.
  - It **animates in and out** *(2026-09-10)*: rising from below and fading in when the form becomes
    dirty, reversing over roughly 150ms when it stops being dirty. Three rules make the exit safe,
    because it requires the card to stay mounted after `dirty` clears:
    - The leaving state MUST be derived from `dirty` falling, never set independently — `dirty`
      remains the single answer to "does the screen match what is in force".
    - Becoming dirty again mid-exit MUST cancel the exit rather than queue a second one.
    - The card MUST be **inert while leaving**, so a click landing during the fade cannot save a
      form that is already clean.
  - The reset period reads **"Unlimited (no reset)", "Daily", "Weekly", "Monthly"**, rendered in the
    design system's Select rather than a native `<select>`. The stored values are unchanged.
  - Number inputs carry a **unit chip** in a divided cell — `PTS`, `Visit`, `TIMES` — and money
    carries an `Rp` **prefix**. The unit is part of the control, not hint text beneath it.

    **The `CONDITIONS` rule table is the ONE exception** *(2026-09-10)*: node `2157-3121` draws its
    affixes INSIDE the field, undivided and unfilled, at a compact height. Both treatments are
    drawn and neither supersedes the other — they are different densities for a table row and a
    settings row — so the shared control carries both as variants rather than one card being made
    to look like the other. See FR-220.
  - Settings rows are **two-column**: heading and description left, control right.
  - `MULTIPLY` is entered as **one inline row** — `Rp [amount] → + [points] PTS` (FR-212). It
    carries **no explanatory sentence** about rounding: the design has none, and the rule is pinned
    by tests rather than by prose on screen *(2026-09-10)*.
  - **Activity Base Points' limit row is TWO LINES when its switch is on** (nodes `2350-2095`,
    `2187-7107`): heading and description with the switch at the row's right edge, then the number
    and the reset period beneath. With the switch off the row collapses to heading, description and
    switch — the controls are hidden, not merely disabled.

  **The mode toggle reads "Multiply", not the design's "Multiplay".** The drawing carries a typo,
  and the word names a mode the API, the column CHECK and every stored document spell `MULTIPLY`.

  The screen MUST NOT carry the minimum transaction amount (FR-068, withdrawn) or the visitor
  handle prefix (moved, FR-219).
- **FR-218** *(added 2026-09-09)*: The staff sidebar MUST hold exactly these entries, in this
  order, in these two groups:

  | Group | Entry | Route | Status |
  |-------|-------|-------|--------|
  | MAIN MENU | Leaderboard Management | `/admin/leaderboard` | ships |
  | MAIN MENU | Tenant Management | `/admin/tenants` | ships |
  | MAIN MENU | Booth Management | `/admin/booths` | ships |
  | MAIN MENU | Story Management | `/admin/story-management` | ships *(spec 029 FR-064; NOT rendered until 2026-09-16)* |
  | MAIN MENU | Event Management | `/admin/event` | ships (FR-219) |
  | MAIN MENU | Orders | `/admin/orders` | ships *(added 2026-09-11, FR-231)* |
  | MAIN MENU | Attendance Overview | `/admin/attendees` | ships *(added 2026-09-11, FR-231; renamed 2026-09-14, FR-271)* |
  | SYSTEM | User Management | `/admin/user-management` | ships (FR-191) |
  | SYSTEM | Point Management | `/admin/point-settings` | ships (FR-217) |
  | SYSTEM | Visitor History | `/admin/ledger` | ships |

  **"Branding" and "Your password" are no longer sidebar entries** (FR-219). Grouping is
  presentation only: rendering a link is not granting access, and every route is refused by the API
  unless the actor's role holds it (FR-025) and scoped to the caller's own event by a `WHERE`
  clause rather than by this list. The Super Admin's rail follows FR-134 and carries the entries its
  role holds, in the same order and groups. **AMENDED 2026-09-23 (FR-277):** except its
  **Leaderboard** entry, which sits directly after Events in the MAIN MENU rather than first — the
  Super Admin's rail opens on the event catalogue, and its leaderboard is always one event's.
- **FR-219** *(added 2026-09-09)*: The Admin workspace MUST offer **Event Management** at
  `/admin/event`, and it MUST absorb the branding controls that reached the console at
  `/admin/brand`. FR-059 to FR-064 are unchanged in substance — every brand control keeps working
  and keeps its rules; only the route in changes, and the old path MUST NOT be left as a second
  live entrance to the same controls.
  - **Your password** (FR-050) MUST move from the sidebar to the **profile** — the footer card
    already carrying the signed-in user — and MUST remain reachable. A password change losing its
    route would leave FR-020's "no self-service recovery" as the only path, which is a different
    product.
  - The **visitor handle prefix** (spec 028 FR-037) belongs here and MUST land here when this
    surface is next extended. **That gap is CLOSED by FR-230** *(2026-09-11)*: the prefix is a tab on
    the event detail page and both roles hold it. The accepted-gap wording above is superseded and the
    seeded value (FR-074, spec 028 FR-039) is no longer the only reachable one.

- **FR-220** *(added 2026-09-10)*: The `CONDITIONS` rule table MUST be presented as node `2157-3121`
  draws it. Six requirements, each of which a plausible screen gets wrong:
  - The **column header MUST always be shown** — Operator, Transaction Value (Rp), Reward Points —
    above a rule-set of any size, INCLUDING an empty one. With no rules, the header stands and the
    empty explanation (FR-214) sits BENEATH it, rather than replacing it. A table that hides its
    own headings when empty reads as a table that failed to load.
  - Each rule MUST be its own **bordered card**, and the row MUST take a `primary` outline while any
    control inside it holds focus. This is presentation: it carries no validation meaning, and a
    refusal still renders as text beneath the row it belongs to (FR-214).
  - The **reward-points field MUST be tinted with `primary`** — fill, border, figure and its trailing
    `PTS` chip — so it follows an event's brand (FR-148) rather than a fixed colour. It MUST NOT use
    `destructive`, which is the vocabulary of the refusal directly below it.
  - The **operator control MUST be the project's `Select`**, not a native `<select>`, showing the
    comparison glyph beside its label in both the trigger and the list. The stored value stays the
    ASCII symbol (FR-213); the glyph is presentation and MUST NOT reach it.
  - **Money is grouped in the browser and plain on the wire.** The transaction-value field MUST
    accept and display Indonesian thousands grouping (`20.000`) — on entry as well as on render —
    and the client MUST parse it to plain digits before submitting. The request body and the stored
    `tenant_rule` document MUST carry `20000`. A dot inside a stored amount is read by
    `decimal.NewFromString` as a DECIMAL POINT, so a document holding `"20.000"` prices as twenty
    rupiah and every rule matches almost every sale.
  - The header and the rows MUST **scroll horizontally together** below the width the fixed columns
    need, so column headings can never come to sit above the wrong controls.

  `MULTIPLY` is deliberately NOT covered by this requirement and keeps its own drawing
  (`2157-3818`): divided affixes, raw digits, no grouping. The two modes formatting money
  differently on one card is accepted, because the stored document is identical either way.

- **FR-221** *(added 2026-09-10)*: **Visitor History** (`/admin/ledger`, FR-218) MUST be a
  READ-ONLY listing of the event's point movements, presented as node `1254-6114` draws it. It MUST
  carry no control that writes and no row action of any kind.

  **The name is canonical.** In prose this spec also calls it *the point history* (FR-108, US6); both
  name the same screen. It is NOT "Visitor Activity" — that would collide with the booth detail's
  Activity tab (FR-188), the Activity Base Points card (FR-217) and this table's own `ACTIVITY`
  column, giving one word four referents on adjacent screens.

  **SIX COLUMNS, in the order drawn:**

  | Column | Content |
  |--------|---------|
  | `TIME` | `created_at`, newest first |
  | `USERNAME` | the visitor's handle with an initials avatar, as the booth Activity list renders it |
  | `EMAIL` | the ledger entry's `email` — the balance key (FR-101) |
  | `ACTIVITY` | `source`, relabelled |
  | `CREATED BY` | the staff member's full name |
  | `POINTS` | the signed `delta`, in the event's brand accent (FR-148), never `destructive` |

  **`ACTIVITY` is `source` relabelled** — `TENANT_SALE` "Shopping", `BOOTH_AWARD` "Game",
  `ADMIN_ADJUSTMENT` "Adjustment" — and `source` stays a closed `CHECK` of three. The design's
  **Story** value MUST NOT be rendered: no source can produce it, and it arrives in a later spec
  alongside the source itself.

  **That later spec is 029, and it has arrived** *(2026-09-16)*: `VISITOR_SUBMISSION` is a fourth
  `CHECK` value and `ACTIVITY` now renders **Story** for it (spec 029 FR-051). The sentence above
  stands as written — the value was withheld until the source existed, not forbidden. The screen
  stays read-only: FR-221's "no control that writes and no row action of any kind" is untouched, and
  a story is removed from Story Management, never from here. Adjustment rows MUST be listed, though the design draws none, or the
  reversals FR-184 and FR-186 write would be invisible and the listing would no longer sum to the
  balance (US6 scenario 2).

  **The `ACTIVITY` cell carries each row type's SECONDARY FACT as a muted second line**, which is
  what keeps two acceptance scenarios standing without a seventh column or a row action:

  - an **adjustment** shows its `reason` (US6 scenario 8);
  - a **tenant sale** shows the rule in force when the figure was produced — `applied_step_amount`
    and `applied_points_per_step` (US6 scenario 5, FR-104).

  No row carries both: a sale has no reason and an adjustment applies no per-amount rule. A **booth
  award** has neither and shows the label alone. *(Added at plan time, 2026-09-10: the clarification
  session gave `reason` this home and did not notice that the applied rule had lost its own. Both are
  facts a dispute turns on, and one pattern serves them.)*

  **`CREATED BY` names the STAFF MEMBER by full name** — `users.display_name`, already returned as
  `created_by_name`; there is no separate `full_name` column, and FR-191's "full name" reads the same
  one. Never the organisation, despite the design's placeholder string. The tenant or booth is NOT a
  column here: an organisation's own movements are read on its own page (FR-184, FR-188). US6
  scenarios 1 and 3 are amended to match.

  **Every action the screen used to carry has an anchored home and MUST NOT be duplicated here.**
  Voiding a tenant sale is the tenant Overview's (FR-184); removing a booth award is the booth
  Activity list's (FR-186); opening a sale's proof is the tenant Overview's, through
  `/admin/ledger/:id/proofs` (FR-094). `AdjustDialog` and the route's use of it are DELETED, leaving
  FR-110's arbitrary adjustment with an API and no screen. *(REVERSED the same day: this read
  "accepted, and NOT a gap to close". FR-223 gives the capability a screen — on the LEADERBOARD, not
  here. Visitor History remains read-only exactly as this requirement describes: no dialog, no row
  action, nothing that writes.)*

  **The SEARCH matches the visitor's USERNAME and EMAIL, and nothing else** (FR-174). The placeholder
  MUST read "Search by name or email", not the design's "Search By Name Or Transaction ID" — no
  column here shows a transaction id, so nothing on the page could be pasted back into the box.
  `ListEventLedger` MUST join `attendees.username` by email through the lateral subquery the
  leaderboard, booth Activity and tenant sales queries already use. The adjustment `reason` is NO
  LONGER searched.

  It MUST page on the server through `DataTable` (FR-174, FR-183), carrying the design's page-size
  selector, and MUST render an explicit empty state, matching the booth Activity list (FR-188). The
  event is never addressable: it comes from the session (FR-109).

- **FR-222** *(added 2026-09-10)*: The Admin workspace ROOT — `/admin` — MUST redirect to
  **`/admin/leaderboard`**. It was `/admin/tenants` until this change.

  **A redirect, not a second copy of the screen.** Two routes rendering one screen drift, and the
  address someone bookmarks should be the one they end up on. The root is a signpost: a role owns a
  PREFIX, not a screen, and until this page existed the prefix resolved to nothing and an admin was
  shown a 404 immediately after a successful sign-in.

  **The destination is FIXED here, not derived from FR-218's sidebar order.** A sidebar order is
  presentation and a landing is a product decision; tying them would mean any new entry inserted at
  the top of the rail silently moves where every admin lands.

  **The Super Admin root is NOT affected.** `/super-admin` is a different prefix with its own root and
  lands on `/super-admin/events`.

  Both roles that reach this prefix hold the leaderboard permission — Admin and Super Admin are
  granted permission folder 4's `/admin/leaderboard` rows in the RBAC seed — so the landing cannot
  redirect into a refusal. **NARROWED 2026-09-23 (FR-284):** folder 4 now also holds the per-event
  `/super-admin/events/:id/leaderboard` rows, and those are granted to the Super Admin ONLY; "folder
  4" is therefore no longer a single grant both roles share. An
  event with no leaderboard window configured is the NORMAL state of a new event: `leaderboard_from`
  and `leaderboard_to` are nullable with no default, and a NULL bound means *unbounded* rather than
  *empty*, so a fresh event's first screen ranks all-time rather than erroring.

  The acceptance suite pins this at **17 sign-in call sites** across `event-admin`,
  `user-management`, `booth-management` and `point-settings`. `staff-rbac.spec.ts` signs a booth
  operator in at `/admin` and expects `/game-master`; that asserts FR-037's refusal to serve a
  workspace the role does not own, not this landing, and it does not change.

- **FR-223** *(added 2026-09-10)*: An Admin MUST be able to adjust a visitor's points **from the
  leaderboard**, and from nowhere else in the console.

  **AMENDED 2026-09-23 (FR-277, FR-283)**: a Super Admin MUST be able to as well, on any event, from
  the Super Admin's leaderboard — and likewise from nowhere else in that console. Everything below
  applies unchanged, the dialog, the cap and the required reason included, and the entry names the
  acting Super Admin as its author.

  **The control has two placements.** Table rows carry it in the `···` overflow menu (node
  `1568-30759`); the **top three podium cards carry a pencil**. The design draws only the first —
  the podium control is a deliberate addition, because the three visitors most likely to be disputed
  would otherwise be the three an admin cannot correct.

  **The dialog takes a DIRECTION and an AMOUNT, never a new total** (design node `1568-31132`,
  updated 2026-09-10). Two separately labelled fields: **Action**, a selector reading "Plus (+)" or
  "Minus (−)", and **Amount**, a box holding a POSITIVE number placeheld "Enter amount". The sign
  comes from the selector and nowhere else, and the selector DEFAULTS to "Plus (+)".

  **It shows CURRENT POINTS above the fields — the visitor's BALANCE** *(revised 2026-09-11; this
  said the in-window leaderboard figure)*. The displayed number must be the number the cap uses
  (FR-110), and a cap against anything but the balance would not prevent the thing it exists to
  prevent. On an event with no window configured the two are the same number, which is most events.

  **A DEDUCTION GREATER THAN THAT FIGURE IS REFUSED.** Save is disabled and the design's warning is
  shown — *"The number of points deducted must not exceed the current total points"* — with the
  Amount field marked invalid (node `2398-2992`). Deducting exactly the balance is allowed. The
  endpoint refuses it too (FR-110), so the rule does not depend on the screen.

  A SNAPSHOT taken at open: the board holds a live stream, and a figure changing under the admin
  mid-edit is worse than one a moment stale. The amount typed is still a delta, so a movement
  arriving between opening and Save shifts the result by that movement — but note that it can now
  also make an accepted amount stale, which is why the endpoint enforces the same rule.

  **A reason is REQUIRED** — labelled "Reason for adjustment" with a required marker, placeheld
  "Explain why points are changing…", and given a MULTI-LINE box because it is prose an admin
  writes. Save is refused without it, and the endpoint refuses it too, so the rule does not depend on
  the screen (FR-111, amended).

  What is written is exactly what was typed, signed: an ordinary append-only `ADMIN_ADJUSTMENT`
  entry naming the acting admin (FR-104, FR-111). It moves the visitor's balance and the leaderboard
  figure by the same amount, because both are sums over the same entries. **No API change is
  required**: `POST /admin/points/adjust` already takes `{email, delta, reason}` and already commits
  under the balance row lock.

  **A CLOSED leaderboard window does not stop the edit and does not move the ranking.** The entry
  carries today's time; a window that has ended excludes it, so the balance changes and the board
  does not. The entry MUST NOT be backdated to make it count (FR-126, FR-129).

  **This screen shows the leaderboard figure, which is points earned INSIDE the window** (FR-127) —
  not the all-time balance, which no console screen displays. An adjustment moves both by the same
  amount, so the distinction never reaches the admin as a discrepancy.

  Visitor History gains nothing back: it stays read-only (FR-221).

- **FR-224** *(added 2026-09-11)*: The Admin and Super Admin workspaces MUST each carry a **profile
  page** — `/admin/profile` and `/super-admin/profile` — presented as design node `1603-3433` draws
  it: two cards, **Profile Information** left and **Password & Security** right, side by side on a
  wide viewport and stacked on a narrow one.

  **The two cards MUST NOT be stretched to a shared height.** Each takes its own. The right card
  grows when the change-password section opens (FR-225), and a row that equalises heights would
  expand the left card into empty space — which reads as a panel that failed to load rather than as
  a short one.

  **It is reached from the sidebar's FOOTER CARD** — the one already naming the signed-in user — and
  from nowhere else. FR-218 is unchanged: the profile is NOT a sidebar entry. This page is what
  FR-219's "Your password MUST move ... to the profile" assumed already existed, and it did not.

  **Tenant, Game Master and Gate Keeper get no profile page.** They are scanning surfaces with no
  sidebar and therefore no footer card to reach one from. FR-050 still covers all five roles and
  `ChangePasswordForm` stays shared — what is scoped to two workspaces is the PAGE, not the
  capability.

  **The frame's breadcrumb reads "Visitor history".** That is a copy-paste artefact of the drawing,
  not a requirement; the heading MUST read **Profile**.

  **Profile Information carries four rows: Username, Name, Email, Committee Position.** Username is
  an ADDITION to the drawing and a necessary one — node `1603-3433` shows an email address where the
  identity sits because it predates FR-007, and `username` is now the only sign-in identifier any
  role has. Email is nullable and contact-only (A-19), so an absent one MUST render as a **plain
  hyphen `-` carrying an accessible label**, per FR-205's one-glyph-per-feature rule — never an empty
  cell, never "Not set", and never an em dash, which FR-205 forbids by name. The **Last changed** row
  MUST NOT adopt the hyphen either: a NULL there means "never changed since issue", which is a fact
  rather than an absence (FR-226). Committee Position is the role, as a badge in that role's FR-202
  colour. **Phone (FR-181) is NOT shown.**

  Above the rows sit the avatar initials, the display name, and a sub-line carrying the **scope** —
  the event an Admin acts on, and nothing for a Super Admin, who acts on no single event. That line
  is the same `context` `SidebarShell`'s footer card already renders, which is what the drawing's
  "vapefest.my" is.

  **Every row is READ-ONLY.** The page displays an account; it does not edit one. Changing a display
  name, email or phone stays in user management (FR-189's self exception), and this page MUST NOT
  grow a second entrance to it.

- **FR-225** *(added 2026-09-11)*: Changing your own password MUST happen INSIDE the profile page.
  The design's **Change Password** row is a COLLAPSIBLE trigger, not a link: it expands the form in
  place under "Password & Security" and MUST NOT navigate away. The chevron it draws MUST turn with
  the open state, so the row does not read as a link that failed.

  **Save MUST raise a confirmation dialog before anything is sent**, and the dialog MUST describe
  what actually happens: the password changes, and **every OTHER device signed in as this user is
  signed out**. It MUST NOT warn that the user will need to sign in again on this device — the
  session doing the changing survives (FR-050), and a dialog that over-warns is the failure mode
  this requirement exists to prevent.

  **The collapsible holds two fields and no third.** *Current password*, typed and masked, MANDATORY
  — `POST /api/v1/auth/password` keeps its `{current_password, new_password}` body unchanged. *New
  password*, **READONLY and system-generated**, with a REFRESH control that rerolls it and a COPY
  control, under FR-210's destructive-toned warning: *"Ensure you copy this password. It will not be
  shown again."* The user MUST NOT be able to type a password of their own here — this is FR-196's
  mechanism, now shared by its third caller.

  **A SUCCESSFUL CHANGE IS ANNOUNCED IN A TOAST, and the section then CLOSES** *(settled
  2026-09-11)*. The toast says both halves — every other device is signed out, and this one is not.

  The two go together. An inline confirmation inside the collapsible would be unmounted by the
  close, so the control would appear to do nothing; and a section left OPEN after success shows a
  freshly generated proposal that is **not** the password the account now has, which somebody would
  copy. A toast outlives the panel that raised it, so the section may close safely.

  **The warning is load-bearing, and the reason is the combination of two decisions above.** A user
  who does not copy the value has lost the account (FR-020 leaves no self-service recovery; only an
  admin reset, FR-051, restores it) — and because the session SURVIVES, they will not discover it
  now. They will discover it when that session expires. The screen MUST NOT soften or bury that
  warning.

- **FR-226** *(added 2026-09-11)*: `users` MUST carry **`password_changed_at`**, a nullable
  timestamp, and EVERY write to `password_hash` MUST stamp it — the self-service change (FR-050)
  and the admin reset (FR-051) alike. The profile's **Last changed** row (FR-224) reads this column
  and nothing else.

  **It MUST NOT be backfilled.** Every account predating the column has a NULL, and NULL MUST render
  as **"Never changed"** rather than as a blank or an invented date. That state is information, not
  an absence: it says the account still holds the password its creator generated and handed over
  (FR-043). Substituting `created_at` would destroy exactly that signal while looking tidier.

  **`updated_at` MUST NOT be used for this.** It moves on a display-name edit, a role-and-scope move
  (FR-193) and a deactivation (FR-053), none of which touch the credential.

  **NOTHING MAY AUTHORIZE AGAINST THIS COLUMN.** No query may compare a session's `created_at` to it
  and no middleware may refuse a session for predating it. Constitution **Principle XIII** admits
  exactly ONE mechanism for ending a credential — deleting the session row — and forbids a second by
  name: *"No second mechanism (an epoch counter, a denylist, a **version column**) may be
  introduced."* A timestamp recording password changes is a version column wearing a display label.
  A session created before this stamp MUST still authenticate.

  This is stated in the requirement, not only in the plan, because the tempting change is a one-line
  `WHERE` clause that would look like a security improvement, would pass every existing test, and
  would quietly give the system two revocation mechanisms — which is how a guarantee gets
  half-implemented. FR-050's session rule is unchanged and is the only one: a password change ends
  every OTHER session by deleting it, and keeps the acting one.

  Migration and `SCHEMA.md` land in the same commit.

- **FR-227** *(added 2026-09-11)*: The standalone password screens MUST be DELETED, not left beside
  the profile. `/admin/password` goes, and `SidebarShell`'s `profileHref` retargets to
  `/admin/profile`; `/super-admin/password` goes, and the Super Admin rail's **Your password** entry
  goes with it, replaced by a footer-card link to `/super-admin/profile`. Neither path MAY survive as
  a redirect — FR-219's rule against leaving a second live entrance to the same controls applies
  here unchanged.

  **`ChangePasswordForm` is NOT deleted.** The collapsible presents the same control, and
  `POST /api/v1/auth/password` is untouched.

  **This does NOT satisfy FR-050 for the other three roles, and it never did.** Tenant, Game Master
  and Gate Keeper have no route to a password screen before this change or after it. See Out of
  Scope.

- **FR-228** *(added 2026-09-11, REVISED the same day)*: **A fee MUST carry one of two scopes, and
  both scopes apply together.**

  | Scope | Set by | Applies to | Admin may |
  |-------|--------|-----------|-----------|
  | **Global** | Super Admin only | **every** booking on **every** event, automatically | **see it, nothing else** |
  | **Event** | Admin (own event) or Super Admin | bookings on that one event | create, edit, reorder, deactivate, delete |

  - **The applied set is the UNION, not an override.** A booking's fee lines are every active global
    fee PLUS every active fee of the event the booking names. An event fee does not replace,
    suppress or shadow a global one, and there is no inheritance step to resolve: an event is never
    "using the defaults" as opposed to its own.
  - **An Admin MUST NOT remove a global fee**, nor edit, deactivate, reorder or recreate one. Global
    fees are the platform's commercial and tax terms; they are visible on the Admin's Fee tab and
    **read-only there**, so an organiser can explain a buyer's total without being able to change it.
  - **The refusal MUST live at the API.** An Admin's write naming a global fee's id MUST be refused
    whatever the client renders, per FR-218.

  **Schema.**
  - `fees` gains **`event_id UUID NULL REFERENCES events(id) ON DELETE CASCADE`**. `NULL` means
    global; a value means event-scoped. The cascade is correct for the second and irrelevant to the
    first.
  - **The existing global `UNIQUE` on `name` MUST become TWO PARTIAL indexes**, not one composite:
    `UNIQUE (name) WHERE event_id IS NULL` and `UNIQUE (event_id, name) WHERE event_id IS NOT NULL`.
    A plain `UNIQUE (event_id, name)` does **not** constrain the global rows at all — in PostgreSQL
    `NULL` is never equal to `NULL`, so it would admit any number of global fees all named `PPN`,
    each of which would then be applied to every booking on every event.
  - **An event fee MUST NOT take the name of an active global fee.** Both would be applied, and the
    order would carry two `PPN` lines and charge twice. This MUST be refused at write time; it cannot
    be caught later, because `order_fees` freezes whatever was computed.

  **Migration.**
  - **The two seeded rows — `PPN` 11% and `Admin Fee` Rp1200 — become GLOBAL** (`event_id` left
    `NULL`). Nothing is copied per event. Every existing event therefore keeps charging exactly what
    it charges today, and every event created afterwards charges them too, without anyone visiting a
    Fee tab.
  - **A newly created event starts with no EVENT-scoped fees** and is priced at
    `subtotal + active global fees`. Its event fee list is legitimately empty — a free or
    invitation-only event has one — so emptiness MUST NOT be rendered as an error or as a
    misconfiguration.
  - `order_fees` is UNCHANGED. It is a per-order snapshot and deliberately not a foreign key onto the
    master row (migration 0010), so neither this migration nor any later fee edit — at either scope —
    may alter what an existing order shows or charged.

  **Booking.**
  - **Both scopes MUST be read on the booking transaction**, as `ListActiveFeesTx` does today. The
    quota `UPDATE` holds a row lock, and a second connection taken inside it starves the pool under
    load (AGENTS.md, Things that bite). Two scopes MUST NOT become two round trips.
  - **Global fees MUST be positioned before event fees** in the frozen lines. `position` orders
    within a scope; scope orders between them. This is presentation only — a `PERCENT` fee is
    computed against the subtotal and a `FIXED` one is flat, so no fee is computed on another fee and
    ordering cannot change the total.
  **Where each scope is edited.**
  - **`/super-admin/fees` MUST remain**, as the Super Admin's surface for GLOBAL fees and nothing
    else. It keeps its sidebar entry and is the only place a global fee is created, edited,
    reordered, deactivated or deleted.
  - **The event detail's Fee tab MUST NOT offer editing of global rows to ANY role**, the Super Admin
    included. It shows them read-only beside the event's own editable rows, identically for both
    roles. Editing PPN from inside one event's page reprices **every** event, and a screen scoped to
    one event cannot honestly present a control with that reach — the Admin's read-only view and the
    Super Admin's are the same view for the same reason.
  - `SCHEMA.md`'s "Admin-managed at `/admin/fees`" comment is superseded — the route is
    `/super-admin/fees` and it governs global fees only. `SCHEMA.md` MUST change in the same commit
    as the migration.

- **FR-229** *(added 2026-09-11)*: **Deleting an event MUST be reserved to the Super Admin.** The
  event detail header MUST carry the delete control for a Super Admin and MUST NOT render it for an
  Admin, and the delete endpoint MUST refuse an Admin caller irrespective of what any client draws.
  - The Admin's refusal MUST come from the Admin role not holding the event-delete permission, not
    from a check written into the handler. A route whose permission row is never seeded is dead
    rather than open (FR-025), so the Super Admin's grant MUST be seeded for the route to function.
  - Where the control IS shown, it MUST open the shared confirmation dialog from
    `components/shared/`. `window.confirm` MUST NOT be used, per the existing destructive-action
    requirement — it is unstyled, it blocks, and Playwright dismisses it by default, so the guard it
    appears to provide cannot be exercised by the acceptance suite.
  - Absence from the Admin's markup is presentation and MUST NOT be relied on as the control.
    FR-218's rule stands: rendering a link is not granting access, and the API settles it.

- **FR-230** *(added 2026-09-11)*: **The event detail page MUST present its sections as a tab set
  beneath a summary card row**, and MUST hold exactly these tabs, in this order:

  | Tab | Holds | Admin | Super Admin |
  |-----|-------|-------|-------------|
  | Edit event | name, slug, venue, address, dates, scale, status, banner, logo | ✅ | ✅ |
  | Terms & content | T&C, activities, guest stars and guidelines — **one tab, not four** | ✅ | ✅ |
  | Social media | the event's social links (spec 024) | ✅ | ✅ |
  | Tickets & packages | one table of both, with a **Type** column reading `Package` or `Single` | ✅ | ✅ |
  | Fee | global rows AND that event's own rows (FR-228) | ⚠️ partial | ✅ |
  | Brand colour | `events.brand_primary_color` (FR-059–FR-064) | ✅ | ✅ |
  | Prefix | `events.username_prefix` (spec 028 FR-037) | ✅ | ✅ |

  **Orders and attendees are deliberately NOT tabs here.** Both are standalone pages in both
  workspaces (FR-231).

  **⚠️ partial** means the Admin holds the Fee tab but not all of it: **their own event's fees are
  fully editable, the global rows are READ-ONLY** (FR-228). This is the one tab that is neither
  wholly held nor wholly withheld, and it MUST NOT be simplified into either — a Fee tab that hides
  the global rows leaves an organiser unable to explain a total that includes them, and one that
  lets them be edited hands the platform's tax terms to the organiser.

  - **Tickets and packages MUST be ONE table, not two sections**, discriminated by a `Type` column.
    They are two sections today (`TicketTypesSection`, `PackagesSection`); merging the presentation
    MUST NOT merge the records — `order_items` still refuses a line carrying both a `ticket_type_id`
    and a `package_id` (`order_items_line_kind_chk`), and the two remain separately created and
    separately deleted.
  - **The Terms & content tab MUST NOT split into four.** T&C, activities, guest stars and guidelines
    are one editing surface.
  - **A tab the actor's role does not hold MUST NOT be rendered**, and its endpoints MUST refuse that
    actor independently (FR-218). A withheld tab is absent, never disabled (FR-229). Read-only rows
    INSIDE a held tab are the exception and are shown: the Fee tab's global rows are visible without
    their controls, because their value is the explanation they give.
  - **The tab set MAY be presented as a sub-sidebar on wide viewports**, provided it becomes tabs on
    mobile. The choice is presentation; the tab list, its order and its permission gating are not.
  - **The selected tab MUST be reflected in the URL** so a tab is linkable, reloadable and
    recoverable by the browser's back button. A detail page whose state lives only in React puts the
    Admin's entire workspace behind one unaddressable screen (FR-222).
  - The header MUST carry the delete control per FR-229. Nothing else in this requirement is
    role-dependent.

- **FR-231** *(added 2026-09-11)*: **Orders and attendees MUST be standalone pages in BOTH
  workspaces**, never tabs on the event detail (FR-230).
  - The Admin's live at `/admin/orders` and `/admin/attendees`. They are **single-event by
    definition** and MUST NOT render an event column or an event filter.
  - **The scope MUST come from the actor's own event, not from a request parameter.** An Admin
    supplying another event's id MUST be refused, and the `WHERE` clause MUST be one the caller
    cannot widen. The Super Admin's equivalents keep their cross-event reach and their event filter.
  - **All four MUST use `components/ui/data-table`.** `ListPagination` MUST NOT gain new callers —
    it is to be deleted once nothing uses it, and two new lists on the old component would strand
    four list surfaces across two paging mechanisms.
  - The order row MUST present the frozen `order_fees` lines that actually priced it, not the
    event's current fee rows, which may have changed since (FR-228, migration 0010).
  - **FR-218 is AMENDED**: its MAIN MENU group gains **Orders** (`/admin/orders`) and **Attendees**
    (`/admin/attendees`). Each MUST have its permission seeded — an unseeded staff route is dead,
    not open, and the grant is never retroactive (FR-025). *(The second entry is RENAMED
    **Attendance Overview** on 2026-09-14 by FR-271; the route is unchanged.)*

- **FR-232** *(added 2026-09-11)*: **Event Management MUST enter differently for each role.**
  - A **Super Admin** MUST land on a **list** of every event, rendered with
    `components/ui/data-table`, carrying at least: event name, quota, start and end date, and a
    control that **opens the event's public page**. A row leads to that event's detail (FR-230).
  - An **Admin** MUST land **directly on their own event's detail**, with no list step and no event
    picker. They hold exactly one event, so a list of one is a wasted navigation.
  - **The quota column MUST state which quantity it shows.** `ticket_types.quota` is REMAINING
    quota, never an original allocation, and any sold count beside it is derived from `order_items`
    and attributed per order status — the two MUST NOT be merged. A column headed only "Quota" that
    shows a remaining figure will be read as an allocation by everyone who sees it.
  - **The "open event link" control MUST target the public page** and MUST NOT be the row's own
    navigation, which goes to the console detail. Two destinations share the row and MUST be
    distinguishable before clicking.

- **FR-233** *(added 2026-09-11)*: **Both Event Management surfaces MUST carry a summary card row.**
  - On the **Super Admin list**: total events, published, ended, and any further counts drawn from
    `events.status`, whose only values are `DRAFT`, `PUBLISHED` and `COMPLETED`. A card counting a
    status outside that set MUST NOT be invented — "ended" is `COMPLETED`, and an event whose
    `end_date` has passed while its status still reads `PUBLISHED` is NOT ended for this purpose.
    The card counts the stored status; nothing derives one from a date.
  - On the **event detail**: the event's status and its **revenue, as two labelled figures — gross
    charged and net to the organiser**. Both count settled purchases only
    and both exclude free registrations, which are derived from an `order_items` line whose ticket
    type has `is_visible = FALSE` and never from the `PAID` status alone.
  - **Both figures MUST come from each order's frozen `order_fees` snapshot**, never recomputed from
    the event's current fee rows (FR-228, migration 0010). Recomputing restates history.
  - The card row MUST remain legible at ~400px: labelled rows that stack, not columns that collide.

  > **⚠ PARTLY SUPERSEDED 2026-09-12 by FR-241 and FR-242: the EVENT DETAIL half is gone.** The Super
  > Admin LIST card row above stands unchanged. The detail page no longer carries a card row at all —
  > its status is a badge beside the event name, and its revenue moved to the orders page, where
  > every rule stated here travels with it.

- **FR-234** *(added 2026-09-11)*: **The orders page MUST carry a summary card row counting orders per
  status**, in both workspaces.
  - One count per value of `order_statuses` — `PENDING`, `PAID`, `CANCELLED`, `EXPIRED` — **zero-filled**,
    so a status with nothing in it renders `0` rather than vanishing.
  - **It counts ORDERS, not units.** `SoldBucket` already breaks the same statuses down by UNITS for a
    ticket type, and the two must not be conflated: a three-ticket order is one row here and three
    units there. Neither may be relabelled into the other's vocabulary.
  - **The counts respect every filter EXCEPT the status filter**, so the cards agree with the rows
    beneath them while remaining usable as navigation (see the clarification). A later simplification
    to "respect the filters" breaks the second job silently.
  - **Free registrations COUNT as `PAID`.** A registration is an order that settled, and it appears in
    the list below. This deliberately diverges from FR-233's revenue figures, which exclude them
    because those measure money — an event may truthfully report 48 paid orders and revenue drawn
    from 42. Neither side may be "corrected" to match the other.

- **FR-235** *(added 2026-09-11)*: **The attendees page MUST carry a summary card row reporting
  admission progress**, in both workspaces: ticket holders, admitted, not yet admitted, revoked.
  - **It counts TICKET HOLDERS, not attendee rows.** A slot is created at BOOKING, so the list
    legitimately holds people whose order is still `PENDING` or has `EXPIRED`; they hold no ticket and
    nobody is coming on one. A card counting every row would report them as expected guests.
  - The three admission figures come from the ticket's status — `ACTIVE`, `USED`, `REVOKED` — which
    requires joining `tickets`, a join `ListAttendeesAdmin` does not make today.
  - Filtering behaves as FR-234 describes.
  - The bought-versus-registered split is deliberately NOT here: it is fixed once sales close and is
    already a column on every row.

  > **⚠ PARTLY SUPERSEDED 2026-09-14 by FR-260 and FR-261.** The card labels are RENAMED — see
  > FR-260 — and that bought-versus-registered column, with the Order column, is REMOVED by FR-261.
  > The counting rule above stands: the cards still count ticket holders. **The list no longer holds
  > PENDING and EXPIRED bookings — FR-266 (same day) makes every row an issued ticket**, so the
  > cards and the rows count one set.

- **FR-236** *(added 2026-09-11)*: **The Tickets & packages tab MUST be the data table and nothing
  else.** `TicketTypesSection` and `PackagesSection` are DELETED.
  - FR-230's "one table of both" was first implemented as the table **plus** both card lists, so every
    ticket type appeared twice on one page. That is two presentations stacked, not a merged one.
  - **A row EXPANDS in place** to carry the five sold buckets and both date windows. The buckets are
    not optional detail: `sold_by_status` exists because an operator subtracted released units from
    remaining quota twice (spec 025 FR-007), and deleting their only surface deletes that guard.
  - **New ticket type** and **New package** sit above the table and open the existing forms in a
    dialog; a row's Edit reopens the same dialog prefilled. **Two buttons, because the records stay
    distinct** — `order_items_line_kind_chk` still refuses a line carrying both ids, and the `Type`
    column is a label rather than a field.
  - **The page carries NO maximum width.** It is a table surface; a centred column wastes the width
    the columns need. Side padding stays, so the ~400px rule is unaffected.

  > **⚠ PARTLY SUPERSEDED 2026-09-12 by FR-243: "a row EXPANDS in place" is gone.** The sold buckets
  > and both date windows are COLUMNS now, not an expanded row. Everything else above stands — the
  > card lists stay deleted, the two create buttons stay separate, the page carries no maximum width.
  > FR-245 adds the row's missing Delete.

- **FR-237** *(added 2026-09-11)*: **The event detail's tab rail MUST use the project's `Tabs`
  component**, `orientation="vertical"` with `variant="line"` — not a hand-rolled list of links.
  - `components/ui/tabs.tsx` already carries that variant and an animated active indicator. The first
    implementation reproduced a worse version in border utilities, which is the duplication a design
    system exists to prevent.
  - **The tab MUST remain in the URL** (FR-230). `Tabs` is Base UI, whose parts take a `render` prop,
    so each trigger renders as a `Link` exactly as `Button` already does. A `Tabs` implementation that
    switched panels on click would satisfy the design and break FR-230 — and would look correct in
    every screenshot.

- **FR-238** *(added 2026-09-11)*: **Every module this feature adds under `components/`, `lib/` and
  `services/` MUST carry a co-located test**, and `bun run lint` MUST pass.
  - `contract/test-required` and `contract/one-component-per-file` are existing rules
    (frontend-architecture-refactor FR-058, spec 018 FR-033a). Ten errors shipped because the linter
    was never run — type-checking and all three test tiers were green throughout.
  - `eslint-rules/untested-baseline.json` MUST NOT be used to waive these. It is for files where a
    unit test is the wrong tier; an untested module leaves the coverage report entirely rather than
    counting as zero, so waiving them would RAISE the reported percentage while lowering the tested
    share.

- **FR-239** *(added 2026-09-12)*: **Below the sidebar breakpoint the event detail's tab rail is a
  horizontal strip, and it MUST be readable without a scrollbar.**
  - **No visible scrollbar.** The strip still scrolls; only the bar is hidden.
  - **A chevron at each end, shown ONLY while the rail can scroll that way.** At the left extreme the
    left chevron is absent, at the right extreme the right one is; a chevron that is present is one
    that does something.
  - **A gradient fade at each end, under the chevron and shown with it.** Its job is to say "this
    strip continues", so it MUST NOT be painted where nothing is clipped — a permanent fade over a
    rail that fits reads as a rendering fault.
  - **One press scrolls to the next clipped tab's edge**, bringing it fully into view. Nothing comes
    to rest half-cut; paging by a screen-width and stepping by a fixed distance both reproduce the
    defect the chevrons exist to remove, on the opposite side.
  - **The chevrons are `<button>`s for pointer input, `aria-hidden` and outside the tab order.** A
    keyboard user scrolls the rail by focusing tabs, which the browser does natively — a focusable
    chevron would add two stops offering nothing the arrow keys do not.

    **THIS IS ONLY ACCEPTABLE WHILE NOTHING IS REACHABLE BY CHEVRON ALONE.** Every tab is a link in
    the document and every one is focusable. A change that puts something behind the chevrons which
    is not otherwise reachable invalidates this, and the chevrons must become focusable then.
  - **On load, the ACTIVE tab MUST be scrolled fully into view**, nudged to the nearer edge rather
    than centred. FR-230 makes a tab linkable; a deep link that lands with its own selection
    off-screen looks like a link that went to the wrong place. Centring strands empty space beside
    the last tab and hides the ones before it.
  - **The rail MUST NOT escape the page's gutter.** A negative margin used to let the strip bleed
    edge to edge is what put the first tab half off the left of the screen and the last past the
    right; the strip scrolls INSIDE its container.
  - **The horizontal/vertical switch MUST happen at the same width the layout's sidebar does.** The
    detail shell becomes a two-column grid at `lg`; a rail switching on any other breakpoint leaves a
    band of widths where a vertical rail sits in a stacked layout.
  - **The rail MUST NOT change orientation after hydration.** Deciding orientation from a hook that
    reports "not mobile" on its first render paints a vertical rail on a phone and flips it once the
    effect runs. The switch belongs in CSS, which is correct in the first paint and needs no
    JavaScript to stay correct.

- **FR-240** *(added 2026-09-12)*: **The events, orders and attendees tables MUST adopt the tenant
  list's shape: a card holding the table, with search and filters in the table's own header and no
  labels on them.**
  - The pattern is `TenantList` (`components/admin/organisation/tenant-list.tsx`) and it is COPIED,
    not approximated: `<Card><CardContent><ServerDataTable header={…}>`, the header a
    `flex flex-wrap items-center gap-3` row of one `SearchParamInput` that flexes and the filter
    `SearchParamSelect`s beside it.
  - **The separate filter card above each table is DELETED.** That card is what "only the table"
    names. The summary card row above it is a different thing and survives (FR-242).
  - **No `label` on the controls, and that costs no accessible name.** `SearchParamSelect` derives
    its name from the search parameter it owns, so a screen reader still announces "Status" while the
    design draws nothing. A future control that does NOT derive a name this way MUST carry one.
  - **Each control still owns a URL parameter**, so filters survive a reload and a shared link, and
    the page stays server-rendered (Principle X).

- **FR-241** *(added 2026-09-12)*: **The event detail's summary card row is DELETED. Its status moves
  to the header and its revenue moves to the orders page.**
  - `EventSummaryCards` is removed, along with `GET /admin/event/summary` and
    `GET /super-admin/events/:id/summary` and the permission rows seeded for them. An endpoint kept
    alive for a deleted card is a permission granted for nothing.
  - **The event's status becomes a badge beside the event name in the detail header**, rendered
    through FR-244's shared component so its colour matches the list row that was clicked to reach
    it. `events.status` arrives with the event record the page already loads, so this needs no
    request and does not keep the summary endpoint alive.
  - **`settled_orders` is NOT re-homed.** The orders page's `PAID` count is the same figure with its
    rows one click away.
  - **The revenue figures are NOT deleted, only moved** — FR-242 is where they land, and every rule
    FR-233 set on them travels with them.

  > **FR-233 is SUPERSEDED for the event detail only.** Its Super Admin LIST card row stands
  > unchanged. Its detail-page card row is gone, and its revenue rules — two labelled figures,
  > stacked, both excluding free registrations, both read from each order's frozen `order_fees`
  > snapshot — are re-stated in FR-242 rather than dropped.

- **FR-242** *(added 2026-09-12)*: **The orders page's summary row MUST be a tall revenue card beside
  a 2 × 2 grid of the four status counts.**
  - **The revenue card carries `Total Gross` above a horizontal rule and `Total Net` below it.** Both
    labels are mandatory: two money figures differing by roughly the fee rate, unlabelled, read as a
    bug. Stacked rather than side by side, because they collide at ~400px.
  - **Both figures come from each order's frozen `order_fees` snapshot**, never recomputed from the
    event's current fee rows (FR-228). Recomputing restates history.
  - **Both EXCLUDE free registrations**, derived from an `order_items` line whose ticket type has
    `is_visible = FALSE` — never from the `PAID` status alone.
  - **The four count cards still COUNT registrations as `PAID`.** The divergence from the revenue
    figures is deliberate and already recorded in FR-234: an event may truthfully report 48 paid
    orders and revenue drawn from 42. Neither side may be "corrected" to match the other, and the
    two now sit in the same card row, which makes saying so here necessary rather than redundant.
  - **On a narrow screen the grid collapses to one column and the revenue card leads**, because it is
    the figure that does not appear anywhere else on the page.
  - FR-234's filter rule is unchanged: the counts respect every filter EXCEPT status. **The revenue
    card respects every filter INCLUDING status**, because it is a sum of money actually taken and a
    status-blind total would contradict the rows beneath it.

- **FR-243** *(added 2026-09-12)*: **The inventory table MUST be flat: no expandable row, four status
  count columns, and both date windows as columns.**
  - **Columns: Name, Type, Price, On sale, Admits, Available, then one column per order status**
    (`PENDING`, `PAID`, `CANCELLED`, `EXPIRED`), then Actions.
  - **The status columns are DERIVED FROM `sold_by_status`, never from a list of names written into
    the table.** A status added to the master list appears as a column with no code change — this is
    `SoldBreakdown`'s second rule and it survives the flattening intact.
  - **They count UNITS, not orders**, matching `SoldBucket` and diverging from FR-234's order counts.
    A three-ticket order is one row on the orders page and three units here.
  - **The visual split between quota-holding and returned buckets is GONE, and that is an accepted
    loss.** `SoldBreakdown`'s fourth rule exists because an operator subtracted released units from
    remaining quota twice (spec 025 FR-007). No column may present a SUM of the four, and `Available`
    remains the only figure labelled as remaining.
  - **A package's `Admits` cell says it admits through its parts.** A package has no admission window
    of its own, and an empty cell reads as missing data rather than as not-applicable.
  - **The table may scroll horizontally** rather than dropping a column; the page carries no maximum
    width (FR-236) and side padding still holds at ~400px.

  > **FR-236 is SUPERSEDED in one clause: "a row EXPANDS in place".** Everything else it says stands
  > — the card lists stay deleted, the two create buttons stay separate, the page carries no maximum
  > width. The sold buckets and both date windows keep a surface; that surface is now columns.

- **FR-244** *(added 2026-09-12)*: **Every status badge on orders, attendees and events MUST render
  through ONE shared component whose colours are assigned by MEANING.**
  - **Settled green, waiting amber, lapsed-on-its-own grey, stopped-deliberately red,
    issued-not-yet-used blue.** Concretely: orders `PAID` green, `PENDING` amber, `EXPIRED` grey,
    `CANCELLED` red; tickets `USED` green, `ACTIVE` blue, `REVOKED` red; events `PUBLISHED` green,
    `DRAFT` grey, `COMPLETED` blue.

    > **⚠ THE TICKET ROW IS AMENDED 2026-09-14 by FR-273**: `ACTIVE` becomes **grey/outline**, not
    > blue, and `REVOKED` becomes **amber**, not red. The ORDER and EVENT rows are untouched, and
    > the principle above — one colour per status, assigned by meaning, owned by one module — is
    > what FR-273 applies rather than overturns. The concrete list here is left as written so the
    > amendment is visible against it.
  - **`EXPIRED` AND `CANCELLED` MUST NOT SHARE A COLOUR.** One lapsed on a timer and is recoverable
    by asking the buyer to rebook; the other was somebody's decision. An operator working a list of
    failed orders acts differently on each, and the colour is what separates them before the word is
    read.
  - **One module owns the mapping.** Three surfaces rendering four statuses drift otherwise. A
    surface that hand-rolls a `<Badge variant=…>` for a status re-opens exactly that drift, and a
    status the mapping does not know MUST fall back to the neutral variant rather than pick one.
  - **Amber and blue arrive as TOKENS beside `--success`, not as palette classes in a component.**
    `--success` and `--destructive` exist; these two do not, and `Badge` has no `warning` or `info`
    variant to carry them. The reason the token layer exists is recorded at `--success`: an event's
    brand colour is replaced at runtime by whatever an organiser chose, and a status colour must not
    be confusable with it.
  - **Colour is never the only carrier.** Every badge keeps its word, so the mapping is a second
    channel rather than the channel.

- **FR-245** *(added 2026-09-12)*: **Ticket types and packages MUST be creatable, editable AND
  DELETABLE from the Tickets & packages tab, with delete behind a confirmation dialog.**
  - **Create and edit already ship this way** — `InventoryPanel` opens both forms in a `Dialog`, from
    the two toolbar buttons and from a row's Edit (FR-236). This clause records the requirement; it
    does not ask for a change.
  - **Delete is MISSING and MUST be restored**, on both workspaces, as a row action opening
    `ConfirmDestructiveDialog`. Verified 2026-09-12: `deleteTicketType` and `deletePackage` survive
    in `services/ticket/`, `ConfirmDestructiveDialog` survives in `components/shared/`, and nothing
    imports any of them, while `DELETE /admin/ticket-types/:id` and `DELETE /admin/packages/:id`
    remain mounted with their permissions seeded. A live, permissioned capability with no reachable
    control.
  - **A real dialog, never `window.confirm` (FR-185).** Playwright dismisses a native dialog and this
    suite registers no handler, so a `window.confirm` guard is one no browser test can exercise.
  - **The API's refusal MUST be shown unchanged (FR-019).** `order_items.ticket_type_id` restricts
    the delete once a type has been ordered; that message is the difference between an admin
    understanding they are being protected and concluding the button is broken.
  - **DELETING A SURFACE REQUIRES AUDITING WHAT ONLY IT RENDERED.** This is the THIRD control lost to
    the same deletion — after the stranded-ticket warning and the FR-005u-i drift notice, both
    restored only because acceptance tests caught them. Each left its logic intact in a module and
    removed only the thing that rendered it, which is why a type-check, three green test tiers and a
    lint run all stayed silent. Before a component is deleted, every symbol it imported MUST be
    checked for remaining importers; one with none is either re-homed or deleted with it.

- **FR-246** *(added 2026-09-12)*: **Ticket type create and edit MUST be ONE reusable
  `TicketFormDialog` driven by whether it is given a record.**
  - `TicketTypeForm` as a standalone component is REMOVED. The dialog takes an optional ticket type:
    absent is create, present is edit. One component, one set of fields, one submit — not two
    components sharing a file.
  - **Field order is the drawing's**: Name; Quota and Price side by side; Remark; Sales Start–End;
    Event Start–End; a "Sell Tickets" switch; Cancel and Create/Save.
  - **The form shows FIELDS AND NOTHING ELSE.** No sold breakdown, no remaining-versus-sold figure,
    no explanatory paragraph. See the clarification for what that retires.
  - **The quota field is labelled "Quota".** It writes `ticket_types.quota` ABSOLUTELY, and that
    column is the live counter checkout decrements. On a ticket type with sales behind it the field
    therefore shows what REMAINS while saying "Quota", and nothing in the dialog says otherwise —
    the accepted exposure recorded in the clarification.
  - **"Sell Tickets" is `is_visible`.** Off is the REGISTRATION path (spec 022): the type can never
    be bought or bundled, and an order carrying it is a free registration rather than a sale. The
    switch is the only control for a distinction the revenue figures depend on (FR-242), so its
    label must never shorten to something that reads as visibility alone.

- **FR-247** *(added 2026-09-12)*: **Both date ranges MUST use one `DateTimeRangePicker`: a range
  calendar beside two time columns, each range time-specific.**
  - **ONE control per range**, replacing the four separate `datetime-local` inputs. The drawing shows
    a calendar on the left and a `Start` and `End` time column on the right, in one popover.
  - **The calendar is the project's `Calendar` in `mode="range"`.** It already spreads `DayPicker`'s
    props and already carries range styling — verified 2026-09-12 against react-day-picker v10. No
    new dependency, and no second calendar component.
  - **The time columns scroll ENDLESSLY and keep the selection CENTRED.** Hour, minute and AM/PM as
    three wrapping columns; past 12 comes 01. Chevrons above and below each column, and a wheel or
    drag moves it. The selection never travels down a list — the list travels under it.
  - **`DateTimePicker` MUST be updated to use the same time columns**, so the two controls do not
    present two different time pickers. It has one other caller today
    (`components/admin/leaderboard/event-time-dialog.tsx`), which is part of the change.
  - **THE WINDOWS CONSTRAIN EACH OTHER, AND THE CONSTRAINTS ARE DIFFERENT:**
    - **Sales**: no date later than the event's END is selectable. Selling after the event has
      finished is the case this refuses. It MAY start before the event, which is the normal case and
      must stay possible.
    - **Admission**: only dates INSIDE the event are selectable, at either end.
    - Both are expressed with `disabled={{ before, after }}` on the calendar, and the API keeps its
      own refusal — a disabled day is presentation, and FR-218's rule is that rendering a control was
      never what granted anything.
  - **Rescheduling still WARNS rather than refusing** (FR-236's stranded-ticket notice). Narrowing
    the picker must not be read as making that warning unnecessary: an event moved after the fact
    leaves windows outside it that no picker was open to prevent.

- **FR-248** *(added 2026-09-12)*: **Package create and edit MUST follow the same dialog contract as
  FR-246**, taking an optional package and deciding create-or-edit from it.
  - The RECORDS stay distinct — `order_items_line_kind_chk` still refuses a line carrying both ids,
    and a package is composed from ticket types so its form carries a list theirs does not. **Two
    dialogs, one contract**, never one dialog switching on a kind.
  - Its date range uses the same `DateTimeRangePicker` under the same sales constraint.

- **FR-249** *(added 2026-09-12)*: **The package dialog's fields are the ticket dialog's, minus the
  admission window and the quota, plus a ticket multiselect and an Active switch.**
  - **Fields, as drawn**: Name; Price; Remark; Tickets; Sales Start–End; Active; Cancel and
    Create/Save.
  - **NO ADMISSION WINDOW.** A package has none of its own — it admits through the ticket types it
    contains, each with theirs. The inventory table says exactly that in its `Admits` cell (FR-243),
    and this dialog must not offer a field the record has no column for.
  - **NO QUOTA FIELD.** `packages` carries no quota column: availability is DERIVED from the
    constituents' remaining quota and moves as they sell. The inventory table's `Available` column
    is where that number is read.
  - **The ticket multiselect shows CHIPS, and the chips are bare.** Each names a selected ticket type
    and carries a remove control; an overflow count ("+5 More") stands in for the rest rather than
    wrapping the field to several lines.
  - **`package_tickets.quantity` IS EDITED IN THE OPEN DROPDOWN**, one stepper per selected ticket.
    It must not be dropped: the column carries `CHECK (quantity > 0)` and checkout consumes that
    many seats per package sold, so a two-adult-two-child package depends on it — and a dialog that
    ignored it would reset an existing row's quantities to 1 on the first unrelated edit.
  - **`is_active` is the Active switch.** A package is offered while active; unlike a ticket type's
    `is_visible` it carries no registration meaning, and the two must not be described alike.

- **FR-250** *(added 2026-09-12)*: **The Super Admin's event detail MUST carry a back control to the
  events list, returning to it as the operator left it.**
  - It preserves the **page and the filters** the detail was reached from, and falls back to the bare
    list when there are none — a detail page opened from a fresh link has nothing to restore.
  - **SUPER ADMIN ONLY**, like the delete control (FR-229). An event Admin holds one event and
    `/admin` redirects to it (FR-232), so there is no list behind them; the control is ABSENT rather
    than disabled, for the same reason FR-229 gives.
  - **A LINK, never `router.back()`.** A deep link or a reload has no history entry, so a
    history-based control silently does nothing on exactly the page an operator is most likely to
    have bookmarked.

- **FR-251** *(added 2026-09-12)*: **Activities, guest stars and guidelines MUST move onto the event
  detail's own tab. Terms & conditions stays on a tab of its own.**
  - The **Event details** tab becomes the event form followed by three sections — Activities, Guest
    stars, Guidelines — each under its own heading.
  - **THE TWO SAVE MODELS MUST STAY VISIBLY DISTINCT.** The event form writes when its Save is
    pressed; the three editors write as each block is added, edited or deleted. An operator who
    fills the form, adds an activity and leaves has saved one and not the other, so the sections are
    what make that readable.
  - **They are NOT folded into the form's submit.** Each has its own endpoint and its own permission
    rows; driving three from one button means a partial failure leaves the tab half-saved with
    nothing able to say which half.
  - **The Terms tab keeps its label and its content**, renamed from "Terms & content" now that it
    holds only the one editor.

  > **FR-230's grouping of the four together is SUPERSEDED.** Its tab SET, order and link-driven
  > navigation all stand; only the pairing of terms with the three block editors changes.

- **FR-252** *(added 2026-09-12)*: **One reusable event form MUST serve both create and edit. Only
  CREATE is a dialog.**
  - `EventForm` takes an optional event: absent is create, present is edit — the same contract as
    `TicketFormDialog` (FR-246). The **create** surface wraps it in a dialog; the event detail's
    **Event details** tab renders it inline, where it saves changes in place (FR-251).
  - **Fields, as drawn**: Name and Custom Slug side by side; Venue and Address; Event Start–End and
    Status; Banner; Description; Cancel and Create/Save.
  - **Event Start–End is one `DateTimeRangePicker`** (FR-247), replacing the two `datetime-local`
    inputs. It carries NO bounds — an event's own dates are what every other window is bounded BY.
  - **Custom Slug is a toggle over a field that is ALWAYS VISIBLE.**
    - **Off (the default): the input is DISABLED and shows the slug derived from the Name**, updating
      live as the Name is typed. An organiser sees the address they are about to create without being
      able to fumble it — hiding the field would mean turning the toggle on to edit a value never
      seen.
    - **On: the same input is ENABLED** and holds what the operator types, still matching
      `^[a-z0-9]+(?:-[a-z0-9]+)*$`.
    - **It stops following the Name once the toggle is on.** Overwriting a typed slug on the next
      keystroke in Name would be the worst available behaviour.
    - **ON AN EVENT WHOSE STATUS IS `PUBLISHED`, CHANGING THE SLUG MUST WARN THAT THE EXISTING
      ADDRESS STOPS WORKING.** Nothing redirects the old one; `/event/<slug>` is what guests were
      given, and a rename turns every shared link into a 404. The save is not refused — an organiser
      may legitimately need it — but it may not happen silently.
  - **The banner is an UPLOAD, and the URL field is gone from the form.** It uses the existing
    brand-asset path: presigned PUT to the public-read prefix, then claimed on save. `uploads.ref_id`
    is NULL until the owning change is saved (with a sweeper for orphans), which is what lets a
    banner be chosen before the event exists.
    - **`events.banner_url` IS NOT DROPPED.** Guest pages keep reading it as the fallback FR-059–064
      made it, so events holding one keep their banner. Only the way to CHANGE a banner moves.
  - **Description stays WYSIWYG HTML, sanitised on write.** Unchanged — `sanitize.HTML` already runs
    on this field, and the editor already speaks it.
  - **CANCEL RESTORES EVERYTHING THE FORM OWNS, NOT ONLY ITS FIELDS.** The fields, the Custom Slug
    toggle, any chosen image and any error or success message all return to the LAST SAVED state.
    - The form library's `reset` knows only about registered fields, so a Cancel wired to it alone
      visibly restores the text boxes and silently leaves the rest.
    - **The chosen image is the one that matters**: left behind, it is still uploaded and attached by
      the NEXT Save — a change the operator has already been told was cancelled.
    - **"Last saved", not "at mount"**: after a successful save the form keeps showing the record it
      just wrote, so a later Cancel must return to that.
  - **THE FORM REFLOWS ON ITS OWN WIDTH, NOT THE WINDOW'S.** Two columns whenever the form has room
    for them, one when it does not — decided by a CONTAINER query.
    - **A viewport breakpoint is the wrong instrument here and was measured to be.** This form is
      rendered inside a content column that the event detail's side rail has already narrowed, so a
      wide window does not mean a wide form: two columns were applied at ~250px each, clipping the
      Status select and the date range.
    - **No control may be the thing that makes it fit.** Every nested column, span and reserved
      fixed width answers to the same container width — a nested fixed `grid-cols-2`, or a span that
      is not breakpointed with its parent, reintroduces exactly this defect one row at a time.

- **FR-253** *(added 2026-09-12)*: **Brand colour, visitor prefix and the event's logo upload MUST
  share one tab, named "Others".**
  - It replaces the separate **Brand colour** and **Visitor prefix** tabs and adds the logo, which
    has no tab today.
  - **THE LOGO PATH ALREADY EXISTS**: `events.logo_object_key`, the seeded upload type
    `EVENT_LOGO` (id 3, a fixed schema contract beside 2 = `EVENT_BANNER`), and `brand_assets.go`'s
    `kind` accepting either — on the public-read `brand/` prefix (FR-059–FR-064). Nothing new is
    required for the logo itself.
  - **The Super Admin cannot upload EITHER kind today**, and that gap is the banner's as much as the
    logo's: the upload routes are event-Admin scoped and the Super Admin's only brand route sets the
    COLOUR. The routes added for the banner take `:kind`, so both arrive together.
  - **The tab order is unchanged otherwise**, and the three surfaces keep their own saves — the
    colour, the prefix and the logo each write through the endpoint they already have. Grouping them
    is a placement decision, not a merge of three writes into one (the same rule FR-251 states for
    the content editors).
  - **HELD BY BOTH ROLES**, like the tabs it replaces.

- **FR-254** *(added 2026-09-12)*: **Each order status card MUST carry a status icon, coloured by
  status, with its title semibold.**
  - **The title is semibold**: it is the card's heading and is read before the number. Muted and
    light, it read as a caption to the figure rather than as its label.
  - **One icon per status, chosen for MEANING**: waiting, settled, stopped deliberately, lapsed on
    its own. `EXPIRED` and `CANCELLED` MUST take different shapes, for the same reason FR-244 gives
    them different colours — one is recoverable by asking the buyer to rebook and the other was a
    decision.
  - **THE COLOUR GOES ON THE ICON, AND IT COMES FROM THE SAME MAPPING AS THE BADGE'S.**
    `status-badge.tsx` currently keeps its variant map private and exports only the component. It
    gains a lookup so the card can colour an icon from it — a card that hand-rolled the mapping is
    exactly the drift FR-244 closes, and the orders list's badges and the cards above them would be
    free to disagree about what `PAID` looks like.
  - **A status the mapping does not know renders the neutral icon and the neutral colour**, never a
    guess and never a crash — the same rule FR-244 sets for the badge, because statuses come from a
    seeded master table and a new one reaches the database first.
  - **Colour remains a SECOND channel.** Every card keeps its status word; the icon reinforces the
    distinction rather than replacing it.

- **FR-255** *(added 2026-09-12)*: **The orders and attendees summary rows MUST always render. An
  absent or failed summary shows zeros.**
  - **Per-status zero-filling already holds** (FR-234, FR-235): the API projects the master list, so
    a status with nothing in it reports `0` rather than vanishing. This requirement is about the row
    as a whole.
  - **The row is no longer conditional on the read succeeding.** Both pages rendered
    `{summary ? <Cards/> : null}`, so a failed summary removed the row. They now render zeros.
  - **The revenue card follows the same rule**, reading Rp0 for both figures when the summary is
    absent.
  - **RECORDED AS A TRADE.** Zeros on a failed read state "no paid orders" and "no revenue" — claims
    the page cannot support, and more confident than showing nothing. A dash-and-note treatment was
    offered and declined on 2026-09-12. A future change that wants truthfulness back should read
    this entry first.
  - **The TABLE stays independent.** A summary that fails must still not take the list down with it;
    the rows an operator came for remain readable either way. That half of FR-234's reasoning is
    unchanged.

- **FR-256** *(added 2026-09-12)*: **Ticket types and packages MUST be two tables on two tabs.**
  - The **Tickets & packages** tab is replaced by **Tickets** and **Packages**, each holding one
    table over its own endpoint.
  - **The `Type` column is REMOVED.** It existed only to say which of two merged records a row was;
    a table of one kind does not need it.
  - Each table keeps what FR-243 gave the merged one, per kind: the date windows as columns, one
    column per order status derived from `sold_by_status` (never a hard-coded list), `Available` as
    the only figure labelled as remaining, and NO column presenting a sum of the status columns.
    A package's admission cell still says it admits through its parts.

  > **FR-230's "one table of both, with a Type column" is SUPERSEDED, and so is FR-243's merged
  > row.** The reason for the merge is given up deliberately: FR-230 argued an organiser thinks in
  > "what can someone buy" rather than in the two tables the schema keeps. Two surfaces that each
  > filter, page and sort properly is the trade. The RECORDS were always separate —
  > `order_items_line_kind_chk` refuses a line carrying both ids — so nothing about the data model
  > moves.

- **FR-257** *(added 2026-09-12)*: **The tickets, packages and fee tables MUST wear the orders and
  attendees shell, with namespaced URL filters and icon row actions.**
  - **The shell is FR-240's**: one card holding the table, search and filters inside the table's own
    header, no visible labels. Multiple filters per table are permitted.
  - **EACH TABLE'S FILTERS TAKE A PREFIX OF THEIR OWN** — the tab is already in the address (FR-230),
    so a bare `?search=` would be read by whichever table is mounted and switching tabs would hand
    one table a filter meant for another. A prefixed parameter keeps FR-240's rule that a filtered
    view survives a reload and a shared link.
  - **Edit and delete are ICON buttons**, and each MUST carry an accessible name naming its row —
    a column of identical "Edit" labels announces nothing, which is why the delete control already
    uses `aria-label={`Delete ${name}`}` (FR-245).
  - **Fee create and edit move into a DIALOG**, taking an optional fee: absent is create, present is
    edit — the same contract as `TicketFormDialog` (FR-246) and `PackageFormDialog` (FR-248).
  - **A GLOBAL fee stays read-only for every role including the Super Admin** (FR-228). The dialog
    does not change who may edit what; it changes where the editing happens.
  - **THE ACTIONS COLUMN IS FROZEN, ON EVERY DATA TABLE** *(added 2026-09-12)*. It stays in view
    while the row scrolls sideways.
    - These tables carry more columns than a narrow window fits — a ticket row alone holds the
      windows, one column per order status and the remaining figure — so the row's controls are the
      first thing to scroll out of reach, on the surface where they are most used.
    - **It is the SHELL's behaviour, not each table's.** One shared data table renders all of them;
      an actions column frozen per-table is one that a new table silently does not get.
  - **THE TICKET TABLE'S VISIBILITY COLUMN IS HEADED "Visible"** *(added 2026-09-12)*, a green check
    for true and a red cross for false, replacing the "Offered" header and its Yes/badge pair.
    - **Chosen over the objection that `is_visible` means PURCHASABLE**: a registration-only ticket
      is visible to whoever holds its link, and a red cross marks a working, deliberately configured
      ticket — the only kind whose Copy link resolves. Accuracy of the header is traded for a
      compact, scannable column.
    - **Each icon carries text naming its state.** A cell holding only a glyph announces nothing.
  - **THE TICKET TABLE'S ROW ACTIONS MOVE INTO AN ELLIPSIS MENU** *(added 2026-09-12)*: Edit,
    Delete, and **Copy link**.
    - **Copy link appears ONLY when `is_visible = false`** — a registration-only ticket. That is the
      one case where `/events/<slug>/register/<ticket-id>` resolves: `registration_service.go`
      refuses the link when the type is VISIBLE, because visible means PURCHASABLE, and `demand.go`
      refuses the purchase when it is not. Offering it on a purchasable ticket would copy a link
      that always refuses — and FR-012 makes that refusal indistinguishable from "no such ticket",
      so the organiser could not tell why.
    - **The menu still names its row** (`actions for <name>`), for the reason the icon buttons did:
      a column of identical triggers announces nothing.
    - This SUPERSEDES the two icon buttons for the TICKET table only. Packages and fees keep theirs
      — neither has a third action, and a menu holding two items costs a click to reveal what was
      already visible.

- **FR-258** *(added 2026-09-12)*: **Every fee badge family MUST be visually distinct, from the same
  module that owns the status colours.**
  - **Scope**: GLOBAL and EVENT take different colours. They render as two greys today
    (`secondary` and `outline`), which is the distinction FR-228 rests on made invisible.
  - **Fee type**: PERCENT and FIXED take different colours. Both render as `outline` today — the
    same chip twice.
  - **THEY MUST NOT REUSE THE STATUS PALETTE'S MEANING.** FR-244's colours are semantic — green is
    settled, red is stopped deliberately. A fee's scope and type are CLASSIFICATIONS, not states;
    colouring GLOBAL green would imply it is the good one. They read as categories.
  - **One module still owns the mapping** (FR-244), so the fee table and any future surface showing
    a scope cannot disagree.

- **FR-259** *(added 2026-09-12)*: **Every surface that copies a value to the clipboard MUST report
  the outcome — success and failure alike — and the SURFACE owns the wording.**
  - **BOTH OUTCOMES, ALWAYS.** A copy that silently worked and one that silently failed are
    indistinguishable to the reader, and the clipboard is genuinely refusable:
    `navigator.clipboard` is absent in an insecure context and deniable by permission.
  - **AN INLINE STATE IS NOT A REPORT WHEN THE CONTROL LEAVES THE SCREEN.** A `copied` label inside
    a menu that closes on click is never read. Audited 2026-09-12, the ticket row menu's Copy link
    (FR-257) announced nothing on success for precisely that reason; it MUST raise a toast.
    - **And such a control MUST NOT keep a copied state of its own** *(added 2026-09-15)*. The ticket
      row menu's item MUST always read "Copy link" with the copy icon, before and after any copy,
      success or failure — the toast is the report. A lasting "Link copied" on a menu reopened later
      describes a clipboard that may no longer hold the link. This applies to controls whose report
      is the toast because the control leaves the screen; the generated-password field (FR-196),
      whose button stays on screen beside its value, keeps its tick.
  - **THE HOOK STAYS WORDING-FREE.** `hooks/useCopyToClipboard.ts` resolves to a BOOLEAN and owns no
    message (FR-045). The words depend on what was copied — a password, a registration link — so a
    hook that owned them would make one of its callers wrong. The guarantee lives in this rule, not
    in the hook's return type.
  - **A FAILURE NOTICE MUST LEAVE THE VALUE RECOVERABLE BY HAND.** Once the clipboard has refused,
    hand-selection is the only route left, so a notice that merely reports the refusal is a dead
    end. It satisfies this EITHER because the value is still on screen (the password field) OR
    because the notice carries the value itself (the registration link).
    - **When the notice is the LAST remaining copy of the value, it MUST NOT expire.** A timer that
      removes it mid-selection reproduces the very failure being reported. That in turn requires the
      notice be dismissable: the console's Toaster mounts `closeButton` for exactly this.
    - **The value MUST NOT be embedded unconditionally.** A password in a toast description outlives
      the dialog that issued it. Embedding is for the case where the notice is the last copy.

- **FR-260** *(added 2026-09-14; labels revised later the same day from design node 2460-1445)*:
  **The attendees summary cards MUST read Total Tickets, Checked In, Not Checked In and Revoked —
  renaming FR-235's cards, not redefining their count.**
  - **The four cards and their sets**: **Total Tickets** = every issued ticket at the event;
    **Checked In** = `USED`; **Not Checked In** = `ACTIVE`; **Revoked** = `REVOKED`. The first is
    the sum of the three status buckets for the current filter — deliberately, so the statuses
    read as a partition. The labels are the design's; the sets are the master statuses. The words
    "Used" and "Active" that stood here between two sessions on 2026-09-14 are gone, and the
    badge (FR-267) and the status filter (FR-262) use these same three words.
  - **Each card carries the design's icon and one-line caption** — "Registered attendees",
    "Attendees currently on-site", "Remaining to arrive". The design draws THREE cards; the
    Revoked card is added on the same shape with the caption "Tickets withdrawn", chosen here
    because the design has none.
  - **The count STILL counts ticket holders, not attendee rows** — FR-235's rule and its
    explanatory sentence ("Counts people holding an issued ticket…") are untouched.
  - **FR-235's card labels "Ticket holders", "Admitted" and "Not yet admitted" are GONE**, replaced
    by these. Nothing else about the card row changes; FR-255's always-zero behaviour still applies.
  - **The new TYPE filter narrows the counts** — a Bundle-only view must not report single-ticket
    totals. The STATUS filter still does NOT narrow them (the cards are navigation, FR-234), and the
    event and search filters narrow as before. No card may include a row the type filter excludes.
    **The SCANNER filter (FR-268) narrows them too**, and — because only an admitted ticket carries
    a scanner — zeroes Not Checked In exactly as the date window does.
    **The DATE WINDOW (FR-264) narrows all four, and is the extra exception:** a window is
    page-level context, not a status pick, so Not Checked In reads 0 in-window and
    Total = Checked In + Revoked.

- **FR-261** *(added 2026-09-14)*: **The attendees table in BOTH workspaces MUST show exactly:
  Visitor, Ticket type, Purchase date, Email, Phone, Status.**
  - **THIS SUPERSEDES the bought-versus-registered split FR-235 made a column, and REMOVES the Order
    column.** FR-235's statement that the split "is already a column on every row" no longer
    describes this table. Every row is an issued ticket (FR-266), so the ticket-status column
    always holds one of the three master names.
  - **Visitor**: the attendee's **name, with the `attendees.username` handle beneath it** (muted,
    second line). The handle is stamped at slot creation (spec 022 FR-048) and every current row
    carries one (migration 000025–000027 backfill). An absent handle renders nothing rather than a
    placeholder.
  - **Ticket type**: a **static label — "Single" or "Package"** — partitioned by
    `attendees.package_id IS NOT NULL`, and nothing else. No ticket-type name, no package name:
    the column classifies the row's kind, it does not identify WHICH package or ticket type. That
    detail stays inside the order — this list is not where an operator compares two packages. It
    needs no name lookup at all, because the partition is a plain `package_id IS NOT NULL` test.
  - **Purchase date**: `tickets.created_at` — the PAID/issue moment, never `orders.created_at`,
    which can predate settlement. **Format: date on top, time beneath.** *(The no-ticket dash is
    WITHDRAWN by FR-266: no row lacks a ticket.)*
  - **Email and Phone**: the attendee's own values, each rendering a plain hyphen `-` with an
    accessible label when absent (FR-205).
  - **Status**: the ticket-status badge through FR-244's shared module. *(The "No ticket yet"
    rendering for a `ticket_status` NULL row is WITHDRAWN by FR-266, same day: no row lacks a
    ticket, so the badge always carries a master name.)*

  > **⚠ SUPERSEDED later on 2026-09-14 by FR-267.** The column set is now Attendee, Ticket, Scan
  > Time, Email, Scanner, Status: the handle line, Purchase date and Phone leave the table, and the
  > word "Package" becomes "Bundle" and "Single" becomes "Day Pass" (FR-272). The partition rule and the "date on top, time
  > beneath" format survive there; the record stays for the reasoning.

- **FR-262** *(added 2026-09-14; labels revised the same day, FR-267)*: **The attendees table
  header MUST carry search, a type filter (Bundle/Day Pass), a status filter (Checked In/Not
  Checked In/Revoked) and a scanner filter (FR-268); the Super Admin's copy keeps its event filter
  as well. Every one of them is a combobox (FR-269).**
  - **Each control owns a URL parameter** (FR-240): the type filter owns `type`, the status filter
    owns `status`, the scanner filter owns `scanned_by` (FR-268); search and `event_id` keep
    theirs. A paged, shared address reloads to the same view.
  - **Type filter values** are `package` and `single`, grouped by
    `attendees.package_id IS NOT NULL` / NULL — the same partition the Ticket column draws.
    **Displayed as "Bundle" and "Day Pass"** under an "All Tickets" resting label (FR-267, FR-272,
    design node 2460-1445); the URL values stay `package` and `single`, because the schema and the
    console's Packages tab call the thing a package, and a URL is not a label.
  - **Status filter values** are the `master_ticket_status` names `USED`, `ACTIVE`, `REVOKED`,
    **displayed as "Checked In", "Not Checked In" and "Revoked"** (FR-267) under an "All Statuses"
    resting label. *(The rule that no-ticket rows appear under the "All" position is WITHDRAWN by
    FR-266, same day: there are no no-ticket rows under any position, "All" included.)*
  - **The list cache key MUST grow by every new dimension** — `type`, `status`, `scanned_by`, and
    the `start_date`/`end_date` window (FR-264) — so two filters do not silently share one cached
    page or one set of counts (FR-010).
  - **Counts follow FR-260**: type, search, event and scanner narrow the cards; status does not.

- **FR-263** *(added 2026-09-14)*: **The attendees list MUST sort by most recently validated ticket
  first.** This requires a new `tickets.validated_at` column.
  - **`tickets.validated_at`** is NULL until the ticket is admitted, and is stamped ONCE at the
    ACTIVE → USED transition (both `MarkUsed` and `MarkUsedAtGate`). It is never updated afterwards —
    a revocation that moves `updated_at` must not move it. Migration + `SCHEMA.md` in the same
    commit (repo rule).
  - **The ticket DTO's `UsedAt` reads `validated_at`, not `updated_at`.** The two have been
    interchangeable because admission was the only `updated_at` write on an attendee's ticket;
    revocation ends that equivalence.
  - **Order**: `validated_at DESC NULLS LAST` (checked-in rows on top, most recent first), then
    purchase date (`tickets.created_at`) `DESC`, then `attendees.name ASC`, then `attendees.id ASC` —
    the final id tiebreak keeps the total order stable across pages (spec 021 research R4).

- **FR-264** *(added 2026-09-14; the heading renamed later the same day, FR-271)*: **The
  attendees/Attendance Overview page in BOTH workspaces MUST carry
  a page header reading "Attendance Overview", a description reading
  `Total Registrations — {event name} — {period}`, and a date-range picker IN that header.**
  - **The `{period}`** is the applied range as a compact pair ("3 Sep – 10 Sep"), or the current
    month name + year ("September 2026") when no range is applied. The event name is the event's
    own name, whichever event the list is scoped to.
  - **The header's date range filters on `tickets.validated_at`.** A range applied hides every row
    whose `validated_at` is NULL — no-ticket rows, PENDING/EXPIRED bookings and unvalidated
    ACTIVE/REVOKED tickets alike. The filtered list is a VALIDATED-ticket list, bounded by
    admission time. No range applied → everything shows, as before.
  - **The range is applied on a pick, not on a submit**: the summary cards narrow the moment the
    range is chosen, and the address carries `start_date` and `end_date` as its own URL
    parameters so a filtered view reloads and is shareable (FR-240). Clearing the range restores
    the full list and drops both parameters.
  - **THE SUMMARY CARDS NARROW ON THE SAME WINDOW.** All four — Total Tickets, Checked In, Not
    Checked In, Revoked — partition tickets validated within the window by their current status.
    **Not Checked In reads 0 whenever a window is set** (a validated ticket was admitted, so
    nothing in-window is un-used) and Total = Checked In + Revoked there. This EXCEPTION sits
    beside FR-260's model: the status filter still does not narrow; the date window does.
  - **THE PICKER LIVES ON THE PAGE HEADER, not in the table header** — a deliberate deviation
    from FR-240's "filters inside the table's own header", which keeps search, type and status
    there anyway. The date range is page-level context (it changes what the page's caption
    claims) and belongs beside the words it qualifies.
  - **The list cache key MUST include `start_date` and `end_date`** (FR-010), so a range-filtered
    view cannot be served a whole-event cache entry.

- **FR-265** *(added 2026-09-14)*: **THERE MUST BE EXACTLY ONE date-picker component — the
  `date-time-picker` and `date-time-range-picker` components MERGE into it, and EVERY caller in
  the tree migrates to it.** It is driven by three props: `type` (`single` | `range`),
  `presets` (bool), `time` (bool).
  - **NO SECOND COMPONENT REMAINS.** The two existing component files (and any surface that
    picks a date or date range) are DELETED and re-pointed at this one component. A date-picking
    surface that appears later MUST use it; importing `Calendar` directly to pick a date outside
    this component is a prohibited end-run around the design system — one render of a date
    control = one component.
  - **EVERY EXISTING CALL SITE MIGRATES WITH BEHAVIOUR PRESERVED, via its props:**
    - the leaderboard's `event-time-dialog` (today one single `DateTimePicker`) → `type="single",
      time=true`, kept exactly as-is;
    - `event-form`, `ticket-form-dialog` and `package-form-dialog` (today the range picker) →
      `type="range", time=true`, kept exactly as-is;
    - the Attendance Overview header (FR-264) → `type="range", presets=true, time=false`.
  - **When `presets=true`, a preset column renders ON THE LEFT of the calendar** (not above or
    below), offering **today, yesterday, this week, last week, this month, last month**:
    - **today** — start = end = today; **yesterday** — start = end = yesterday.
    - **this week** — Monday 00:00 → Sunday 23:59 of the CURRENT week; **last week** — the
      previous Monday → Sunday, per the current calendar week, not any rolling seven days.
    - **this month** — the 1st → last day of the CURRENT month; **last month** — the 1st → last
      day of the previous month. "Last month" never overflows into the current one.
  - **When `time=false`, no hour/minute columns render.**
  - **A preset click sets the range immediately** and leaves both ends at the preset's own
    boundaries — a preset is an exact selection, never a hint the operator then edits.

- **FR-266** *(added 2026-09-14)*: **Every row of the Attendance Overview page, in BOTH
  workspaces, MUST be one ISSUED TICKET.** The list reads `tickets` joined to the holder's
  `attendees` row — not `attendees` LEFT JOINed to `tickets`.
  - **Bookings holding no ticket — `PENDING` and `EXPIRED` orders — DO NOT appear on this page.**
    They remain on the Orders page, which is where a booking that has not settled belongs. This
    SUPERSEDES FR-235's note that "the list still holds PENDING and EXPIRED bookings", FR-261's
    "No ticket yet" status rendering and Purchase-date dash, and FR-262's "rows holding no ticket
    appear ONLY under the All position": there is no no-ticket row under ANY status position, "All"
    included.
  - **The cards and the rows now count the SAME set.** FR-235's ticket-holder counting rule
    survives unchanged, and the list's row total for a given filter IS the Total tickets card's
    figure for that filter — the one reason the two could disagree (slots without tickets) is gone.
  - **A search that matches only an unsettled booking returns nothing here.** That is the correct
    answer, not a missing row: the operator looks the booking up on Orders.
  - **The date-range rule of FR-264 is unchanged** — a range still hides unvalidated tickets; it
    simply no longer has any no-ticket rows to hide.

- **FR-267** *(added 2026-09-14, from design node 2460-1445; SUPERSEDES FR-261's column set)*:
  **The Attendance Overview table in BOTH workspaces MUST show exactly: Attendee, Ticket,
  Scan Time, Email, Scanner, Status.**
  - **Attendee**: the holder's **name, with the TICKET ID beneath it** (muted second line). The
    ticket id is `tickets.ticket_code` — the code printed on the e-ticket and presented at the
    gate — never the row's UUID. **This REPLACES the `attendees.username` handle line FR-261 put
    there.** The handle stays on the leaderboard and the ledger, where it is the visitor's public
    name; on a ticket list the operator needs the code they can scan or type.
  - **Ticket**: a static kind label — **"Bundle"** or **"Day Pass"** — partitioned by
    `attendees.package_id IS NOT NULL`, exactly as FR-261 defined it. Still no ticket-type name and
    no package name: the column classifies the row's KIND and does not identify the product, so no
    name lookup enters the query. *(The word for a non-bundle row was "Single" between two
    clarifications on 2026-09-14 and is now "Day Pass" — see FR-272, which records what that costs.)*
  - **Scan Time**: `tickets.validated_at` (FR-263), **date on top, time beneath** — the format
    FR-261 gave Purchase date moves here — and a plain hyphen `-` with an accessible label when
    NULL, i.e. the ticket has not been admitted.
  - **Email**: the holder's `attendees.email`, hyphen when absent (FR-205).
  - **Scanner**: the **display name of the user who admitted the ticket** — `tickets.validated_by`
    (FR-268) resolved to `users.display_name` — and a hyphen when the ticket has not been admitted
    or was admitted before that column existed. **The design's "System (Auto)" scanner is NOT
    built**: every admission is a person's action (User Story 8), and no automated path marks a
    ticket used.
  - **Status**: the ticket-status badge through FR-244's shared module, whose DISPLAY LABELS for
    ticket statuses are **"Checked In"** (`USED`), **"Not Checked In"** (`ACTIVE`) and
    **"Revoked"** (`REVOKED`). The label lives in the module, so every ticket-status badge in the
    console reads these words, and the summary cards (FR-260) and the status filter (FR-262) say
    the same. **The design's fourth badge, "Not Attended", is NOT built**: the master list holds
    three statuses (`SCHEMA.md` §30) and this feature adds none.
  - **REMOVED from FR-261's set**: **Purchase date** and **Phone**. Purchase date is not shown,
    but `tickets.created_at` still serves as FR-263's second sort key; the phone stays on the
    order detail.
  - **Sort (FR-263), the header date range (FR-264) and the row source (FR-266) are unchanged.**
    The table's card is headed "Attendance Data" (design node 2460-1445); the design's hidden
    "Export CSV" button is not in this feature.

- **FR-268** *(added 2026-09-14)*: **`tickets` MUST record WHO admitted the ticket: a new
  `tickets.validated_by` column referencing `users(id)`, stamped alongside `validated_at`
  (FR-263).**
  - **Stamped ONCE, at the ACTIVE → USED transition, by BOTH admission paths** — the gate keeper's
    event-scoped `MarkUsedAtGate` and the Super Admin's cross-event `MarkUsed` — with the acting
    user's id from the session. Never updated afterwards; revocation does not touch it.
  - **NULL for every ticket never admitted, and for tickets admitted before the column existed.**
    The migration does not backfill: nobody recorded who scanned those, and inventing a scanner
    would be a false audit record. Migration + `SCHEMA.md` in the same commit (repo rule).
  - **`ON DELETE RESTRICT`**: accounts are retired by `deleted_at` (FR-192), never hard-deleted
    from under the tickets they scanned, so a retired keeper's name still renders on their rows.
  - **The list exposes the scanner's `display_name` and user id on every row**, resolved by a
    LEFT JOIN on `users`; the Scanner column (FR-267) renders the name.
  - **The "All Scanners" filter** (design node 2460-1445) owns the URL parameter `scanned_by` — a
    user id — and narrows the rows to tickets that user admitted. **Its options are every account
    holding a role that can admit a ticket: the scoped event's Gate Keepers and every Super
    Admin** (the two admitting roles, FR-142), listed whether or not they have scanned anything.
    "Only accounts that have scanned at least once" was offered on 2026-09-14 and declined: an
    operator filtering by a keeper who has admitted nobody yet should find that keeper and see an
    empty list, not conclude the keeper does not exist. On the Super Admin's copy with no event
    filter set, the Gate Keepers of every event are offered, each option qualified by its event as
    FR-203 does for the roster's organisation options; setting the event filter narrows them.
  - **A retired or deactivated account that has admitted tickets STAYS in the options**, marked
    as such — otherwise its rows could never be filtered to, and FR-192's "retired, not erased"
    would have an exception nobody decided.
  - **The filter narrows the summary cards** (FR-260): only admitted tickets carry a scanner, so
    Not Checked In reads 0 under it and Total = Checked In + Revoked — the same shape as the date
    window's exception (FR-264). A ticket admitted and later revoked keeps its scanner and stays
    in the filtered list under Revoked.

- **FR-269** *(added 2026-09-14)*: **EVERY filter on the Attendance Overview page MUST be a
  searchable combobox — the existing `AsyncCombobox` (FR-198, FR-208, FR-209) — not a plain
  select: the type filter, the status filter, the scanner filter and the Super Admin's event
  filter.** The orders page is untouched by this requirement.
  - **Each still owns its URL parameter** (FR-240, FR-262): `type`, `status`, `scanned_by`,
    `event_id`. The control changes; the address contract does not, so a shared link and a reload
    restore the same view, and the accessible name still derives from the parameter each control
    owns.
  - **Options that come from a lookup are LAZY**: nothing is fetched until the control is opened;
    the typed text is searched on the server; the list pages as the reader scrolls (FR-208). That
    is the scanner filter — and the event filter, which today receives every event eagerly on
    the orders and attendees pages (the exception FR-208 recorded) and on THIS page now takes the
    roster's `EventCombobox` path instead.
  - **Options that are a closed set are inline**: type (Bundle, Day Pass) and status (Checked In,
    Not Checked In, Revoked) are handed to the control as fixed lists — the same component, so
    the four filters look and behave alike, with no fetch behind them.
  - **A value restored from the address renders its LABEL, not its id**, before any options have
    loaded — the `fallbackLabel` rule the roster's filters follow. For `scanned_by` the list
    response carries the selected scanner's display name so the trigger can say it on first
    paint; a trigger reading a UUID over a narrowed list is the defect FR-198's record describes.
  - **Every combobox offers a row that CLEARS it** — "All Tickets", "All Scanners", "All
    Statuses", "All events", the resting labels the design draws — so a reader can widen as well
    as narrow.
  - **FR-240's "filter `SearchParamSelect`s beside it" is AMENDED for this page only**: the
    header's shape — one card, the search box flexing, filters in the table's own header, no
    visible labels — stands; the filter control is the combobox.
  - **EVERY EVENT FILTER IN THE CONSOLE BECOMES THIS ONE CONTROL** *(extended 2026-09-14)*. The
    orders list had the same eagerly-fed `SearchParamSelect`, so leaving it would have meant two
    mechanisms answering one question on two pages an operator moves between. `EventFilter` and
    `EventCombobox` move to `components/shared/`, and the pages STOP fetching the catalogue: a
    console with three hundred events no longer pays for all of them on every load to render a
    control most visits never open.
  - **THE ONE THING GOING LAZY COSTS, AND HOW IT IS PAID.** A select fed the whole catalogue could
    always name the chosen event; a combobox that fetches on open cannot, so arriving on
    `?event_id=…` from a link or a reload would leave the trigger reading "Selected event" over a
    narrowed list. **The page resolves that one name on the server and passes it down**, which
    keeps FR-183's requirement — the trigger names the event, never its id — intact. The lookup
    runs only when a filter is set, and a failure leaves the generic label rather than an error.
  - **The cascade is a PROP, not a constant.** Choosing an event clears `tenant_id` and `booth_id`
    on the ROSTER, because those name organisations belonging to the old event. The orders and
    attendee lists clear NOTHING: their status, type, scanner and date filters are
    event-independent, and dropping an operator's status pick because they changed event would be
    one filter resetting another for no reason visible on screen. `page` always goes.

- **FR-270** *(added 2026-09-14)*: **Search on the Attendance Overview page MUST match exactly
  two fields — the holder's name (`attendees.name`) and the ticket id (`tickets.ticket_code`) —
  by case-insensitive partial match, and NOTHING else.** The placeholder reads "Search attendee
  name or ticket ID…" (design node 2460-1445), and it is the whole truth of the control.
  - **Email and order-number matching are REMOVED from this page.** The additive option (name,
    ticket id, email, order number) was offered on 2026-09-14 and declined. This REVERSES the
    same-day note that "search still matches order numbers", and withdraws spec 022 FR-053's use
    of THIS page as the recovery route.
  - **The recovery route MOVES to the Orders page; it is not lost.** Spec 022 FR-053 requires an
    operator to locate a registration by registrant name or partial email. The Orders search
    matches buyer name, buyer email and order number, and a registration order carries the
    registrant as its buyer, so an operator holding only an address goes to Orders, finds the
    registration and acts on it there (resend, spec 022 FR-038a). **Spec 022 FR-053 needs an
    annotation recording this move** — it is relocated, not weakened.
  - **The search parameter stays `search`** (FR-240). The cache key already carries it (FR-010);
    only the predicate narrows.
  - **A search that matches only an email or an order number is an ordinary miss** — "No
    attendees match." — the same empty state as any other.

- **FR-271** *(added 2026-09-14, from design node 2460-1445)*: **The page heading AND the sidebar
  entry MUST both read "Attendance Overview", in BOTH workspaces.**
  - **The heading REPLACES "Ticket List"**, decided earlier in the same session by FR-264 and now
    withdrawn. The description beneath it is unchanged: `Total Registrations — {event name} —
    {period}` (FR-264).
  - **The sidebar entry REPLACES "Attendees"** in the Admin's rail (FR-218) and the Super Admin's
    (FR-134), so the rail and the page it opens say the same words. The split arrangement — the
    design's heading over an "Attendees" rail entry — was offered on 2026-09-14 and declined: a
    nav label that disagrees with the heading it leads to makes the reader check they landed
    where they meant to.
  - **THE ROUTES DO NOT CHANGE.** `/admin/attendees` and `/super-admin/attendees` stay exactly as
    they are, and so do their seeded permissions (FR-025) — renaming a label is a display change,
    and a route rename would need a fresh permission row and would break every saved link.
  - **The design draws this entry FIRST in MAIN MENU**, above Leaderboard Management. FR-218's
    ORDER is deliberately left as it stands: the rename was the decision taken, and reordering the
    rail is a separate one nobody has made.
  - **The acceptance suite asserts both names**, so the rename lands in `frontend/__test__/specs/`
    in the same change (Principle VIII).

- **FR-272** *(added 2026-09-14)*: **The Ticket column and its filter read "Bundle" or "Day Pass",
  and both remain a two-way partition on `attendees.package_id IS NOT NULL`.**
  - **"Day Pass" REPLACES "Single"** as the word for a non-bundle row. The wording changed twice on
    2026-09-14 — "Package"/"Single" → "Bundle"/"Single" → "Bundle"/"Day Pass" — and this is the
    final form.
  - **NOTHING ELSE CHANGES. It is still a KIND, not a product.** No ticket-type name and no package
    name is looked up, sent or rendered; the filter still offers exactly two values; the URL values
    stay `package` and `single`, because the schema and the console's Packages tab call the thing a
    package and a URL is not a label.
  - **THE COST IS ACCEPTED DELIBERATELY AND MUST NOT BE "FIXED" BY LOOKING UP A NAME.** An event
    selling a "VIP" or a "Weekend Pass" single will show **"Day Pass"** on those rows, because the
    word is fixed rather than read from the ticket type. Showing each type's real name was offered
    on 2026-09-14 and declined: it would reverse FR-267 and put a name lookup back into a query
    that no longer makes one.

- **FR-273** *(added 2026-09-14, from design node 2460-1445)*: **The Attendance Overview's summary
  icons and badges MUST use these colours, icons and shapes.**

  **Summary cards** — each icon sits in a tile tinted with its own colour, as the design draws:

  | Card | Icon | Colour |
  |---|---|---|
  | Total Tickets | ticket | `destructive` |
  | Checked In | check-circle | `success` |
  | Not Checked In | clock | muted / `outline` |
  | Revoked | ban | `warning` |

  **Badges:**

  | Badge | Variant | Shape |
  |---|---|---|
  | Bundle | `success` | rounded (small radius) |
  | Day Pass | `outline` | rounded (small radius) |
  | Checked In | `success` | pill |
  | Not Checked In | `outline` | pill |
  | Revoked | `warning` | pill |

  - **A STATUS KEEPS ONE COLOUR ACROSS THE CARD AND THE BADGE.** Checked In is green in both, Not
    Checked In grey in both, Revoked amber in both. A card and a badge disagreeing about the same
    tickets is precisely the drift FR-244's one-module rule exists to prevent, and an amber card
    over a red badge was offered on 2026-09-14 and declined for that reason.
  - **THIS AMENDS FR-244's TICKET ROW, and only that row.** `ACTIVE` moves from blue to grey and
    `REVOKED` from red to amber. Orders and events keep every colour they have. The principle is
    unchanged — one colour per status, assigned by meaning, owned by one module — so these values
    live in `status-badge.tsx` beside the labels FR-260 put there.
  - **`--info` IS NOW USED BY NO TICKET STATUS.** Its documented meaning ("settled but not yet
    spent: a ticket ACTIVE and not admitted, an event COMPLETED") must be narrowed to the event
    case, or it will describe a mapping that no longer exists.
  - **GREY AND AMBER EACH CARRY TWO MEANINGS NOW, ACROSS FAMILIES.** Grey is an order that
    `EXPIRED` and a ticket nobody has arrived on; amber is an order still `PENDING` and a ticket
    withdrawn. Accepted because no surface renders both vocabularies at once — an order list shows
    order statuses and this page shows ticket statuses. **A surface that ever showed both would
    need this reconsidered.**
  - **TOTAL TICKETS IS THE ONE TILE WHOSE COLOUR CARRIES NO MEANING.** It is a neutral count in
    `destructive`, which everywhere else means "stopped deliberately". It is available only because
    `REVOKED` vacated red. The event's own brand colour was the alternative and was declined: a
    fixed token cannot come to resemble the status beside it when an organiser picks a new brand,
    which is the same reasoning that made the status palette event-independent to begin with.
  - **`components/ui/badge.tsx` GAINS NO SHAPE PROP.** Pill is and stays the shared default; the
    two Ticket badges override their radius at the point they are rendered. A shared shape option
    was offered on 2026-09-14 and declined.
  - **THE DESIGN IS DEVIATED FROM IN ONE PLACE, DELIBERATELY.** It draws the third status pill red
    and labels it "Not Attended". The status is `REVOKED` (FR-267 — the master list holds three)
    and its colour is amber (above). Both are decisions, not readings of the mock.

### M. Leaderboard

- **FR-126**: An event MUST carry a **leaderboard duration** — a start and an end — that the
  event Admin sets.

  **AMENDED 2026-09-23 (FR-277)**: a Super Admin sets it too, on any event, from the Super Admin's
  leaderboard. It is the same duration under the same rules; nothing else about it changes.
- **FR-127**: The leaderboard MUST rank **email addresses** by the points earned within that
  window, counting only ledger entries whose time falls inside it. A person with several
  tickets appears once.
- **FR-128**: The ranking MUST be derived from the ledger, which stays the single source of
  truth. A fast per-email total MAY be maintained in the read cache as a **derived copy**, but
  no store other than the ledger may be authoritative, and no ranking may be presented that the
  ledger cannot reproduce.
- **FR-129**: Ties MUST be broken deterministically, so two viewers of the same ranking at the
  same moment see the same order. The visitor who reached the tied score earlier ranks higher.
- **FR-130**: The Admin workspace MUST offer a **leaderboard management** surface showing the
  current ranking and letting the admin set the duration.

  **EXTENDED 2026-09-23 (FR-277)**: the Super Admin workspace offers the same surface, for one event
  at a time. This requirement is unchanged for the Admin.
- **FR-131**: Changing the duration MUST re-derive the ranking and MUST NOT alter any balance,
  any ledger entry, or any award already granted.

  **NARROWED by spec 029 FR-079** *(2026-09-16)*: the duration MUST now fall inside the event's own
  dates — day-granular, both ends, refused by the API as well as disabled in the calendar. `null`
  bounds are untouched and still mean the all-time board. The sentence above is unchanged in
  substance: a refused duration alters nothing either, and a later change to the EVENT's dates
  leaves a stored duration alone rather than clamping or invalidating it.
- **FR-132**: A newly credited award MUST be reflected in the ranking within 5 seconds of the
  crediting transaction committing. Incremental update (FR-135) makes this ordinarily
  immediate; the 5 seconds is the outer bound that must hold even on the fallback path.
- **FR-133**: A leaderboard with no qualifying movements MUST render as an explicit empty
  state, not as a broken or blank table.
- **FR-134**: The Super Admin workspace MUST use the same sidebar dashboard layout as the
  Admin workspace, rendered in the design system's default palette. A Super Admin acts on no
  single event (FR-005) and therefore has no brand colour to adopt (A-29).
- **FR-135**: The cached per-email total MAY be updated incrementally as each interaction
  commits, rather than discarded and refilled. The update MUST happen **after** the
  points-writing transaction commits and outside it, never between `BEGIN` and `COMMIT`.
- **FR-136**: Flushing the cache entirely MUST cost nothing but latency. Every total MUST be
  rebuildable from the ledger alone, on demand and at service start, and a ranking read with no
  cached total present MUST fall back to a ledger aggregate and return the correct answer.
- **FR-137**: The cache being unreachable MUST NOT prevent points from being awarded. A tenant
  sale, a booth award and an admin adjustment MUST all commit and appear in the ledger with the
  cache down; only the ranking read degrades.
- **FR-138**: A cached total that disagrees with the ledger MUST be detectable and correctable
  without downtime — an incremental counter can drift when an update is lost, so the system
  MUST provide a reconciliation that recomputes from the ledger and reports what differed.
- **FR-139**: The ledger MUST remain the answer to any dispute. Where a cached total and the
  ledger disagree, the ledger is right by definition (FR-106) and the cached value MUST be
  replaced, never the reverse.

### The Super Admin's leaderboard (clarified 2026-09-23)

- **FR-277** *(added 2026-09-23)*: The Super Admin workspace MUST offer a **Leaderboard** page with
  every capability of the Admin's leaderboard management (FR-130): the podium, the searchable and
  paged ranking table (FR-171, FR-172), the live stream (FR-176, FR-177), the "Set Event Time"
  duration dialog (FR-126, bounded by spec 029 FR-079), the points adjustment from the podium and
  the table (FR-223), and the username reset (spec 029 FR-041). Its sidebar entry reads
  **Leaderboard** and sits in the main menu directly after Events.

  **It is the Admin's screen rendered for a named event, not a second implementation.** The same
  rules and the same refusals hold on both, because both reach the same service; only where the
  event comes from differs (FR-283).

  **Why this was a gap, not a new power.** FR-043 already made the Super Admin's authority a strict
  superset of the Admin's, and the RBAC seed already granted it the Admin's leaderboard routes. They
  reached nothing: those routes take the event from the credential, and a Super Admin's credential
  names none (FR-005).
- **FR-278** *(added 2026-09-23)*: The Super Admin's leaderboard MUST always be **ONE event's**. Its
  address MUST name the event — `/super-admin/leaderboard/{id}` — and every read and write on the
  screen MUST act on that event and no other (spec 030 FR-031). **There MUST be no "All events"
  option and no cross-event ranking**: the picker offers no row that clears the choice. A ranking is
  points earned inside one event's window from that event's ledger (FR-127), and a sum across events
  ranks figures that were never comparable.

  Choosing another event MUST navigate to that event's address and MUST drop the page and the
  search: page 4 of one ranking is not page 4 of another, and a search for one event's visitor is a
  search for someone who is probably not at the next. The live stream, the dialogs and the table
  MUST start over on the new event — a podium, a half-typed duration or an open dialog from the last
  event must not carry onto the next one's board.
- **FR-279** *(added 2026-09-23)*: The picker MUST list **every** event — draft, published and
  completed — and the board MUST be served for an event in any status. A duration is routinely set
  on a draft before it opens, and a dispute is routinely settled on a completed event after it
  closes.
- **FR-280** *(added 2026-09-23)*: `/super-admin/leaderboard`, naming no event, MUST choose one and
  MUST NOT render a board of its own:
  1. **The PUBLISHED event with the latest start date** — start date descending, id breaking a tie,
     which is the Super Admin events list's own order — and the page redirects to its board. Only a
     published event is eligible as the default: it is the one visitors can be scoring at now.
     "Published" is the STORED status, as that list's status filter matches it, never one derived
     from the event's dates.
  2. **No events at all** → an explicit empty state saying so, with no picker, podium, table,
     duration control or public link. There is nothing to pick and nothing to set a duration on.
  3. **Events exist but none is published** → **no default**. The picker is shown with nothing
     selected, with a prompt to choose an event. It MUST NOT fall back to a draft or a completed
     event, which would open a board that looks broken because nobody can be on it yet.

  A failed read MUST surface as an error and never as the "no events" state: telling an operator
  their events are gone because a request failed is worse than an error page.
- **FR-281** *(added 2026-09-23)*: An address naming an event that does not exist — unknown, or not a
  well-formed id — MUST render the console's not-found page. Not an empty board, which would pass
  for an event nobody has scored at, and not an error page offering a retry that cannot succeed.
- **FR-282** *(added 2026-09-23)*: On the Super Admin's board, **"Open Leaderboard"** — the link to
  the public board (spec 029) — MUST be offered only when the event is **PUBLISHED**. The public
  board serves published events only, so for a draft or a completed event the link would open a
  not-found page in a new tab. **The event Admin's board is not changed by this requirement.**
- **FR-283** *(added 2026-09-23)*: The API MUST serve the Super Admin's leaderboard on routes that
  **name the event in the path**, each behaving exactly as its Admin counterpart — same parameters,
  same body, same response, same refusals — with the event taken from the path instead of the
  credential:

  | Super Admin route | Admin counterpart |
  |---|---|
  | `GET /api/v1/super-admin/events/:id/leaderboard` | `GET /api/v1/admin/leaderboard` |
  | `PUT /api/v1/super-admin/events/:id/leaderboard` | `PUT /api/v1/admin/leaderboard` |
  | `GET /api/v1/super-admin/events/:id/leaderboard/stream` | `GET /api/v1/admin/leaderboard/stream` |
  | `POST /api/v1/super-admin/events/:id/points/adjust` | `POST /api/v1/admin/points/adjust` |
  | `POST /api/v1/super-admin/events/:id/username-reset` — **existing** (spec 029 FR-041), reused rather than duplicated | `POST /api/v1/admin/leaderboard/username-reset` |

  **On the four new routes, a malformed or unknown `:id` MUST be refused `404 EVENT_NOT_FOUND` before
  any other work** — and on the stream, before the stream opens. Asked any later, an unknown event
  surfaces as a `500` on the read, a misleading "holds no ticket" on the adjustment, or a stream that
  answers `200` and then carries nothing. (The reused reset keeps its own behaviour, which spec 029
  owns.) **Any event status MUST be accepted** (FR-279), so the check is whether the event exists,
  not whether it is published. A duration and an adjustment MUST still name the signed-in Super
  Admin as their author (FR-104, FR-111).
- **FR-284** *(added 2026-09-23)*: The four new routes MUST be granted to the **Super Admin only,
  never the Admin** — migration `000061`, permission rows and grants only, so `SCHEMA.md` is
  unchanged. An Admin's event is the one their role is held on (FR-005), taken from the credential
  and never from the request (FR-030): a route that reads the event from the URL would let an Admin
  holding it address every event there is. The Admin keeps its own credential-scoped routes,
  unchanged in behaviour and in response.
- **FR-285** *(added 2026-09-23)*: The Super Admin's leaderboard is a new user-visible flow and MUST
  arrive with acceptance-suite coverage (Constitution Principle VIII): at least the default event
  being chosen, a switch between events, and a write reaching the named event and no other.

### Ticket validation at the gate (clarified 2026-09-02, supersedes A-02)

- **FR-140**: A visitor MUST NOT be able to validate a ticket. The public ticket pages
  (`/tickets` and `/tickets/:code`) and the unauthenticated lookup behind them
  (`GET /api/v1/tickets/:code`) MUST be removed, along with that endpoint's throttle
  allowance. Removing the page alone is explicitly insufficient: the endpoint is the
  capability, and it would remain reachable with no caller left to serve.
- **FR-141**: A Gate Keeper MUST be able to scan a ticket's QR code and, on a valid scan,
  mark that ticket used. The QR carries the **bare ticket code**, so no change to ticket
  issuance, the e-ticket email or the PDF is required or permitted by this change.
- **FR-142**: A Gate Keeper MUST be able to validate only tickets belonging to **their own
  event**; a ticket from any other event MUST be refused as not found for that gate, without
  disclosing that it exists elsewhere. The Super Admin's existing cross-event validation
  console (spec 003) MUST continue to function unchanged — FR-038 forbids losing a capability
  the console has today.
- **FR-143**: Scanning a ticket that is already used MUST be refused, and the refusal MUST
  report **when it was used**, so a duplicate or passed-back ticket is visible and actionable
  at the gate. A revoked ticket MUST likewise be refused.
- **FR-144** *(reworded 2026-09-14)*: The Gate Keeper workspace's home MUST BE its scan surface — the
  "SCAN TICKET NOW" prompt opens the camera in place, on that same screen (FR-146) — rather than a
  landing page that links to a scanner elsewhere, and MUST use the same camera-scanning component as
  the tenant and booth surfaces — one scanner, one set of camera-permission and no-camera behaviours.
  *(It read "present the scanner as its working surface rather than a landing page", written when the
  scanner opened on arrival. Since FR-146 the camera opens from a press, and since 2026-09-14 the gate,
  like the till and the booth, arrives with it closed; the prompt IS the scan surface, not a landing
  page in front of one.)*

### The operator surfaces (clarified 2026-09-02)

- **FR-145**: The tenant and game-master ticket screens MUST be addressed by path parameter —
  `/tenant/{ticket_code}` and `/game-master/{ticket_code}` — carrying the ticket **code**, the
  same value the QR encodes. A database id in the URL would introduce a second identifier for
  one ticket and could not be produced by a scan alone.
- **FR-146** *(revised 2026-09-11)*: A scan surface MUST be a **view of the workspace home,
  not a route of its own**, and MUST request camera access **from the operator's press** on
  "SCAN TICKET NOW" rather than on a page's initial render.

  *Why this reversed.* The original text put the camera request on arrival, one link away
  from the press. Chrome persists a camera refusal **per origin, permanently** — Safari and
  Firefox forget when the tab closes — so a prompt raised by a page the operator had not yet
  looked at was dismissed by reflex once and scanning was dead on that handset for good, with
  no prompt ever offered again and `getUserMedia` rejecting instantly. Measured 2026-09-11:
  the same build prompted normally on iOS and was silently refused on Android Chrome. Chrome
  does not *require* a user gesture for the camera; the press matters because it is the
  prompt an operator grants, and because a browser that does gate on a gesture (iOS WebViews,
  in-app browsers) then keeps working.

  **A surface MAY reopen the camera without a press when, and only when, the permission is
  already `granted`** (`navigator.permissions`). No prompt can arise on that path, so it
  cannot train a dismissal. **No workspace reopens on ARRIVAL** *(revised 2026-09-14)*: the
  **till**, the **booth** and now the **gate keeper** all land on the "SCAN TICKET NOW" prompt
  with the camera closed, because each ends a successful action in a self-dismissing
  confirmation that would otherwise put the operator in a viewfinder they did not ask for — the
  decision of 2026-09-03 that sent the till and booth to the workspace home in the first place.
  *(The gate took the arrival resume until 2026-09-14, when its "SCAN THE NEXT TICKET" press was
  replaced by the same 3-second success dialog; see FR-151.)* A bounce-back — any refused scan
  returned to the workspace home — reopens on every workspace, because a scan was already under way —
  subject to FR-274. *(The address carrying it was `?invalid=` / `?notAdmitted=` and becomes one
  `?refused=<reason>&code=` set; plan research Decision 28.)*

  A surface MUST release the camera when the operator closes the viewfinder. Closing used to
  be a navigation, so the device was released by the screen unmounting; in place, nothing
  unmounts.
- **FR-147**: A scan surface MUST NOT offer manual code entry. *Accepted cost, stated rather
  than discovered later*: an operator whose camera is unavailable has **no way to record a
  sale or grant an award**, and the product offers them no path forward. Acceptance coverage
  therefore drives a decoded scan rather than typing a code.
- **FR-148**: The primary colour MUST resolve from `events.brand_primary_color` where a
  session names an event, and MUST fall back to the design's `#cb1c4f` otherwise — including
  on every sign-in screen, which has no session and therefore no event.

  **A SELECTED-state marker MUST wear that colour rather than a neutral** *(added
  2026-09-07)*: the active tab's LABEL is `text-primary`, as the sidebar's current row already
  is, which is what makes "brand by default, the event's brand when it has one" one class
  rather than two code paths. On the tab strip the underline was already `bg-primary` while its
  label stayed neutral, so the two halves of one marker disagreed.

  Overriding a vendored default means overriding EVERY variant chain it styles, `dark:`
  included — the staff theme is dark by DEFAULT, so a `dark:` rule left pointing at the
  neutral outranks an unprefixed brand one on every screen anyone actually looks at. This is
  the same failure as the two sidebar colour defects (FR-166).
- **FR-149**: Every **staff** workspace MUST adopt the dark treatment: Tenant, Game Master,
  Gate Keeper, Admin and the Super Admin console. The **guest journey MUST NOT change
  appearance** (FR-103, SC-017). Only the tenant and game-master surfaces have designs; the
  others adopt the same tokens.

- **FR-151**: The gate keeper workspace MUST follow the operator shape: a home naming the
  precondition, a camera-only scanner, and a `/gate-keeper/{ticket_code}` screen showing the
  ticket with a control that admits it. The status screen MUST NOT
  admit on render — the read and the write are separate, so a refresh, a prefetch or a
  restored tab cannot admit a holder nobody scanned (FR-141, FR-143).

  **The screen MUST render ONLY an admissible ticket** *(revised 2026-09-14)*. A scan that
  resolves to a ticket that cannot be admitted right now — outside its admission window (not yet
  valid or expired), already used, revoked, or not a ticket for this event — MUST return the gate
  keeper to the scanner with an error toast naming the reason (FR-152), and MUST NOT render the
  ticket screen. The already-used toast MUST state when the ticket was used (FR-143). The server's
  `admissible` answer decides; the screen does not re-derive the window.

  **A wrong-date toast MUST say which side of the window the ticket is on — "not valid yet" or
  "expired" — and MUST name the ticket's admission window** (start and end, in the operator device's
  local time: the product carries no per-event timezone, and a handset at the venue is in the venue's
  zone — plan research Decision 28). The gate read MUST therefore return the refusal reason and the window alongside
  `admissible`, so the toast states the server's answer rather than computing its own.

  **Admitting ends the way a sale and an award end** *(revised 2026-09-14)*. Pressing "ADMIT
  VISITOR" MUST raise a confirmation dialog in the till's shape (FR-083: a shield in a soft
  primary disc, a title, one sentence naming the visitor, two equal-width actions "Not anymore"
  and "Sure, let's go!"); "Not anymore" closes it and admits nobody. Confirming admits the
  ticket and MUST then show the shared operator success dialog — green border, tick, "Success!",
  no control — which dismisses itself after **3 seconds** and replaces the route with
  `/gate-keeper`, landing on the "SCAN TICKET NOW" prompt with the camera CLOSED (FR-146). The
  screen's "SCAN THE NEXT TICKET" button is removed. An admission the API refuses at the write
  (another gate admitted it first, or the window closed since the scan) MUST surface as a toast
  (FR-152) EXACTLY ONCE — on the workspace home when re-reading the ticket finds the refusal and
  returns there, or on the ticket screen itself when the re-read still finds the ticket admissible —
  and MUST show no success dialog. A refusal MUST NOT be silent in either case. *Copy provisional:* the gate has no design, so the dialog title
  ("Admit Visitor?"), its sentence ("Admit [visitor name] with [ticket type]? A ticket can only
  be admitted once.") and the success sentence ("The visitor has been admitted.") are this
  spec's wording until one exists.

- **FR-152**: An operator MUST be told when something fails. Whole-operation failures —
  a sale refused, an award not recorded, a ticket not admitted, a proof that did not
  upload, a scanned code that resolved to nothing — MUST surface as a message at the TOP
  of the page. Problems belonging to a single control MUST stay beside that control.
- **FR-274** *(added 2026-09-14)*: A scan surface MUST NOT re-read a code it has just refused. On
  the tenant, game-master and gate-keeper workspaces, a code whose scan was refused MUST be
  ignored by the scanner for **at least 3 seconds** after the refusal, **including across the return to
  the workspace home** that the refusal causes; the camera MUST stay open, and any other code
  MUST be read immediately. A refusal repeated after that interval MUST replace the toast already
  showing for the same code and reason rather than add a second one. The Super Admin validation
  console, whose camera closes after each read, is unchanged.
- **FR-170**: A ticket MUST have been ADMITTED at the gate before it can earn anything.
  A tenant sale and a booth award MUST both refuse a ticket in any other state, and MUST
  refuse it at the SCAN as well as at the write, so no operator is shown a form over a
  visitor who cannot be served. The refusal MUST be a conflict naming the entrance, never
  the "not recognised" answer an unknown code gets — the visitor is present and holding a
  valid ticket, and the operator's next action is to send them to check in. A refused
  award MUST NOT consume the visitor's allowance at that booth. Ticket state MUST be a
  seeded lookup (`master_ticket_status`), not a free string.
- **FR-275** *(added 2026-09-14)*: A tenant sale and a booth award MUST be refused **outside the
  event's leaderboard window** (FR-126) — before `leaderboard_from` and after `leaderboard_to` —
  and MUST be refused at the SCAN as well as at the write, exactly as FR-170 refuses an
  unadmitted ticket. The scan refusal MUST return the operator to the scanner with a toast
  stating whether the window has not opened or has closed and naming the window — **both bounds
  whenever both are set**, the one that is set otherwise. **Precedence at the scan** *(added
  2026-09-14)*: a code that is not a ticket for this event is refused as not recognised FIRST (FR-078,
  FR-142), whatever the window's state; the window is checked next; admission (FR-170) last. The write MUST
  re-check against the server's clock at the moment of confirmation (A-08), so a ticket scanned
  inside the window and submitted after it closes is refused, records nothing, credits nothing
  and consumes no booth allowance. **An unset bound is unlimited on that side**, as it is for the
  ranking, so an event with no window configured is never refused by this rule. Admin point
  adjustments are NOT subject to it (they stay permitted after the window closes). The ticket's
  own admission window remains irrelevant to the operator scan (A-07).

  *Terms.* "The leaderboard window" is FR-126's **leaderboard duration**, set from the admin's
  **"Set Event Time"** dialog, stored as `event_point_settings.leaderboard_from` / `leaderboard_to`. The
  API's refusal names its bounds `from` / `to`; the scanner's return address names the end `until`, the
  word it also uses for a ticket's admission window. Three names, one pair of instants.
- **FR-276** *(added 2026-09-15)*: The staff sign-in form (FR-016) — the one form every workspace's
  sign-in screen renders — MUST take its password through a reusable **password input component**
  that carries a **show/hide control**: a button inside the field that switches what was typed between
  masked and readable, starting masked. The component MUST be a standalone input a form can adopt,
  not a toggle written into the sign-in form. This requirement changes the sign-in screens only: the
  profile page's "Current password" field (FR-225) keeps its plain masked input.

  **Submitting the form MUST return the password to masked**, whatever the outcome — a refused sign-in
  leaves the form on screen, and must not leave the password readable on it. The control MUST NOT hide the
  password on a timer. The leaderboard MUST match its design. The podium MUST sit on its own
  background panel; second and third place MUST carry a shield badge positioned to
  overlap the avatar, first place keeping its crown; the ranking table MUST sit inside a
  card; and the pager MUST match the design, for which the shared
  `data-table-pagination` component MAY be changed.
- **FR-172**: The ranking table MUST begin at position 4 in every state, search included.
  A search matching only a top-three competitor MUST report no results, and the empty
  state MUST say that the top three are on the podium rather than that nobody was found.
  The podium MUST always show the true top three and MUST NOT respond to the search.
- **FR-181**: Staff accounts MUST carry an OPTIONAL phone number, shown on a tenant's Team
  & Access tab beside the display name and the contact email. It MUST be optional: every
  account predating it has none, so a required column could not be added without inventing
  a value for a real person. An unset phone MUST render as absent, not as an empty cell —
  "nobody recorded one" and "the system cannot hold one" are different facts. The username
  a staff member signs in with MUST NOT be labelled as an email.
- **FR-183**: Every admin and super-admin list **that is drawn as a TABLE** MUST render
  through `DataTable`, with `data-table-pagination` beneath it. That is the tenant list, the
  tenant Overview and Team tabs, the leaderboard, the attendee list, the order list and the
  fee list. `LeaderboardSearch` MUST be removed once nothing uses it.

  **What is shared is the TABLE and the PAGER, not the header.** `ServerDataTable` MUST take
  its header as a passed-in node and render it above the table unchanged; it MUST NOT own a
  title, a description, a search box or a toolbar, and it MUST NOT render the surrounding
  card. Three tenant screens draw three different headers — search alone, title with search,
  title without search — and a shared header could only serve them by growing an option per
  screen. Any search box a screen puts in its own header MUST be `SearchParamInput`, whose
  debounce, address write and page reset are not to be re-implemented per screen. The four
  headers this change ships are: tenant list and LEADERBOARD — search alone; tenant Overview —
  title, description and search; Team & Access — title and description, no search.

  **`bg-card` belongs to the table's HEADER ROW only; body rows are `bg-background`**, both
  inside one bordered, rounded container. This applies to every table.

  **`ListPagination` SURVIVES, and this is a decision rather than an omission.** Five lists
  are drawn as CARDS, not rows — booths, the ledger, both staff rosters and the super-admin
  event list are `<ul>` of `<Card>`, with no `<table>` between them. Converting those is a
  visual REDESIGN, not a consolidation: there is no design for them as tables, so the shape
  of the result would be invented here rather than followed. They keep `ListPagination`
  until a design says otherwise, and the two pagers therefore coexist on purpose. An earlier
  draft of this requirement promised `ListPagination` would be deleted; that promise was
  made before the card lists were counted, and it is withdrawn rather than met by redesigning
  five screens nobody asked to change.

  **A tenant's code is GENERATED, never typed** *(revised 2026-09-04)*: the name slugged plus a
  short random suffix, regenerated and retried on collision — `UNIQUE (event_id, code)` is what
  makes that safe. It is READ-ONLY once created, on the edit form as well. There is no
  sequential numbering: a per-event counter needs a backfill, a locked read so two admins
  cannot take the same number at once, and a rule for what a deleted tenant does to the
  sequence. Codes typed by hand before this change are NOT rewritten — a code identifies a
  merchant, and changing one under an organiser already using it is worse than a column that
  shows both forms for a while. The "Tenant number" column shows the code unchanged.

  **Creating a tenant is a MODAL asking only for the NAME** (node 1452-4432). No code field —
  it is generated. No status field — a new tenant is active, which the schema already
  defaults to. **Editing is the same modal** (node 1197-2897), also name-only, titled "Edit
  Tenant" with "Save Changes": no code, and no status toggle, because status is changed by the
  Deactivate control on the detail header and two ways to change one thing is how they end up
  disagreeing.

  **Deactivation is confirmed in a dialog (node 1197-3095), and its words say DEACTIVATE.**
  The layout, the round destructive icon and the two-button footer are as drawn; the design's
  "Delete Tenant?" / "Yes, Delete" are NOT, because `tenants` is `ON DELETE RESTRICT` and an
  organisation with history is deactivated rather than removed. The design's own body text
  already describes deactivation. Copy promising deletion would describe an outcome the system
  never produces, and the tenant would still be listed afterwards.

  **A tenant's status MUST render as a BADGE** in the list: the `success` variant when active,
  `destructive` when not, and the list MUST offer a STATUS FILTER beside its search box —
  `SearchParamSelect`, so the choice lives in the address and a filtered view is shareable
  (FR-174). It MUST default to ALL: filtering narrows from everything, because a default of
  "active only" makes a tenant disappear from the page an admin lands on the moment it is
  deactivated. It MUST draw NO visible label here — it sits beside an already-unlabelled search
  box — and MUST still carry one for assistive technology.

  **`label` is therefore OPTIONAL on BOTH filter controls, and `labelHidden` is removed.**
  One shape: pass a label and it is drawn, omit it and nothing is. Neither control may end up
  anonymous, so each derives a name when the prop is absent — `SearchParamSelect` from the
  search parameter it owns (`status` → "Status", `event_id` → "Event"), `SearchParamInput` from
  its PLACEHOLDER, falling back to the parameter only when there is no placeholder. The rules
  differ because the inputs do: every unlabelled search box owns `query`, so the select's rule
  would name three different boxes "Query". Omitting the label MUST NOT leave an empty `Field`
  in its place — a blank label row still takes its height and pushes the control out of line
  with the one beside it.

  **`SearchParamSelect` MUST render the selected item's LABEL on its trigger, not its value.**
  Base UI renders the raw value by default and needs a render function to do otherwise. This is
  a pre-existing defect rather than a new requirement: the super-admin orders and attendees
  filters have shown an event's UUID instead of its name since spec 021, visible only because
  their status filter's value and label happen to be identical. A value the control has NO
  option for — a stale link, a deleted event — MUST show as itself rather than as the all-label:
  something is filtering the rows, and calling it "All" would explain an empty table as an
  unfiltered one. The filter MUST be applied in SQL alongside the search, never by dropping rows
  from a page the server has already counted, which would leave the pager reporting a total it
  did not return. `success` does not exist on `Badge` today and is added from the
  `--success` token, which already exists for confirming a completed action.
- **FR-182** *(revised 2026-09-04)*: Every staff account MUST be created in ONE place,
  `/admin/user-management`. An organisation's roster MUST be view-only: no create, no password
  reset, no deactivation, and no link to a page offering them.

  **The tenant page `/admin/tenants/[id]/users` is DELETED, not retained.** An earlier draft of
  this requirement let it and `/admin/booths/[id]/users` survive as creation-only surfaces on
  the grounds that "a console that cannot create a cashier is broken". That interim was
  withdrawn for the tenant page. **Between 2026-09-04 and 2026-09-08 the console genuinely could
  not create a staff account**, and that gap was ACCEPTED and stated rather than bridged by a
  second screen; **FR-191 closed it** by shipping the one place accounts are made. The API
  endpoint `POST /admin/tenants/:id/users` was never removed — the capability stayed reachable
  and exercised by the acceptance suite throughout; only the screen was gone.

  **The booth page `/admin/booths/[id]/users` is DELETED too** *(2026-09-07; this sentence
  previously deferred it to "when user-management lands")*. Both organisations now behave
  identically: a roster is view-only, no ORGANISATION route creates a staff account — that is
  `/admin/user-management`'s job alone (FR-191) — and `POST /admin/booths/:id/users` remains as
  the API capability the acceptance suite arranges through. The deletion MUST also remove what the page was the last caller of —
  `components/admin/staff/booth-staff.tsx`, the already-orphaned
  `components/admin/staff/tenant-staff.tsx`, and `components/admin/staff/staff-manager.tsx`,
  which holds the create, reset-password and deactivate controls this requirement forbids on any
  roster — together with their tests, their route pin, and their client-component census entries.
  A component whose only purpose is the thing this requirement bans MUST NOT survive in the tree
  waiting to be re-wired.
- **FR-189** *(added 2026-09-08)*: An event Admin MUST NOT edit or deactivate ANY Admin
  account other than their own. The signed-in Admin's OWN row is the single exception, and it
  is a real one: without it an Admin could not correct their own display name or phone number,
  and FR-050's change-your-own-password would be the only self-service they hold. Other Admins'
  rows MUST still be LISTED — a roster that hides them cannot tell an Admin that a second Admin
  holds the event, nor let them ask a Super Admin to remove one — but those rows' edit and
  deactivate controls MUST render as UNAVAILABLE rather than failing on submit. The API MUST
  refuse the write regardless of what the screen drew (FR-044).

  **The self exception covers EDITING only, not removal** *(refined 2026-09-08 by symmetry with
  FR-197's self-delete bar; decided rather than asked)*. An Admin MAY edit their own account —
  username, phone, their own password. They MUST NOT delete or deactivate it. An Admin who is
  the only Admin on their event would otherwise be one click from locking the event's
  administration out of itself, recoverable only by a Super Admin, and the control that does it
  sits in the same row as the one they use to fix a typo.
- **FR-190** *(added 2026-09-08)*: The create-user role picker MUST offer exactly four roles —
  Tenant, Game Master, Gate Keeper and Admin — and MUST NOT offer Super Admin; no Super Admin
  account is creatable from any console surface. The Admin option MUST be offered only when a
  Super Admin is acting (FR-042), so an event Admin's picker carries three (FR-047). Choosing
  Tenant or Game Master MUST require naming a Tenant or a Booth of the acting event; choosing
  Gate Keeper or Admin binds the account to the EVENT (FR-005) and MUST NOT ask for a Tenant or
  Booth. Gate Keeper MUST be present: FR-182 makes this the only place an account is made, so
  omitting it here leaves FR-049's role with no creation route at all.
- **FR-191** *(added 2026-09-08)*: User management MUST exist in BOTH workspaces —
  `/admin/user-management` and `/super-admin/user-management` — as ONE shared surface rendered
  under two permission sets, never as two implementations. An Admin's list, search, and every
  create, edit and deactivate MUST be confined to their own event (FR-044). A Super Admin's MUST
  span every event (FR-043) and MUST therefore carry an EVENT column, filterable — a cross-event
  roster that cannot say which event a row belongs to cannot be acted on safely.

  **That column is the ONE difference between the two tables** *(clarified 2026-09-08)*. The
  Admin's list MUST NOT carry it, being single-event by definition. On the Super Admin's list an
  ADMIN row names the event its role is held on, and a SUPER ADMIN row shows none — the Admin
  role is bound to an event and the Super Admin role is bound to nothing (FR-005).

  Both MUST render through `DataTable` with server-side paging and search (FR-174, FR-183),
  carrying the columns the design draws: full name, username, role, assignment, email, phone
  number, last active, status. **ASSIGNMENT names the Tenant or the Booth only** and MUST render
  as absent for an Admin or a Super Admin, neither of which is bound to one.

  **Last active reads `users.last_login_at`, stamped on every successful sign-in — NOT the session
  record** *(corrected 2026-09-08)*. It MUST render as absent for an account that has never signed
  in, which is the state every freshly created account is in.

  *This said "reads from the session record (FR-028)", and that column could not have worked.*
  `sessions` rows are deleted past their expiry by the sweeper on a schedule
  (`backend/internal/auth/sweeper.go`), and deleted outright by a password reset (FR-051), a
  role-and-scope move (FR-193), a delete (FR-192) and a self-service password change (FR-050). A
  cashier who signed in yesterday would show blank today, and every account would go blank the
  moment an admin reset one password. The design draws a durable historical timestamp, which a
  table of live sessions structurally cannot supply.

  **Sign-in, not activity, and the difference is accepted.** A stamp written when the session is
  created answers what an organiser asks of a roster — is this account in use, and when was it last
  used — at one write on a path that already writes. Reading true last-activity would put a write
  on every authenticated request, the hottest read path in the system. The status tabs are All / Active / Inactive; a soft-deleted
  account (FR-192) appears under none of them.

  **The list searches the FULL NAME and the EMAIL, and nothing else** *(declared 2026-09-08;
  FR-174 requires every list to say which of its own columns it searches)*. Notably NOT the
  username, even though FR-194 makes it a typed, displayed column: the design's own placeholder
  reads "Search Users By Name Or Email", and the searched set is a product decision rather than a
  consequence of what happens to be on screen. The placeholder MUST keep saying so, because a box
  that silently declines to match what an admin typed is worse than one that never offered.

  **"Email" is now unambiguous, and was not on 2026-09-08 before FR-007 was rewritten.** `users`
  briefly carried TWO addresses — a sign-in `email` and a reachable-at `contact_email` — and this
  declaration originally said only "the EMAIL", which resolved to neither. With sign-in on
  usernames alone there is exactly ONE address column, `users.email`, optional and non-unique
  (A-19, FR-010), and it is what the column shows and the search matches.

  **This searched set belongs to the ENDPOINT, not to this screen.** One query backs three
  rosters — user management, a tenant's Team & Access (FR-180) and a booth's staff list (FR-188) —
  differing only by a `tenant_id` or `booth_id` filter. Declaring a search set here therefore
  declares it for all three, and they MUST NOT drift: a search box that behaves differently on two
  screens drawing the same rows is a defect, not a feature.

  **Per-role ACTIVE-ACCOUNT COUNT CARDS sit above the table** *(added 2026-09-08)*. Each card
  names a role and the number of ACTIVE accounts holding it — active as in FR-011, so a
  deactivated account is excluded and a soft-deleted one (FR-192) is not counted anywhere.

  - The **Admin** workspace shows THREE: Admin, Tenant, **Game Master**. Counted within that
    admin's own event (FR-044), like every other figure on their screen.
  - The **Super Admin** workspace shows those same three counted across EVERY event (FR-043),
    plus a fourth **Super Admin** card.

  **The Super Admin card is counted globally, and cannot be counted "across every event."** A
  Super Admin is bound to no event at all (FR-005) — the same fact that makes their row show no
  EVENT above. Their count is therefore a plain total of Super Admin accounts, and it is identical
  no matter which event filter is applied. An implementation that reaches this card through the
  same per-event grouping as the other three returns zero for it.

  These are counts of accounts, not of money or points, so FR-122's aggregate ban and FR-124's
  awarded-point ban do not reach them — those govern revenue and points, and this is a roster
  telling an organiser how many tills they have staffed.

  **The role labels rendered on this screen are the CANONICAL role names** *(settled 2026-09-08)*:
  Super Admin, Admin, Tenant, **Game Master**, Gate Keeper. The design's badge and card read
  "Booth Op."; that denotes the **Game Master** role and is not a fifth name for it. FR-039 already
  makes surface naming normative — one concept, one word, in badges, cards, the role picker, the
  edit dialog's role select and the acceptance assertions alike. A screen that says "Booth Op."
  where the spec, the API and the seeded `roles` row all say Game Master teaches an operator a name
  no other surface uses.

  **A Gate Keeper card is deliberately absent, and is flagged rather than settled.** FR-190 makes
  Gate Keeper creatable here, so a role that can be created but is never counted is an asymmetry.
  The direction of 2026-09-08 named three cards and a fourth for the Super Admin; it is recorded as
  given. Revisit when the gate-keeper surface is next touched.
- **FR-192** *(added 2026-09-08)*: Deleting a staff account MUST be a SOFT delete. `users`
  gains a `deleted_at` timestamp, NULL for a live account — a migration, with SCHEMA.md in the
  same commit. A deleted account MUST disappear from every roster (user management, a tenant's
  Team & Access, a booth's staff list), MUST be refused at sign-in, and MUST have every session
  it holds deleted at once (FR-031). The row itself MUST NOT be removed: every column naming a
  user as an author — `tenant_transactions.recorded_by`, `visitor_point_ledger.created_by`,
  `uploads.created_by`, `user_roles.user_id` — is `NOT NULL … ON DELETE RESTRICT`, so a hard
  delete of anyone who has recorded a sale is refused by the database, and the alternatives
  (nulling those columns, or snapshotting a name onto every row) contradict FR-113 and weaken
  Principle XI's append-only ledger. Every FK stays `RESTRICT`.

  **Delete and deactivate MUST remain DIFFERENT actions.** Deactivating (FR-011, FR-053) is
  reversible and keeps the account on the roster; deleting removes it from every roster
  permanently. Both MUST confirm through FR-185's ONE shared dialog, the delete wording naming
  deletion; a second dialog component for the same job MUST NOT be introduced.

  **The confirmation copy** *(design node 1610-5384, read 2026-09-08)*: the title asks "Delete
  User Account?", the body names the account by its USERNAME and states the consequence — it
  loses access to the dashboard and every permission — and the controls are Cancel and one
  destructive confirm. **That confirm MUST read "Delete". It MUST NOT read "Block".** The design
  draws a Block button under a title that says Delete, which is two names for one action inside a
  single dialog; FR-185's one-shared-dialog rule exists to stop exactly that, and the action
  settled here is deletion. Naming the row by username rather than display name is kept — the
  username is unique (FR-009) and the display name is not.

  **ASSUMED, not chosen — flag on review:** a deleted account's username stays RESERVED, because
  FR-009's uniqueness index is not made partial. Releasing it would let a new person inherit the
  sign-in identity of an account the ledger still points at. No surface restores a deleted
  account; the column makes it recoverable by hand, and that is deliberate rather than a feature.
- **FR-193** *(added 2026-09-08)*: The edit form MUST let an authorised admin change a user's
  role and the Tenant or Booth it is held on, moving the SAME account rather than creating a
  second one. Its username MUST NOT change with the move, and the history it authored MUST keep
  pointing at it. Every session that account holds MUST be deleted as the move commits — the
  credential names the old scope until it is replaced, and an open till that keeps working after
  its cashier has been moved off is the window FR-031 forbids. This does not breach FR-052: that
  requirement bars one account HOLDING a role in a second scope, and after a move the account
  still carries exactly one role in exactly one scope. An event Admin MUST NOT move any account
  outside their own event (FR-044), and MUST NOT move an account to or from the Admin role
  (FR-047, FR-189).
- **FR-194** *(added 2026-09-08)*: A staff username MUST be TYPED by the creating admin, not
  generated, and MUST be editable on the edit form. Both paths MUST enforce FR-009's system-wide
  uniqueness, and a collision MUST be reported plainly — it will ordinarily be with an account on
  another event, which the admin cannot see. This adds a username field to the create wizard's
  Basic Info step, which the design draws with full name, email and phone only. The initial
  PASSWORD is the opposite case and is unchanged: the system issues it and discloses it once
  (FR-036a, FR-045).
- **FR-195** *(added 2026-09-08)*: The edit dialog MUST carry exactly four controls — the
  username (FR-194), the phone number, the role, and the password-reset control (FR-196).
  Choosing Tenant or Game Master MUST reveal a SECOND select naming WHICH Tenant or WHICH Booth
  of the event the account moves to; choosing Gate Keeper or Admin MUST reveal none, those roles
  being held on the event itself (FR-005). The dialog MUST NOT be submittable with a
  tenant-or-booth role chosen and no assignment named — FR-193's move cannot be written without a
  destination, and the design's single "Role: Booth" select does not supply one.

  **Full name and email are NOT editable here**, per the design and the direction that fixed this
  form's fields. The ACCEPTED consequence is that a display name mistyped at creation can only be
  corrected by deleting the account (FR-192) and creating another; it is recorded rather than
  discovered later.
- **FR-196** *(added 2026-09-08)*: "Generate New Password" MUST only PROPOSE a password. The
  proposed value MUST be shown with a copy control and a regenerate control, and MUST NOT take
  effect until Save Changes commits the dialog. Cancel MUST leave the existing password working
  and MUST end no session. On commit, FR-051 applies in full: the new password replaces the old
  one, every session that user holds is deleted, and the value is never retrievable again — so
  the dialog's "it will not be shown again" warning is true only after the commit, and the copy
  control exists because of it.

  **The edit dialog MUST use the create wizard's generated-password control** *(added 2026-09-15)* —
  the one readonly value, regenerate control, copy control and warning shared with the wizard and the
  profile page (FR-225) — not a control of its own. The LABEL is the dialog's: "New auto-generated
  password", in the same field treatment as its Username and Phone number, not the wizard's uppercase
  one. Until "Generate new password" is pressed the
  dialog shows no password and a save leaves the existing one in place. **Once a password is
  proposed, Save Changes MUST stay disabled until that password has been taken** — copied, or a copy
  attempted and refused by the browser, since the value is still on screen to select by hand — and
  generating another MUST re-lock it. This is the create wizard's rule (FR-045 as revised 2026-09-08),
  applied because saving is equally the last moment the password can be seen. *(Which makes the
  roster's post-save banner repeating the password redundant; plan research Decision 36 retires it in
  favour of a toast that names the account and carries no password, as FR-210 did for create. Flagged
  for review: a consequence of this requirement, not part of the request.)*

  **The generated value MUST follow FR-036a — 12 characters from an alphanumeric alphabet.**
  *(Flagged, not silently adopted: the design mock draws a 20-character value containing `_`,
  `!`, `@` and `}`. FR-036a governs, because an operator reads this off a card and types it at a
  till, and the alphabet is what makes that possible. If the longer symbol form is wanted it is
  an amendment to FR-036a, which also governs the sign-in input.)*
- **FR-197** *(added 2026-09-08)*: A Super Admin MUST be able to edit and delete Admin accounts
  AND other Super Admin accounts. FR-189's Admin-on-Admin bar is an ADMIN's bar and MUST NOT be
  applied to a Super Admin: the dimmed Admin and Super Admin row controls in the design are the
  ADMIN's view of the shared surface (FR-191), not a rule about the screen. FR-043 already makes
  the Super Admin's authority a strict superset, and FR-042 has them creating Admins — an Admin
  they could create but never edit, reset or remove would be a dead end.

  **A Super Admin MUST NOT delete their OWN account.** No console surface creates a Super Admin
  (FR-190), so a Super Admin who deletes themselves cannot be replaced from within the product.
  They MAY edit it. **ASSUMED, not chosen — flag on review:** nothing yet stops the LAST Super
  Admin being deleted by another Super Admin, which reaches the same dead end by two steps
  instead of one.
- **FR-198** *(added 2026-09-08)*: The tenant and booth pickers in the create wizard and the
  edit dialog MUST load their options LAZILY and search them on the SERVER, taking a query
  parameter rather than a fixed page size. A picker that fetches a bounded slice up front
  stops offering the organisation being looked for once an event outgrows that bound, and
  says nothing about it.

  They MUST read through **TanStack Query** against a GET route handler under `app/api/`,
  never the ticketing API directly: a client component has no API address and cannot read
  the session cookie (Principle X). That is the caller the frontend already admits for reads
  the browser must repeat, and `useAdminEvents` is the shape to follow — keyed on the query
  STRING, so the key carries everything that changes the answer.

  The search control MUST be ONE reusable component. `components/ui/` has no searchable
  select today, the create wizard and the edit dialog are its first two callers, and a copy
  per caller is how their debounce, empty state and loading state drift apart.
- **FR-199** *(added 2026-09-08)*: On the SUPER ADMIN's surface, creating or moving an
  account MUST ask which EVENT it belongs to before asking which tenant or booth, and that
  choice MUST scope the organisation pickers. A Super Admin is bound to no event (FR-005), so
  there is nothing to infer and defaulting would place an account on a body nobody chose —
  the same reasoning FR-042 already applies to creating an Admin.

  This obliges `GET /api/v1/super-admin/tenants` and `GET /api/v1/super-admin/booths`, each
  taking an explicit `event_id`, which is the shape the contract has always described for
  this prefix and which these are the first two routes to actually implement. The event list
  itself needs nothing new — `GET /super-admin/events/options` already serves it.

  **The Admin's surface MUST NOT gain an event picker.** Their role names exactly one event
  (FR-044), so the question has a single possible answer, and asking it would be a control
  that can only be answered one way — which FR-022 rejects for the same reason at sign-in.
- **FR-200** *(added 2026-09-08)*: The create wizard MUST run **five** steps on the Super
  Admin's surface and **four** on the Admin's: enter information, *(Super Admin only)* choose
  event, choose role, password, confirmation.

  The event step sits SECOND, before the role, because the role step names the tenant or booth
  the account sits on and those lists belong to the chosen event (FR-199). A role chosen first
  would have to be offered every event's organisations at once — the cross-event confusion
  FR-030 forbids — or none at all.

  The step counter MUST reflect the surface it is on: "of 5" for a Super Admin, "of 4" for an
  Admin. *This supersedes the four-step flow the design draws (nodes 1432-8111 onward), which
  predates a Super Admin being able to place an account at all.*
- **FR-201** *(added 2026-09-08)*: A Super Admin MUST be able to move an existing account to a
  DIFFERENT event from the edit dialog, which therefore carries the same event picker the
  create wizard does (FR-199). An event Admin MUST NOT: every subject they can act on belongs
  to their own event (FR-044), so there is no other event for them to name.

  This does not breach FR-052 — that bars one account HOLDING a role in a second scope, and a
  move leaves the account carrying exactly one role in exactly one scope (FR-193). The history
  does not travel with it: `tenant_transactions` and `visitor_point_ledger` rows carry their
  own `event_id`, so what the account did stays attributed to the event it happened on.

  **Changing the event MUST clear any already-chosen tenant or booth**, in the wizard and the
  dialog alike. Those options belong to the previous event, and submitting one against the new
  event is refused by `user_roles_scope_columns_match_kind` at the database — after the admin
  has completed a form that looked finished.
- **FR-202** *(added 2026-09-08, from design node 2210-4079)*: The user-management roster MUST
  match the drawing on four points:

  - the per-role summary cards render on `bg-card`, as raised surfaces rather than on the page
    ground;
  - their order is **Super Admin, Admin, Tenant, Game Master, Gate Keeper** — role seniority, not
    table id order, and not the order a `GROUP BY` happened to return. An Admin's surface shows
    the last four (FR-191) in that same order. *Gate Keeper was added to the set on 2026-09-08:
    FR-182 makes this screen the only place an account is made and FR-049 makes the role
    creatable here, so its absence left the one role whose population the roster could not
    report.*
  - **the grid takes as many columns as the surface has cards** — five for a Super Admin, four
    for an Admin. Derived, never fixed: a hardcoded four stranded the fifth card on a row of its
    own, which reads as a fault in the data;
  - **every card in the set renders, ALWAYS — a role with no accounts reads 0.** The count query
    is a `GROUP BY` and returns no row for a role nobody holds, so the set is fixed by the screen
    and the counts are looked up into it. A card's NAME is therefore the canonical one (FR-039)
    rather than the response's: there may be no row to carry one;
  - each card carries the design's icon **in a rounded tile tinted with that role's own colour at
    10%** (node 2215-8224): a shield for Super Admin in `destructive`, a two-person glyph for
    Admin in `#10B981`, a storefront for Tenant in `#0EA5E9`, a game controller for Game Master
    in `#F59E0B`, and a `ShieldUser` guard for Gate Keeper in violet-500. The middle three are
    sampled from the render; Super Admin's and Gate Keeper's are chosen, the drawing showing
    neither. Colours MUST be written as whole class strings — an interpolated one compiles to no
    style at all, and only in a production build;
  - the STATUS control is a **select** reading All users / Active / Inactive.

    *Revised 2026-09-08, superseding this requirement's own first reading, which specified tabs
    on the strength of the drawing. The drawing shows tabs and is NOT authoritative for this
    control — a later pass reconciling the roster against node 2210-4079 MUST NOT reinstate
    them. The three points above still come from that node and still bind.*

    **What the reversal gives up, stated rather than left to be noticed:** tabs showed all three
    states at once, so FR-192's "a deleted account appears under NONE of them" was legible from
    the control itself — there was no fourth tab. A select shows one state and hides the rest.
    FR-192 is unchanged and is still enforced where it always was, by the server excluding
    deleted rows from every filter; what is lost is only that the screen no longer says so.

  **The filter set is wider than the drawing.** An Admin's roster carries THREE filters —
  **tenant**, **booth** and **status** — and a Super Admin's carries those plus **event**,
  which FR-191 already required of a cross-event list. The search box is alongside them and is
  not one of them.

  **The row order differs by surface**, left to right: an Admin's is
  `search | booth | tenant | status`; a Super Admin's is
  `search | event | booth | tenant | status`.

  `event` leads on the Super Admin's surface because the row then reads narrow-then-refine. It
  is a PRESENTATION choice, not a constraint: FR-203 makes booth and tenant searchable across
  every event, so none of the three is ever disabled and any order would function. The two
  surfaces therefore do not share a row order, which is accepted rather than forced.

  The tenant and booth filters MUST load lazily and search on the server, through the same
  component and hook the assignment pickers use (FR-198). A filter that prefetched a bounded
  slice would stop offering the organisation being filtered for, on exactly the events large
  enough to need filtering.

  **The page MUST NOT scroll horizontally at any viewport.** The TABLE may and does — it has more
  columns than a laptop has pixels, and its own `overflow-x-auto` is how it copes — but the page
  around it must not. The filter row WRAPS rather than compressing the search box to keep every
  control on one line.

  *This is stated as a requirement because it was a defect, and one whose cause was not in this
  roster: the workspace shell's content column is a flex item carrying the flex default
  `min-width: auto`, so it could not shrink below its content and pushed the document sideways by
  exactly the sidebar's width. It affected every staff page. See the clarification of 2026-09-08
  for the measurements, including the variant that made it worse.*

  **The ROLE filter is withdrawn from the screen.** The design draws none and a roster showing
  the role on every row does not also need narrowing by it. `role_id` stays on the API, where it
  costs nothing and already tolerates an unrecognised value, but no surface sends it.
- **FR-210** *(added 2026-09-09)*: The create wizard MUST END at Confirm. A successful **Create
  User** MUST close the dialog and announce the new account in a TOAST reading "User created" over
  "`<username>` can sign in now." There MUST NOT be a post-creation screen; the one that repeated
  the username and warned the password was unrecoverable is RETIRED.

  The toast MUST NAME the account. The username is what the retired screen still contributed, and
  it is not a secret — FR-194 has the creating admin type it. The toast MUST NOT carry the
  password, nor repeat the warning about it: that warning belongs to the step where it can still
  be followed.

  The warning MOVES rather than disappears. The **Account Settings** step MUST carry it beneath the
  generated password field, in the destructive colour, reading "Warning: Ensure you copy this
  password. It will not be shown again." (design node 1439-3886). It REPLACES the neutral caption
  in that position. Beside the value it describes, with reroll and copy still on screen, it can
  still be acted on.

  FR-045 is unaffected in substance: the initial password is disclosed exactly once and that
  disclosure was already this step. The COPY-GATE stands unchanged — refusing to advance until the
  password is taken, re-locking on reroll — and it, not the retired screen, is what makes the
  credential provably in hand.

  A FAILED create MUST NOT close the dialog: the reader stays on Confirm with the reason, so the
  answers they would have to retype are still on screen.

  This flow arrives with ACCEPTANCE COVERAGE (Principle VIII). A browser scenario MUST walk the
  four steps, copy the password, submit, and assert the dialog closed, the toast named the account
  and the roster gained the row — none of which a component test can see, since it mocks both the
  toast and the create call. It is new coverage rather than an update: the suite opens this wizard
  today only to measure its layout.
- **FR-209** *(added 2026-09-08)*: A searchable combobox's popup MUST be as wide as the control
  that opened it, with a minimum width that keeps its rows readable. A constant width left a
  full-width field opening a visibly narrower list.

  The width comes from the positioner's published anchor measurement, never from a number. The
  minimum exists because the roster's organisation filters are around 115px wide and a list that
  narrow could not show a name over its code.

  This applies to the combobox alone. The shared popover primitive keeps its own width: its other
  callers — a calendar and an icon grid — have natural widths that a narrow trigger would squash.
- **FR-208** *(added 2026-09-08)*: The EVENT, TENANT and BOOTH pickers MUST load lazily and MUST
  page. Nothing is fetched until the control is opened; it then fetches one page of ten and
  fetches the next when the reader scrolls to the bottom of the list.

  `GET /api/v1/super-admin/events/options` (and its `/admin` twin) MUST accept `query`, `page` and
  `limit`, all OPTIONAL. **With no `limit` it MUST return every event** — the admin order and
  attendee filters send none and render the result into a plain select, where truncation would be
  a filter that quietly lies. `GET .../tenants` and `.../booths` gain `page` alongside the `query`
  and `limit` they already had.

  Both organisation queries MUST order totally (event name, then organisation name) so a row
  cannot appear on two pages or on neither.

  The event picker MUST be ONE component shared by the roster's filter and the create wizard's
  placement picker. Two implementations of one question drift on when they fetch and on what they
  show for a value they have not loaded.
- **FR-207** *(added 2026-09-08)*: The create wizard MUST ask a Super Admin for the EVENT inside
  the **Role & Access** step, as a dropdown above the role chips, and the role chips MUST be
  DISABLED until it is answered. Both surfaces are FOUR steps. This SUPERSEDES FR-200's five-step
  flow; the ordering it required survives inside the step, the event sitting above the roles for
  the same reason it used to sit before them.

  Disabled rather than hidden: a reader must see what they will be choosing from.

  The EDIT dialog MUST use the same control rather than drawing its own — one question, one
  picker. An existing account already names an event, so nothing is disabled there.

  Changing the event MUST clear an already-chosen tenant or booth, on both surfaces: those belong
  to the old event and submitting one is the cross-event pairing the database refuses (FR-201).
- **FR-206** *(added 2026-09-08)*: The create wizard MUST fit a phone. No part of it may extend
  past the SCREEN at 320px or wider.

  Below `sm` the step bar renders its progress rules WITHOUT labels — four labels do not fit, and
  truncating them produces text that names nothing while still looking like information. The
  step's name is carried by the header line on every viewport, so nothing is lost. Labels return
  at `sm` and above.

  Asserted against the viewport rather than the dialog's own `scrollWidth`, because the dialog
  footer bleeds 1rem past the content box by design so its background reaches the rounded
  corners.
- **FR-205** *(added 2026-09-08, from design node 2210-4643)*: The roster's ROLE cell MUST render
  as a pill carrying that role's glyph and colour, and its ASSIGNMENT cell MUST carry the same
  role's glyph beside the organisation name. Both MUST take the glyph and colour from the ONE
  definition the summary cards use (FR-202) — the identity is the requirement, not the styling.

  Only the assignment's ICON is tinted; the name keeps the row's own colour. The tint MUST be
  applied at that call site: the shared glyph deliberately carries no colour so it can inherit the
  role pill's, so in a table cell it renders grey unless the caller says otherwise — which the
  first implementation did not, and which no "is there an icon" assertion would catch.

  The row MUST be keyed on the seeded `role_id`, never on `role_name`: renaming a role is a
  display change and must not alter behaviour (migration 000019). `GET /admin/users` and
  `GET /super-admin/users` therefore return `role_id` on every row.

  A value nobody recorded MUST render as a plain hyphen `-`, not an em dash, with an accessible
  label carrying the meaning — on the roster and in the create wizard's summary alike. One
  placeholder glyph across the feature: two read as two different kinds of nothing. (FR-039,
  FR-181, FR-191, FR-202)
- **FR-204** *(added 2026-09-08)*: The username field MUST reject WHITESPACE as it is typed —
  every kind, not only the space bar — and MUST check availability when it loses focus.

  The check is **advisory and gates nothing**. Uniqueness is enforced where it always was: a 409
  from the create endpoint and a full UNIQUE index behind it. A console check one round trip old
  can be wrong by the time the account is written, so blocking on it would be theatre that also
  breaks the screen whenever the check cannot answer.

  A check that **could not answer MUST say so** rather than reporting the name as free.

  It reports **RESERVED** names rather than live rows: a soft-deleted account keeps its username
  (FR-192), so a name freed by deletion is not free.

  `GET /api/v1/admin/users/username-available` and `GET /api/v1/super-admin/users/username-available`
  serve it, permissioned by migration 000036 to roles 3 and 5, and to role 5, respectively. ONE
  handler answers both: uniqueness is global (FR-009), so there is nothing for the wider surface
  to do differently. (FR-009, FR-192, FR-194)
- **FR-203** *(added 2026-09-08)*: The Super Admin's roster FILTERS for tenant and booth MUST
  search across every event, and the event filter MUST narrow them rather than gate them. It is
  a narrowing, not a precondition.

  `GET /api/v1/super-admin/tenants` and `GET /api/v1/super-admin/booths` therefore take
  `event_id` as OPTIONAL. *This reverses FR-199's "required" for these two routes, and the
  reversal is scoped: the requirement belongs to PLACEMENT, not to listing, and placement
  already enforces it — `POST /super-admin/users` refuses without an event, and the create
  wizard asks for one before it offers an organisation (FR-200).* A filter writes nothing, so
  the guard that protects a write buys nothing here.

  **An option in an UNSCOPED list MUST name its event** beside the organisation. Two events may
  each have a booth called "Ring Toss", and a picker showing that name twice cannot be used to
  choose between them. Once an event is chosen the qualifier is redundant and MUST NOT be shown.
- **FR-180** *(revised 2026-09-04)*: Tenant management MUST live at `/admin/tenants`, with a
  detail page at `/admin/tenants/[id]` carrying two tabs.

  **Overview** MUST list that tenant's `tenant_transactions`, ONE ROW PER SALE — not one row
  per visitor — showing the visitor's username and email, the sale's AMOUNT (FR-090's single
  reader, permitted by Principle XI v8.0.0), the points it awarded, its receipt, and a void
  action. The receipt MUST be resolved
  on demand as a short-lived presigned credential for the row an admin asks about, never as a
  URL in the list response for every row.

  **The receipt MUST open in a DIALOG on the same screen, never a new tab**, and MUST show
  EVERY proof the sale carries — a carousel when there is more than one, stating which of how
  many is on screen. A receipt is checked against the row beside it, and a sale may own
  several proofs; showing only the first hides evidence with nothing on screen to say it
  exists. Uploads are `image/jpeg` or `image/png` only, so each proof renders as an image and
  no document-viewer fallback is required.

  **The dialog's shell follows node 2149-2459, and the HEADER and FOOTER are the parts that
  were asked for by name.**

  - A header BAR: a raised tone with a bottom border, carrying the title and, at its far right,
    the close control. Not floating text over the dialog body.
  - A footer BAR: the same raised tone with a top border, and a right-aligned **Close** button.
    The dialog has no explicit dismiss today beyond the header control.
  - No description line. The title carries it, and with several proofs the "Proof 1 of N"
    indicator occupies that place, so the count is not lost.

  Also in that node and adopted with it: the dialog is at most `md` wide, because a receipt
  photo is portrait and a wider box strands it in empty space; and the image sits in its OWN
  bordered, rounded frame on a ground darker than the dialog, since a photographed receipt is
  usually pale and otherwise bleeds into the surface.

  The drawing shows no arrows and no counter because it is the SINGLE-PROOF state — what this
  dialog already renders when there is nothing to page. It is not a removal of the carousel.

  **Team & Access** MUST list the tenant's staff READ-ONLY (FR-182), in three columns: staff
  member, email, phone number. It MUST carry NO creation, password-reset or deactivation
  control, and NO link to one. The standalone `/admin/tenants/[id]/users` PAGE is DELETED
  *(2026-09-04)*. Staff accounts are created at `/admin/user-management` and nowhere else
  (FR-182, FR-191); this tab lists them and never administers them. *(Between 2026-09-04 and
  2026-09-08 no console route created one at all — a gap accepted and recorded rather than
  hidden, and closed by FR-191.)*

  Neither surface MUST show any SUMMARY figure — no revenue, no points total, no scanned
  count. Both MUST page and search on the server (FR-174).
- **FR-185**: Every action that DELETES or DEACTIVATES MUST confirm first, through ONE shared
  dialog naming the thing being acted on and what follows. That is: voiding a tenant sale,
  deactivating a tenant, deleting a fee, an event, a ticket type or a package, and *(added
  2026-09-08)* deactivating or deleting a staff account (FR-192).

  **REACTIVATING a tenant MUST confirm too** *(added 2026-09-07, reversing an earlier
  decision)*, through the same dialog with no change of tone. It is the one constructive action
  that asks, because it grants till access to every cashier at that tenant mid-event rather
  than undoing itself by doing nothing. The Deactivate control drops its `destructive` variant
  in the same change: the warning belongs in the dialog, next to the name of the tenant.
  `window.confirm` MUST NOT be used for any of them — it is unstyled, it blocks, and Playwright
  dismisses it by default, so a native confirm cannot be exercised by the acceptance suite and
  the guard it appears to provide is untested.

  The dialog MUST live in `components/shared/`, the placement rule's case for a component two
  workspaces need. It MUST NOT be added to `components/ui/`, which holds generated primitives.

  That is ten call sites in total: the six above plus the four content-block deletes — an
  activity, a guideline, a guest star and a social link — each of which calls a `"use server"`
  action that persists and revalidates, and none of which asked anything before this change.

  Only a LOCAL form edit is out of scope: clearing the icon field calls `onChange("")` and is
  undone by not saving. A confirmation there is friction on a safe action, which is what trains
  people to click through an unsafe one.
- **FR-184**: An Admin MUST be able to VOID a tenant sale from the Overview list. Voiding MUST
  append a compensating ledger entry with source ADMIN_ADJUSTMENT, a delta of minus the points
  that sale awarded, and the acting admin as its author; MUST stamp the transaction with who
  voided it and when; and MUST remove the row from the Overview list. It MUST NOT delete or
  edit the original sale, its ledger entry, or any history — Principle XI forbids it, and an
  admin adjustment is already one of the four permitted sources, so no new source is created.
  Voiding a sale that is already voided MUST be refused rather than applied twice. The
  visitor's balance and their leaderboard position MUST both reflect the reversal, by the same
  path any other ledger write uses (FR-104, FR-176).
- **FR-186**: An Admin MUST be able to REMOVE a booth award from the booth's Activity list.
  Removing one MUST append a compensating ledger entry with source `ADMIN_ADJUSTMENT`, a delta
  of minus the points that award granted, and the acting admin as its author; the entry MUST
  name the award it cancels through `visitor_point_ledger.reverses_ledger_entry_id`, a nullable
  UNIQUE column added for this purpose. The Activity list MUST exclude any award that a
  reversal names. Removing an award twice MUST be refused, and the refusal MUST come from the
  UNIQUE index rather than from a count read into application code.

  Nothing MUST be updated or deleted: the original `BOOTH_AWARD` entry stays exactly as
  written, and the append-only trigger on `visitor_point_ledger` remains the enforcement. The
  visitor's balance and their leaderboard position MUST both reflect the reversal, by the same
  path any other ledger write uses (FR-104, FR-176).

  This deliberately does NOT follow FR-184's shape. A tenant sale owns a row that can be
  stamped; a booth award owns none, and inventing one would put a second record of an award
  beside the ledger entry that already is one.

  **A reversal MUST NOT touch `booth_ticket_awards`.** The award's claim on the booth's
  per-ticket limit stands, the derived games-played total is unchanged, and the ticket MUST NOT
  become awardable again at that booth for that period by having its award reversed. The
  reversal moves points and nothing else.
- **FR-187**: The booth Create and Edit dialogs MUST enter the three overrides through ONE
  switch and two controls:

  - **Point** — the award value, `booths.award_override`.
  - **Limit** — a NUMBER input and a PERIOD dropdown, side by side and read as one phrase
    ("5 / Daily"). An EMPTY number means UNLIMITED (`award_limit_mode = 'UNLIMITED'`,
    `award_limit` NULL); a number means FIXED. `0` MUST be refused.

  The switch OFF MUST return the booth to inheriting ALL THREE event values. The switch ON MUST
  require a Point value.

  ***Revised 2026-09-10 on two points, both against the design (nodes `2350-2629`, `2350-2656`,
  `2350-2693`), which draws all three states:***

  - **Controls are HIDDEN while their switch is off, not visibly inert.** This requirement said the
    opposite — "an admin has to be able to see what they would be setting". The design collapses the
    dialog instead, and the argument that wins is that a greyed number reads as *in force but
    locked*, which is a worse misreading than not seeing it at all. What an inheriting booth is
    getting is the EVENT's value, and this dialog never showed that anyway.
  - **UNLIMITED comes from a SECOND SWITCH, never from an empty number box.** "An EMPTY number means
    UNLIMITED" is withdrawn: blank shares its encoding with *"I have not typed anything yet"*, so an
    admin clearing the box to retype was momentarily looking at a form that said unlimited. Two
    switches now express FR-071's three states — `INHERIT` / `UNLIMITED` / `FIXED` — and the limit
    switch reads ON = a limit APPLIES, the same direction as the event card's.

  The period dropdown MUST offer ALL FOUR stored periods — `LIFETIME`, `DAY`, `WEEK`, `MONTH` —
  and MUST NOT introduce a fifth. `LIFETIME` is the event-level default every booth inherits and
  MUST be selectable, or a booth cannot be returned to the setting it started with.

  This SUPERSEDES FR-123's "returning any of the three to inheriting the event's value"
  *(revised 2026-09-07)*: inheritance is now all-or-nothing at the switch. The three columns
  remain independently nullable in `booths`, so the stored model is unchanged and a later editor
  may re-expose per-field inheritance without a migration.
- **FR-188**: Booth management MUST live at `/admin/booths`, with a detail page at
  `/admin/booths/[id]` carrying two tabs.

  **The LIST is the tenant list, with booth words.** Booth (icon and name), booth NUMBER (the
  `code`, shown as stored), a STATUS badge — `success` active, `destructive` not — and a View
  link to the detail page. Beside the search box sits a STATUS FILTER: `SearchParamSelect`,
  defaulting to ALL, drawing no visible label but carrying one for assistive technology,
  applied in SQL alongside the search and never by dropping rows from a counted page (FR-174,
  FR-183). Creating a booth MUST NOT ask for a code — the design's dialog has no such field and
  a tenant's code is already generated; inventing a second convention for the same idea is how
  they end up disagreeing.

  **The HEADER** carries the booth's icon, name and number, an Edit control, a
  Deactivate/Reactivate control, and the override flag (FR-124). It MUST NOT carry a status
  badge: the tenant header's decision of 2026-09-04 applies unchanged — a detail page is read
  with the control right there, and a button reading "Reactivate" already says the booth is off.

  **Activity** MUST list this booth's awards, ONE ROW PER AWARD, showing the visitor's username,
  their email and the points granted, newest first, with the remove action of FR-186. The rows
  are `visitor_point_ledger` entries with `source = 'BOOTH_AWARD'` and this `booth_id`; there is
  no other record of an award to read. It MUST page and search on the server, matching username
  or email (FR-174), and MUST render an explicit empty state.

  **Team & Access** MUST list the booth's staff READ-ONLY in three columns — staff member,
  email, phone number (FR-181) — with NO creation, password-reset or deactivation control and NO
  link to one (FR-182). The standalone `/admin/booths/[id]/users` page is DELETED by this change,
  along with the three staff components it was the last caller of; the API endpoint behind it
  stays (FR-182).

  **Three pieces of copy in the design name the wrong organisation and MUST NOT be built.** The
  detail page's title bar reads "Tenant Management", the Activity card's description reads
  "...team currently interacting with this tenant", and the name field in both dialogs is
  labelled "Tenant Booth". All three are tenant-screen text left in a booth screen; each MUST say
  booth. The "Super Admin view..." framing goes with them — this is the event Admin's workspace.
- **FR-178**: The rank-transition hook and the podium/row components MUST be
  transport-agnostic, taking a ranking and animating the difference between two of them, so
  the visitor leaderboard can reuse them unchanged. The STREAM MUST NOT be shared: this
  feature ships a staff-authenticated admin stream only, because what a PUBLIC board may
  expose is the visitor feature's decision.
- **FR-177**: The podium MUST stream live in every view. The table MUST stream only when it
  is unfiltered and on page 1; a searched or deep page MUST show an update cue instead of
  re-sorting under the reader. A row promoted into the podium MUST leave the table one row
  short until its next fetch rather than being replaced from a page the client does not
  hold.
- **FR-176**: The leaderboard MUST update live over SSE, fed by an IN-PROCESS hub that a
  sale, award or adjustment notifies AFTER its transaction commits. Redis pub/sub MUST NOT
  be used — Principle VI excludes it. The single-process limit this accepts MUST be recorded
  where the hub is defined.
- **FR-175**: A cached list MUST include `query` and every filter in its cache key, and
  MUST read cache-first with the database as the fallback. This is permitted because
  invalidation bumps a scope GENERATION rather than enumerating keys, so any variety of
  search terms is orphaned by one write. The leaderboard's sorted-set accelerator is
  exempt and MUST NOT be consulted for a search — it holds no text to match.
- **FR-174**: Every admin and super-admin list MUST page, search and filter on the SERVER,
  through `page`, `limit` and `query`. `query` MUST be a case-insensitive substring match,
  and each list MUST declare which of its own columns it searches. Guest-facing lists are
  out of scope. `limit` supersedes the `page_size` key across the shared paging contract.
- **FR-171**: The leaderboard MUST be searched and paged BY THE API, through `query` and
  `page` on `GET /admin/leaderboard`. `query` MUST match the username or the email,
  case-insensitively, on a substring. Ranks MUST stay global — a row found by a search
  MUST report its position in the whole ranking. An unfiltered first page MUST still be
  served from the materialised ranking when one exists; a request carrying `query` MUST
  fall back to aggregating the ledger, because a sorted set holds no text to match. The
  search input MUST be debounced.
- **FR-169**: Every attendee MUST carry a handle of the form `{prefix}_{8 digits}`,
  stamped when their slot is created, so the column is never NULL. ONE ADDRESS AT ONE
  EVENT MUST RESOLVE TO EXACTLY ONE HANDLE: when checkout fills an identity, the row MUST
  adopt the handle already in use for that address at that event, or keep its own if it is
  the first. Attendees with NO address MUST keep their own handles and MUST NOT be merged.
  The prefix MUST be settable per event by its Admin and MUST default to `user`. Changing
  it MUST NOT rename handles already stamped.

  **SUPERSEDED IN PART by spec 029 FR-037** *(2026-09-16)*: that last sentence no longer holds. A
  prefix change now RE-ISSUES every **default** handle at the event — same eight digits, new prefix
  — and leaves every **chosen** name alone. The reason is the visitor surface: the public board puts
  these handles on a screen the venue watches, and a prefix the organiser corrects mid-event that
  reaches nothing already issued leaves two shapes on one board with no way to reconcile them. The
  test pinning the old behaviour changes with it; see spec 029 D-02.
- **FR-168**: The staff sidebar MUST collapse to a rail of centred icons, hiding its
  header and reducing its identity card to an avatar whose name is recoverable on hover.
- **FR-167**: Staff surfaces MUST default to the dark theme and MUST NOT follow the
  operating system. A switch MUST offer light on every staff surface.
- **FR-166**: The Super Admin console and the event Admin workspace MUST share one
  layout, wearing the staff palette, differing only in their destinations.

  **A sidebar link MUST have three distinguishable states, all keyed on the event's colour**
  *(added 2026-09-04)*: idle is muted; HOVER is a faint brand wash with a brighter label and no
  border; ACTIVE is the full wash with a brand border, brand text and a glow. Hover MUST be
  weaker than active, or the "you are here" marker appears to follow the cursor.

  This means overriding EVERY state the vendored sidebar styles, not only the designed one.
  `sidebarMenuButtonVariants` sets a neutral grey for both hover and active; a caller that
  styles one and stays silent on the other gets the grey for the other, which is how both
  sidebar colour defects arose. The design draws only the active state, so hover is chosen
  rather than read off it.
- **FR-165**: Every staff workspace MUST answer a wrong address with its own 404, inside
  its own layout. This requires both a `not-found.tsx` and a catch-all route in the
  workspace; neither alone is sufficient. The ROOT 404 MUST carry no area's chrome, and
  MUST still offer a way out.
- **FR-164**: The Super Admin console MUST use the same layout as the event Admin
  workspace, differing only in its destinations. Its sign-in screen MUST sit outside the
  route group that layout wraps, and its not-found page MUST sit inside it.
- **FR-163**: A date-and-time setting MUST be entered through `DateTimePicker`. Choosing
  a date MUST NOT change the time already set.
- **FR-162**: The leaderboard's ranking store MUST NOT share a Redis database with the
  read cache. The API MUST refuse to start when `REDIS_RANKING_URL` equals `REDIS_URL`.
- **FR-161**: A granted booth award MUST be confirmed by the same dialog the till uses,
  dismissing itself within 3 seconds to the workspace home and offering no control. A
  refused award MUST NOT use it.
- **FR-160**: Signing out MUST return the operator to the sign-in screen of the
  workspace they signed out of, and MUST end that session on the API so the credential
  stops working immediately. It MUST NOT end the account's other sessions.
- **FR-159**: The sale confirmation MUST dismiss itself within 3 seconds and return the
  operator to the workspace home. It MUST offer no control of its own, and MUST state no
  figure.
- **FR-158**: The operator MUST see a preview of the image they attached, before
  submitting. It MUST be rendered from the local file, not fetched back from the store.
- **FR-157**: An object landing in the store MUST enqueue a verification job durably, in
  the database. A lost or failed notification MUST NOT leave an object silently
  unverified.
- **FR-156**: Every uploaded object MUST have its real type verified from its leading
  bytes after it lands. An object whose bytes are not a JPEG or PNG MUST be rejected and
  removed, regardless of the content type its uploader declared.
- **FR-155**: The payment proof MUST NOT be uploaded before the operator confirms the
  sale. Choosing a file MUST validate it locally and do nothing else — no credential
  minted, no bytes sent. On confirmation the upload MUST complete before the sale is
  recorded, and a failed upload MUST NOT result in a recorded sale.
- **FR-154**: Colour that is part of the theme MUST be referenced through its
  token, including in shadows and gradients. A literal colour value in markup is
  permitted only where no token can reach — the sign-in screens, which render
  before any event is known and therefore have no brand to read.
- **FR-153**: The amount field MUST format as the operator types, cents-first, in
  Indonesian notation (`10.000,00`). It MUST NOT offer a decimal key, and it MUST be
  clearable back to empty.

---

## Key Entities

- **User** *(revised 2026-09-08)*: An account that can sign in. Carries a **username** — the only
  sign-in identifier in the system, held by all five roles (FR-007) and typed by its creator rather
  than generated (FR-194) — plus a display name, a password verifier, an optional non-unique email
  and phone for contact only (A-19, FR-181), an active/inactive state (FR-011), a `deleted_at`
  that is a THIRD, distinct state (FR-192), and the time its password was last written
  (`password_changed_at`, FR-226 — NULL meaning never changed since issue, not unknown). Bound to exactly one scope, so one person holding roles
  in two scopes has two accounts (FR-052). Replaces the current administrator record.
- **Session**: The authority for a signed-in staff user. Carries the user, expiry, creation and
  last-use times, client address and user agent. Lives in PostgreSQL; may be cached, never only
  cached. Deleting it ends access on the next request, whichever carrier presented it.
- **Event Brand Assets**: A banner and a logo per event, held in object storage on a public-read,
  non-listable prefix and recorded as ordinary **Upload** rows keyed `(EVENT_BANNER | EVENT_LOGO,
  event_id)`. At most one live row per pair, so replacing one leaves nothing behind (FR-064).
  `banner_url` remains as a fallback for events not yet migrated.
- **Role**: One of the five named roles. Carries a human-readable name that is also its label —
  nothing branches on it, since authorization matches routes (FR-013, FR-014).
- **Permission**: **A route** — an HTTP method and a route pattern — with a human-readable name
  and an optional parent for grouping. Folders group; only leaves are grantable. Every registered
  route has one, enforced by a test (FR-015).
- **Role Permission**: The grant of a **leaf** permission to a role. The set a role holds is the
  only thing an access check consults, and it is matched against the request's own route.
- **Tenant**: A merchant organisation operating at one event. Carries the event, a name, a
  code, and an active/inactive state. Owns its users and its transactions.
- **Booth**: A game-master station operating at one event. Carries the event, a name, a code,
  an active/inactive state, its award limit (unlimited or a per-ticket maximum), and optionally
  its own award value overriding the event default.
- **User Role Assignment**: The grant of one role to one user, scoped to a Tenant, a Booth, an
  Event, or nothing, according to FR-005. Carries who granted it and when, and can be revoked.
- **Event** *(extended)*: Gains an optional brand primary colour used by the operator
  workspaces.
- **Event Point Settings** *(revised 2026-09-09)*: Per event, one record. Carries the **Tenant
  Rule** below, the default booth award, the booth award limit and its reset period, and the
  social-media points-per-submission and submission limit (FR-216). It no longer carries a minimum
  transaction amount (FR-068, withdrawn) nor the visitor handle prefix (moved to **Event**), and it
  carries no per-tenant value of any kind — the rule is event-wide (FR-215).

  **Every remaining attribute is points**, which is what keeps the name honest and keeps Principle
  XI's severability legible: this record goes when the subsystem goes.
- **Event** *(extended again, 2026-09-09)*: Gains the **visitor handle prefix** — the string every
  visitor display name at this event begins with (spec 028 FR-037). It sits here rather than with
  the point settings because it is an event's own setting, and because the domain that consumes it
  generates handles at ticket issue.
- **Tenant Rule** *(new)*: One document, held on the Event Point Settings record, carrying **both**
  pricing modes and a selector naming which is in force:
  - `mode` — `MULTIPLY` or `CONDITIONS` (FR-211).
  - `multiply` — an **amount** and the **point** it earns (FR-212).
  - `conditions` — a LIST of rules, each an **operator**, an **amount** and the **point** it grants
    (FR-213). A set, not a sequence: FR-213 resolves by highest matching reward, so position
    carries no meaning and none is stored.

  **Both branches persist whichever is selected**, which is what makes FR-211's "a switch preserves
  what the other mode holds" structural rather than a discipline. **Persisting is not applying**:
  exactly one mode prices a sale, and the unselected branch contributes nothing.
- **Tenant Transaction**: One recorded sale. Carries the event, the Tenant, the user who
  recorded it, the visitor's ticket, a reference to the stored payment proof, the points
  awarded, the transaction amount, and the time. The amount is stored here and **only** here:
  it reaches no ledger entry, no API response and no log (FR-090).
- **Visitor Point Balance**: The current point total for one **email address** on one event,
  alongside the visitor's name as captured at ticket issue. Keyed (event, email), so one
  person's several tickets share one balance. Derived from, and always reconcilable with, the
  ledger.
- **Visitor Point Ledger Entry**: One append-only record of a balance change — the email it
  credits, the ticket the interaction came through, event,
  delta, resulting balance, **source (tenant sale, booth award, or admin adjustment)**,
  originating Tenant or Booth where there is one, the user who created it, originating
  transaction where there is one, the configuration values in force when a rule produced the
  figure, an optional reason, and the time — but never the transaction amount, which stays on
  the tenant transaction (FR-090).
  Never updated, never deleted. It is the only place a point movement exists, and only the
  three sources above can create one.

  **FOUR SOURCES since spec 029 FR-051** *(2026-09-16)*: a visitor's own Instagram Story submission
  is the fourth, and it is the first entry whose author is a VISITOR rather than a staff user — so
  `created_by` is null on it, structurally, by a `CHECK` that ties the two together
  (`(source = 'VISITOR_SUBMISSION') = (created_by IS NULL)`), and the entry names its
  `story_submission_id` where a sale names a tenant. The source `CHECK` widens to four;
  everything else above is unchanged, the ledger stays append-only, and a removed submission is a
  compensating entry like every other correction (FR-105).
- **Upload**: One stored object's metadata, in the single `uploads` table shared by payment
  proofs and event brand assets. Carries the server-chosen object key, a `type_id` naming what
  it is for, and a `ref_id` naming **what claimed it** — a transaction id or an event id, with no
  foreign key, NULL until the owning change is saved. It carries no other identifier: the event
  and tenant live in the object key. A NULL `ref_id` is an orphan: unreachable
  from every surface and swept. Whether the object is public or private follows from its type
  and is never a column (FR-091, FR-094, FR-095).
- **Upload Type**: A seeded row in `master_upload_type` — payment proof, event banner, event
  logo — whose id is a schema contract, resolved by id and never by name. It classifies an
  upload; it does not configure one, and in particular it carries no access policy.
- **Ticket** *(extended 2026-09-14)*: Gains **`validated_at`** — the moment it was admitted at the
  gate, NULL until then, stamped once (FR-263) — and **`validated_by`** — the user who admitted
  it, NULL until then and for admissions that predate the column (FR-268). Together they are the
  ticket's admission record; nothing else on the row changes when it is scanned. Its code
  (`ticket_code`) is the identifier operators see and search by (FR-267).

---

## Success Criteria *(mandatory)*

Timing criteria are measured as the median of 10 trials by an operator who has performed the
flow at least once, on a mid-range Android device of the class sold new four years ago, over
a connection shaped to 5 Mbps down / 100 ms round-trip.

### Measurable Outcomes

- **SC-001**: A cashier completes a full sale — scan, amount, proof, confirm — in under
  45 seconds for a visitor already standing at the counter.
- **SC-002**: A booth operator completes a scan-and-award in under 15 seconds.
- **SC-003**: An operator sees the scanner ready within 3 seconds of opening the workspace.
- **SC-004**: A visitor's point balance reflects a completed transaction by the time the
  operator sees the success confirmation, in 100% of successful transactions.
- **SC-005** *(revised 2026-09-09)*: The awarded points equal what the event's ACTIVE mode
  computes for 100% of transactions — `floor(amount ÷ step) × pointsPerStep` in `MULTIPLY`, the
  highest matching reward in `CONDITIONS` (FR-213) — verified at submission time by a test that
  knows the amount it submitted. Both modes MUST be covered, including a sale matching several
  rules, a sale matching none, and an empty rule list.
- **SC-006** *(revised 2026-09-04; the 1-response exception is permitted by Principle XI
  v8.0.0)*: 0 structured logs, metrics or traces contain a tenant
  transaction amount — this half is absolute and separately verified. Exactly 1 API response
  returns one: the tenant detail Overview transaction list (FR-090). Every other response
  returns 0. The database remains the one place it is stored, on `tenant_transactions` alone —
  it appears on no ledger entry and in no other table.
- **SC-007**: 100% of point movements are attributable, from the ledger alone, to a named
  staff user, a named tenant or booth, a source, a rule and a moment.
- **SC-008**: Summing a visitor's ledger entries reproduces their displayed balance exactly,
  for 100% of visitors, at any time.
- **SC-009**: 0 requests succeed that address an event, tenant or booth the signed-in user
  holds no role on, or a workspace their role does not own, across the full acceptance suite.
- **SC-010**: 0 booth awards are credited beyond a booth's configured limit, when 10 awards
  against one ticket are submitted concurrently from that booth against a limit of 1; and 100%
  are credited when the same booth's limit is set to unlimited.
- **SC-011**: 0 requests succeed on a credential whose role was revoked, whose user was
  deactivated, or whose tenant or booth was deactivated — measured on the first request after
  the change commits.
- **SC-012**: 0 transactions are recorded without a retrievable payment proof, and 0 stored
  objects remain reachable without a transaction referencing them.
- **SC-013**: 0 point balances are lost when 20 credits to one visitor are submitted
  concurrently; the resulting balance equals the sum of all 20.
- **SC-014**: The existing guest purchase journey passes its acceptance scenarios unchanged,
  and the relocated Super Admin console retains 100% of the capabilities the administrator
  console has today — every scenario it covers still passes, though its specs may need new
  paths and selectors because the console is re-laid out (FR-134).
- **SC-015**: An event admin changing the point rule sees the next transaction awarded under
  the new rule, with no restart and no effect on any prior award.
- **SC-016**: The leaderboard ranking equals the ranking computed directly from the ledger for
  the configured window, for 100% of ranking reads, and reflects a new award within 5 seconds
  of it committing.
- **SC-017**: 0 monetary figures appear anywhere on the tenant management surface.
- **SC-018**: 0 point movements originate from the purchase journey — booking, settling,
  expiring or cancelling an order, and admitting a ticket at the gate, each leave every
  balance and the ledger byte-for-byte unchanged.
- **SC-019**: 100% of admin adjustments are attributable from the ledger alone to the admin
  who created them, and 0 adjustments exist that are not ledger entries.
- **SC-020**: 0 emails are sent by any staff-management action, across the full acceptance
  suite — measured at the mail transport, which receives nothing from account creation,
  password reset, role assignment or deactivation.
- **SC-021**: 0 user-management requests succeed that name an event other than the one the
  acting Admin's role is held on; and a Super Admin succeeds at 100% of the user-management
  actions an event Admin can perform, on every event.
- **SC-022**: After flushing the cache entirely, the leaderboard returns the identical ranking
  it returned before the flush, for 100% of configured windows — differing only in latency.
- **SC-023**: With the cache unreachable, 100% of tenant sales, booth awards and admin
  adjustments still commit and appear in the ledger; only the ranking read degrades.
- **SC-024**: A reconciliation over any event reports 0 differences between the cached
  per-email totals and the totals computed from the ledger, on a system with no lost updates.
- **SC-025** *(added 2026-09-11)*: A self-service password change ends **100%** of the user's
  OTHER sessions — each refused on its next request — and **0%** of the session that made the
  change, which continues without re-authenticating. Measured from two signed-in browser contexts
  on one account.

  Both halves are asserted, because this criterion exists to catch a reversal in EITHER direction:
  an implementation that ends nothing satisfies the second half alone, and one that ends everything
  satisfies the first. The split was clarified on 2026-09-11 against a feature request that asked
  for the opposite, so the wording most likely to drift back is the confirmation dialog's
  (FR-225) — and a criterion that measured only "other sessions end" would not notice.
  (FR-050, FR-225, FR-226, Principle XIII)

- **SC-026** *(added 2026-09-11, revised the same day)*: Fee scope resolves as a UNION, measured on
  the frozen `order_fees` lines of real bookings:
  - **100%** of active GLOBAL fees appear on every event's booking, **including an event created
    after those fees were set** and one with no fees of its own.
  - **0%** of one event's OWN fee rows appear on another event's booking. Two events whose own fee
    sets differ price the same basket differently.
  - A brand-new event with no fees of its own charges `subtotal + active global fees` — **not** its
    subtotal alone.
  - Attempting to create an event fee named for an active global fee is **refused**, and no order
    ever carries two lines of the same name (FR-228).

- **SC-027** *(added 2026-09-11, revised the same day)*: An event-scoped Admin reaches **0** of the
  capabilities withheld from them, measured **at the API** with a valid Admin credential and not only
  at the screen — absence from markup is presentation and proves nothing about access:
  - **Deleting an event** is refused, including a request naming their OWN event, so the refusal
    cannot be mistaken for cross-event scoping (FR-229). The control is also absent from their
    markup.
  - **Every write against a GLOBAL fee** — create, edit, reorder, deactivate, delete — is refused
    (FR-228), while writes against their own event's fees succeed. The Fee tab itself is present,
    so a test asserting the tab is absent is asserting the superseded rule (FR-230).

- **SC-028** *(added 2026-09-11, surface revised 2026-09-12)*: The **orders page's** revenue card
  excludes **100%** of free registrations from both its gross and its net figure, and the two figures
  differ by exactly the sum of the orders' frozen `order_fees` lines. Measured on an event carrying
  at least one settled purchase and one free registration, so a card that sums `PAID` totals alone
  fails it. **The measure is unchanged; only the surface moved** — it was the event detail's card
  until FR-241 deleted that row (FR-242).

- **SC-029** *(added 2026-09-12)*: On the same page, the `PAID` count card and the revenue card
  **disagree by exactly the free registrations**, and both are right. Measured on the event above:
  the count includes the registration, the revenue excludes it. A change that makes the two agree
  fails this — it means one of them was silently redefined (FR-234, FR-242).

- **SC-030** *(added 2026-09-12)*: Every status rendered on the orders, attendees and events lists
  resolves to a colour through **one** module, and `EXPIRED` and `CANCELLED` resolve to **different**
  colours. Measured by asserting the two badges' computed colours differ, not by asserting a class
  name — a class name assertion passes while both render grey (FR-244).

- **SC-031** *(added 2026-09-12)*: A ticket type that has never been ordered is **deleted** from the
  Tickets & packages tab through a confirmation dialog; one that HAS been ordered is **refused**, and
  the API's own sentence is what the operator reads. Measured in a browser, because the guard is a
  real dialog rather than `window.confirm` and a native one would be dismissed unseen (FR-245,
  FR-185, FR-019).

- **SC-032** *(added 2026-09-12)*: **One** component renders both the create and the edit ticket
  dialog, and the only difference between them is whether a record was passed. Measured by rendering
  it twice from one import — a second component that happened to look alike fails it (FR-246).

- **SC-033** *(added 2026-09-12)*: A sales window cannot be set to end after the event ends, and an
  admission window cannot be set outside the event at either end — **in the picker AND at the API**.
  Measured at both, because a disabled day is presentation and FR-218's rule is that rendering a
  control was never what granted anything (FR-247).

- **SC-035** *(added 2026-09-12)*: `EXPIRED` and `CANCELLED` differ on the orders summary cards in
  **both** channels — a different icon and a different colour — and every card's icon colour comes
  from the same mapping the list's badges use. Measured by resolving both through that module, not by
  comparing class names: a class-name assertion passes while both render grey (FR-254).

- **SC-034** *(added 2026-09-12)*: A package holding a component quantity greater than one keeps it
  across an edit that does not touch the ticket list. Measured on a package of 2 × one ticket type,
  because a multiselect that modelled membership alone would silently rewrite it to 1 and the loss
  would only surface when the seats were consumed (FR-249).

- **SC-036** *(added 2026-09-14)*: The attendees list sorts most-recently-validated first. Measured
  by admitting a ticket after the page loads and asserting it moves to the top — a sort keyed on
  purchase date alone fails it (FR-263).

- **SC-037** *(added 2026-09-14; wording revised the same day, FR-272)*: Every Ticket cell reads exactly "Day Pass" or "Bundle", the
  type filter partitions the same rows, and no booking without an issued ticket appears under any
  status position, "All" included. Measured on an event holding both kinds plus one pending booking
  (FR-261, FR-262, FR-266).

- **SC-038** *(added 2026-09-14; revised the same day)*: Every row shows the ticket code beneath
  the name; the Scan Time and Scanner cells read a hyphen before admission and fill the moment a
  ticket is admitted; and no Order, Origin, Purchase date or Phone column exists. Measured by
  admitting one ticket as a named gate keeper and reading that keeper's display name and the
  admission time on its row (FR-267, FR-268).

- **SC-039** *(added 2026-09-14)*: A date range on the Attendance Overview header bounds the rows by
  `validated_at` — NULL-valued rows (no-ticket, PENDING/EXPIRED, never admitted) vanish, the four
  cards narrow to the same window with Not Checked In at 0, and the `start_date`/`end_date` address
  reloads to the same view. Measured by admitting two tickets on different days and filtering one
  day: exactly the right ticket remains, and clearing the range restores it (FR-264).

- **SC-040** *(added 2026-09-14)*: EXACTLY ONE date-picker component exists, and six presets —
  today, yesterday, this week, last week, this month, last month — set the exact weekday-bound and
  month-bound ranges defined (this week Monday–Sunday, this month the 1st to its last day), in a
  column left of the calendar. Measured by driving every preset on a known date and asserting the
  boundaries, and by asserting no other date-picker component is imported anywhere (FR-265).

- **SC-041** *(added 2026-09-14)*: The Scanner filter offers a gate keeper who has never scanned,
  fetches nothing until opened, and choosing a keeper who has scanned returns exactly that
  keeper's tickets with Not Checked In at 0 on the cards. Measured by admitting one ticket as
  keeper A and none as keeper B, reading both in the option list, and filtering to each
  (FR-268, FR-269).

- **SC-042** *(added 2026-09-14)*: Search on the Attendance Overview page finds a row by part of its ticket
  code and by part of the holder's name, and finds nothing by the holder's email or the order
  number — while the Orders page search finds that order by the same email. Measured on one
  settled registration, so the recovery route spec 022 FR-053 requires is shown to survive on
  Orders (FR-270).

- **SC-043** *(added 2026-09-14)*: A status wears the same colour on its summary card and on its row
  badge, and no ticket badge renders blue. Measured by resolving the card and the badge for one
  status through the shared module and comparing — a class-name assertion passes while both render
  grey, so the comparison must go through the mapping (FR-273, and the same measurement rule
  SC-035 records for FR-254).

- **SC-044** *(added 2026-09-14)*: A QR code that is not a ticket, held continuously in front of a
  granted camera on the till, produces **exactly two** lookups in the 4.5 seconds after its first
  refusal — the second no sooner than 3 seconds after the first — and never more than one visible
  toast. Measured in a real browser on a looping camera feed. The SECOND lookup is part of the
  criterion, not tolerance: a scanner that has stopped reading also produces one lookup and one toast
  (FR-274).

- **SC-045** *(added 2026-09-14)*: With the event's leaderboard window closed, a till sale and a booth
  award against an admitted ticket both credit **zero** points and write **zero** ledger entries, at the
  scan and at the write; reopening the window lets a limit-1 booth grant that ticket once; and an admin
  adjustment made while it was closed succeeds. With both bounds unset, nothing is refused (FR-275).

---

## Assumptions

- **A-01**: The **admin-facing leaderboard is in scope** (User Story 7, section M) — designs
  exist for viewing the ranking and setting its duration. Two things about it are *not* in
  scope, and the split is deliberate: **(a)** a visitor-facing leaderboard display, and
  **(b)** Redis sorted-set scoring. Rankings are derived from the ledger, which is already the
  source of truth, so the admin surface needs no second store to be correct or current. That
  keeps Principle VII's single-purpose Redis rule un-breached and its cacheable-surface list
  unextended; Redis scoring becomes a later optimisation that must carry its own amendment.
  Principle VI's blanket ban on `leaderboards` still applies to what *is* in scope, and is
  blocker 1 below.
- **A-02**: The Gate Keeper role is **modelled, creatable, sign-in-capable and operational**
  (FR-049, FR-140 to FR-144). Its validation console is built here: FR-036's gate-keeper
  workspace is a scanning surface, not merely a sign-in and landing page. *(Superseded
  2026-09-02: this assumption previously deferred the console. The deferral no longer holds —
  removing the public ticket page leaves the gate keeper as the only party who can validate a
  ticket, so shipping the role without its console would ship an event that cannot admit
  anyone.)*
- **A-03**: The `Visitor_Point` shape the request supplies carries `ticket_uid`,
  `visitor_name`, `visitor_email` and `points`. Balances are keyed **(event, email)**, not by
  ticket: several tickets can carry one holder's address, and that holder is one competitor on
  one leaderboard. `ticket_uid` survives on the **ledger entry** — it records which ticket an
  interaction came through, which is what the per-ticket booth limit counts (A-34).
- **A-04**: A "visitor" is an **email address that holds at least one ticket on the event**,
  not a user account. Visitors never sign in, consistent with Principle VI's guest-first rule.
  Every issued ticket carries a holder email: checkout and free registration both reject a
  holder form without a valid one (`backend/internal/order/dto.go:309`,
  `registration_dto.go:91`), and tickets are only issued at `PAID`. `attendees.email` is
  nullable solely because the slot is unfilled before checkout, which no issued ticket can be
  in — so keying balances on email has no unreachable-key case.
- **A-05**: Points are credited immediately on confirmation. No admin approval stands between
  a cashier's submission and the visitor's balance; the payment proof exists for
  after-the-fact audit, not as a gate.
- **A-06**: Tenant transactions are **unlimited** — not capped per ticket, per email, per
  tenant or per day (FR-089). Repeat purchases at one shop are ordinary retail behaviour and
  each is an independent sale. The FR-071 limit governs booths only, because a booth award has
  no cost to the visitor that would naturally limit it, whereas a tenant award costs the
  visitor the price of whatever they bought.
- **A-07**: The operator scan asks a **narrower question than gate validation**. Gate
  validation resolves five outcomes and applies the admission window; the tenant and booth
  scan resolves only valid/invalid and deliberately ignores the window, so a visitor whose
  gate scan failed is not also refused a purchase. Only revoked tickets and unknown codes are
  refused. This is an addition to ticket validation, not a redefinition of it.
  *(Amended 2026-09-14: the operator scan still ignores the ticket's ADMISSION window, but it
  now refuses a ticket not yet admitted (FR-170) and any scan outside the event's LEADERBOARD
  window (FR-275). Editing a ticket type's dates after sale therefore changes nothing at the
  till or the booth; the leaderboard window is what ends earning.)*
- **A-08**: The point rule is evaluated on the server at the moment of confirmation. The
  operator's screen may preview an award, but the credited value is whatever the server
  computes.
- **A-09**: A staff credential remains valid for its ordinary lifetime regardless of whether
  the event has ended; event closure is not modelled as an authorization input here.
- **A-10**: The attached API contract's base path (`/events/…`), its `Access-Token` header and
  its numeric response codes (`200000`, `404001`) describe an **external reference system**,
  not this API's conventions. This feature follows the project's existing conventions —
  `/api/v1/…`, bearer credentials, HTTP status semantics — and treats the contract as a
  description of the *fields* each call carries. Where the two conflict, this project wins.
- **A-11**: The contract shows the payment proof posted to the API as multipart form data. The
  request's later instruction — pre-signed direct-to-object-store upload — supersedes that,
  and FR-091 to FR-095 follow the instruction. This also keeps a 5 MB image off the API
  process.
- **A-12**: Pre-signed upload **does breach Principle X**, on two counts: the browser fetches
  against an endpoint that is not this application's own, and the object write is a write path
  that is not a server action. Both are covered by the amendment D-01 requires — this is
  listed as blocker 3 in the Governance Prerequisite rather than argued away.
- **A-13**: Event branding is a single primary colour, expressed as a hex value. A full theme —
  secondary colours, logo, typography — is not in scope.
- **A-14**: Existing administrator password verifiers survive the migration unchanged,
  including their hashing scheme. Nobody is forced to reset. Display name and active state
  have no source column and are seeded (FR-012).
- **A-15**: The frontend route groups are **not** all present, contrary to what a first reading
  of the tree suggests. Verified on the working tree: `frontend/app/(admin)/` holds today's
  console (16 files under `(admin)/admin/**`), and `(tenant)`, `(game-master)` and
  `(gate-keeper)` exist as **empty, untracked directories** — Git holds none of them, and no
  earlier spec created them. **`frontend/app/(super-admin)/` does not exist at all** and must
  be created by this feature. Per FR-038 and FR-039, `(admin)`'s contents move into a new
  `(super-admin)` group — a relocation of the existing console, not a rewrite — and `(admin)`
  is then rebuilt as the event-scoped Admin workspace. **Both the group and its literal URL
  segment rename**: `(admin)/admin/**` becomes `(super-admin)/super-admin/**`, moving those pages
  from `/admin/*` to `/super-admin/*`. A parenthesised group contributes nothing to the path, so
  renaming only the group would leave every page still served at `/admin/*` — exactly the
  collision FR-039 exists to prevent. The same rename applies to
  `frontend/app/api/admin/**`, `frontend/components/admin/**` and the server-side helpers that
  today carry the `admin` name while meaning Super Admin. Each route group needs a real file
  committed, since Git does not track empty directories.
- **A-16**: The object store runs alongside PostgreSQL and Redis in the local and CI compose
  stack, so the acceptance suite exercises the real upload path rather than a stub. No object
  store exists in `docker-compose.yml` today.
- **A-17**: **This feature sends no email at all.** Verified against the code: the `admin`
  domain exposes exactly one method, `Login` — there is no create, invite or signup path, and
  administrators exist only because migration `000001_init` created the table and rows were
  seeded into it. Account creation therefore matches what the system already does, rather than
  introducing a delivery mechanism the product has never had. The `notification` domain is
  untouched by this feature, and no staff surface depends on mail being deliverable. Email
  invitations remain a reasonable later feature; they are not a prerequisite for RBAC, and
  building them here would add an entity, a token lifecycle, an expiry rule and a class of
  "the invite never arrived" lockout for no gain in this release.
- **A-18** *(revised 2026-09-08 — the rule this assumption stated is itself now superseded)*:
  **EVERY role signs in by username, Super Admin included** (FR-007, FR-016).

  This assumption has been rewritten twice and both earlier forms are dead. The first draft split
  sign-in three ways — Tenant and Game Master on usernames, Admin and Gate Keeper on email. The
  second, which stood from 2026-08-31 to 2026-09-08, was "every role by username **except** Super
  Admin". Neither is current: there is exactly ONE kind of sign-in identifier and no email sign-in
  anywhere (FR-017 withdrawn).

  **The useful consequence survives, and it no longer depends on the Super Admin being different.**
  A username is bound to one scope (FR-008) and the Super Admin is bound to none (FR-005), so no
  account has an acting context to choose and no sign-in surface needs a chooser (FR-022). That
  followed from the SCOPE rules, not from the identifier, which is why withdrawing the two-kinds
  rule leaves it standing.

  *The old closing sentence — "the email address survives in exactly one place, on the one account
  that belongs to no event" — is now exactly backwards: the address survives on EVERY account, as
  optional non-unique contact information, and on none of them is it a credential (A-19, FR-010).*
- **A-19** *(revised 2026-09-08)*: **Every** staff account MAY carry an email address for the
  organiser's own records, held in `users.email`. It is never a sign-in credential, is never
  required, and is NOT unique. Since no staff email is ever sent (A-17), it is an address book
  entry and not a channel the system uses.

  *`contact_email` is REMOVED and its data merges into `email`.* Two address columns existed only
  because one of them was a credential; with sign-in on usernames alone (FR-007) the distinction
  has nothing left to carry, and keeping both invites exactly the ambiguity that prompted this —
  FR-191 briefly said "the EMAIL" without saying which of the two it meant.
- **A-20**: Usernames are issued by the event Admin, not chosen by the operator. The contract
  and Figma show tenant-shaped values (`ABC-XYZ-123`, `UWELL-01`), consistent with a
  tenant-code prefix; the system enforces global uniqueness (FR-009) and otherwise imposes no
  format.
- **A-21**: **RESOLVED 2026-09-02 — there is no PIN.** The Figma sign-in screen's "Enter your
  6-digit PIN" placeholder is stale copy; its `PASSWORD` field label is the accurate part. The
  API has always issued a **12-character** password from `randcode`'s 32-symbol alphabet, and
  the six-slot digits-only input that had been built to match the placeholder made the Tenant
  and Game Master workspaces **unreachable** — those roles could type neither the length nor
  the letters of their own credential.

  The flagged question dissolves with it: there is no per-role minimum to decide, because
  every role gets the same 12-character issued credential and no role's secret is short. The
  keyspace argument for FR-032's mandatory lockout changes too — lockout is not what stands
  between an attacker and a weak secret. It limits credential stuffing and the blast radius of
  a password that leaked, which is the realistic exposure for a credential handed over on
  paper. *(Retained for the record: the original text argued)* That is a small
  change, but it is a decision nobody has made yet.
- **A-22**: The award limit lives on the **Booth**, set by the event Admin, and is counted per
  Booth, **per ticket, per period**. The event configuration supplies the GLOBAL value a booth
  inherits until it overrides one — read at award time, not copied at creation (FR-070) — seeded
  at 1 for LIFETIME. Two counting decisions sit behind this and both were made deliberately: counting
  per *booth* rather than per *user* stops a booth's several operators from multiplying one
  visitor's take, and counting per *ticket* rather than per *email* is the rule stated in A-34.
  Placement on the booth follows from what the limit means — each booth is a different activity,
  and how often one may be replayed is a property of that activity, not of the event.
- **A-23** *(revised 2026-09-09)*: This assumed the shipped minimum equalled the step amount, so
  no sale could award zero and FR-087 covered only a deliberately lowered minimum. **The minimum is
  withdrawn (FR-068), and the assumption inverts**: a sale below one step, or below every
  `CONDITIONS` threshold, is ordinary and expected. FR-087 is now the common case rather than the
  configured exception, and a zero-delta ledger entry is a normal record — not a signal that
  something was misconfigured.
- **A-24**: A Tenant models the *merchant*, and a Booth models the *game station*. Both are
  organisations with staff, which is why a user attaches to one rather than holding a bare
  event-scoped role. A transaction therefore belongs to a tenant, not merely to the cashier
  who keyed it — which is what makes per-tenant reporting possible later without a schema
  change.
- **A-25**: An account is bound to exactly one scope (FR-008), so one person needing two —
  two booths, two events, or an admin who also runs a booth — holds two accounts with two
  usernames. This is deliberate and now applies to admins and gate keepers as well as
  operators: it is what keeps every sign-in surface free of a context chooser, which none of
  the designs have. The cost is real and worth stating: a person who administers three events
  memorises three credentials.
- **A-26**: The event's default booth award is **seeded at 10 points** rather than left unset.
  The alternative — an unset award that the workspace must refuse on — creates an error state
  on every newly created event and contradicts the "seeded defaults just work" intent of US4
  scenario 6. Seeding removes that state entirely, which is why no requirement now handles an
  unconfigured award. The value is a placeholder the request itself left open ("dapat poinnya
  masih *to be discuss*") and an admin changes it in one field.
- **A-27**: An `events` row is cached under Principle VII, so the brand-colour write inherits
  the invalidation duty (FR-058). This is a new write path to an already-cached surface, not a
  request to cache anything new.
- **A-28**: **RESOLVED — and since 2026-09-02 it is a display rule again, not a storage
  rule.** The transaction amount IS written to `tenant_transactions`; the points derived from
  it are written to the ledger (FR-090). The tenant management surface and the ledger detail
  show no amount because no API returns one, not because none exists.

  *This is deliberately weaker than what it replaced, and the difference is worth keeping in
  view.* Previously an organiser could not see merchant revenue even with direct database
  access, and no future screen could surface it by accident. Now an operator with database
  access can, and a future screen can — a new endpoint or a widened DTO is all it would take.
  The guarantee is held by the absence of a reader, so it must be re-checked whenever the
  ledger or transaction surfaces grow a field.

  Three consequences follow, recorded here because they are the price of the guarantee:

  * **A points dispute is settled by the proof image, not by arithmetic.** "I spent Rp50.000
    and only got 10 points" cannot be checked against a stored figure. The proof is the
    evidence, which is part of why FR-081 makes it mandatory rather than optional.
  * **SC-005 can only be verified in flight.** Confirming that points equal
    `floor(amount ÷ step) × pointsPerStep` requires knowing the amount, so it is checked by a
    test that submits a known amount, never reconstructed later from stored rows.
  * **The proof image itself may show the amount.** It is a photograph of a QRIS payment, so
    the figure is often legible in it. The database holds no amount, but the object store
    holds a picture of one. That is not a contradiction — FR-093 restricts proofs to staff of
    the owning event — but anyone reading "we do not store the value" should know the residual
    exists. Closing it entirely would mean not keeping the proof, which costs the audit trail.

- **A-29**: The Super Admin workspace uses the design system's default palette because a super
  admin acts across all events and so has no single brand colour to adopt. This is the same
  fallback FR-057 gives an event with no colour set — one rule, two reasons to reach it.
- **A-30**: The frontend already carries shadcn/ui at style `base-nova`, base colour `neutral`,
  CSS variables on, Lucide icons (`frontend/components.json`), with `collapsible`, `table`,
  `dialog`, `popover`, `select`, `field`, `tooltip` and `skeleton` installed. The dashboards
  and operator screens need components the project does **not** yet have — `sidebar` (and its
  `sheet` and `separator` dependencies) for FR-119 and FR-134, `sonner` for the "Invalid
  Ticket" toast, and `chart` if the leaderboard or management screens plot anything.

  *`input-otp` was on this list and has been REMOVED from the project (2026-09-02).* It was
  chosen for the "6-digit PIN" the design's placeholder describes, and it did exactly what
  was asked of it — a `REGEXP_ONLY_DIGITS` pattern over six slots. The PIN was never real:
  the API issues 12 alphanumeric characters, so the component that matched the mockup made
  two workspaces unreachable. A dependency that fits the design and not the system is worth
  noticing as a pattern, not just as a bug. Selecting and adding them is plan-time work
  (D-08); this assumption records what exists so the plan does not re-derive it.
- **A-31**: An admin adjustment is **unrestricted in magnitude and direction**, so a debit
  larger than the balance takes it **negative**, and the spec permits that. The alternative —
  clamping at zero — would break FR-106, the invariant that a balance always equals the sum of
  its ledger entries and is reconstructible from the ledger alone; a clamped balance silently
  disagrees with its own history, which is the one thing an append-only ledger exists to
  prevent. If negative balances are unacceptable in practice the fix is to *refuse* the
  adjustment at write time, not to clamp the total — and that is a one-line change to FR-110,
  not a redesign. Leaderboard ranking (FR-122) tolerates negative totals by ordering them last.

  **THAT CONTINGENCY FIRED ON 2026-09-11, and it went the way this assumption said it should.** An
  adjustment that would take a balance below zero is now REFUSED at write time (FR-110, FR-223). No
  total is clamped, no stored balance is adjusted after the fact, and FR-106's invariant is
  untouched: the entry is simply never written.

  **The first sentence of this assumption is therefore no longer true of the ADJUSTMENT path.** A
  debit larger than the balance is refused rather than permitted. Magnitude in the POSITIVE direction
  is still unrestricted.

  **Negative balances remain REACHABLE, so nothing may assert they cannot happen.** Voiding a sale
  (FR-184) and removing a booth award (FR-186) both append compensating negatives without checking
  the total, and extending the rule to them was declined — a void refused because of something that
  happened after the sale is a worse failure than a negative balance. The leaderboard's tolerance of
  negative totals, above, is still load-bearing.
- **A-32**: ~~An adjustment's reason is **optional**, not mandatory.~~ **SUPERSEDED 2026-09-10 —
  the reason is REQUIRED** (FR-111 amended, FR-223), refused at the endpoint as well as the screen.

  The original reasoning is kept because it names the cost being accepted: *"Change the point as it
  please" was an explicit answer against gating the admin, and `created_by` is the stated
  accountability mechanism… an organiser can require it by convention without the system refusing
  work at 2am when someone is fixing a queue.* That refusal at 2am is now possible, and it was
  judged the lesser harm: an adjustment is the one movement in the ledger built from nothing but an
  admin's judgement, and `created_by` says WHO without saying WHY.
- **A-33**: **There is no refund functionality in this system, and this spec must not imply
  one.** Verified: `order_statuses` seeds exactly `PENDING`, `PAID`, `CANCELLED`, `EXPIRED`
  (SCHEMA.md); no backend code implements a refund; the seeded event terms tell buyers that
  purchased tickets "cannot be canceled, refunded, or transferred" (migration 000005); and
  Principle VI names `refunds` among the features barred without an amendment. An earlier
  draft of FR-103 listed "a refund" among the transitions that must not move points — which
  read as though a refund path existed and was being constrained. The real statement is
  narrower and now made in those terms: no purchase-journey transition moves points, and the
  transitions that exist are booking, settlement, expiry, cancellation and gate admission.
- **A-34**: **RESOLVED — the asymmetry is intended, and it cuts both ways.** The booth limit
  counts **tickets** (FR-071, FR-100) while the balance accrues to an **email** (FR-102). Five
  tickets earn five awards from one booth under a limit of 1, and where those five credits
  *land* depends entirely on the holder emails:

  * **Five tickets, one shared email** → five awards, all onto that single balance. One
    competitor with 5x the points of a one-ticket holder.
  * **Five tickets, five different emails** → five awards, one onto each balance. Five
    competitors with one award each.

  Both were confirmed as intended. The rule is uniform and easy to state — *a ticket may be
  awarded once per booth; the points go to whoever the ticket says they belong to* — and it
  needs no special case for groups. The cost is stated so nobody rediscovers it mid-event:
  in the shared-email case **the leaderboard partly measures tickets bought, not only
  activities played**. An event wanting to close that sets its booths' limits by their own
  judgement, or requires distinct holder emails at checkout. Neither is built here.
- **A-35**: Email addresses MUST be compared in a canonical form — trimmed of surrounding
  whitespace and lower-cased — before being used as a balance key. Without it `Ana@x.com` and
  `ana@x.com` become two competitors on the leaderboard, which reads as a bug to everyone who
  sees it. No further normalisation is applied: provider-specific tricks such as dot-stripping
  or `+tag` removal are NOT performed, because they are wrong for some providers and would
  silently merge addresses their owners consider distinct.
- **A-36**: The JWT is retained **for a planned mobile app**, which wants a bearer token rather
  than a cookie. It is explicitly *not* retained for revocation: the session already provides
  that, and more directly. Recording the reason matters because the design otherwise looks
  redundant — a JWT that must be checked against a session carries no authority of its own, and
  a future reader would reasonably wonder why it exists. Two consequences follow. The token's
  `exp` is a **ceiling, never a grant**: a live session with an expired token is refused, and a
  revoked session with a valid token is also refused. And every revocation path must clear the
  cached session as well as the row (FR-026) — a cached session outliving its row is the one
  failure mode this arrangement must not have, and it is the price of the cache.
- **A-37**: Brand assets sit on a **public-read prefix**, which is a real relaxation and is
  bounded accordingly. "Public" means read-only, on one prefix, with **listing disabled** — an
  enumerable bucket would expose every payment proof, which is the difference between a
  branding feature and a data breach. Keys are unguessable and content types are pinned at
  upload, so the prefix cannot be used to serve markup or script from the product's own origin.
  Uploads remain server-mediated: nothing is publicly writable.
- **A-38**: The `auth` domain is one domain, not two, and it owns more than its name suggests —
  users, roles, permissions, role assignments, sessions, **and** the Tenant and Booth
  organisations. The organisations are there for a mechanical reason rather than a conceptual
  one: the per-request resolve query checks whether a user's organisation is still active, so
  moving `tenants`/`booths` to the `event` domain would make that a cross-domain read and cost a
  second round trip on the hottest path in the feature. The naming tension is recorded rather
  than resolved: `auth` owning merchant organisations reads oddly, and the alternative — paying
  a round trip per request forever to make the name fit — reads worse.

  The internal file boundary does the work a domain boundary would have: `session.go`, `jwt.go`,
  `password.go` and `middleware.go` beside `user.go`, `role.go`, `permission.go` and
  `organisation.go`. Principle I's rationale for domains is that they stay "cleanly decomposable
  into services later"; well-separated files decompose just as cleanly, and the seam is already
  drawn if auth ever needs to serve a second consumer.

---

## Dependencies

- **D-01**: ~~A constitution amendment covering the four blockers.~~ **DONE** — Constitution
  v6.8.0 (2026-08-31) amends Principles I, VI and X and the Technology Stack Requirements, and
  adds Principle XI; **v6.9.0** then adds the point-total cache surface to Principle VII and
  the two supporting bullets to Principles VII and XI. Propagated to `PRD.md` §1.6 and `ARCHITECTURE.md`'s domain set in the same
  change. `SCHEMA.md` is deliberately untouched: the amendment defines no table, and the
  repository rule is that SCHEMA.md moves in the same commit as the migration that realises
  one — which lands with the implementation (D-02).
- **D-02**: `SCHEMA.md` updated in the same commit as every migration — notably dropping
  `admins`, adding the auth tables, the tenant and booth tables, the point tables, and the
  events brand-colour column.
- **D-03**: `backend/cmd/api/architecture_test.go`'s closed domain list extended in step with
  Principle I's amended list.
- **D-04**: An object store added to the deployment and to `docker-compose.yml`, with
  credentials in configuration.
- **D-05**: Camera access over HTTPS in every environment the operator workspaces run in;
  browsers withhold the camera from insecure origins.
- **D-06**: The acceptance suite's `CLIENT_SUBNETS` map extended with an entry per new spec
  file (`frontend/__test__/support/env.ts`).
- **D-07**: Figma design references listed below, consumed at plan time. The admin designs are
  **still in draft and expected to change**, so the plan should treat their layout as
  provisional and their behaviour — what the screens let an admin do — as the stable part.
- **D-08**: shadcn/ui components the project does not yet have, added at plan time: `sidebar`
  (with `sheet` and `separator`), `input-otp`, `sonner`, and `chart` if anything is plotted.
  See A-30.

---

## Out of Scope

- A **visitor-facing** leaderboard display, and Redis sorted-set scoring for rankings. The
  admin-facing leaderboard is in scope; see A-01 for why the split falls here.
- The Gate Keeper's validation console (A-02).
- **Bonus** point rules and per-transaction point caps. *Threshold and tiered rules were listed
  here until 2026-09-09; `CONDITIONS` mode (FR-213) is exactly that, and they are now IN scope. What
  stays out is a rule that stacks on top of another, and any cap on what one sale may award.*
- **Per-tenant** point rules of any kind — the rule set is event-wide (FR-215).
- **Story Management.** It has a sidebar entry in the design and none here: FR-218 forbids
  rendering the entry until a screen exists behind it.
- The **visitor-facing** upload flow and the enforcement of the social-media submission limit —
  spec 028 owns both. This feature owns only their configuration (FR-216).
- A tenant-side equivalent of the booth award limit (A-06).
- One user attached to several tenants or booths (A-25).
- **A password screen for the Tenant, Game Master and Gate Keeper workspaces.** Those three have no
  sidebar and therefore no profile page (FR-224), and they have never had a standalone password route
  either — so FR-050's "every signed-in staff user" is unsatisfied for them today and stays
  unsatisfied after FR-227 deletes the other two. Their accounts are re-credentialled only by an
  admin reset (FR-051). This is a KNOWN OPEN GAP, recorded rather than closed: fixing it inside a
  profile-page change would bury a three-workspace defect in a diff nobody would review for it.
- Email invitations, acceptance tokens and invitation expiry — accounts are created directly
  and credentials handed over out of band (FR-041, A-17). This feature sends no staff email.
- Self-service password *recovery* — a forgotten password is reset by an admin (FR-051), not
  by a "forgot password" link, since there is no mail path to send one over. Changing a
  password you still know is in scope (FR-050).
- Point redemption, expiry, transfer, or any spending of points.
- Visitor-facing views of their own points.
- Automatic reversal of points when an order is cancelled or expires — points never came from
  the purchase (FR-103), so nothing is owed back. An admin may still adjust manually.
- Refunds, in any form. They do not exist in this system: `order_statuses` seeds only
  `PENDING`, `PAID`, `CANCELLED` and `EXPIRED`, the seeded event terms state that purchased
  tickets "cannot be canceled, refunded, or transferred", and Principle VI lists `refunds`
  among the features that MUST NOT be implemented without an amendment. This feature neither
  adds one nor assumes one (A-33).
- A mandatory approval, second signature, or cap on admin adjustments (A-31, A-32).
- Points awarded for buying a ticket, registering, or being admitted at the gate (FR-103).
- Reconciliation of tenant-declared amounts against any payment provider.
- Multi-currency amounts.
- Per-tenant reporting, settlement or payout — the data is modelled for it (A-24), the
  surfaces are not built.
- Relocating today's administrator capabilities into the new event-Admin role beyond what
  Stories 4–6 require.

---

## Design References

Consumed at `/speckit-plan` time, not at spec time. Node identifiers are within the
`Project---JIVE` Figma file (`kelTjyctfqKz5pJQ90U6BM`).

**Tenant operator**: `622-3862`, `628-4341`, `1777-2186`, `628-4417`, `628-4681`, `628-4748`,
`628-4930`, `1777-2223`, `628-5083`, `1777-2324`

**Game Master / Booth operator**: `628-9458`, `628-10235`, `628-10438`, `636-10597`,
`636-11160`, `636-11275`

**Admin console — draft, expected to change (D-07)**

| Surface | Nodes |
|---------|-------|
| Sign-in (FR-120) | `702-4346` |
| Leaderboard management (FR-130) | `1109-7764`, `1568-30759`, `1568-31132`, `1568-31279` |
| Leaderboard duration (FR-126) | `1583-314`, `1583-1240` |
| Tenant management (FR-121, FR-122) | `1109-9594`, `1148-59`, `1154-1137`, `1197-2897`, `1197-3095` |
| Tenant creation (FR-121) | `1452-4432` |
| Booth management (FR-123, FR-124, FR-186, FR-187, FR-188) | `1115-11802`, `1197-2445`, `1256-8692`, `1501-5331`, `1501-5350`, `2082-2617`, `2082-2746` |
| Booth creation (FR-123) | `1452-4881` |
| Point Management — Conditions mode (FR-211, FR-213, FR-217) | `2144-1396` |
| Point Management — Multiply mode and the floating save card (FR-212, FR-217) | `2157-3818` |
| Point Management — reset period options (FR-071, FR-217) | `2082-4517` |
| Point Management — Social Media card, **revised** (FR-216, FR-217) | `2347-1498` *(supersedes the footer banner drawn in `2144-1396`)* |
| User management — list (FR-182, FR-191) | `1383-1499`, `2210-4079` *(supersedes `1383-1499`; adds the username column)* |
| User management — create wizard (FR-190, FR-194) | `1432-8111`, `1439-3304`, `1439-1987`, `1432-12785`, `1439-3886`, `1439-818` |
| User management — edit (FR-193, FR-195, FR-196) | `2210-2783`, `2210-3155` *(supersede `1610-4849`)* |
| User management — delete (FR-192) | `1610-5384` |

**API field reference**: `API_Contract_Tenant.pdf` — tenant login and tenant transaction.
Field-level only; see A-10 and A-11.
