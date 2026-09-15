# Quickstart: Event-Scoped RBAC, Tenant & Booth Point Capture

**Feature**: [spec.md](./spec.md) · **Plan**: [plan.md](./plan.md) · **Contracts**: [contracts/http-api.md](./contracts/http-api.md)

How to run this feature and prove it works. Implementation detail belongs in `tasks.md`; this is
the run-and-validate guide.

---

## Prerequisites

The runner does not own the infrastructure — start it first. This feature adds one node to the
stack (spec D-04, A-16); everything else is what the repository already needs.

```bash
# Postgres, Redis, Mailpit and the object store. Mailpit is not optional — the delivery
# specs read real messages off it (spec 016), even though THIS feature sends no mail.
REDIS_PORT=6380 docker compose up -d postgres redis mailpit objectstore
docker compose run --rm migrate up
```

**Node must be on `PATH` for the acceptance tier, and only that tier** (FR-078, research R40).
Playwright's binary has a `#!/usr/bin/env node` shebang; under Bun its TypeScript transform never
engages, so the suite dies parsing `playwright.config.ts` with a syntax error pointing at a
perfectly valid type annotation. Everything else in the frontend needs only Bun.

## Seed an operator population

There is no invitation flow and no email (FR-041, A-17), so every account is created directly and
its initial password is shown exactly once. Bootstrapping order matters:

1. **Super Admin** — migrated from `admins` by `000019`, keeping its bcrypt hash and email. No
   manual re-enrolment (FR-012); sign in with the credentials that worked before.
2. As Super Admin → create an **Admin** on the event (`POST /api/v1/super-admin/admins`). Note the
   username and initial password; they are not retrievable afterwards (FR-045).
3. As that Admin → create a **Tenant** and a **Booth**, then a user under each. Note each
   username and initial password.
4. The event's point configuration already exists, seeded complete (FR-074): step Rp10.000,
   10 points per step, minimum Rp10.000, default booth award 10, default award limit 1.

## Run it

```bash
cd backend && go run ./cmd/api          # API from source, per the repo's own convention
cd frontend && bun run dev              # iteration only — never the gate
```

Sign-in surfaces: `/tenant`, `/game-master`, `/admin`, `/super-admin`. **Every role signs in with a
username and password, Super Admin included** (FR-007, FR-016) — *revised 2026-09-08; this said the
Super Admin used an email and cited FR-017, which is withdrawn*. An address presented to any
surface is refused, disclosing nothing (FR-018). No surface offers a context chooser — each
username resolves to exactly one scope (FR-022).

**Camera access requires HTTPS** (spec D-05). On `localhost` browsers treat the origin as secure,
so the scanner works in development; any other host needs TLS or the camera silently never opens.

---

## Validation scenarios

Each proves a specific requirement. Run them in order — later ones depend on data the earlier
ones create.

### 1. Role separation holds (US1)

Sign in as the tenant user, then request `/game-master` directly. **Expect**: refused, with no
game-master content transmitted (FR-037). Repeat signed out against every staff prefix: sent to
that workspace's sign-in without protected content.

Then, as the Admin, deactivate the Tenant. **Expect**: its user's *next* request is refused —
no window in which the old credential still works (FR-031, SC-011).

### 2. A sale credits points (US2)

As the tenant cashier: scan (or key) a ticket for your event → enter **Rp25.000** → attach a
JPG under 5 MB → "SEND & GIVE POINTS" → "Sure, let's go!".

**Expect**: exactly **20 points** credited (`floor(25000 ÷ 10000) × 10`), the success message, and
a return to the scanner (FR-067, FR-085, FR-088).

Then check the database:

```sql
-- The ledger recorded it, naming the tenant and the cashier.
SELECT source, delta, balance_after, tenant_id, created_by FROM visitor_point_ledger
 WHERE email = 'ana@x.com' ORDER BY created_at DESC LIMIT 1;

-- The amount IS stored, in exactly one place: tenant_transactions.amount (FR-090, revised
-- 2026-09-02). It must NOT have been copied onto the ledger entry, which is a points record.
\d tenant_transactions
```

