# Feature Specification: Event-Scoped RBAC, Tenant & Booth Point Capture

**Feature Branch**: `027-event-rbac-visitor-points`

**Created**: 2026-08-31

**Status**: Ready for `/speckit-plan` — clarified, and the constitution amended to v6.9.0

**Input**: User description: "i want to implement RBAC system, currently only super admin and visitor (is not a role), later i want to have a role based system, but different path … there'll be these roles: Tenant, Game Master, Admin, Gate Keeper, Super Admin (doesn't have event relations) … 1-4 will be event based roles … the role will be resolved on the jwt … different domain on the api and the frontend … on the event add new column, brand design as the primary color … each action on the transaction inside tenant will add a visitor point … there should be a point config that parameterized per event … the user invite currently only create user, drop the admin table, change it with user table, master_role table, role_permission, user_role, etc. use average RBAC system … for user upload we can leverage a minio upload system, use presign url system … visitor point will have a ledger table … the difference between game master and tenant is game master will have a fixed, but configurable point … for now focus on tenant and game-master"

---

## Clarifications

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
     this user."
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
  moment the account becomes real. The post-creation screen accordingly shrinks to confirming the
  USERNAME; showing the same secret twice would imply the second one is different.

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

  **The menu is what the sidebar now holds, and it is authoritative over the design here:**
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
  `/gate-keeper/{ticket_code}` route (FR-145). That screen SHOWS the ticket's status and
  carries a button that updates it.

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
  → **A: Yes — camera only.** The scan surface opens the camera on arrival and offers no
  way to type a code. **Two consequences are accepted deliberately**: an operator whose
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

---

### User Story 4 - Event admin configures tenants, booths, rules and branding (Priority: P2)

The admin of an event creates the tenants and booths that operate at it, sets the step amount
and points-per-step that convert a sale into points, sets the default booth award and any
per-booth override, sets each booth's award limit, sets the minimum transaction amount, and
sets the event's brand primary colour.

**Why this priority**: User Stories 2 and 3 are inert without an admin to create the tenant
or booth they belong to. It is P2 only because a seeded fixture can stand in while Stories
1–3 are proven.

**Independent Test**: Create a tenant and a booth, change the step amount and the brand
colour, then run one sale and one booth award and confirm both match the new configuration
and the workspaces render in the new colour.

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
   points-per-step, a negative minimum, a negative award, or an award limit below 1 that is
   not "unlimited", **Then** the save is refused with a reason naming the offending value.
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
   movement on their event is listed with the visitor, the tenant or booth, the staff user,
   the source, the point delta and the time.
2. **Given** that history, **When** the admin filters by visitor, **Then** the listed
   movements sum to that visitor's current balance for the event.
3. **Given** that history, **When** the admin filters by tenant or by booth, **Then** only
   that organisation's movements are listed.
4. **Given** an admin of Event A, **When** they open the point history, **Then** no movement
   belonging to Event B is visible.
5. **Given** a movement recorded before a configuration change, **When** the admin opens it,
   **Then** the rule that was actually applied is shown, not the rule in force today.
6. **Given** a tenant-sourced movement, **When** the admin opens it, **Then** its payment
   proof image is retrievable and no transaction amount is shown — the figure is stored on
   the transaction, and no API returns it (FR-090).
7. **Given** a cashier who awarded points against the wrong ticket, **When** the admin debits
   the wrong visitor and credits the right one, **Then** both movements appear in the history
   as new entries naming that admin, and the original erroneous entry is still there,
   unaltered.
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

1. **Given** a gate keeper signed in on their event, **When** they scan an active ticket for
   that event, **Then** the holder is admitted and the ticket is marked used.
2. **Given** a ticket already marked used, **When** it is scanned again, **Then** the scan is
   refused and the refusal states when it was first used.
3. **Given** a ticket belonging to another event, **When** a gate keeper scans it, **Then** it
   is refused as not found — the response never reveals that the code exists on another event.
4. **Given** a revoked ticket, **When** it is scanned, **Then** it is refused as not valid.
5. **Given** anyone with no session, **When** they request a known-good ticket code from the
   API, **Then** the request is refused: there is no public way to learn a ticket's status.
6. **Given** a super admin, **When** they validate a ticket from their own console, **Then**
   it works exactly as it does today — the gate keeper's console adds a surface and removes
   none.

---

### Edge Cases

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
- **An admin lowering the minimum transaction amount below the step amount.** Zero-point
  transactions become possible (minimum Rp5.000, step Rp10.000, a Rp7.000 sale). The
  transaction MUST still be recorded with a zero-delta ledger entry, because the sale happened.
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
  anyone — only replaceable (FR-050, FR-052).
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
- **FR-061**: Brand assets MUST be readable without a credential, from a **public-read prefix**
  that is scoped to brand assets alone. The grant MUST be **read-only** and MUST NOT include
  listing: an enumerable bucket would expose every payment proof, which FR-086 forbids. Keys
  MUST be unguessable, and the content type MUST be pinned at upload so the prefix cannot serve
  markup or script from the product's own origin.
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
- **FR-066**: A tenant transaction MUST award `floor(amount ÷ step) × pointsPerStep` points,
  where `step` and `pointsPerStep` are configured per event and default to Rp10.000 and
  10 points respectively.
