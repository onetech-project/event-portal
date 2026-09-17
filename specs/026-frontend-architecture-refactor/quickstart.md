# Quickstart: Validating the Frontend Architecture Refactor

**Feature**: [spec.md](../023-frontend-architecture-refactor/spec.md) · **Plan**: [plan.md](./plan.md)

How to prove this refactor worked. Every scenario below maps to a success criterion and is
observable without reading the implementation — which is the point, because most of these
requirements are satisfied by things that must **not** happen.

---

## Prerequisites

The runner does not own the infrastructure. Start it first:

```bash
REDIS_PORT=6380 docker compose up -d postgres redis mailpit
docker compose run --rm migrate up
```

Mailpit is not optional — the delivery specs read the real message off it.

**Toolchain note.** `node` is not on `PATH` in this environment and `npx` is intercepted.
Prepend the runtime before any frontend command:

```bash
export PATH="$HOME/.nvm/versions/node/v26.5.1/bin:$PATH"
```

---

## The three tiers

| Tier | Before | After |
|---|---|---|
| Go unit + database | `cd backend && ./scripts/test.sh ./...` | unchanged |
| Frontend unit | `cd frontend && ./node_modules/.bin/vitest run` | `npm run test:unit` |
| Acceptance | `cd e2e && npm test` | `cd frontend && npm run test:e2e` — now against a **production build**, built by the run itself (FR-005k, FR-038g) |

**`npm test` is deliberately not defined.** Both suites end up under `frontend/`, and
leaving the name implicit produces the worst outcome — the unit suite runs, the acceptance
gate looks co-located, and nobody notices it was never invoked. Update `AGENTS.md` in the
same commit as the move.

---

## Scenario 1 — The browser never addresses the ticketing API

**Proves**: SC-001, SC-024 · **Requirements**: FR-001, FR-002, FR-005h

1. Open each public and admin route with the network panel recording.
2. Filter for the ticketing API's origin.

**Expected**: zero requests. Including the QR image, which the browser must load without
knowing the API's address.

3. Search the delivered HTML and the JavaScript bundle for the API's address.

**Expected**: no match. The address is a server-side runtime value, not a compiled-in one.

---

## Scenario 2 — The credential is unreadable, and forgery fails

**Proves**: SC-002, SC-032, SC-034 · **Requirements**: FR-006, FR-006a–g

1. Sign in as an admin. In the browser console, attempt to read the session:
   `document.cookie` and `localStorage.getItem('ticketing.admin.token')`.

**Expected**: neither returns the token.

2. From a page on a **different origin**, submit a write to an admin action while the
   admin's own valid session cookie is present.

**Expected**: rejected on origin; nothing changes. The credential is perfectly valid — it
must fail on *where the request came from*.

3. Invoke a server action directly with a crafted payload and no session.

**Expected**: refused. Being rendered onto an authenticated page authorizes nothing.

> An untested mitigation is an assumption. Step 2 is the one that matters — it is the
> exposure the cookie *introduces*, and no pre-existing test covers it.

---

## Scenario 3 — Protection happens before rendering

**Proves**: SC-003, SC-037, SC-038 · **Requirements**: FR-007, FR-008, FR-010a–c

1. Request `/admin/orders` with no session, following no redirects.

**Expected**: a redirect **in the response itself**, carrying the originally requested
path, with **zero bytes** of admin content transmitted.

2. Repeat with an expired session.

**Expected**: redirect, and the login screen states the session expired.

3. Sign in from that redirect.

**Expected**: land on `/admin/orders` — not the admin home.

4. Walk the complete guest journey — browse, book, forms, pay, settle, tickets — with no
   session cookie at any point.

**Expected**: completes. Then confirm the gatekeeper performed **zero** session reads on
public routes and did not execute at all for static assets.

---

## Scenario 4 — Order-step routing, including what must not happen

**Proves**: SC-039, SC-040, SC-041 · **Requirements**: FR-010d–f