**Expect**: an `amount` on `tenant_transactions` and **nowhere else** — not on
`visitor_point_ledger` (FR-104), and not in any log, metric or trace (FR-090's unchanged half).
*Revised 2026-09-08: this said "no `amount` column, on that table or any other", which was true
until FR-090 was revised on 2026-09-02 and Principle XI amended to v7.0.0.*

### 3. There is no minimum, and malformed amounts are still refused (FR-068 withdrawn, FR-080)

*Inverted 2026-09-09. This scenario used to prove the API refused a sale below the configured
floor. FR-068 is withdrawn, so it now proves the opposite — and the malformed case it always
implied is now the only refusal left.*

`POST /api/v1/tenant/transaction` three times, bypassing the browser:

| `amount` | Expect |
|---|---|
| `1` | **`201`.** Accepted and recorded. Whatever it earns — probably nothing — is a zero-delta ledger entry (FR-087), not a refusal |
| `0` | **`400`.** A data-validity refusal, not a business floor |
| `-5000` | **`400`.** Same refusal, same reason |

**Also check the scan.** `GET /api/v1/tenant/scan/:ticket_code` must NOT return
`min_transaction_amount`. A response still carrying it means the handler still reads the settings
row it no longer needs.

### 4. An invalid ticket goes no further (FR-078)

Scan an unknown code, a `REVOKED` ticket, and a valid ticket belonging to a **different event**.
**Expect**: the amount step unreachable all three times. The unknown code and the other event's ticket
read **"Ticket not recognised"**, naming the code — indistinguishable, as FR-142 requires. The revoked
ticket reads **"Not checked in yet"**: FR-170's admission check refuses it by the same branch as an
unadmitted one (`409012`). *(Corrected 2026-09-14: this said "Invalid Ticket" all three times — a phrase
no surface has used since the notice became a toast; FR-078 is aligned to match.)*

### 5. The booth limit counts tickets, not people (US3, A-34)

With the booth's `award_limit` at 1:

| Do this | Expect |
|---|---|
| Award ticket A once | credited |
| Award ticket A again, same booth | refused, naming the limit; ticket still resolves as **valid**; no ledger entry (FR-100) |
| Award ticket A from a *different* booth | credited — the limit is per booth |
| Award 5 tickets sharing **one** holder email | 5 awards, all landing on that one balance |
| Award 5 tickets with **5 different** emails | 5 awards, one on each balance |
| Set the booth's limit to unlimited, re-award ticket A | credited every time |

The last two rows are the multiplier accepted in A-34: the limit bounds a ticket, not a person.

### 6. Points survive the purchase journey untouched (FR-103, SC-017)

Take a ticket whose holder has earned points. Cancel or expire its order.
**Expect**: the balance and the ledger are **byte-for-byte unchanged**. Quota restoration touches
inventory; it does not touch points. This is also why `guest-purchase.spec.ts` and
`free-registration.spec.ts` must pass **unmodified** — that they still pass is the evidence.

### 7. The leaderboard is a cache, not a second truth (FR-136 to FR-139)

```bash
redis-cli -p 6380 FLUSHALL          # discard every derived total
```

**Expect**: the ranking returns the *identical* order, differing only in latency (SC-022).

```bash
docker compose stop redis
```

**Expect**: sales, awards and adjustments all still commit and appear in the ledger; only the
ranking read degrades (SC-023, FR-137). Restart Redis and run
`POST /api/v1/super-admin/points/reconcile` — **expect 0 differences** (SC-024).

### 8. An admin can fix a mistake, and it shows (US6)

As the Admin, adjust a balance by `-20` with a reason. **Expect**: a new ledger entry naming you,
the original erroneous entry still present and unaltered (FR-112), and the ranking re-derived to
match (FR-113).

### 9. Booth management, end to end (FR-186 to FR-188)

Sign in as the event Admin and open **Booth Management**.

| Do this | Expect |
|---|---|
| Read the list | Booth, booth number, a status **badge**, and a View link. **No award, no limit, no points total** anywhere on it (FR-124) |
| Pick **Inactive** in the status filter | only deactivated booths, the address carries `?status=inactive`, and the pager's **total** matches the rows — not the unfiltered count |
| Type a status the control cannot produce, e.g. `?status=nonsense` | the unfiltered list, not an error. A filter is a view; a stale bookmark must not become a broken page |
| **Add Booth** | a dialog asking for a name and nothing else. **No code field** — the booth number is generated |
| Leave **Use Special Points** off and create | the booth inherits all three event values; its detail header carries **no override flag** |
| Edit it, switch **Use Special Points** on, set `Point` 200 and `Limit` `5 / Daily` | saved as `award_override 200`, `award_limit_mode FIXED`, `award_limit 5`, `award_period DAY`; the header now flags the override |
| Edit again, clear the `Limit` number, save | `UNLIMITED` with no number. **Not `0`** — zero is refused, and an empty box is what unlimited looks like |
| Switch **Use Special Points** back off, save | all three return to inherited **together**, and the flag disappears (FR-187) |

Then award a visitor at that booth from the game-master surface and return to
**`/admin/booths/:id` → Activity**:

| Do this | Expect |
|---|---|
| Read the tab | one row per award — visitor handle, email, points — newest first |
| Remove a row | a confirmation naming the visitor and the points; then the row is gone and the visitor's balance and leaderboard position both drop by that amount |
| Read `GET /admin/ledger` for that visitor | **two** entries, not zero: the original `BOOTH_AWARD` untouched, and an `ADMIN_ADJUSTMENT` of minus the award naming you. Principle XI never edits, and Principle XII requires both to stay visible |
| Remove the same award again (replay the request) | `409`, and the ledger does **not** grow. The refusal comes from the unique index, not from a check someone remembered to write |
| Award the **same ticket** at the **same booth** again | still refused by the booth's limit, exactly as before the removal. The claim on the allowance was not released — reversing points is not a claim the visitor never played (FR-186) |
| Open **Team & Access** | the booth's staff, read-only: staff member, email, phone. No create, no reset, no deactivate, and **no link to a page offering them** (FR-182) |
| Try `/admin/booths/:id/users` directly | a 404. That page is deleted; the API endpoint behind it is not |

**Read the words on every screen.** The design this was built from carries three pieces of tenant
copy on booth screens — a title reading "Tenant Management", a description ending "interacting
with this tenant", and a name field labelled "Tenant Booth". All three are wrong and none of them
would fail a test that only checked behaviour.

---

### 10. User management, end to end (FR-189 to FR-197)

Sign in as the event Admin and open **User Management**.

| Do this | Expect |
|---|---|
| Read the list | full name, username, role, assignment, email, phone, last active, status. **No event column** — an Admin's list is one event by definition |
| Read an **Admin** row | assignment is absent. An Admin is bound to an event, not to a tenant or booth (FR-005) |
| Read the cards above the table | **three**: Admin, Tenant, **Game Master** — the canonical role name, not the design's "Booth Op." — counted within your own event. No Super Admin card on this screen, and no Gate Keeper card on either (FR-191) |
| Deactivate an account, then re-read its card | the count drops by one. Delete another, and it drops again — a deleted account is counted nowhere, and neither is a deactivated one |
| Search a user by their **username** | **no match**, deliberately. The box searches full name and contact email only, and its placeholder says so (FR-191, FR-174) |
| Search that same user by full name, then by contact email | both match |
| Look at another Admin's row controls | edit and delete **unavailable** (FR-189) |
| `PATCH` that same Admin directly, bypassing the screen | refused. The greyed button is a courtesy; the refusal is the rule (Principle X) |
| Look at your OWN row | edit **available**; delete and deactivate **not**. The only Admin on an event must not be able to remove the event's administration |
| **Add User** | a 4-step wizard: Basic Info → Role & Access → Account Settings → Confirm. The role picker offers **Tenant, Game Master, Gate Keeper** — no Super Admin, and no Admin (FR-190) |
| Type a username already used on **another** event | refused, naming the collision. Usernames are unique system-wide (FR-009), so the clash is usually with an account you cannot see |
| Pick **Game Master**, then continue without naming a booth | cannot proceed. A tenant-or-booth role with no assignment has no destination to write (FR-195) |
| Pick **Gate Keeper** | **no** tenant or booth selector appears at all — the role is held on the event (FR-005) |
| Reach **Account Settings** | the password is generated and shown **once**, 12 alphanumeric characters (FR-036a), under a **red warning** that it will not be shown again. **Next stays refused until you copy it**, and rerolling refuses it again (FR-210) |
| Finish the wizard | the dialog **closes** and a toast reads "User created" over "`<username>` can sign in now." There is no screen after Confirm, and the password is not repeated — the username is not news either, you typed it (FR-194, FR-210) |
| Press **Add user** again | the wizard opens on **Basic Info**, empty. Nothing of the account you just made survives into the next one |

Then open the row you just made and press **Edit**:

| Do this | Expect |
|---|---|
| Read the identifier field | labelled **Username** — on EVERY row, Super Admin included (FR-007, revised 2026-09-08). There is no role whose identifier field says Email |
| Try to sign in anywhere with an email address | refused, disclosing nothing about whether an account exists (FR-018) |
| Change the role to **Tenant** and name a tenant | the **same** account moves, and its username is unchanged (FR-193) |
| Replay that person's session token from before the move | refused. The move ends every session it held |
| Read the tenant Overview for anything they recorded earlier | still there, still naming them. A move re-binds the account; it does not orphan its history |
| Press **Generate New Password**, then **Cancel** | the old password still signs in, and no session of theirs ended. Generate only proposes (FR-196) |
| Press **Generate New Password**, then **Save Changes** | the new one works, the old one does not, every session they held is gone (FR-051) |

Then delete an account that has already recorded sales:

| Do this | Expect |
|---|---|
| Delete it | a confirmation naming it by **username**, whose confirm button reads **Delete** — not "Block", which is what the design draws under a title saying Delete |
| Read the list, and all three status tabs | gone from every one of them. Deleted is not Inactive |
| Try to sign in as them | refused |
| Read the tenant Overview for their sales | **still there, still naming them.** This is the assertion that proves the delete is soft. A hard delete would have failed at the foreign key instead — a louder and completely different failure |
| Try to create a new account reusing their username | refused. A deleted account keeps its identifier, because the ledger still points at it (FR-192) |

Finally, sign in as a **Super Admin** and open the same screen:

| Do this | Expect |
|---|---|
| Read the list | accounts from **every** event, with an **Event** column and an event filter. A Super Admin's own rows name no event; an Admin's names theirs |
| Read the cards | **four** — the three above, now counted across every event, plus **Super Admin** |
| Narrow to one event with the filter, and re-read the cards | the first three fall to that event's counts; the **Super Admin card does not move**, because a Super Admin belongs to no event (FR-005). A card that drops to zero here is the per-event-grouping bug FR-191 names |
| Open **Add User** | the role picker now also offers **Admin** (FR-042). Still no Super Admin — nothing creates one (FR-190) |
| Edit an Admin, and another Super Admin | both permitted (FR-197). FR-189's bar is the Admin's, not yours |
| Delete your own account | refused. Nothing in the product creates a Super Admin, so it is not recoverable |
| Try `/super-admin/admins` directly | a 404. That create-only screen is deleted; every account is made in one place (FR-182) |

### 11. Tenant pricing, both modes (FR-211 to FR-214)

Sign in as the Admin, open **Point Management** (`/admin/point-settings`).

**`MULTIPLY` — the rounding is the whole point.** Set the step to `10000` earning `10`, Apply,
then record sales as the cashier:

| Amount | Expect | Why |
|---|---|---|
| `15000` | **10 points** | one completed step; the remainder earns nothing |
| `19999` | **10 points** | still one completed step — the near-miss earns nothing |
| `20000` | **20 points** | two completed steps |

**`CONDITIONS` — the resolution is `max`, not first and not sum.** Switch the toggle, add
`> Rp20.000 → 20` and `> Rp30.000 → 30`, Apply, then:

*Operators store as ASCII symbols — `>`, `<`, `>=`, `<=`, `=`. If the screen renders `≥` or `≤`,
check the saved payload carries `>=` / `<=`: a Unicode glyph reaching the column is invisible in a
diff and breaks comparison silently.*

| Amount | Expect | The mistake it catches |
|---|---|---|
| `35000` | **30 points** | `50` means the implementation summed matches; `20` means it stopped at the first |
| `25000` | **20 points** | only one rule matches |
| `5000` | **0 points, and the sale is RECORDED** | a refusal here means the withdrawn minimum came back in a new shape |

Now **reverse the rule order on screen** (delete and re-add them the other way round) and re-run
`35000`. **Expect: still 30.** If the answer changes, order became load-bearing and FR-213 is not
implemented.

Then **clear every rule** and record `35000`. **Expect: 0 points, sale recorded, no error** — an
empty list is a configuration, not a validation failure (FR-214).

### 12. A mode switch loses nothing (FR-211)

In `MULTIPLY`, note the step and points-per-step. Switch to `CONDITIONS`, add a rule, **Apply**.
Switch back to `MULTIPLY`. **Expect**: the original two values, unchanged and in force. Switch
forward again. **Expect**: the rule still there.

This is the scenario that catches a `PUT` which omits the inactive mode's fields — the symptom is
a step amount silently reset to its default, which looks like a form bug and is a payload bug.

### 13. Apply and Discard (FR-217)

Edit any field. **Expect** the save bar to appear. Press **Discard**: the form returns to what was
saved and the next sale prices by the old configuration. Edit again, press **Apply Changes**: the
mode and the rules land together.

Record a sale **between** the edit and the Apply. **Expect** it priced by the OLD configuration —
nothing takes effect on keystroke (FR-072, FR-211).

### 14. The screen and the rail (FR-217, FR-218, FR-219)

| Check | Expect |
|---|---|
| Sidebar, MAIN MENU | Leaderboard Management, Tenant Management, Booth Management, Event Management. **No Story Management** — it has no screen (FR-218) |
| Sidebar, SYSTEM | User Management, **Point Management**, **Visitor History** |
| Sidebar anywhere | **no "Branding"**, **no "Your password"** |
| The profile card | reaches the password screen (FR-219) |
| `/admin/brand` typed directly | must not be a second live entrance to the brand controls |
| `/admin/event` | the brand controls, working exactly as they did (FR-059 to FR-064) |
| Point Management | three cards in order: Activity Base Points, Social Media Validation, Tenant Spending Tiers |
| Point Management | **no minimum-transaction field**, **no visitor-handle-prefix field** |

### 16. The migration carried existing rules across (migration 000039)

**Run this against a database migrated from a pre-`000039` state, not a freshly seeded one.** The
seeded default is the same value the bug produces, so a new database cannot tell them apart.

1. Before migrating: set an event's step to a **non-default** value — say Rp25.000 earning 5 — and
   set its `username_prefix` to something other than `user`.
2. Migrate up.
3. **Expect** `tenant_rule` to read `{"mode":"MULTIPLY","multiply":{"amount":"25000.00",
   "point":"5.00"},"conditions":[]}` and `events.username_prefix` to carry the value that was on
   the point settings row.

Both are `UPDATE`s that must run *before* the columns they read are dropped. Getting either wrong
produces a migration that reports success and silently resets every event.

### 15. Social-media settings are stored and seeded (FR-216, FR-074)

Set points-per-upload and the upload limit, Apply, reload. **Expect** both to survive. Create a
**new** event and read its settings without touching them. **Expect** both already populated —
FR-074 admits no unconfigured state.

Refuse a negative award and a negative limit; **expect** the message to name the field.

**Check the label reads "Daily Upload Limit"** (FR-216). The allowance is per day, refilling at
midnight Asia/Jakarta — a neutral label here would understate a reset that the stored value now
promises.

*Nothing here awards a point. Spec 028 owns the visitor upload flow and the atomic enforcement of
the daily cap; this feature owns only the configuration it reads (FR-216).*

### 17. Visitor History is a read-only table (FR-221)

As the event Admin, open **Visitor History** from the SYSTEM group of the rail. **Expect**: the
route is `/admin/ledger`; the page fills the workspace; the table draws six columns in this order —
`TIME`, `USERNAME` (an initials avatar beside the handle), `EMAIL`, `ACTIVITY`, `CREATED BY`,
`POINTS` — and the pager reads "Showing 1 to N of M entries" with a **Show N** size selector beside
it.

**Expect ALSO, and this half is the requirement:** there is **no Adjust control**, **no proof
button**, and **no row action of any kind**. Nothing on this screen writes.

Confirm the reversal path still exists where it moved to: a tenant sale is voided on the tenant's
Overview list, a booth award is removed on the booth's Activity list, and a sale's proof opens from
the tenant Overview (FR-184, FR-186, FR-094).

Then, still signed in, `POST /api/v1/admin/points/adjust` directly. **Expect**: it still works, with
its refusals intact (FR-110 to FR-114). The capability kept its endpoint and lost only its screen.

### 18. The `ACTIVITY` column reads as three kinds of movement (FR-221)

Arrange one page holding all three row types — a tenant sale, a booth award, and an admin adjustment
carrying a written reason.

**Expect**: the sale reads **Shopping**, the award **Game**, the adjustment **Adjustment**. The word
**Story** appears nowhere: no source produces it, and it arrives with a later spec.

**Expect the muted second line, on exactly the right rows**: the sale shows the rule in force when
its figure was produced (US6 scenario 5); the adjustment shows its reason (US6 scenario 8); the
booth award shows the label **alone**. A second line under all three means it is being rendered
unconditionally — the failure a single-source fixture cannot show you.

**Expect no money anywhere on the screen**, on any row. The applied rule is configuration an admin
typed, not the sale's amount (FR-090, Principle XI).

Change the point configuration, reload, and read the sale's row again. **Expect**: the rule shown is
the one applied at the time, not the one in force now.

### 19. The search matches a name or an address, and says so (FR-174, FR-221)

The box's placeholder MUST read **"Search by name or email"**.

Type a visitor's **username**. **Expect**: their movements, and the total above the pager agrees
with the rows — page through to the end and confirm no page comes back empty. Type part of their
**email address**. **Expect**: the same narrowing.

Now type a word that appears **only inside an adjustment's reason**. **Expect**: **nothing matches.**
The reason is displayed but no longer searched, and this is the only check that observes it — a
search test against a username passes on the old predicate too.

*Run this one against a data set larger than one page. The count and the rows are maintained by two
separate queries, and a disagreement between them is invisible on a single page of results.*

### 20. Points are adjusted from the leaderboard, in both directions (FR-223)

Open **Leaderboard** as the event Admin. Note a visitor's figure — say **900**.

From the row's `···` menu choose Adjust. **Expect** a dialog titled **Edit Visitor Points** showing
**"Current points: 900"** — the same figure as the row behind it — above two labelled fields,
**Action** (reading "Plus (+)") and **Amount**, with a required **Reason for adjustment** box beneath
them.

**Check the figure against the row, not against a total you know.** It is the in-window leaderboard
number (FR-127), which equals the all-time balance until somebody narrows the window with "Set Event
Time". On an event whose window has been narrowed the two DIFFER, and the dialog must still agree
with the row — that is the only condition under which reading the wrong one shows up at all. Press Save with the reason empty: **refused**, and the refusal names the reason
field rather than appearing as a banner.

Choose `−`, enter **500**, give a reason, Save. **Expect** the figure to read **400** — the typed
amount, deducted. Repeat with `+` and 100: **500**.

**Expect the value box to refuse a minus sign.** Direction comes from the selector and nowhere else;
`−` with `-5` has no defensible reading.

**Now do the same from the PODIUM.** Each of the top three carries a **pencil**. The design draws the
control only on table rows — the podium control is this spec's addition, because the three visitors
most likely to be disputed would otherwise be the three an admin cannot correct.

### 21. The adjustment is an ordinary ledger entry, and says why (FR-111, FR-221, FR-223)

After scenario 20, open **Visitor History**. **Expect** a row reading **Adjustment**, with the
**reason** on the muted second line beneath it, the acting admin under Created by, and the signed
delta under Points — `-500`, in the brand accent rather than the destructive colour.

**Expect nothing to have been edited or deleted.** Every entry that produced the original 900 is
still there; the correction sits beside them. Read the whole history and the deltas still sum to the
figure the board shows.

*Watch the SIGN.* The selector defaults to `+`, so an omitted click produces the opposite entry —
which is exactly what this check is for.

### 22. A closed leaderboard window does not move, and the edit still works (FR-126, FR-129, FR-223)

Set the event window to a period that has already ENDED ("Set Event Time"), then adjust a visitor by
`−500`.

**Expect**: the save succeeds, the ledger records it at TODAY's time, the visitor's balance moves —
and the **leaderboard figure does not change**. The window is measuring a period that is over.

This is correct behaviour and reads like a bug, which is why it is written down. The entry MUST NOT
be backdated to the window's end to make it count: `LastAt` is the tie-break (FR-129), and a
window-end stamp would hand that visitor the latest possible in-window instant and lose them every
tie against an equal score.

**Run scenario 20 again with `E2E_CACHE_ENABLED=false`.** The board must move by exactly the same
amount, read straight from the ledger. The ranking is the one cached surface this feature owns, so
this is the increment where both modes genuinely differ in what they exercise.

### 23. A deduction may not take a balance below zero (FR-110, FR-223)

Open the adjust dialog for a visitor whose **Current points** reads, say, **150**.

Choose **Minus (−)** and enter **200**. **Expect**: the Amount field marked invalid, the warning
*"The number of points deducted must not exceed the current total points."*, and **Save disabled**.

Now enter **exactly 150** and save. **Expect**: accepted, and the balance lands on **zero**. The rule
is *must not EXCEED* — taking a visitor back to nothing is a legitimate correction and the most
common one an organiser makes.

**Then bypass the screen.** Call `POST /api/v1/admin/points/adjust` directly with a delta more
negative than the balance. **Expect**: `400` naming the amount field. The rule is the endpoint's, not
the dialog's — a guard that only exists on screen is not a rule.

**And confirm what was deliberately NOT changed.** Void a tenant sale whose reversal takes the
visitor negative (FR-184). **Expect**: it succeeds. Voiding and removing a booth award still append
compensating negatives without checking the total — declined on 2026-09-11, because a void refused
for something that happened *after* the sale is the worse failure. **"A balance never goes negative"
is not true of this system**, and this check is what stops somebody later making it true by
"fixing" void to match.

### 24. The profile page renders the account, not the role label (FR-224)

Sign in as an event Admin and open **`/admin/profile`** — reached from the sidebar's **footer card**,
not from a rail entry. **Expect** two cards: **Profile Information** left, **Password & Security**
right, stacking to one column at phone width.

Profile Information shows **four rows: Username, Name, Email, Committee Position**. The Username row
is the one to check hardest — it is an addition to design node `1603-3433`, which draws an email
address where the identity sits because it predates 2026-09-08, when the Super Admin's email stopped
being a credential (FR-007). A profile page that cannot tell you your sign-in name is the defect
this row prevents.

Above the rows: the avatar initials, the display name, and a sub-line carrying the **scope** — the
event's name. Now sign in as the **Super Admin** and open `/super-admin/profile`. **Expect** the
same page, and **no sub-line** — a Super Admin acts on no single event. Expect no blank where a
value should be, and no invented event name.

Finally, find or make an account with **no email address** (the column is nullable and contact-only,
A-19). **Expect** the Email row to read a **plain hyphen `-`**, not an empty cell, not "Not set" and not an em dash — FR-205 fixes one placeholder glyph across the feature and forbids the em dash by name. Check it carries `aria-label="not recorded"`: neither glyph announces itself, so without the label the row reaches a screen reader as silence. The **Last changed** row keeps "Never changed" and must NOT become a hyphen: a NULL there is a fact, not an absence (FR-226).

---

### 25. "Never changed" is a state, not a blank (FR-226)

Open the profile of a **freshly created** account. **Expect** the Password & Security card's **Last
changed** row to read **"Never changed"** — never a blank, never the account's creation date.

That string is a fact: it says the account still holds the password its creator generated and handed
over (FR-043). Filling it in from `created_at` would look tidier and would destroy exactly that
signal.

Now change that account's password and reload. **Expect** a date.

**Then do it the other way.** As an admin, **reset** a different user's password through user
management (FR-051), then open that user's profile. **Expect** the date to have moved. FR-226 says
*every* write to `password_hash` stamps the column — the self-service path and the reset path both.
Stamping one and not the other produces a profile that says "Never changed" about an account
re-credentialled this morning, and only this half of the check catches it.

---

### 26. The change happens in place, and the dialog tells the truth (FR-225)

On `/admin/profile`, press **Change Password**. **Expect** the section to **expand in place** — no
navigation, and the chevron turns. A row that navigates is the failure this checks.

Inside: **Current password**, typed and masked, and **New password**, **readonly and already
generated**, with a **reroll** control and a **copy** control, under the destructive-toned warning
*"Ensure you copy this password. It will not be shown again."* (FR-210). **Expect that you cannot
type in the new-password field** — this is FR-196's mechanism, on its third caller.

Press reroll. **Expect** a different value.

Press **Save**. **Expect a confirmation dialog first**, and **read its words carefully**: it must say
the password changes and that **other devices** are signed out. It must **NOT** say you will need to
sign in again. That was the wording originally requested and it was corrected on 2026-09-11, because
it describes a system this is not.

Confirm. **Expect a TOAST** reading *"Password changed"*, saying that other devices are signed out
and that you are still signed in here — and **expect the section to close itself**. An inline
confirmation would be unmounted by that close, and a section left open would show a freshly
generated password that is not the one your account now has.

**Expect** the change to succeed **and this session to keep working** — navigate somewhere
else in the console without signing in again. That is FR-050's *"every **other** session"* made
observable, and it is the half an implementation can silently get wrong in either direction.

**Then prove the other half.** In a second browser context signed in as the same account, make any
request. **Expect** it refused. Without this, the check above is satisfied by an implementation that
ends no sessions at all.

**And one thing that must NOT happen.** A session created BEFORE `password_changed_at` must still
authenticate. Nothing may compare a session's age to that column: Principle XIII admits exactly one
revocation mechanism — deleting the row — and a timestamp used as a cutoff would be a second one. It
would look like a security improvement and pass every other check here.

---

### 27. The old password screens are dead ends (FR-227)

Navigate directly to **`/admin/password`** and **`/super-admin/password`**. **Expect** the site's
404 inside the console chrome — the shape `dead-ends.spec.ts` already owns — not a working form.

**Expect** the Admin's footer card to point at `/admin/profile`, and the Super Admin's rail to have
**no "Your password" entry**, its footer card carrying the link instead.

Check these together rather than separately: the deletion and the retarget are one change. Ship the
deletion alone and the footer card — the only route to the password screen since FR-218 — becomes a
404.

**What is still missing, deliberately.** Sign in as a **Tenant**, **Game Master** or **Gate Keeper**.
There is no profile page and no password screen, before this change or after it. FR-050 remains
unsatisfied for three of the five roles, and their accounts are re-credentialled only by an admin
reset. This is recorded in Out of Scope, not overlooked — confirm it is still true rather than
assuming the profile work covered it.

---

### 28. A global fee reaches an event created AFTERWARDS (FR-228, SC-026)

`resetDatabase` truncates `fees`, so nothing is global until you make it so — seed the global fee
**first**, then create the event.

As the Super Admin, on `/super-admin/fees`, create `PPN` **PERCENT 11** with **no event**. Now create
a **new** event, give it a ticket type, and book on it as a guest.

**Expect** the order's breakdown to carry the `PPN (11%)` line and `total_amount` to be
`subtotal + 11%` — on an event that did not exist when the fee was created, and whose own Fee tab is
empty.

This is the whole case for the two-scope model over the per-event-copy model it superseded, and no
pre-existing scenario can catch it: under the superseded model this event would have charged its
subtotal alone.

**Then check the empty state reads correctly.** Open that event's **Fee tab**. **Expect** the global
row, marked read-only, and an event-fee list that is **empty without being presented as an error**.
An empty fee list is a priced state — a free or invitation-only event has one.

---

### 29. Two events price the same basket differently (FR-228, SC-026)

Give event A an event fee `Service PERCENT 5` and event B none. Book the **same** ticket quantity on
each.

**Expect** A's order to carry the globals **plus** `Service (5%)`, and B's to carry the globals only.
**Expect** neither order to carry the other's line.

**Now try to break it two ways, and expect both to be refused.**

1. Create a **second global** fee named `PPN`. **Expect a refusal.** Without the partial index
   `UNIQUE (name) WHERE event_id IS NULL` this **succeeds** — a composite `UNIQUE (event_id, name)`
   constrains nothing, because `NULL` is never equal to `NULL` — and from that moment every event in
   the product double-charges PPN. This is the single most consequential assertion in the increment.
2. On event A, create an **event** fee named `PPN`. **Expect a refusal.** No index can reject this:
   the two rows legitimately differ in `event_id`. It must be refused at write time, or the order
   carries two `PPN` lines and `order_fees` freezes the double charge permanently.

---

### 30. The Admin runs their event and cannot overreach (FR-229, FR-230, FR-231, SC-027)

Sign in as an event **Admin**. **Expect** to land **directly on the event detail** — no list, no
event picker (FR-232).

**On the page:** summary cards, then the tabs. **Expect** a **Fee tab that is present** — the earlier
decision to withhold it was superseded — showing global rows **without controls** and the event's own
rows editable. **Expect NO delete control in the header.**

**Now go around the screen, because absence from markup proves nothing about access.** With the
Admin's own credential, call the API directly:

- `DELETE` the event, **naming the Admin's own event id**. **Expect a refusal.** Using their own id
  is what makes this a permission check rather than a cross-event scoping check.
- `PATCH` and `DELETE` a **global** fee id. **Expect refusals.**
- `POST /api/v1/admin/fees` with an `event_id` in the body. **Expect a refusal**, not silent
  ignoring — the scope comes from the credential (Principle XIII).

**Then the two new pages.** `/admin/orders` and `/admin/attendees` render as `DataTable`s with **no
event column and no event filter**. **Expect** the Admin's sidebar to carry both under MAIN MENU
(FR-218, amended).

**And the tab must be in the URL.** Open the Tickets tab, copy the address, reload it in a new
context. **Expect** to land on that tab. Without this, `/admin` redirecting to the detail page
(FR-222) puts the Admin's entire workspace behind one unaddressable screen.

---

### 31. Revenue counts money, not giveaways (FR-233, SC-028)

On one event, arrange **one settled purchase** and **one free registration** (`free-registration.spec.ts`
already knows how). Open the event detail's summary cards.

**Expect two labelled figures** — gross and net — and **expect both to exclude the free
registration**. A card that sums `PAID` totals books the giveaway as income: `PAID` has two origins,
and a registration is **derived** from an `order_items` line whose ticket type has
`is_visible = FALSE`, never from the status.

**Expect gross minus net to equal exactly the sum of that order's frozen `order_fees` lines** — not a
figure recomputed from the event's current fee rows, which may have changed since. Recomputing
restates history.

Check it at ~400px too: two labelled rows that stack, not two columns that collide.

### 32. The list is tickets, not bookings (FR-266, SC-037)

On one event, arrange **one settled purchase** and **one booking that is never paid for** — the same
pair scenario 31 uses. Open the Attendance Overview.

**Expect only the settled order's ticket.** The unpaid booking appears under no status position, the
"All" one included. **Expect the list's row count to equal the Total Tickets card.** Those two were
allowed to disagree until this change — the card counted holders while the list counted slots — and
the disagreement needed a sentence beneath the cards to explain it. That sentence is gone because
the gap is.

Search the unpaid booking's holder by name: **expect nothing found**, and expect that to be the
right answer. Then find the same booking on the **Orders** page. That is where a booking that has
not settled belongs, and where spec 022 FR-053's recovery route now runs.

---

### 33. Admission fills two cells and moves the row (FR-263, FR-268, SC-036, SC-038)

Sign in as a **named gate keeper** and admit one ticket. Do it through the real gate console, not by
writing the database — the write is also what invalidates the cache, so going around it makes the
setup lie.

**Expect the row to move to the top of the list**, its Scan Time to fill with the admission date
above its time, and its Scanner cell to read **that keeper's display name**. Before admission both
cells read a plain hyphen, not an empty cell.

**Run this with the cache ON.** It is the scenario that catches the defect this increment repairs:
admission used to write `tickets` and invalidate nothing, so the cached list kept serving the old
order and the old status. A sort keyed on `validated_at` makes that visible where a status badge did
not. **A green run with `E2E_CACHE_ENABLED=false` proves nothing here.**

Then admit a second ticket **as a Super Admin** from the existing console. **Expect that row's
Scanner to name the super admin**, not a hyphen. Wiring only the gate leaves every super-admin
admission looking unscanned, and a test that drives only the gate will not notice.

Finally, **revoke an admitted ticket**. Expect its Scan Time and Scanner to stay exactly as they
were: revocation moves `updated_at`, and must not move either of these.

---

### 34. The filters narrow, and the scanner list includes people who have not scanned (FR-262, FR-268, FR-269, SC-041)

Arrange **two gate keepers on one event** and have only the first admit anything.

Open the Scanner filter. **Expect both keepers to be offered** — the one who has admitted nobody is
the point of the scenario, and deriving the options from the tickets already scanned would hide
exactly the person an operator is checking on. **Expect nothing to have been fetched before the
filter was opened**, and expect typing to search on the server rather than in the browser.

Choose the keeper who has scanned: **expect only their tickets**, `scanned_by` in the address, and
**Not Checked In reading 0** on the cards — only an admitted ticket has a scanner. Reload the
address: **expect the control to show the keeper's name, not an id.**

Choose the keeper who has not: **expect an empty list**, which is a true answer rather than a
missing one.

Check the other three controls open the same way and each offers a row that clears it. On the
Super Admin's copy, confirm the event filter **searches and pages** rather than returning the whole
catalogue — its route handler discarded the query string until this increment, so scrolling it used
to repeat the same events.

---

### 35. The wording agrees with itself (FR-260, FR-267, FR-271)

Read one row and the cards above it **on the same screen**.

**Expect the badge and the card to use the same words.** Before this change a row's badge read
`USED` while the card above it read "Admitted" — two label sets in two files, which is how a screen
comes to contradict itself without anyone deciding it should. Now both read **Checked In**, **Not
Checked In**, **Revoked**, from one module.

**Expect the page heading and the sidebar entry to both read "Attendance Overview"**, and expect the
address to be unchanged — `/admin/attendees`, `/super-admin/attendees`. A rename that moved the
route would need a fresh permission row and would break every saved link.

**Expect no fourth status anywhere.** The design draws a "Not Attended" badge; the master list holds
three statuses, and nothing here invents one.

---

### 36. The date range bounds admissions, and the caption says which period (FR-264, SC-039)

Admit two tickets on **different days**, then set the header's range to one of them.

**Expect only that day's ticket**, and expect every unadmitted row to vanish — a range turns this
into a list of admissions. **Expect all four cards to narrow to the same window**, with Not Checked
In at **0** and Total equal to Checked In plus Revoked. That arithmetic looks like a bug and is not:
everything in the window was admitted.

**Expect the caption to name the period** — the applied range as a compact pair, or the current month
when none is applied. Expect `start_date` and `end_date` in the address, and expect clearing the
range to restore the full list and drop both.

Open the picker: **expect presets in a column to the left of the calendar** — today, yesterday, this
week, last week, this month, last month — with this week running Monday to Sunday and this month the
1st to its last day. Expect a preset click to set the range immediately.

Then open the **event form**, the **ticket dialog**, the **package dialog** and the leaderboard's
**event-time dialog**. All four now render the same merged component. **Expect each to behave exactly
as it did before** — this increment deleted two pickers and put one in their place, and a regression
here is a date field on a form nobody asked to change.

---

*Scenarios 37–40 — increment 2026-09-14: refusals stay on the scanner, and earning ends with the
leaderboard (FR-146, FR-151, FR-274, FR-275). Design in [plan.md](./plan.md), research Decisions 28–33;
shapes in [contracts/http-api.md](./contracts/http-api.md). Each of 37, 38 and 39 is a bugfix: **run it
against the unfixed build first and watch it fail**, or it proves nothing (Principle VIII).*

### 37. A ticket the gate cannot admit never opens the ticket screen (FR-151, US8 §2, §4, §7)

Sign in as a gate keeper. Issue three tickets for their event: one whose ticket type's admission window
opens **tomorrow**, one already admitted, one revoked. Scan each with a real camera feed.

**Expect to stay on `/gate-keeper` every time**, with the address carrying
`?refused=<reason>&code=<code>` (and a `t` change marker that differs on every refusal) and a toast at the
top:

- the future ticket — **"not valid yet"** and its window, day-first (`20 Sep 2026, 09:00`);
- the used ticket — **when** it was used;
- the revoked ticket — that it is not valid.

**Expect `/gate-keeper/<code>` never to render for any of them.** Against the unfixed build the first
two render the old status panel — that is the defect.

Read the API directly: `GET /api/v1/gate/tickets/<code>` returns `refusal` (`NOT_YET_VALID`,
`ALREADY_USED`, `REVOKED`) and `admits_from` / `admits_until` for all three, and `admissible: false`.

### 38. The gate ends the way the till does (FR-151, FR-146, US8 §1)

Scan an admissible ticket. **Expect the ticket screen with one button, "ADMIT VISITOR"**, and no status
headline. Press it: **expect a confirmation dialog** — a shield, the visitor's name, "Not anymore" and
"Sure, let's go!" side by side. Press "Not anymore": **expect nothing admitted** (re-read the API:
`refusal` is still `null`).

Press it again and confirm. **Expect a green "Success!" dialog with no button**, and after **3 seconds**
expect `/gate-keeper` with **"SCAN TICKET NOW" showing and the camera light OFF** — even though the
permission is already granted. Before this increment the gate reopened the camera on arrival.

Then race it: open the same admissible ticket's screen in two tabs, admit in the first, confirm in the
second. **Expect the second to land on `/gate-keeper` with the "already used" toast naming a time** —
not an RFC3339 string in a toast on the ticket screen.

### 39. A refused QR held up to the camera is read once, not in a loop (FR-274)

On `/tenant`, with the camera permission granted, hold a QR for a code that is **not a ticket** in front
of the camera and **keep it there**. (The acceptance rig does this with a looping fake camera feed.)

**Expect exactly one "Ticket not recognised" toast**, not a stack of them, and **expect the viewfinder
to stay open**. Watch the network panel: **expect one request for that code per ~3 seconds — and expect the
second one to arrive**, not one per round trip and not none at all. A scanner that makes one request and
then goes quiet has stopped reading; that is a broken camera, not a fixed loop (SC-044). After 3 seconds the toast may update in place; **expect it not to flash or re-stack**.

Now swap in a **valid** ticket within those 3 seconds. **Expect it to be read immediately** — only the
refused code is being ignored.

Repeat on `/game-master` and `/gate-keeper`. The Super Admin console's scanner closes after every read
and is unchanged.

### 40. Nobody earns outside the leaderboard window (FR-275, US2 §12, US3 §12)

As the event admin, set the leaderboard window to one that **ended an hour ago** ("Set Event Time", or
`PUT /api/v1/admin/leaderboard` with `from`/`to`). Admit a ticket at the gate.

- **At the till**, scan it. **Expect to stay on `/tenant`** with a toast saying the leaderboard has
  **closed** and naming the window — start and end. Then scan a QR that is **not a ticket**: **expect
  "Ticket not recognised"**, not "points have closed" — an invalid scan reads as invalid whatever the
  window (FR-078, FR-275's precedence); the API answers `404`. `GET /api/v1/tenant/scan/<code>` answers **`409` / `409016`** with
  `{from, to}` in `data`.
- **At a booth**, same scan, **same answer**. `POST /api/v1/game-master/award` answers `409016` and writes
  no ledger entry.
- **Reopen the window** and award once. **Expect the award to succeed** — the refused attempt consumed
  none of the visitor's allowance at that booth.
- **Set a window that opens tomorrow** and scan again. **Expect `409015`** and "not open yet".
- **Clear both bounds.** Expect scanning to work — an event with no window is never refused.
- While the window is closed, **adjust the visitor's points from the leaderboard**. **Expect it to
  succeed** and the balance to move — adjustments are exempt.

**The boundary is pinned in Go, not here**: scan with the window open, close it, then submit — refused
(`internal/points/leaderboard_window_test.go`). The acceptance rig has no clock control, so a
seconds-wide window in a browser run is a flaky test, not a stricter one.

**Expect the ticket type's admission dates to make no difference at the till or the booth.** Move them
into the past after the ticket is admitted: the sale still goes through while the leaderboard is open.

---

*Scenarios 41–42 — increment 2026-09-15 (FR-259, FR-196; research Decisions 34–36). Both are fixes:
run each against the unfixed build first and watch it fail.*

### 41. The Copy link label stays "Copy link" (FR-259)

As an event admin, open **Event → Tickets**. On a registration-only ticket, open the row menu and press
**Copy link**. **Expect the "Ticket link copied" toast.** Open the same row's menu again. **Expect "Copy
link" with the copy icon** — not "Link copied", and not a tick — and expect the same after copying a
second time and after a refused copy (open the console over plain `http://` on a LAN address to refuse
it).

### 42. The edit dialog's password is the wizard's control, and saving waits for the copy (FR-196)

Open **User Management**, press **Edit** on an account.

- **Expect no password** and a "Generate new password" button. Change only the phone number and
  **expect Save Changes to work in one press** — no copy is asked for when no password is proposed.
- Open Edit again and press **Generate new password**. **Expect the create wizard's control**: the value,
  a reroll button, a **Copy password** button, and the warning "Ensure you copy this password. It will not
  be shown again." **Expect Save Changes to be disabled.**
- Press **reroll**, then copy. **Expect Save enabled.** Press reroll again: **expect Save disabled again**
  — the copied password is no longer the one that would be saved.
- Copy, and save. **Expect the dialog to close and a "Password changed" toast naming the username, with no
  password in it**, and **no banner on the roster repeating the password** *(Decision 36, flagged)*.
- Sign in as that account with the copied password. **Expect it to work**, and the old one to be refused.

---

*Scenario 43 — increment 2026-09-15 (FR-276; research Decisions 37–38).*

### 43. The sign-in password can be shown, and is hidden again on submit (FR-276)

Open any workspace's sign-in screen (`/tenant/login`, `/admin/login`, …). Type a username and a WRONG
password.

- **Expect the password masked**, and an eye button at the right edge of the field named **"Show
  password"**. Press it: **expect the password readable** and the button named **"Hide password"**. Press
  it again: masked. **Expect the eye button never to submit the form.**
- Show the password, then press **"Let's get started!"**. **Expect the refusal message — and the password
  masked again**, with the button back to "Show password". A refused sign-in must not leave a readable
  password on the screen for the next person.
- On a phone, show the password while typing. **Expect no capital letter inserted at the start and no
  autocorrection** of what was typed.
- **Expect a password manager to still offer and fill the saved credential** in either state.
- Open the profile page's password card: **expect "Current password" unchanged** — no eye button there.

---

## The gates

```bash
cd backend && ./scripts/test.sh ./...   # Go: unit + database-backed
cd frontend && bun run test:unit        # TypeScript: logic + components
cd frontend && bun run test:e2e         # the acceptance gate — builds and serves the build
```

The acceptance run rebuilds the frontend every time and serves the artifact, not a dev server, so
it cannot pass against source you have since edited. Expect a build before the first scenario and
a line naming what the run used.

**Who runs what** (Principle VIII, amended 2026-09-08 in constitution v8.1.0): an implementing
agent runs the specs covering the feature it changed, and says which. The **full** run below — both
cache modes and both throttling modes included — is the maintainer's. A scoped pass is evidence
about that feature and nothing else, and must not be reported as the acceptance gate.

**Both modes of both switches must pass** (Principles VII and IX):

```bash
E2E_CACHE_ENABLED=false bun run test:e2e     # the cache kill switch, actually verified
E2E_RATE_LIMIT_ENABLED=false bun run test:e2e
```

Scenarios whose whole subject is a throttle refusal skip themselves in the disabled run; every
other scenario runs in both.

**New spec files need their own `CLIENT_SUBNETS` entry** in `frontend/__test__/support/env.ts`.
The map ends at `profile: 28`; this increment adds **`"event-fees": 29`** and **`"admin-event": 30`**
*(updated 2026-09-11)*, and the Attendance Overview adds **`"attendance-overview": 31`**
*(2026-09-14)*. Reuse an existing identity and an unrelated scenario starts failing with
"Too many attempts." Scenarios 37–40 extend existing files (`gate-keeper.spec.ts`,
`operator-scan.spec.ts`, `tenant-pos.spec.ts`, `booth-awards.spec.ts`) and need **no new entry**.

## What to check before calling it done

- [ ] `guest-purchase.spec.ts` and `free-registration.spec.ts` pass **unmodified**.

      *Re-verified 2026-09-11 against FR-228, having been predicted otherwise.* The plan expected
      the guest journey to need editing once fees became event-scoped. It did not: `createFee` gained
      an OPTIONAL `eventId`, so the existing call still creates a GLOBAL fee, and a global fee prices
      a booking exactly as every fee did before the change. 36/36 green, untouched.

      **The prediction was wrong in an instructive direction.** "The covered flow must change" is the
      right instinct — but the behaviour that actually changed is one no existing scenario could
      reach, because none creates a fee BEFORE the event it must apply to. That is why FR-228 arrives
      with a new spec file (`event-fees.spec.ts`) rather than an edit to an old one.
- [ ] `admin-console.spec.ts` passes against `/super-admin` with no capability lost (SC-013).
- [ ] The acceptance suite is green in both cache modes and both throttling modes.
- [ ] `SCHEMA.md` changed in the same commit as every migration (D-02).
- [ ] Scenarios 37, 38 and 39's acceptance tests were each **seen red** against the unfixed build before
      the fix (Principle VIII). Scenario 39's failure mode was read, and it settled whether the bounce-back
      remounts the scan screen (plan, increment 2026-09-14).
- [ ] No leaderboard-window check lives in `repo.Credit` — an admin adjustment after close still succeeds
      (scenario 40, FR-275).
- [ ] `cmd/api/architecture_test.go` lists `auth` and `points`, and still passes (D-03).
- [ ] No `amount` column exists for a tenant transaction, and no log, metric or trace carries one.