- **FR-067**: With the shipped defaults, Rp10.000 MUST award 10 points, Rp12.000 MUST award
  10, Rp20.000 MUST award 20, and Rp25.000 MUST award 20.
- **FR-068**: The configuration MUST carry the minimum transaction amount a cashier may
  submit, defaulting to Rp10.000.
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
- **FR-073**: The system MUST refuse a configuration whose step amount is zero or negative,
  whose points-per-step is negative, whose minimum amount is negative, whose booth award is
  negative, or whose award limit is neither "unlimited" nor at least 1 — whether that limit is
  the event default or a booth's override. The refusal MUST name the offending value.
- **FR-074**: Every event MUST have a complete, usable point configuration from the moment it
  exists, seeded with every default above rather than left partly unset.

### G. Tenant transaction capture

- **FR-075** *(revised 2026-09-02)*: The tenant workspace MUST reach its scan surface through
  a control reading "SCAN TICKET NOW", and that surface MUST open the camera on arrival
  (FR-146). It MUST NOT accept a ticket identifier entered by keyboard — the manual fallback
  this requirement previously mandated is withdrawn, with the cost recorded in FR-147.
- **FR-076**: A scanned identifier MUST be resolved against the signed-in user's event and
  MUST yield exactly one of: valid, or invalid. "Valid" means the code names an issued ticket
  of that event which is not revoked. This is deliberately a different question from gate
  validation, which has five outcomes and applies the admission window (A-07).
- **FR-077**: A valid scan MUST display the visitor's name and ticket identifier, and MUST
  disclose the registered email address only behind an explicit expand control, rendering a
  placeholder when the ticket carries no email.
- **FR-078**: An invalid scan MUST show an "Invalid Ticket" notice and MUST NOT permit the
  amount-entry step to be reached.
- **FR-079**: The transaction form MUST accept a Rupiah amount, and MUST disable submission,
  with a stated reason, while the amount is below the event's configured minimum.
- **FR-080**: The API MUST independently refuse a transaction below the configured minimum.
  The disabled control of FR-079 is a convenience, not the enforcement.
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
  the points FR-066 computes, write a ledger entry, and return the workspace to the scanner.
- **FR-086**: Recording the transaction and crediting the points MUST be all-or-nothing: a
  failure MUST leave no transaction, no ledger entry and no balance change.
- **FR-087**: A transaction at or above the minimum that the rule awards zero points for MUST
  still be recorded, with a zero-delta ledger entry.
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
- **FR-093**: That upload credential MUST be issued only to a signed-in tenant user, MUST be
  bounded in lifetime, and MUST constrain the object key, content type and maximum size it
  can be used to write.
- **FR-094**: A stored proof MUST be readable only through a time-limited credential issued to
  a signed-in staff user of the event that owns it, and MUST NOT be reachable at a public or
  guessable address. With no `event_id` column on `uploads`, the owning event MUST be **resolved**
  rather than read: for a brand asset `ref_id` is the event; for a proof the event is reached
  through the transaction. It MUST NOT be parsed out of the object key — the key exists to be
  unguessable and to select a storage prefix, and treating it as a parseable authorization record
  would make a naming change a privilege change. Now that one table holds objects under two access regimes — proofs private,
  brand assets public-read (FR-061) — **which regime applies MUST be derived from the upload's
  type in application code, and MUST NOT be stored on the row or configured in
  `master_upload_type`.** The type selects the object-key prefix at mint time and the bucket
  policy on that prefix is the actual enforcement; a stored flag would be a second source of
  truth whose disagreement with the first is silent until a payment proof is served publicly. The
  mapping lives in application code, where a database row cannot edit it.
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
  at the gate. Points move **only** through a tenant sale, a booth award, or an admin
  adjustment. Rationale: the purchase journey is guest-first and untouched by this feature,
  and wiring points into it would put a loyalty write inside the order-writing transaction
  that Principle IV keeps free of extra work.
- **FR-104**: Every change to a balance MUST be recorded as an append-only ledger entry
  carrying the visitor, the event, the point delta, the resulting balance, the source — one of
  **tenant sale, booth award, or admin adjustment** — the Tenant or Booth it came from where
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
- **FR-109**: Points MUST be scoped to an event: the balance key is (event, email). The same
  email's balance on one event MUST NOT be visible to, or affected by, another event.
- **FR-110**: An event Admin MUST be able to change any visitor's balance on their own event
  by any amount, in either direction, with no cap, no approval step and no restriction on
  magnitude. A Super Admin MUST be able to do the same on any event. No other role may adjust
  a balance.
- **FR-111**: An adjustment MUST be written as an ordinary append-only ledger entry with
  source *admin adjustment*, naming the admin who created it (FR-104). It MAY carry a
  free-text reason, which MUST be stored and displayed when given. No adjustment may exist
  outside the ledger.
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