| Given | Expected |
|---|---|
| A `PAID` order opened at the forms address | Redirect to confirmation, **in the response** — the forms screen never paints |
| A `PENDING` order with payment started, at the forms address | Redirect to the payment screen |
| An **`EXPIRED`** or **`CANCELLED`** order | **No redirect.** It stays put and explains itself. A confirmation screen here would tell a guest they bought something they did not. |
| An order opened under **another event's** address | **No redirect.** An explanatory state, so a wrong link is diagnosable rather than looking like it worked. |

Then count upstream fetches for one order-page view: **exactly one**.

> The two "no redirect" rows are the reason this scenario exists. They are defined by
> absence, and a passing happy-path suite would never notice losing them.

---

## Scenario 5 — Live payment settlement still arrives

**Proves**: SC-023, SC-021 · **Requirements**: FR-005g, FR-005c

1. Reach the payment screen and leave it open. Settle the order through the gateway
   webhook — never by writing to the database.
2. **Expected**: the page updates without a reload, and the browser never addressed the
   ticketing API.
3. Open **eleven** concurrent checkouts from eleven different client addresses.
4. **Expected**: none is refused for exceeding a per-address limit, and each sees only its
   own payment stream.

> Step 4 must be demonstrated **failing first**, against the implementation that does not
> forward the client address. This fixes a defect the refactor itself introduces, so
> Principle VIII's rule applies: a regression test never seen red proves nothing.

---

## Scenario 6 — Both cache modes, from the suite's new home

**Proves**: SC-009, SC-029 · **Requirements**: FR-037, FR-038a–e

```bash
cd frontend && npm run test:e2e
E2E_CACHE_ENABLED=false npm run test:e2e
```

**Expected**: green both ways, running the same scenarios as before the move.

Then verify the suite has not contaminated the application it now lives inside — **seven
independent checks**, because one passing run demonstrates none of them:

| Check | Expected |
|---|---|
| Unit runner | Collects zero acceptance specs **and** zero tests from any nested dependency directory |
| Type-check | Excludes the suite |
| Linter | Excludes the suite |
| `npm run build` | Green — see the warning below |
| Docker image | Contains none of the suite's files or dependencies |
| Stylesheet | Unchanged by the suite's presence |
| Version control | The suite's dependency directory and captured artefacts are untracked |

> **The build check is the one that fails.** `.dockerignore` excludes `**/*.test.ts` but
> says nothing about `*.spec.ts`, and the app's type-check includes `**/*.ts`. After the
> move the suite enters the build context — and it does not compile: `settleOrder` is
> declared with one parameter and called with two. A dormant type error becomes a broken
> production container build, reported with a message naming neither the suite nor the
> move. Fix it in step 0.

---

## Scenario 7 — Structure is enforced, not merely documented

**Proves**: SC-008, SC-014–016, SC-036, SC-017–019 · **Requirements**: FR-029–034b

Deliberately introduce each violation and confirm the commit is refused **and** that
continuous integration refuses it too:

1. A server-only helper imported into a client component
2. An admin component imported by a public route
3. A file exceeding 500 lines
4. A file exporting a second component
5. A unit test placed away from its subject
6. A reference to the API's address outside `lib/server/**`

Then confirm the exemptions hold: the generated icon data (8,785 lines) and the vendor
primitives (up to 10 exports) are not flagged.

Finally, a commit touching only backend or specification files:

**Expected**: passes with the gate doing no frontend work.

---

## Scenario 8 — Observability seam

**Proves**: SC-042–045 · **Requirements**: FR-005l–q

1. Complete a guest purchase journey with the application's log output captured.
2. **Expected**: every upstream call produced one structured record naming route, outcome,
   envelope code and duration.
3. Pick one page view and compare records from both services.
4. **Expected**: the **same trace identifier** appears in both, joinable without manual
   correlation.
5. Search the captured output for a known buyer email, holder name, phone number and
   session token.
6. **Expected**: **zero** matches.
7. Start the application with no collector configured.
8. **Expected**: starts and serves normally.

---

