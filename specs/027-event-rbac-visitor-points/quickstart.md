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

### 3. The API enforces the minimum itself (FR-080)

Bypass the browser and `POST /api/v1/tenant/transaction` with `"amount": 5000`.
**Expect**: `400`. The disabled submit button is a convenience, never the enforcement.

### 4. An invalid ticket goes no further (FR-078)

Scan an unknown code, a `REVOKED` ticket, and a valid ticket belonging to a **different event**.
**Expect**: "Invalid Ticket" all three times, and the amount step unreachable.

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
| Finish the wizard | the initial password shown **once**, generated, 12 alphanumeric characters (FR-036a). The username is not revealed with it — you typed it |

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

**Both modes of both switches must pass** (Principles VII and IX):

```bash
E2E_CACHE_ENABLED=false bun run test:e2e     # the cache kill switch, actually verified
E2E_RATE_LIMIT_ENABLED=false bun run test:e2e
```

Scenarios whose whole subject is a throttle refusal skip themselves in the disabled run; every
other scenario runs in both.

**New spec files need their own `CLIENT_SUBNETS` entry** in `frontend/__test__/support/env.ts`
(19–22 — the map currently ends at `shell-correspondence: 18`). Reuse an existing identity and an
unrelated scenario starts failing with "Too many attempts."

## What to check before calling it done

- [ ] `guest-purchase.spec.ts` and `free-registration.spec.ts` pass **unmodified**.
- [ ] `admin-console.spec.ts` passes against `/super-admin` with no capability lost (SC-013).
- [ ] The acceptance suite is green in both cache modes and both throttling modes.
- [ ] `SCHEMA.md` changed in the same commit as every migration (D-02).
- [ ] `cmd/api/architecture_test.go` lists `auth` and `points`, and still passes (D-03).
- [ ] No `amount` column exists for a tenant transaction, and no log, metric or trace carries one.