- **FR-119**: The Admin workspace MUST be a sidebar dashboard: a persistent navigation rail
  listing the admin's sections, a content area, and a collapse control.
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
- **FR-123**: The Admin workspace MUST offer **booth management**: list the event's booths,
  create one, edit its name, code, award override (FR-070), award limit and reset period
  (FR-071) — including setting the limit to unlimited and returning to inheriting the event's
  values — deactivate it, and manage the users under it. Each override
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

### M. Leaderboard

- **FR-126**: An event MUST carry a **leaderboard duration** — a start and an end — that the
  event Admin sets.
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
- **FR-131**: Changing the duration MUST re-derive the ranking and MUST NOT alter any balance,
  any ledger entry, or any award already granted.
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
- **FR-144**: The Gate Keeper workspace MUST present the scanner as its working surface
  rather than a landing page, and MUST use the same camera-scanning component as the tenant
  and booth surfaces — one scanner, one set of camera-permission and no-camera behaviours.

### The operator surfaces (clarified 2026-09-02)

- **FR-145**: The tenant and game-master ticket screens MUST be addressed by path parameter —
  `/tenant/{ticket_code}` and `/game-master/{ticket_code}` — carrying the ticket **code**, the
  same value the QR encodes. A database id in the URL would introduce a second identifier for
  one ticket and could not be produced by a scan alone.
- **FR-146**: A scan surface MUST request camera access on its **initial render**, without a
  press. The operator arrives to a live viewfinder.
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
  ticket's **current status** with a control that admits it. The status screen MUST NOT
  admit on render — the read and the write are separate, so a refresh, a prefetch or a
  restored tab cannot admit a holder nobody scanned (FR-141, FR-143).

- **FR-152**: An operator MUST be told when something fails. Whole-operation failures —
  a sale refused, an award not recorded, a ticket not admitted, a proof that did not
  upload, a scanned code that resolved to nothing — MUST surface as a message at the TOP
  of the page. Problems belonging to a single control MUST stay beside that control.
- **FR-170**: A ticket MUST have been ADMITTED at the gate before it can earn anything.
  A tenant sale and a booth award MUST both refuse a ticket in any other state, and MUST
  refuse it at the SCAN as well as at the write, so no operator is shown a form over a
  visitor who cannot be served. The refusal MUST be a conflict naming the entrance, never
  the "not recognised" answer an unknown code gets — the visitor is present and holding a
  valid ticket, and the operator's next action is to send them to check in. A refused
  award MUST NOT consume the visitor's allowance at that booth. Ticket state MUST be a
  seeded lookup (`master_ticket_status`), not a free string.
- **FR-173**: The leaderboard MUST match its design. The podium MUST sit on its own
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

  The switch OFF MUST return the booth to inheriting ALL THREE event values, and the controls
  MUST be visibly inert in that state rather than hidden — an admin has to be able to see what
  they would be setting. The switch ON MUST require a Point value; the Limit may stay empty.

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
  and phone for contact only (A-19, FR-181), an active/inactive state (FR-011) and a `deleted_at`
  that is a THIRD, distinct state (FR-192). Bound to exactly one scope, so one person holding roles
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
- **Event Point Settings**: Per event. Carries the step amount and points-per-step of the
  tenant rule, the minimum transaction amount, the default booth award, and the maximum awards
  one booth may grant one visitor.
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
- **SC-005**: The awarded points equal `floor(amount ÷ step) × pointsPerStep` for 100% of
  transactions, verified at submission time by a test that knows the amount it submitted —
  not reconstructed afterwards from stored data, since the amount is never stored (FR-090).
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
- **A-23**: With the shipped defaults the minimum transaction amount equals the step amount, so
  no sale can award zero points. FR-087 exists for the configuration in which an admin sets a
  minimum below the step, which is permitted.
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
- **A-32**: An adjustment's reason is **optional**, not mandatory. "Change the point as it
  please" was an explicit answer against gating the admin, and `created_by` is the stated
  accountability mechanism. The reason field exists and is displayed when supplied (FR-111),
  so an organiser can require it by convention without the system refusing work at 2am when
  someone is fixing a queue.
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
- Threshold, tiered and bonus point rules, and per-transaction point caps — the rule is the
  multiple of FR-066 and nothing else.
- A tenant-side equivalent of the booth award limit (A-06).
- One user attached to several tenants or booths (A-25).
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
| User management — list (FR-182, FR-191) | `1383-1499`, `2210-4079` *(supersedes `1383-1499`; adds the username column)* |
| User management — create wizard (FR-190, FR-194) | `1432-8111`, `1439-3304`, `1439-1987`, `1432-12785`, `1439-3886`, `1439-818` |
| User management — edit (FR-193, FR-195, FR-196) | `2210-2783`, `2210-3155` *(supersede `1610-4849`)* |
| User management — delete (FR-192) | `1610-5384` |

**API field reference**: `API_Contract_Tenant.pdf` — tenant login and tenant transaction.
Field-level only; see A-10 and A-11.