## Scenario 9 — Nothing a user can see has changed

**Proves**: SC-012 · **Requirements**: FR-039, FR-040

Compare before and after on the surfaces the Constitution's Critical Data Flow Rules
govern:

- The form-filling step shows the **pre-fee subtotal**; the grand total and its itemized
  breakdown appear together only on the awaiting-payment step.
- Ticket validation resolves to one of the five outcomes with the documented precedence,
  and `Used` remains irreversible.
- A ticket's date comes from its ticket type; an event's date comes from the event.

**Expected**: identical figures, identical messages, identical navigation.

---

## Scenario 10 — Hydration pays for the data once

**Proves**: SC-048 · **Requirements**: FR-005r, FR-005t

1. Open `/events` with the network panel recording and an empty cache.
2. Count the browser's requests for the event list — to any origin.

**Expected**: **zero**. The list arrived in the dehydrated cache the page shipped with. A
request to this application's own `/api/events` on first paint is the failure this scenario
exists to catch: it means the entry was stale on arrival (`staleTime: 0` surviving
somewhere) and the cold load fetched the same rows twice.

3. Repeat on `/events/[slug]/tickets` (ticket types and quota) and on the holder-forms
   screen (the gender dropdown, which must be populated in the first paint).

**Expected**: zero requests for each, and no empty select.

---

## Scenario 11 — Focus refetch, and the one screen exempt from it

**Proves**: SC-049, SC-001 · **Requirements**: FR-005r-i, FR-005t, FR-005u, FR-005g

1. Open `/events/[slug]/tickets`. Note a ticket type's remaining quota.
2. Switch to another tab. From the admin console (or the API directly, per Principle VIII's
   arrangement rule) reduce that ticket type's quota. Reduce the **quota**; do not rely on
   a booking hold, which this suite expires after 30 seconds — shorter than the freshness
   window this scenario has to outlast.
3. Wait past the freshness window, then return to the first tab **without navigating**.

**Expected**: the figure updates in place, and every request the refresh made targeted this
application's own origin — SC-001 still measures zero against the ticketing API.

4. Repeat with the quota reduced to **zero**.

**Expected**: the screen *says so* — sold out — rather than silently showing `0` beside a
button that will be refused (FR-005u).

5. Now open the payment screen for a pending order, background it, and return.

**Expected**: **no** status refetch is issued. Settlement still arrives over the held-open
stream, and it arrives once (FR-005g).

6. Open the holder-forms screen and watch the gender select.

**Expected**: it shows a loading state, then fills — **one** request to
`/api/ticket/genders`, and none on any later screen in the same session
(FR-005a-ii). The list is fetched by the browser rather than seeded by the server:
seeding a list that cannot change would cost a round trip on every navigation that
renders a form.

7. As a signed-out visitor, request an admin list handler directly, e.g.
   `GET /api/admin/orders`.

**Expected**: **401**, and no rows.

---

## Scenario 12 — A dead end is raised, not rendered

**Proves**: SC-005b · **Requirements**: FR-026a, FR-026c

1. Open an order URL whose order number does not exist.

**Expected**: the not-found screen, inside the event chrome, with a way back to the event —
and the **response status is 404**, not 200. Today both the order screen and the
confirmation screen answer 200 with an inline panel.

2. Open an order URL under an event that does not own that order.

**Expected**: the same — raised, not rendered inline (FR-026c).

3. Open an event URL for an event that does not exist.

**Expected**: the visitor group's not-found screen. Note this raise comes from the journey
*layout*, so it cannot be caught by a boundary inside that layout (research R16).

4. Stop the ticketing API and open a **valid** order URL.

**Expected**: the route's **error** state — not a 404. A transient outage reported as
permanently gone is the specific confusion FR-026c separates.

5. Enter a ticket code that matches nothing at `/tickets`.

**Expected**: the inline "no ticket with that code" result, answering **200**. This is a
search result, not a dead end, and is deliberately outside FR-026c.

---

## Scenario 13 — Admin inventory hydrates, and refuses a stranger

**Proves**: SC-051, SC-001 · **Requirements**: FR-005r-ii, FR-005r-i, FR-005t

1. Signed in as an admin, open `/admin/events/[id]` cold, with the network panel recording.

**Expected**: the ticket-type and package rows are populated in the **first paint**, and the
browser issues **no** request for either list — the server prefetched and dehydrated both
(FR-005t's 30-second window means nothing is stale on arrival).

2. Confirm every request the page did make targeted this application's own origin.

**Expected**: SC-001 still measures zero against the ticketing API. The two new handlers
reach it through the server wrapper; the browser never learns its address.

3. Check that the per-status buckets render on both ticket-type and package rows, zeros
   included, and that **no** merged "N sold" figure appears anywhere on the screen.

**Expected**: every bucket present, zeros shown rather than omitted, and no single sold
total — a merged figure is forbidden on any admin surface (Constitution Critical Data Flow
Rules, versioned by FR-042a).

4. Sign out. Request `GET /api/admin/events/[id]/ticket-types` directly, then
   `GET /api/admin/events/[id]/packages`.

**Expected**: **401** from both, and no rows. Hydration is not a way to read admin data
without a session.

5. Signed in again, request the same handler with the event id of an event that does not
   exist.

**Expected**: the upstream's own not-found answer, not an empty list. An unfiltered list
would mean the segment id never reached `event_id`.

---

## Scenario 14 — A figure that moves under an open form says so

**Proves**: SC-051 · **Requirements**: FR-005u-i, FR-005u

This is the case FR-005u was never written for, and the one worth walking by hand: the
quota field is written **absolutely**, so an admin computing a new allocation from a figure
that moved writes a wrong number with no error anywhere.

1. Open `/admin/events/[id]` and note a ticket type's remaining quota — call it *N*.
2. Open that row's edit form. Type a new quota into the field but **do not submit**.
3. In another tab, book against that ticket type as a guest, so the hold takes quota.
4. Wait past the 30-second freshness window, then return to the admin tab **without
   navigating**.

**Expected**: the row's figures refresh in place **and the row states that they changed**.
The value you typed in step 2 is **still there** — the query owns the displayed figures,
the form owns the input, and a refetch discards neither.

5. Repeat with the form open on a row whose figures did **not** move.

**Expected**: silence. Every other admin refresh stays silent, as FR-005u already requires.

6. Repeat with **no** form open on the row whose figures moved.

**Expected**: silence again — the row refreshes in place and says nothing. The announcement
is bound to the open form, not to the change.

**Why step 3 books rather than editing quota directly**: the announcement exists because
*someone else* moved the number. An admin editing it themselves already revalidates.

---

## Scenario 15 — Rendering mode is pinned, and the gate that pins it fails first

**Proves**: SC-052 · **Requirements**: FR-023a, FR-023b, FR-024f, FR-024g, FR-024h

This is the one scenario the acceptance suite cannot approximate. A prerendered shell and a
per-request render deliver identical markup to an identical browser, so there is nothing for
Playwright to assert on. The evidence lives only in the build.

**1 — The four no-read routes build static.**

```bash
export PATH="$HOME/.nvm/versions/node/v26.5.1/bin:$PATH"
cd frontend && rm -rf .next && ./node_modules/.bin/next build
```

**Expected**: `/_not-found`, `/tickets`, `/admin` and `/admin/validate` report `○`, and the
other **35** routes report `ƒ`. There is no `◐`: partial prerendering was adopted and then
withdrawn (FR-024f), because a dead end decided by an API call cannot answer 404 once a
static shell has flushed. Each fetching route still streams a shell — through `loading.tsx`
or an inline `<Suspense>` (FR-024, FR-024g) — which is a different mechanism from
prerendering one.

**2 — The machine-readable source agrees.**

```bash
python3 -c "import json;d=json.load(open('.next/prerender-manifest.json'));print(sorted(d['routes']))"
```

**Expected**: the four routes appear. Before this work the same file held exactly two
entries — `/_global-error` and `/favicon.ico` — on every build, for months, and nothing read
it.

**3 — The lint rule refuses a request-time API in the root layout.** Add `await connection()`
to `app/layout.tsx`, or re-render `RuntimeConfigScript` there.

**Expected**: `npm run lint` fails, naming the API and what it costs. **This must be
performed** — the rule was written against the original defect and shown red once; a rule
never re-exercised is a rule nobody knows still works.

**4 — The mode assertion refuses a silent change.** Introduce a request-time read into
`app/(visitor)/tickets/page.tsx` without updating the committed list.

**Expected**: the build check fails, naming the route and both modes. Updating the list is
the deliberate act that makes it pass — which is the whole mechanism.

**5 — The reverted allowlist costs nothing.** With `SERVER_ACTIONS_ALLOWED_ORIGINS` gone
from `docker-compose.yml` and the `experimental` block gone from `next.config.ts`, perform
an admin write.

**Expected**: it succeeds. The framework compares `Origin` against `x-forwarded-host` before
`host`, and the allowlist only ever *widened* that check — absent, it is at its strictest
(FR-006f).

**6 — The development fetch cache, whose setting was removed** (research R27). Run
`npm run dev`, buy a ticket so remaining quota moves, then edit any file to trigger a hot
refresh without navigating.

**Expected**: possibly stale, and nothing now mitigates it — R27 asked whether
`cacheComponents` superseded this cache, and that flag has since been withdrawn (FR-024f).
The staleness clears on navigation or a full reload, so the acceptance suite is unexposed
and the cost falls on manual development. If it proves misleading in practice,
`serverComponentsHmrCache: false` returns; that is the stated fallback, not a reversal.

---

## Scenario 16 — The gate tests what ships, and builds it itself

**Requirements**: FR-005k, FR-038g, FR-038g-i, FR-038g-ii, FR-038g-iii, FR-038g-iv — SC-055.

1. **The build is the run's own.** With no server on the suite's port, run
   `npm run test:e2e` with no arguments. The run builds the frontend before any scenario
   starts. There is no separate script to remember, and `test:e2e:built` no longer exists.

2. **It is genuinely fresh.** Edit a user-visible string — a heading on the event listing
   will do — and run the suite again with no arguments. A scenario sees the edited string.
   *This is the assertion that matters*: a reused build would show the old one, and a suite
   that tests a stale artifact is green for the wrong reason.

3. **The application's build directory is untouched.** Note `frontend/.next`'s modification
   time before the run and after it. **It does not move.** The suite builds inside
   `__test__/`, where an ignore rule keeps it out of version control — check `git status` is
   clean after a run, including `tsconfig.json`, whose one framework-written entry was
   landed deliberately at landing 30 rather than left to reappear.

4. **Throttling is on, and nothing ordinary is refused.** The default run keeps the shipped
   thresholds in force (FR-022). No guest scenario is refused with "Too many attempts" —
   not because the throttle is off, but because each spec file presents its own client
   address. Confirm by reading the run's start-up output, which states the mode.
   - To see what this fixes, undo it: give two spec files the same address, run against the
     production frontend, and watch an unrelated scenario be refused. That is the failure
     `run-local.sh` used to avoid by switching throttling off entirely.

5. **The development server is still reachable, and says so.** Run the suite with the
   development-mode switch set. It starts faster, picks up a source edit without a rebuild,
   and **prints its mode at start-up**. A report from this mode is not evidence for FR-038e
   or FR-005k — it is an iteration aid.

6. **The hand-started escape hatch still works.** Start a production frontend yourself on
   the suite's port, then run the suite. It adopts the running server and skips the build
   entirely — `reuseExistingServer` outside CI, unchanged by any of this.

7. **Nothing cites the deleted script.** A repository-wide search for `run-local` returns
   **zero** results, and the frontend environment — including the five payment sentinels —
   is defined in exactly **one** place, the Playwright configuration. Confirm too that
   `./node_modules/.bin/playwright test --list` reports the same test count with and without
   `--config=playwright.config.ts`, which is why the flag comes out of the six invocations
   that named the default configuration.

**What this scenario cannot tell you**: whether the intermittent admin navigation failure
recorded in the specification's Assumptions has recurred. It fetches its destination,
receives 200, logs nothing and never commits. If a sign-in scenario times out on
`waitForURL` while the trace shows a 200 and a `Set-Cookie`, that is the known issue and
**not** evidence about the change under review. Do not add a retry to the sign-in helper.

---

## Scenario 17 — Coverage refuses a commit, once, and leaves something to read

**Requirements**: FR-055, FR-056, FR-057, FR-059, FR-060, FR-044a — SC-056, SC-057.

1. **The floor holds.** Delete a test that covers a measured module and attempt a commit.
   The commit is **refused**, with a threshold message naming the metric that fell. Restore
   the test; the same commit is accepted. *This is the assertion that matters* — a coverage
   number nothing refuses is a number nobody reads.

2. **The suite runs once, not twice.** Watch the hook's output. There is **one** test run,
   not a plain run followed by an instrumented one, and its wall-clock is one run's worth.
   Instrumentation does not change which tests execute.

3. **The commit is not buried.** No per-file table is printed. `coverage/lcov.info` is
   written, and `git status` stays clean — `coverage/` is already ignored.

4. **The table exists when you want it.** Run the named coverage script directly. The
   per-file breakdown appears. This is the diagnosis path for step 1's refusal.

5. **Read the number correctly.** It is lines and functions over the files tests **loaded**
   — not over the tree. Confirm the trap by looking: pick one of the 138 modules with no
   test and note that it appears **nowhere** in the report. It is not counted at 0%; it is
   absent. Adding more untested modules would move this number *up*.

## Scenario 18 — A module without a test cannot be committed, and 138 already exist

**Requirements**: FR-058, FR-034 — SC-058.

1. **Shown red first.** Add a source module under `components/` with no test beside it and
   attempt a commit. It is **refused**, in a message naming the file. Add the colocated
   test; the commit clears. *A rule verified only by "lint still passes" was verified
   against its baseline, not its purpose.*

2. **The exemptions really are exempt.** Add a `loading.tsx` with no test. It does **not**
   trigger the rule — nor do `types/**`, `*.d.ts`, `scripts/` or `__test__/`. This is the
   same list coverage excludes, shared rather than restated.

3. **The baseline is honest about its size.** Run the whole-tree lint. It **passes** — and
   it passes because 138 modules are named in a committed baseline, not because they have
   tests. Open the file and look at the length. That is the untested surface of this
   frontend, written down.

4. **It can only shrink.** Write a test for one listed module and remove its line: lint
   passes. Now add an arbitrary new path to the list: this is what review is for, and the
   ordering is stable so the diff shows exactly one line.

5. **Know what it does not prove.** The rule confirms a test **file** sits beside a module.
   It cannot confirm the file tests anything, and because the hook lints only staged files,
   a listed module stays unexamined until someone touches it.

## Scenario 19 — The toolchain is one, and the container is the part no suite reaches

**Requirements**: FR-062, FR-063, FR-064, FR-065, FR-066, FR-067 — SC-060, SC-061, SC-062, SC-063.

1. **One lockfile, one manager.** `bun install --frozen-lockfile` from a clean clone yields
   a working tree. `package-lock.json` does not exist. A repository-wide search returns
   **zero** occurrences of `vitest`, `vi.` and `npx`.

2. **The unit runner collects the right files.** `bun test` runs the full suite. Confirm it
   collects **zero** files from `__test__/` — the acceptance specs are `*.spec.ts` and Bun
   matches that pattern by default, so this failure would look like extra passing tests
   rather than an error.

3. **The mocks still mock.** Pick three rewritten `mock.module` sites and delete the mock in
   each. All three tests must **fail**. A shim that could not reproduce hoisting was rejected
   precisely because it would leave them passing against real implementations.

4. **The acceptance gate cleared its own bar.** The suite is green with the cache **on** and
   with it **off**. If it is not, Node is retained for that tier and the specification says
   so — that is a recorded outcome, not a skipped step.

5. **The container runs, and is not root.** Build the image and start it; request a route
   and get a response. Then run `id` inside it: **not uid 0**. The Bun images create a `bun`
   user but do not switch to it, unlike the Node images they replace.

6. **The smoke check has been seen red.** Break the image deliberately — a wrong entrypoint
   will do — and confirm the check **fails**. *A check never seen fail proves nothing*,
   which is the standard Principle VIII already sets for a regression test. This is the only
   verification that reaches the container at all: the acceptance suite builds and serves a
   production build, but never starts one.

7. **The framework moved once, and alone.** The Next.js version bump and the React Compiler
   landed in separate commits, neither sharing with the test-runner rewrite. Confirm in the
   history. Three simultaneous changes to how components compile, run and are tested would
   make a red suite undiagnosable.

## Scenario 20 — A refusal is never silent, generic, raw or wrong

**Requirements**: FR-016a, FR-016b, FR-016c, FR-016d, FR-019a, FR-019b — SC-064.
Contract: [contracts/refusals.md](contracts/refusals.md).

**Who runs what.** The implementing agent runs only the specs named in each step below and
names them in its report. The whole suite, in both cache modes and both throttling modes, is
the maintainer's — and the Go suite MUST NOT run while any acceptance spec is running: they
share `ticketing_test`, and a truncation mid-run presents as unrelated sign-in failures.

1. **The reported case, in the browser.** Run
   `bun run test:e2e -- specs/admin-event.spec.ts`. The stranded-window scenario moves an event
   later through the API, edits only a ticket's name, and asserts under "Event Start - End":
   *"Must fall within the event: {start} — {end}"*. **Seen failing first** against the tree
   before the fix — it finds no text at all, which is the bug. Then open the ticket dialog by
   hand on the event's first day: the time columns will not go earlier than the event's start.

2. **The other silent paths.** Each asserts the refusal's **words**, scoped to its field
   or dialog — never a bare `getByRole("alert")`, which Next's route announcer always matches.
   Each was seen failing first.

   | Spec | Refusal | Before the fix |
   |---|---|---|
   | `free-registration.spec.ts` | "Date of birth cannot be in the future." under the date of birth, with the browser clock three days ahead | "Something went wrong. Please try again." |
   | `event-admin.spec.ts` | the leaderboard must start inside the event's dates | "The duration was not saved. Please try again." |
   | `event-admin.spec.ts` | a deduction over a balance that moved after the dialog opened | "The adjustment was not saved. Please try again." |
   | `admin-event.spec.ts` | the duplicate slug, in the API's words | "Something went wrong. Please try again." |
   | `admin-console.spec.ts` | deleting an event whose ticket type was ordered, in the API's words | "Something went wrong. Please try again." |
   | `admin-event.spec.ts` | a ticket type in a package cannot stop selling, naming the package | "Something went wrong. Please try again." |
   | `booth-management.spec.ts` | "A name is required." under Tenant name | "required" |
   | `booth-management.spec.ts` | "Enter the points per visitor as a number." under Points per Visitor, inside the dialog | nothing inside the dialog; a parse message behind its backdrop |
   | `user-management.spec.ts` | a username taken between the check and Create, back on its step | "That account could not be created." |
   | `user-management.spec.ts` | "That user was not found." inside the edit dialog | nothing inside the dialog |
   | `point-settings.spec.ts` | `2.5` refused as not a whole number, under its field | "The request body could not be parsed." at the top of the form |

3. **The wrong messages.** `profile.spec.ts` (a password change after the session was ended
   elsewhere says the session ended, not that the password is wrong), `gate-keeper.spec.ts` (a
   read refused for a reason other than an unknown ticket reaches the error boundary, not
   "Ticket not recognised"), `event-social.spec.ts` (the leaderboard-link clash names its own
   reason), `event-fees.spec.ts` (`1,5` is refused under Value), `visitor-leaderboard.spec.ts`
(a rename after the visitor cookie is cleared opens identification rather than a generic
line). Each arrangement is confirmed
   when authored; one that cannot be reached through the API is recorded in the specification,
   not approximated.

4. **The registry cannot drift again.** In `backend/`, delete one `case` from `Numeric` and run
   `./scripts/test.sh ./pkg/apperr/...`. The test **fails, naming the code**. Restore it; it
   passes. Then confirm by reading the test that it collects the constants from the source —
   a hand-kept list would pass this step and fail the next code someone adds.

5. **The field map carries sentences.** Run the touched Go packages
   (`./scripts/test.sh ./internal/event/... ./internal/auth/... ./internal/points/... ./internal/order/... ./pkg/...`).
   `points/ledger_test.go`'s old `{"reason":"required"}` assertion now reads a sentence, and
   `event/admin_service_test.go` asserts the window refusal's **keys**, not merely that data
   exists.

6. **The limiter speaks.** On the throttle rig, a refused request's body carries "Too many
   attempts. Please wait a moment and try again." (`rate-limit.spec.ts`). With
   `E2E_RATE_LIMIT_ENABLED=false` that scenario skips itself — the maintainer's run confirms it.

7. **The gate refuses the next silent form.** Add a client component that calls a server
   action and reads `result.message` without `useFormErrors`; stage it and attempt a commit.
   **Refused**, naming rule B. Add a `result.fieldErrors` read outside the shared piece:
   **refused**, naming rule A. Then run `bun test eslint-rules/` and confirm the rule's own test
   **fails** with the rule's check removed. The whole-tree `bun run lint` passes with **no
   baseline** — every form was migrated in the change that turned the rule on.

8. **The unmatched name, by hand.** In a unit test of `splitFormErrors`, pass a field error
   under a name the form does not render. It is **unplaced**, and the message is kept. Pass
   one under a rendered name: it is **placed**, and the message is omitted. Pass a value that is
   an RFC3339 timestamp through `actionFailure`: it never becomes a field error.

9. **Know what it does not prove.** The audit that motivated this was read from source, not
   driven in a browser; surfaces where a refusal is reachable only by contrived state are
   guarded by the shared piece and the rule, not by a scenario each. The date-of-birth
   scenario depends on a real disagreement about "today" between the browser and the API
   that this change deliberately does not fix.

## What a complete run looks like

```bash
REDIS_PORT=6380 docker compose up -d postgres redis mailpit
docker compose run --rm migrate up

cd backend && ./scripts/test.sh ./...
cd ../frontend && bun run test:unit && bun run lint && bun run build
bun run test:e2e                              # builds the frontend itself, throttling ON
E2E_CACHE_ENABLED=false bun run test:e2e      # Principle VII's kill switch
```

The `PATH` export that used to head this block is gone with the toolchain it pointed at
(FR-062). Bun is on the default path; Node is not required by the frontend at all — unless
Scenario 19 step 4 fails, in which case it is retained for the acceptance tier alone and the
specification records why.

`bun run test:unit` is the **instrumented** invocation the commit hook runs, so a coverage
regression is refused here too (Scenario 17).

Both acceptance runs now build the frontend before they start, so each is slower than it
was and neither tests a development server. `test:e2e:built` is gone — it described the
default.

All green, plus Scenarios 1–5, 7–9, 10–15, 16, 17–19 and 20 walked by hand at least once, is the bar. The
acceptance suite covers much of this, but the scenarios defined by *absence* — Scenario 2
step 2, Scenario 4's last two rows, Scenario 8 step 6, Scenario 14 steps 5 and 6 — are the
ones worth performing deliberately, because a green suite is not evidence that they hold.

**Scenario 15 is the one no suite run can stand in for at all.** The others are merely
unlikely to be covered by accident; that one is invisible to a browser by construction, which
is how a single line in the root layout made all 38 routes render per request without a
single test noticing.
