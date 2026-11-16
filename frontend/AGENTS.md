<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Working in this frontend

[README.md](README.md) has the full picture. This is what will bite you.

## The browser never talks to the ticketing API

There is no published API address — `NEXT_PUBLIC_API_BASE_URL` was deleted, not renamed.
If you find yourself wanting one, you are about to fetch from the wrong side.

Three callers may reach [`lib/server/api.ts`](lib/server/api.ts), and no others:

- a **server component**, for the reads that render its page;
- a **route handler** under `app/api/`, **GET only**, for reads the browser must repeat;
- a **server action** under `services/`, **for mutations only**.

A read never travels through an action.

## One route group per role, and the shell tells you which

Six route groups, each its own workspace and its own audience (spec 027):

```text
app/(visitor)/       the guest journey — no account, no session
app/(super-admin)/   the relocated console: events, orders, fees, cross-event validation
app/(admin)/         one event: its organisations, staff, point rules and brand
app/(tenant)/        the merchant till — scan, then record a sale
app/(game-master)/   the booth award panel
app/(gate-keeper)/   the admission scanner
```

A request for a workspace the signed-in role does not own is refused in
[`proxy.ts`](proxy.ts) **before any of that workspace's markup, data or code is
transmitted** — not by a redirect after rendering. The event a staff member acts on comes
from their session, never from the URL, which is what makes another event's data
unaddressable rather than merely unlinked.

`components/<audience>/` mirrors these one for one, plus `components/shared/` for what
more than one of them uses. That directory has one job: the tenant, booth and gate
workspaces all scan a ticket, and three copies of a camera-permission flow is how three
of them end up behaving differently when the camera is denied. A second scanner anywhere
else is the defect `shared/` exists to prevent — and a component used by exactly ONE
audience does not belong there.

## Uploads go to an object store, and the browser does the uploading

Payment proofs and brand images never pass through this app. The API mints a **presigned
POST** and the browser uploads straight to the store, which is why an upload of any size
costs the Next.js server nothing.

Two consequences worth knowing before you touch that path:

- **The store is optional.** With `OBJECTSTORE_ENDPOINT` unset the API refuses uploads
  with a message saying so. Handle that refusal; do not assume a store exists.
- **Nothing in the store is public, and every key comes from the server** (spec 032).
  The bucket answers no anonymous request; every image a page shows — a banner, a logo, a
  proof — arrives as a **signed GET link** the API minted, and a brand link is valid for a
  week. So never build a store address yourself, and never cache a render
  or a response that carries one (`lib/server/api.no-link-caching.test.ts` refuses the
  markers outright), because a cached link keeps being served after it expires. The
  server still chooses every key — the folder decides who may be handed a link to it.

## Lint rules refuse a commit

Run `bun run lint --max-warnings=0` before you believe anything is finished; the commit
hook runs it anyway. The custom rules live in `eslint-rules/` and each explains
itself at the top of its file.

**Exemptions are configuration, not code.** `eslint-rules/untested-baseline.json` holds
both halves of what `test-required` skips: `patterns` are whole categories (framework
shells, tooling, vendor output) and each MUST carry a `reason` — the rule refuses to load
without one. `modules` is the exact list of individually-known untested files, which may
shrink and MUST NOT grow. Do not add a pattern to record a single debt.

The one exemption still in code is the server-component rule, and it stays there because it
is computed from the `"use client"` directive rather than listed. `exemptions.test.ts` holds
that list in step with `vitest.config.ts`'s coverage exclusions.

The one that surprises people: **rule 5 counts exported components, not declared ones.** A
sub-component used only inside its own file is fine. A second `export function Foo()` is
not.

## Things that bite

- **`page.tsx` is always a server component.** If you need a hook, the page renders a
  client component that has it — it does not become one.
- **`proxy.ts` holds `proxy` and `config` and nothing else.** Every decision it makes lives
  in `lib/server/gatekeeper.ts`, because the framework compiles that file apart from the
  application and its execution context is the least like everything else in the tree.
  Since spec 030 it also ASKS THE API whether the session is still live, and clears the
  credential cookies when it is not. That has to live there: the credential is opaque, so
  only the API can answer — and a server component cannot set a cookie, so the clearing
  has nowhere else to go. Without the clearing a redirect would loop, because a gatekeeper
  that sees a cookie calls you signed in. The judgement stays in `gatekeeper.ts` and the
  call in `lib/server/staff-session-check.ts`; `proxy.ts` holds only the orchestration.
  **It does not refresh anything** — using the session is what refreshes it, and the API does
  that in the same statement that resolves it.
  **A server action is skipped entirely** (recognised by `next-action`): an action POSTs to
  its own page's address, and redirecting one throws away what was typed and replaces a
  refusal the person can read with one they cannot.
  Its matcher covers the five workspaces and nothing else. `/api/admin/*` and
  `/api/super-admin/*` were inside it while the proxy refreshed and are out again — their
  callers are `fetch` and `EventSource`, which take a redirect as a file to save or a
  stream to reconnect to forever, so the handler's own 401 is the only answer they can act
  on. `/api/leaderboard/*` is outside for a different reason: the visitor identity is not a
  sign-in, and Principle X forbids evaluating a session on a public route.
- **A staff screen never hand-writes which workspace it is in** (spec 030). The address
  says it: `useStaffWorkspace()` for an API choice, `useStaffWorkspacePrefix()` for a
  route — a scan destination, a sign-out destination. The prefix is NOT an API path: the
  Gate Keeper's screens are `/gate-keeper` and its API is `/gate`, so a URL built by
  interpolating it works in four workspaces and 404s in the fifth.
- **The root layout may not touch `cookies()`, `headers()` or `connection()`** — nor
  render anything that does. It is not one route's problem: a request-time API there opts
  **every** route out of prerendering at once, and no page below can opt back in. This
  happened, silently, for months. `contract/no-request-time-api-in-root-layout` refuses it
  now, and it scans one hop into the components the layout renders because the original
  defect was not a direct call.
- **A route's rendering mode is pinned.** `bun run build:check` builds and asserts every
  route against `scripts/route-modes.json`. The acceptance suite cannot cover this: a
  prerendered shell and a per-request render are the same markup in the same browser. Reseed
  with `bun run build:check -- --write` only when the change is intended — the diff is the
  review.

  **Reseed through `bun run`, never by invoking the script directly.** This file used to say
  `bun scripts/check-route-modes.mjs --write`, and that command cannot work here: the script
  spawns `next build`, whose shebang is `#!/usr/bin/env node`, and there is no Node in this
  toolchain. It fails with `env: 'node': No such file or directory` followed by a bare
  `next build exited 127`, which names neither the script nor the cause. Only `bun run` puts
  the local binaries on PATH. (Measured 2026-09-04. `scripts/route-modes.json` carried the
  same instruction with `node` in front of it; both are corrected.)
- **`loading.tsx` may not state a figure.** Not a price, not a remaining count, not a
  status. A shell renders before its data exists, so any number in it is invented or
  stale — and `"2 left"` or `"PAID"` is a lie a guest will act on. The skeleton primitives
  take no data by construction, and a test sweeps every shell on disk for figures.
- **An IntersectionObserver says "visible", not "read".** `TermsViewer`'s trailing
  sentinel is a 1px box inside the container's bottom padding, so at `threshold: 0` it
  intersects the root whenever the overflow is small — measured live: `scrollTop 0,
  clientHeight 475, scrollHeight 481`. Six pixels clears the 4px tolerance, so the
  overflow guard admitted it and a guest who had not scrolled had the terms checkbox
  ticked for them. The observer must trigger a MEASUREMENT (`evaluate()`), never the
  action. Anything that infers consent from an observer callback needs the same
  treatment.

- **`revalidatePath` does nothing for a client query.** The order screen reads through
  TanStack Query; refreshing it after a write is the **caller's** job — invalidate the key.
  `services/payment/start-checkout.ts` deliberately has no `revalidatePath`, and a test
  holds that absence in place so nobody "fixes" it.
- **Domain names come from a closed set** shared with the backend: `auth`, `event`,
  `order`, `payment`, `ticket`, `notification`, `points`. Not `booking`. Not `ticket-type`.
  If your thing does not fit one, it is probably cross-cutting — `lib/` root,
  `components/ui/`, `components/layout/`, `components/shared/`.
  - **Under `components/`, a WORKSPACE may precede the domain**: `super-admin/`,
    `visitor/`, `tenant/`. That is a second axis, not a second domain vocabulary, and it
    exists because the same domain wears a different interface per workspace.
  - **`components/shared/` is for a component two workspaces both need** — the ticket
    scanner is the first. It is not a synonym for "I could not decide"; a component with
    one caller belongs beside that caller.
- **A unit test sits beside its subject.** `foo.test.ts` next to `foo.ts`. A qualifier is
  allowed when one subject needs several files: `page.registration.test.tsx`.
- **Under `app/`, that applies to CLIENT components only.** A server component needs no
  unit test and should not have one — its real subject is the assembled page in a browser,
  which `__test__/` already drives. A unit test of one either mocks the whole data layer, and
  proves the mock returns what the mock was told to return, or renders a tree whose every
  interesting behaviour lives in the client components below it.
  - **The `"use client"` directive decides, not the filename.** The rule reads the file, not
    the path, because the day one `page.tsx` does need the directive it must gain a test
    without anyone editing the rule. Measured 2026-09-01: **every** `page.tsx` in the tree is
    currently a server component, `checkout/page.tsx` included — it hands its params to
    `CheckoutView`, which is the client island. An earlier draft of this document named it as
    the exception; that was wrong, and the mistake was a `grep -l "use client"` matching the
    comment in it that says it carries none.
  - **Route handlers still need tests.** `route.ts` is not a component; it is this app's HTTP
    surface, with query parsing, pagination clamps and session refusal that the acceptance
    suite only walks along its happy paths. The exemption is `.tsx`-only for exactly that
    reason, and it holds because every component under `app/` is `.tsx` and every `.ts` there
    is a route handler.
- **`store/` is empty on purpose.** Read [`store/README.md`](store/README.md) before
  putting anything in it; the admission test is stricter than it looks, and nothing in the
  application has passed it yet.
- **Base UI's `Select.Value` renders the VALUE, not the label.** Its documentation says so
  outright: *"By default, the `<Select.Value>` component renders the raw value of the
  selected item."* A render function is what shows the label —
  `<SelectValue>{(v) => labelFor(v)}</SelectValue>` — or `items` on `Select.Root`. This went
  unnoticed for two specs because the first filters to use it mapped `{ value, label: value }`
  and looked correct; the event filter beside them showed an operator a **UUID**. A unit test
  did catch the raw value and it was written off as a happy-dom limitation, so: the value
  renders in a real browser too.

## A refusal is read through one piece, and every action's feedback is a toast

On 2026-09-17 a ticket save showed **nothing** when the API refused it: the field errors were
filed under names no input carried, the form set them on inputs it did not render, and the
message had been dropped for having field errors at all. Two dozen more forms lost a
refusal in a different way each. So (spec 026 FR-016b, FR-016c):

- **A form declares the names it has an error slot for** and calls
  `useFormErrors({ rendered, place, title? })` (`hooks/useFormErrors.ts`). What it renders is
  PLACED — handed to `place`, e.g. RHF's `setError`. Everything else, message included, is
  TOASTED by `apply` itself, under one toast id per form so a second refusal replaces the
  first; `clear()` dismisses it.
- **Feedback is never rendered into the page** (FR-016b, amended 2026-09-24). Refusals used to
  render in an alert inside the form, dialog, card or table row, and every one was a layout
  shift — a row action's grew the row under the pointer. A confirmation is `toast.success`,
  a refusal goes through `useFormErrors`, `useBlockAction` or `toastRefusal`
  (`lib/client/toast-refusal.ts`). Only a field error placed on its own input stays inline.
  `FormErrorAlert` is deleted; do not bring a block like it back.
- **Never hand a refusal to the page behind a dialog** to render: under the backdrop the dialog
  looks like it did nothing. A toast is fine over an open dialog — the Toaster outranks every
  overlay, Base UI keeps `aria-live` regions out of a modal's `aria-hidden`, and pressing a
  toast does not dismiss the dialog (a modal closes on its own backdrop only).
- **A surface needs a mounted `<Toaster>`** or its toasts render nowhere. `StaffTheme` mounts
  the console's; `app/(visitor)/layout.tsx`, the leaderboard layout and `SignInScreen` mount
  their own. A new route group outside those needs one.
- **Nothing reads `fieldErrors` itself.** Need to know whether a refusal carries any? Use
  `hasFieldErrors` from `lib/form-errors.ts`. A non-form write uses `useAction` or
  `useBlockAction`, whose error line already comes through the split.
- **`contract/form-errors-shared` refuses the commit otherwise**, with no baseline.
- **The API's field map is sentences keyed by the request's own field names**
  (`contracts/refusals.md` §1a). Map a name the form spells differently in the action
  (`actionFailure(error, { delta: "amount" })`); never make the form guess.

## Every write authorises itself

Being rendered onto an authenticated page authorises nothing. Every admin action calls
`requireAdminSession()` before it does anything, and every one has a test that fails if
that line is removed. Do not stub the guard in a test — stub `readSessionToken` underneath
it, so the real thing runs.

## The client-component census

The principle first, because it outlived the list: a file carrying `"use client"` must
name the browser capability that earns it. A file that only renders props does **not**
belong here — adding the directive pushes the whole subtree into the bundle, and the
boundary should sit as low in the tree as it can.

> **This list is CHECKED, not remembered.** `bun run census` compares it against
> `grep -rl '^"use client"' app components hooks lib providers` and fails on any
> disagreement, so a file that gains or loses the directive cannot slip past unnoticed.
> Run it with `--write` to reseed after a deliberate change, and let the diff be reviewed.
>
> It was stale for a long time before that existed: the headings named `app/(admin)/`,
> `components/public/` and `components/admin/` — directories renamed by spec 026 and 027 —
> and claimed 65 files when there were 104. Nothing read it, so the drift was invisible.
> The check is the fix; the renames below are the backlog it would have caught.
>
> The per-file notes are a record of INTENT: which browser capability was thought to earn
> the directive. The check verifies the FILES, not the reasons — a note can still be wrong
> about why, and only a reader can catch that.

**`app/(game-master)/game-master/(workspace)/`**

- `error.tsx` — renders a client-only component (`layout/workspace-error.tsx`, which holds the effect). Added by spec 026 FR-019b so a failed ticket read can be rethrown rather than called "Ticket not recognised": without a boundary a rethrow put the framework's default error page in front of an operator mid-queue, which is why every failure used to become an unknown ticket

**`app/(gate-keeper)/gate-keeper/(workspace)/`**

- `error.tsx` — renders a client-only component (`layout/workspace-error.tsx`, which holds the effect). Added by spec 026 FR-019b so a failed ticket read can be rethrown rather than called "Ticket not recognised": without a boundary a rethrow put the framework's default error page in front of an operator mid-queue, which is why every failure used to become an unknown ticket

**`app/(super-admin)/`**

- `error.tsx` — renders a client-only component (`layout/workspace-error.tsx`, which holds the effect)

**`app/(tenant)/tenant/(workspace)/`**

- `error.tsx` — renders a client-only component (`layout/workspace-error.tsx`, which holds the effect). Added by spec 026 FR-019b so a failed ticket read can be rethrown rather than called "Ticket not recognised": without a boundary a rethrow put the framework's default error page in front of an operator mid-queue, which is why every failure used to become an unknown ticket

**`app/(visitor)/`**

- `error.tsx` — renders a client-only component (`layout/workspace-error.tsx`, which holds the effect)

**`app/(visitor)/events/(journey)/[slug]/orders/[orderNumber]/`**

- `error.tsx` — an effect, the URL, an event handler
- `not-found.tsx` — the URL

**`components/admin/`**

- `admin-shell.tsx` — the URL

**`components/admin/booth/`**

- `booth-activity-table.tsx` — state, a transition, the router, an event handler, a callback passed to a client child
- `booth-detail-header.tsx` — state, a transition, the router, an event handler, a callback passed to a client child
- `booth-detail-tabs.tsx` — a client-only primitive: which tab is open is selected state, held by Base UI's `Tabs`. It uses no browser API of its own, and both tables inside it are passed through as children, so the same reasoning as `tenant-detail-tabs.tsx` applies
- `booth-staff-table.tsx` — a callback passed to a client child. It renders no state of its own; what earns the directive is the column definitions' render functions, which cannot cross the server boundary. Read-only by requirement (FR-182): it carries no create, reset-password or deactivate control and no link to one

**`components/admin/leaderboard/`**

- `adjust-points-dialog.tsx` — state, a transition, the router, an event handler. The adjustment control FR-223 moved here from Visitor History
- `event-time-dialog.tsx` — state, a transition, the router, an event handler, a callback passed to a client child
- `leaderboard-podium.tsx` — state (which visitor's points are being adjusted). It DRAWS nothing since 2026-09-16: the plinths are `components/shared/leaderboard-podium.tsx`, and what is left here is the console's pencil and the dialog it opens, which needs a client component that survives the podium re-rendering
- `leaderboard-table.tsx` — state (the adjust dialog's target), a callback passed to a client child, and the render functions in its column definitions, which cannot cross the server boundary. The search and the page live in the address, not in state (spec 027 FR-171)
- `live-leaderboard.tsx` — an event handler, a callback passed to a client child

**`components/admin/ledger/`**

- `ledger-table.tsx` — the render functions in its column definitions, which cannot cross the server boundary. It holds NO state and no transition any more: the Adjust dialog and the per-row proof button both left when FR-221 made Visitor History read-only, so what earns the directive now is only the cells it draws. (`adjust-dialog.tsx` was DELETED in the same change — the capability kept its endpoint and lost its screen)

**`components/admin/organisation/`**

- `booth-form.tsx` — state, a transition, an event handler, a callback passed to a client child
- `booth-list.tsx` — state, the router, an event handler, a callback passed to a client child
- `tenant-form.tsx` — state, a transition, an event handler, a callback passed to a client child
- `tenant-list.tsx` — state, the router, an event handler, a callback passed to a client child

**`components/admin/settings/`**

- `activity-base-points-card.tsx` — event handlers on the award field, the limit switch and the reset select. Stateless: the form above owns the values. Split out when `point-settings-form.tsx` crossed the 500-line rule; the seam is a whole CARD, and `SettingRow` and `PeriodSelect` came with it because nothing else uses them
- `brand-form.tsx` — state, a transition, the router, an event handler
- `point-settings-form.tsx` — state, a transition, the router, an event handler
- `save-card.tsx` — an event handler (Discard). It holds NO state: the form above decides when it appears and whether Apply is allowed. The directive is explicit so importing it from a server component fails with a clear message rather than at runtime. Split out of `point-settings-form.tsx` when that file crossed the 500-line rule; the seam is the SURFACE against the thing that COMMITS it
- `tenant-rule-editor.tsx` — event handlers on every control (the operator select, the two value inputs, add and remove). It holds NO state of its own: the form above owns the whole `TenantRule` and hands down a `problem` lookup and an `onChange`, so the boundary that matters is already `point-settings-form.tsx`. The directive is explicit here anyway, so importing it from a server component fails with a clear message rather than at runtime — the same reasoning as `data-table-pagination.tsx`
- `unit-input.tsx` — an event handler (the `onChange` every figure on Point Management is typed through). Stateless: the value and the setter are the caller's. It exists because the design builds the UNIT into the control — `[ 200 │ PTS ]` — and a unit read after the number has been typed is a unit read too late

**`components/admin/staff/`**

- `issued-credential.tsx` — state, an event handler

**`components/admin/story/`**

- `proof-viewer-dialog.tsx` — state (the loaded proofs, keyed by WHICH submission they belong to, so nothing is cleared synchronously inside the effect) and an effect that fetches them when it opens. Never before it opens: each link is a presigned read that expires in five minutes, and minting them with the list would hand out thirty dead addresses to look at one (FR-094)
- `story-submissions-table.tsx` — state (which submission is being viewed, which is being removed, and the API's refusal), a transition, the clipboard through `useCopyToClipboard`, and column definitions whose render functions cannot cross the server boundary. ONE component for both consoles, the user-management precedent: an Admin's list and a Super Admin's differ by the event filter and the event column alone. Delete is a REVERSAL — the confirmation says "Delete Point?" because that is the design's word, and what happens is a compensating ledger entry

**`components/admin/tenant/`**

- `receipt-dialog.tsx` — a callback passed to a client child. The carousel it used to own moved to `components/shared/proof-dialog.tsx` on 2026-09-16, when Story Management needed the same viewer; what stays here is this screen's vocabulary — a receipt, attached to a sale
- `tenant-detail-header.tsx` — state, a transition, the router, an event handler, a callback passed to a client child
- `tenant-detail-tabs.tsx` — a client-only primitive: which tab is open is selected state, held by Base UI's `Tabs`. It uses no browser API of its own, and both tables inside it are SERVER components passed through as children, so the rows never enter the bundle
- `tenant-sales-table.tsx` — state (the void's refusal, held through `useFormErrors` and toasted over the confirm dialog — spec 026 FR-016b, amended 2026-09-24), a transition, an event handler. It replaced `tenant-visitors-table.tsx`, which listed one aggregated row per visitor: the Overview lists SALES now (FR-180), and a row has to be pressable to be voided
- `tenant-staff-table.tsx` — a callback passed to a client child. It renders no state of its own; what earns the directive is the column definitions' render functions, which cannot cross the server boundary

**`components/admin/users/`**

- `create-user-wizard.tsx` — state (four steps' answers, the field errors, and the issued credential), a transition, event handlers. The four steps are the design's; the THIRD collects nothing, because the system issues the password and discloses it once (FR-045) — it says what will happen instead of asking. Basic Info carries a username field the design does not draw, because FR-194 makes it typed rather than generated
- `delete-user-dialog.tsx` — a transition, and a callback passed to a client child. It owns no open state: `user === null` closes it, so the list holds the one piece of state and this cannot disagree with it. Reuses FR-185's ONE shared confirmation rather than adding a second
- `edit-user-dialog.tsx` — state (the fields, the field errors, the PROPOSED password, and whether it has been TAKEN), a transition, event handlers, a callback passed to a client child. The proposal is generated in the browser and committed only on save (FR-196): wiring it to the reset endpoint would apply it the instant Generate was pressed, even if the admin then cancelled. Since 2026-09-15 it renders `shared/generated-password-control.tsx` — the wizard's and the profile's control — under a plain heading rather than `Field`, whose `<label>` would make the reroll and copy buttons one click target; and Save waits for the proposal to be taken (copied, or a refused copy), re-locking on reroll
- `generated-password-field.tsx` — a callback passed to a client child, and the clipboard by way of `useCopyToClipboard`. The Account Settings step (FR-045 as revised 2026-09-08): the credential is READONLY with only reroll and copy, so the creator never types it. COPYING is what unlocks the step, because the password is shown once and is not recoverable — but a REFUSED clipboard unlocks too and says so, since blocking on a permission would make the only screen that creates a staff account unusable
- `organisation-filter.tsx` — state (the typed term, and whether the picker has been opened), a transition, the router, the URL, a callback passed to a client child. The TENANT and BOOTH filters (FR-202), lazy through the same `AsyncCombobox` and hook the assignment pickers use (FR-198) — three filters each loading a list on mount would be the bounded prefetch that hook exists to replace, three times over. Never disabled: FR-203 makes both searchable across every event, and an event NARROWS them rather than unlocking them. The trigger names the chosen organisation even when the loaded page does not contain it, because a placeholder reading "All tenants" over a narrowed table explains an empty result as an unfiltered one
- `role-assignment-fields.tsx` — a callback passed to a client child, and Base UI's `Select`, which is a client-only primitive. Both selects pass a render function to `Select.Value` because it renders the raw VALUE by default — without it the trigger shows a role id and a UUID
- `roster-columns.tsx` — an event handler, a callback passed to a client child, and column definitions whose render functions cannot cross the server boundary. Split out of `user-management.tsx` when that file crossed the 500-line rule; the seam is the SURFACE (cards, filter row, dialogs, wiring) against what a ROW looks like, which change for different reasons
- `user-management.tsx` — an event handler, and a callback passed to a client child. It holds NO refusal of its own any more: the edit and delete dialogs toast theirs while they stay open (spec 026 FR-016b, amended 2026-09-24), where a message rendered on this page sat under their backdrops. It no longer renders a committed password: a save that changed one toasts "Password changed" naming the account (spec 028 research Decision 36), because the edit dialog will not save a password the admin has not taken. The rows themselves earn it too: its column definitions carry render functions, which cannot cross the server boundary. ONE component serves both renderings of this surface (FR-191) — an event Admin's and a Super Admin's — because they differ only by the event column, the event filter leading the row, and the card set, and two copies would drift on exactly those. The filter row is a LIST rather than markup (FR-202): the order is the requirement, and a JSX block with a conditional in the middle states it twice in a form no test can read back
- `username-field.tsx` — state (the availability answer), an event handler, and a fetch on blur. The username is TYPED (FR-194) and globally unique (FR-009), so this masks WHITESPACE out as it is typed — a space in a username is invisible on the roster, survives a copy-paste, and fails a sign-in for a reason nobody can see — and asks the server on blur whether the name is free (FR-204). The answer is ADVISORY: nothing is gated on it, because a check one round trip old can be wrong by the time the account is created, and the API's 409 is still the enforcement. A check that could not answer SAYS so rather than claiming the name is free

**`components/auth/`**

- `staff-sign-in-form.tsx` — state, the router, an event handler, and an effect that toasts "Your session expired" once on arrival — an alert that vanished when a refusal arrived shifted the form under the pointer (2026-09-24)

**`components/game-master/award/`**

- `award-panel.tsx` — state, a transition, the router

**`components/gate-keeper/`**

- `admission-panel.tsx` — state, a ref, an effect, a transition, the router, an event handler, a callback passed to a client child. Since spec 028 FR-151 (2026-09-14) it only ever shows an ADMISSIBLE ticket — the page redirects every refusal back to the scanner — and it ends as a sale does: `OperatorConfirmDialog`, then `OperatorSuccessModal`, then home with the camera closed. A refusal at the write re-reads the page (`router.refresh()`) rather than wording it; the ref and effect exist only for the one case the re-read cannot explain, where the page renders the panel again and the held message is toasted once

**`components/icons/`**

- `icon-picker.tsx` — state, a ref, an effect, an event handler
- `icon.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `icons-column-skeleton.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it

**`components/layout/`**

- `content-column.tsx` — `useSidebar()`, which is React context and therefore client-only. It publishes `--content-inset-left` so a `fixed` element pinned to the bottom of a staff screen knows where the content area begins — the sidebar's width expanded, the rail's collapsed, 0 on mobile. It exists as its own component because that hook cannot be called by whatever renders `SidebarProvider`
- `event-mark.tsx` — state (which rung of the fallback ladder: the event's logo, the Manjo mark, the word "Manjo"), a ref callback (a logo that failed BEFORE hydration, whose `error` React never delivered — spec 033 research R4), and an event handler (the image's `error`). THE one place a web surface decides its mark: the guest header, the leaderboard, the mission page and the staff sidebar all render it (spec 033 FR-010), so they cannot drift. The ladder only steps down, so it cannot loop (FR-009). Its unit tests depend on `vitest.setup.ts` reporting an `<img>` as still loading — happy-dom's own default reads as a failed image
- `header-event-mark.tsx` — the route's own PARAMETERS, by way of `useCurrentEventSlug`, plus a TanStack read. The guest header lives in `app/(visitor)/layout.tsx`, which sits ABOVE `events/[slug]/` and has no event of its own; this leaf resolves one so the header can wear the event's logo without the chrome moving (spec 031 FR-008a). Every state renders `EventMark` — so an unbranded event's header is the same element before and after its read lands (spec 033 SC-007), and the Manjo mark is the answer wherever no event or no logo is. It has NO loading branch, deliberately: `useEventBrand("")` is `enabled: false` and a disabled query in TanStack Query v5 sits at `pending` forever, so anything keyed on `isPending` would hide the mark permanently on the event LIST and every dead end. Same reasoning, same shape, as `help-link.tsx` beside it
- `help-link.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `pagination-section.tsx` — an event handler
- `sidebar-shell.tsx` — the URL
- `site-nav.tsx` — the pathname
- `social-row.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `theme-provider.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `theme-toggle.tsx` — state, an effect, an event handler, a callback passed to a client child
- `workspace-error.tsx` — an effect (the browser's copy of the error, for a developer with the console open) and the retry handler. THE body of all five route groups' `error.tsx`, which used to be five copies differing only in the words and the way out; the copies drifted once already. Holding it here also puts it under test — `**/error.tsx` is pattern-exempt on the untested baseline as a framework shell, which those five were not, since a retry handler and a console report are logic

**`components/operator/`**

- `confirm-dialog.tsx` — a client-only primitive (Base UI's `Dialog`) and callbacks passed to its buttons. `OperatorConfirmDialog`, extracted from the till's confirmation on 2026-09-14 (spec 028 research Decision 33) because the gate now asks its question in the same dialog. CONTROLLED and stateless: the caller owns open and what a confirmation does; the title and sentence are props; "Not anymore" and "Sure, let's go!" are fixed, being the design's vocabulary (FR-083). Deliberately not `shared/confirm-destructive-dialog.tsx`, which warns, says "Cancel" and stacks its buttons on a phone
- `operator-header.tsx` — a ref (the sign-out form the confirmation submits). It became a client file on 2026-09-16 for exactly that: the dialog presses the form, so the sign-out stays the POST the framework's origin check covers while a mis-tap no longer ends a shift
- `proof-drop-zone.tsx` — an event handler, a callback passed to a client child
- `scan-workspace.tsx` — a ref, an effect, the router, the URL, the CAMERA, an event handler, a callback passed to a client child. It REPLACED `qr-scanner-screen.tsx` and absorbed the three `/scan` routes on 2026-09-11: an operator workspace's home and its viewfinder are one screen now, because the press has to be what asks the browser for the camera. Chrome persists a camera refusal per origin permanently, so a prompt raised by an arriving page — which is what a link to `/tenant/scan` produced — is dismissed once and scanning is dead on that handset for good, with no prompt ever shown again. `ScanPrompt` below it carries no directive on purpose: it takes a callback and renders markup, so the boundary stops here. Since spec 028 (2026-09-14) every refusal arrives as ONE address, `?refused=<reason>&code=&t=`, worded by `lib/ticket/scan-refusal.ts`; a refused code is ignored for three seconds through the hook's `accept` option, re-armed on each new `t`, and its toast carries an `id` so a repeat replaces it (FR-274 — a held-up QR had stacked 49). No workspace reopens the camera on a clean arrival any more; the `resumeOnArrival` prop is gone
- `visitor-card.tsx` — state, an event handler, a callback passed to a client child

**`components/shared/`**

- `change-password-form.tsx` — state, a transition, an event handler, and the ROUTER. It gained the router on 2026-09-11 (FR-225): "Last changed" sits in the card above it, rendered by a server component from `password_changed_at`, so a successful change calls `router.refresh()` rather than patching a date into client state — a screen that invented the date would hide a stamp the database did not write. Its new-password field is READONLY and generated (`GeneratedPasswordControl`, FR-196's third caller); only the current password is typed
- `confirm-destructive-dialog.tsx` — a callback passed to a client child, and a client-only primitive (Base UI's `Dialog`). In `shared/` because two workspaces need it: admin voids a sale and deactivates a tenant, super-admin deletes events, ticket types, packages, fees and content blocks. It REPLACED three `window.confirm` calls, which Playwright dismisses by default — so those guards were never exercised by a browser test (FR-185)
- `date-range-filter.tsx` — state via the URL, a transition and the router. The ADDRESS half of the Attendance Overview header's date window (FR-264): it writes `start_date` and `end_date` as plain `YYYY-MM-DD` days, because the API accepts a day and WIDENS a bare `end_date` to the end of it — sending `T23:59` would work and would make an address whose whole purpose is surviving a paste unreadable. BOTH ends move together or neither does: a leftover `start_date` reaches the API as an open-ended window while the control reads "All dates", so the list and the control would disagree and only one of them is visible. Applies on a pick rather than a submit, and drops `page` like every other filter control
- `event-combobox.tsx` — state (the typed term, and whether it has been opened), and a paged TanStack read. THE ONE event picker, and since 2026-09-14 it serves four callers rather than two: the roster's filter, the create wizard's placement picker, and the ORDERS and ATTENDEE list filters, which were a `SearchParamSelect` fed the whole catalogue by their page until FR-269. Nothing is fetched until it is opened, and then a page of ten; scrolling asks for the next (FR-208). Moved here from `admin/users/` in that change: a component reaching from `super-admin/order/` into `admin/users/` would have been the wrong direction, which is what `shared/` exists to prevent
- `event-filter.tsx` — state via the URL, a transition, the router, and a callback passed to a client child. The ADDRESS half of the event filter: which parameter the choice writes to, and what else that choice invalidates. `alsoClears` is a PROP rather than a constant since 2026-09-14 (FR-269) — the roster passes `tenant_id` and `booth_id`, because those name organisations belonging to the old event; the orders and attendee lists pass nothing, because their status, type, scanner and date filters are event-independent and silently dropping one would be a filter resetting another for no visible reason. `page` always goes, for all of them
- `generated-password-control.tsx` — a callback passed to a client child, and the CLIPBOARD by way of `useCopyToClipboard`. FR-196's mechanism with no label wrapper: the readonly value, the reroll, the copy and FR-210's warning. Lifted out of `admin/users/generated-password-field.tsx` on 2026-09-11 so the profile's change-password collapsible could reuse it rather than fork it (FR-225) — the wizard keeps its own `WizardField` label treatment, which is what did not fit. It is in `shared/` because two surfaces need it and the import direction is the other half: a `shared/` component reaching back into `admin/` would have been backwards
- `leaderboard-podium.tsx` — state, an effect, both by way of `useChangedKeys`. THE top three, for the venue screen and the console: it was drawn twice until 2026-09-16 and the copies had diverged. It takes a `key` it never renders — the board's opaque entry id, the console's email — so there is no "leave the email out" prop for anyone to forget, and the console's pencil arrives as an `action` the board simply does not pass
- `list-filter-combobox.tsx` — a transition, the router and the URL: the choice lives in the ADDRESS so a filtered view survives a reload and can be shared (FR-240). A filter whose options are a CLOSED SET, rendered through the same `AsyncCombobox` as the fetching ones (FR-269) — `SearchParamSelect` would do the job, and putting all four filters through one control is what makes the row read as one row rather than as four mechanisms. Nothing is fetched behind it, so `onSearch` is a no-op and the list never pages. It writes the VALUE, not the label: the type filter sends `package` while the screen reads "Bundle" (FR-272)
- `proof-dialog.tsx` — state (which image is on screen), an effect (an Embla subscription), a callback passed to a client child. THE proof viewer, shared by the till's receipts and Story Management's screenshots since 2026-09-16: every image rather than the first, with a counter saying how many, because an admin settling a dispute must not be reading partial evidence. The effect SUBSCRIBES and never seeds — a synchronous setState in an effect body cascades a render, and a freshly mounted carousel is already on its first slide
- `scanner-filter.tsx` — state (the typed term, and whether it has been opened), a transition, the router and the URL. WHO could have admitted a ticket here (FR-268): this event's gate keepers and admins, plus every super admin — offered whether or not they have ever scanned, because an operator asking "has Budi admitted anyone yet?" needs to find Budi and see an empty list rather than have Budi missing. The event NARROWS and does not gate: an earlier draft refused to load until a Super Admin chose one and showed "Choose an event first" over an empty list, which reads as broken. Lazy through the same hook and control as the other pickers (FR-198, FR-208)
- `sign-out-button.tsx` — state (whether it is asking). THE way out, for every surface that has one: the icon used to submit on the FIRST press, at thumb height beside a theme toggle, and a cashier mid-transaction who caught it was back at a sign-in screen with the till's state gone. The icon is shared and the WORDS are the caller's — staff genuinely sign in; the visitor board's identity is an assertion Principle XII forbids calling a session, so its copy is about the device forgetting
- `success-modal.tsx` — an effect (the timer that closes it) and a callback passed to a client child. `SuccessModal`, moved here from `operator/` by spec 029: the till, the booth, the gate and now the visitor's story mission all end the same way — a confirmation with nothing to press, then back to where the person came from (FR-048) — and a visitor is not an operator, so the shared shape belongs where two audiences may reach it. The WORDS stay the caller's
- `ticket-scanner.tsx` — state, an effect, the camera

**`components/shared/event-detail/`**

- `delete-event-button.tsx` — state (is the confirmation open), a transition, and the router. FR-229 puts deletion in the detail HEADER rather than a danger zone at the page's foot, because a tabbed layout has no foot: a zone below the Fees tab is reachable from one tab and invisible from six. It navigates to the event list on success and renders the API's own refusal unchanged on failure (FR-019) — `ticket_types.event_id` is `ON DELETE RESTRICT`, so an event with ticket types is refused, and that message is the difference between an admin understanding they are protected and concluding the button is broken. **An event Admin's page does not mount this at all**; absence from markup is presentation, and the API refuses them independently
- `event-tab-nav.tsx` — a ref and an effect over the SCROLL GEOMETRY of the narrow-screen rail: which end can still scroll, where the next clipped tab sits, and bringing the active one into view on mount (FR-239). None of that is expressible on the server — it is layout, and layout exists only in a browser. It renders TWO rails, one hidden by CSS at any width, because orientation is a JavaScript prop and choosing it from a media-query hook makes the first paint wrong at one of the two widths. The triggers stay `Link`s throughout: FR-230 needs the tab in the URL, and a `Tabs` that switched panels on click would satisfy the design and break the requirement while looking correct in every screenshot
- `fee-form-dialog.tsx` — wraps the shared fee form in a dialog whose open state and selected row move without a navigation
- `fee-tab-panel.tsx` — state, and ONLY state: which fee row the form beside the list is editing. That selection is the one thing neither half owns alone, which is the whole reason this wrapper exists rather than the list and the form talking to each other
- `fee-tab.tsx` — state, a transition and the router, for deleting a fee with its confirmation. ONE component for both roles (FR-228): the platform's GLOBAL rows render read-only beside the event's own editable ones, identically for an Admin and a Super Admin, because editing PPN from inside one event's page would reprice every event. It renders from the API's `editable` flag rather than from the viewer's role — a second answer computed here is the one that would drift
- `logo-upload.tsx` — the chosen File, the upload's pending state, and the router. It uploads on SUBMIT rather than on pick, so choosing an image and navigating away leaves no object in the store and no unclaimed `uploads` row for the sweeper. Its own save, like every section of the Others tab (FR-253)
- `package-form-dialog.tsx` — the same shape as `ticket-form-dialog.tsx`: react-hook-form plus zod, with a composition picker whose selection changes as the operator works
- `packages-panel.tsx` — owns which package is being edited or confirmed for deletion, and runs the delete through a transition
- `packages-table.tsx` — reads its rows from the hydrated query cache and filters them as the operator types; row actions are raised to its panel
- `prefix-form.tsx` — state, a transition and the router. The visitor handle prefix (spec 028 FR-037), on the tab that closed FR-219's recorded gap. Its own route and its own form rather than a field on the event editor: that form saves name, dates and status together, and a careless save there would change every FUTURE visitor's display name. The screen says out loud that handles already issued do not change — they cannot, being stamped at slot creation — because an organiser who renames mid-event will otherwise read the two shapes as a bug and go looking for the backfill the product must not have
- `ticket-form-dialog.tsx` — a form with client-side validation: react-hook-form holds the values and zod resolves them before submit, so the boundary is the form itself rather than any one browser API
- `ticket-row-actions.tsx` — the row's ellipsis menu and the clipboard. A menu because this row has a THIRD action; packages and fees keep two icon buttons, since a menu holding two items costs a click to reveal what was already visible. Copy link follows `is_visible === false`: VISIBLE means PURCHASABLE here, and the registration URL refuses a purchasable type (FR-257)
- `ticket-types-table.tsx` — the same as `packages-table.tsx`, for ticket types: hydrated rows, filtered as the operator types
- `tickets-panel.tsx` — owns the edit selection and the delete confirmation, and compares the open row against the live list to warn when its quota moved underneath the form

**`components/shared/profile/`**

- `password-security-card.tsx` — state (whether the change-password section is open), and a client-only primitive (Base UI's `Collapsible`). FR-225 makes "Change Password" a collapsible TRIGGER rather than a link: the form opens in place and the row must never navigate, which is why the open/closed state lives here rather than in an address. Its two siblings — `profile-information-card.tsx` and `profile-view.tsx` — carry NO directive and must not gain one: they render props, and the boundary belongs as low in the tree as it goes

**`components/super-admin/admin/`**

- `console-shell.tsx` — the URL
- `search-param-input.tsx` — state, a ref, an effect, a transition, the router, the URL, an event handler
- `search-param-select.tsx` — a transition, the router

**`components/super-admin/event/`**

- `activities-card.tsx` — state
- `event-form.tsx` — form state, plus the Custom Slug toggle's own state. THE ONE event form (FR-252): create and edit differ only by whether a record is passed, and it absorbed `event-editor.tsx`, which carried the expected-visitor figure and the WYSIWYG description that create did not have. It renders NO card and NO dialog — the chrome belongs to the surface, because create wraps it in a dialog and edit renders it in the detail tab's card
- `event-slug-field.tsx` — the Custom Slug switch and the input it enables. Split out of `event-form.tsx` when that file hit its 500-line cap. It does NOT use the shared `Field`: the toggle sits on the LABEL's line as drawn, and `Field` associates by NESTING its control, so one label would name both controls and therefore name neither — this associates by `htmlFor` instead (FR-252)
- `event-status-field.tsx` — an event handler
- `event-table.tsx` — `useAdminEvents`, the hydrated query the page dehydrates into it (FR-005r): an operator who leaves this tab open and returns gets a list that has caught up, without a navigation. No browser API appears directly, which is why the census flagged it — the boundary is earned by the hook. It replaced a card list and took `ListPagination` with it: `ServerDataTable` carries its own pager, and with the cards gone that component had no callers left and was deleted
- `guest-stars-card.tsx` — state
- `guidelines-card.tsx` — state
- `icon-field.tsx` — state
- `new-event-panel.tsx` — state: whether the create dialog is open, which is exactly the kind of state that should not be in the address. CREATE is the only surface that uses a dialog; editing stays on the detail tab, where the record is the page's subject and a dialog would cover the thing it is about
- `rich-text-editor.tsx` — an effect
- `rich-text-toolbar.tsx` — the window
- `social-links-card.tsx` — state, an event handler
- `social-platform-manager.tsx` — state, an event handler
- `terms-editor-card.tsx` — state

**`components/super-admin/leaderboard/`**

- `leaderboard-event-picker.tsx` — a transition, the router. The choice is a PATH (`/super-admin/leaderboard/<id>`), not `?event_id=`, because the `[id]` segment is what `useStaffEventSurface` reads for the table's reset, both dialogs and the stream. `EventCombobox` without `clearLabel`, so there is no "All events" row: a leaderboard is always one event's

**`components/super-admin/order/`**

- `attendee-row-actions.tsx` — state, a transition, the router
- `attendee-table.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `order-row-actions.tsx` — state, a transition
- `order-table.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it

**`components/super-admin/payment/`**

- `fee-form.tsx` — state, the router
- `fee-manager.tsx` — state, a transition
- `order-payment-panel.tsx` — an event handler

**`components/super-admin/ticket/`**

- `ticket-gate.tsx` — state, a transition
- `validation-result-card.tsx` — an event handler

**`components/tenant/transaction/`**

- `amount-field.tsx` — an event handler
- `confirm-dialog.tsx` — state (whether its confirmation is open). `ConfirmSaleDialog` keeps its trigger, its title and its rupiah sentence, and renders the shared `operator/confirm-dialog.tsx` for the dialog itself since 2026-09-14 — its test passing unedited is the proof the extraction preserved the till
- `proof-uploader.tsx` — state, a ref, the file picker
- `transaction-form.tsx` — state, a transition, the router
- `visitor-card.tsx` — state

**`components/terms/`**

- `terms-dialog-shell.tsx` — an event handler
- `terms-viewer.tsx` — a ref, an effect

**`components/ui/`**

- `async-combobox.tsx` — state (the open popover and the typed term), a ref, an effect (the debounce), event handlers. A select whose options are FETCHED as the reader types (FR-198): `select.tsx` renders a fixed list, which is right for a five-option role picker and wrong for a tenant picker on an event with three hundred merchants. It owns the search box, the debounce, the loading state and the empty state, and is deliberately NOT told how to fetch
- `calendar.tsx` — a ref, an effect
- `carousel.tsx` — a ref, state, an effect, event handlers, the keyboard. Vendored by `shadcn add carousel`; it wraps Embla, which is a browser-only DOM library. The CLI emitted `import { cn } from "cn"`, which RESOLVES — an unrelated package of that name is present in `node_modules` — so it typechecked while being wrong; corrected to `@/lib/utils`
- `checkbox.tsx` — renders a client-only primitive
- `collapsible.tsx` — renders a client-only primitive
- `currency-input.tsx` — reformats on every keystroke, card-terminal style, so `1000000` reads as `10.000,00` as it is typed and the 100x slip a stray decimal key produces cannot happen. The INPUT only: the till's `AmountField` hard-codes a label, a required marker and a sentence about money paid, none of which belongs on a ticket's Price (FR-246, FR-249)
- `date-picker.tsx` — a popover whose open state, both ends' dates and both ends' times move without a navigation; the calendar it wraps is client-only. THE date control: `type` picks single or range, `presets` adds the named-period column, `time` adds the hour/minute columns. It replaced `date-time-picker.tsx` and `date-time-range-picker.tsx`, which had already drifted — one clamped its popover to the viewport on a phone and the other did not, so the same control was usable at 390px in one dialog and off-screen in another (FR-265). Reaching past it to `calendar.tsx` to pick a date is a prohibited end-run
- `dialog.tsx` — renders a client-only primitive
- `dropdown-menu.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `image-dropzone.tsx` — the File API and `URL.createObjectURL`, neither of which exists on the server: it previews the chosen image before it is uploaded, and refuses an oversized or wrong-typed file at the pick rather than on submit — in a toast, since 2026-09-24
- `password-input.tsx` — state (masked or revealed), a ref and an effect (a listener on its own form's native `submit`, which masks it again — spec 028 FR-276), an event handler. The INPUT, not the field: the caller brings the label, and must label it by `htmlFor` rather than by nesting it in `Field`, whose `<label>` would contain the eye button. Used by the staff sign-in form only; the profile's current-password field declined it
- `popover.tsx` — renders a client-only primitive
- `select.tsx` — renders a client-only primitive
- `separator.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `sheet.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `sidebar.tsx` — state, an effect, the DOM, an event handler
- `sonner.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `switch.tsx` — renders a client-only primitive. Vendored by `shadcn add switch` for the booth editor's single "Use Special Points" control (FR-187)
- `table.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `tabs.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `ticket-component-picker.tsx` — a popover holding chips and a quantity per selected ticket; every one of those edits is local until the form submits
- `time-column.tsx` — a wheel handler and a wrapping selection that re-renders on every step; there is no server round trip in any of it
- `time-columns.tsx` — composes three `time-column.tsx` instances and converts between their 12-hour display and the stored 24-hour value on each change
- `tooltip.tsx` — renders a client-only primitive

**`components/ui/data-table/`**

- `data-table-pagination.tsx` — the router, the URL, an event handler. It was already client-only, reached from `data-table.tsx`; the directive is now explicit because the file itself calls router hooks, so importing it from a server component fails with a clear message rather than at runtime
- `data-table-view-options.tsx` — a callback passed to a client child
- `data-table.tsx` — state, an event handler
- `server-data-table.tsx` — a callback passed to a client child. It holds no state: it is the SHAPE ten admin lists share (FR-183), and what earns the directive is that its columns carry render functions and its search and pager read the address

**`components/visitor/event/`**

- `event-frame.tsx` — the pathname
- `event-grid.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it

**`components/visitor/order/`**

- `end-of-journey-dialog.tsx` — an event handler
- `holder-fields.tsx` — an event handler
- `order-view.tsx` — an effect, the router
- `registration-form.tsx` — state, the router, an event handler
- `registration-summary.tsx` — an event handler
- `resend-row.tsx` — state, an effect
- `terms-dialog.tsx` — state, the router
- `visitor-form.tsx` — form state, a query, state and an effect: the first card's "Apply these details to all tickets" switch (spec 011 FR-037) is local state, and while it is on an effect holds a SUBSCRIPTION to the form's store that carries the first card's edits into the others. A subscription rather than an effect over watched values, because nothing renders from it

**`components/visitor/payment/`**

- `checkout-view.tsx` — state, an effect
- `expiry-countdown.tsx` — state, an effect

**`components/visitor/points/`**

- `change-username-dialog.tsx` — state (the typed name and the refusal), a transition, the router and the query cache. The box starts EMPTY with the current name as its PLACEHOLDER: a visitor opening it is typing something new, and a pre-filled box makes them clear it first. A refusal — empty, malformed, reserved or taken — appears under the box with what was typed intact, because every one of them is fixed by editing it; anything else it says is toasted (spec 026 FR-016b, amended 2026-09-24). A result of `identify: true` — the visitor cookie lapsed or was refused — carries no sentence and no edit fixes it, so the dialog calls `onIdentify` and the page closes it and opens identification (FR-019b)
- `earn-points-onboarding.tsx` — an event handler ("View the Leaderboard"). Stateless: `LeaderboardExperience` owns which stage is showing and hands down `onContinue`. The directive is explicit so importing it from a server component fails with a clear message rather than at runtime
- `event-end-countdown.tsx` — state and an effect (a 1 s interval). NULL until mounted, `sales-countdown.tsx`'s pattern: a countdown computed during render is computed twice — server, then hydration — and a second of drift makes React discard the tree along with whatever the visitor was doing. It counts to the board's `ends_at`, the moment earning stops (spec 029 FR-029), and shows zeros at the end rather than vanishing
- `identify-dialog.tsx` — state (the typed address and the refusal), a transition, and a client-only primitive (Base UI's `Dialog`). ONE field: no password and no code, because the visitor identity is an assertion rather than an account (Constitution Principle XII). A refusal keeps it open with the address intact — the commonest one is a typo in an address that does hold a ticket. Success calls `onIdentified` rather than `router.refresh()`: a refresh re-enters the route, and the remount throws the visitor who just identified themselves back to the onboarding
- `leaderboard-experience.tsx` — state (the arrival stage: intro → onboarding → board, and intro → board where the SERVER's read already recognised a visitor — they have met the onboarding at the gate, on every reload and between every mission, so it is skipped rather than painted and withdrawn; spec 029 FR-003, changed 2026-09-21), an effect (the intro's 2.4 s hold, skipped at once when `matchMedia` reports reduced motion — spec 029 FR-003), the ADDRESS (`?view=board` and `?identify=1` are stripped with a shallow `history.replaceState` once applied — `router.replace` is a navigation, and the remount it causes replays the intro a beat after the visitor reaches the board), and the live board through `useVisitorLeaderboard`. One address for every stage: separate routes would make the back button replay the intro. A rename that finds no visitor opens identification IN PLACE (closes the rename, drops the standing as forgetting does, opens the dialog) — `identifying` is seeded from `?identify=1` once, so a same-route `router.replace` would open nothing
- `mission-form.tsx` — state (three chosen files, the link, the refusal and the award just granted), a transition, the router, event handlers. The three photographs are uploaded on SUBMIT, never on pick: uploading at pick time leaves three objects and three unclaimed `uploads` rows behind every visitor who opened the page and wandered off. A visitor who cannot claim is told which of research R25's reasons applies and cannot press
- `proof-slot.tsx` — a ref (the hidden file input it clicks) and the File API. A pick-time refusal is toasted naming the slot rather than held as state and rendered under it (2026-09-24). NO `capture` attribute, deliberately: two of the three proofs are screenshots that live in the gallery, and `capture` opens the camera and nothing else. The type and 5 MB checks run here on the ORIGINAL file, through the till's own `proofRejection` — a visitor must be told at the gallery, not after three uploads
- `public-standings-list.tsx` — state and an effect, by way of `useRankTransition`: places 4–20 animate a climb or a fall between live frames, keyed on the opaque `entry_id` rather than the username, which two visitors may share. It also filters to ranks ≤ 20 itself, a second line behind the API's FR-007. The PODIUM beside it carries no directive and must not gain one — it only renders props
- `visitor-chip.tsx` — an event handler (the pencil that opens Change Username, from US5). Stateless: the experience owns the dialog. "Rank N" renders ONLY when the standing carries a rank — outside the Top 20 there is none in the response, and neither "Rank —" nor "Unranked" may stand in for the number FR-026 withholds

**`components/visitor/ticket/`**

- `sales-countdown.tsx` — state, an effect
- `selectable-row.tsx` — an event handler
- `selection-summary.tsx` — state, and an effect that takes a refusal's toast down when the selection it described changes
- `stepper.tsx` — an event handler
- `ticket-selection.tsx` — state, a memo

**`hooks/`**

- `useAction.ts` — state, a ref
- `useBlockAction.ts` — a transition, the router. It toasts a refusal, and a confirmation where the card asks for one; it holds no message state since 2026-09-24
- `useChangedKeys.ts` — state and an effect (a timer). Which values just changed, for the length of a flash: the podium deliberately does NOT animate rank, and a competitor renaming themselves mid-event is the one thing on it worth noticing. Compared during render, `useRankTransition`'s pattern
- `useCopyToClipboard.ts` — state, and the CLIPBOARD. Resolves to a boolean instead of throwing: `navigator.clipboard` is absent in an insecure context and refusable by permission, and `?.writeText(v).then(…)` on an absent clipboard throws a TypeError in exactly the browsers the optional chain was meant to protect. `copied` gates a control — the create wizard will not advance until the issued password has been taken — and `reset()` re-locks it when the password is rerolled. It owns no wording: a toast belongs to the surface, whose words depend on what was copied
- `useDebounce.ts` — state, an effect (a timer)
- `useFormErrors.ts` — state (the last refusal). A form's refusal, split against the names the form says it renders: what lands on an input is handed to the form's own error mechanism, and everything else is TOASTED from `apply`, one toast per form (spec 026 FR-016b amended 2026-09-24, FR-016c). It calls no action — forms take their submission from the form library (FR-015b) — and it re-splits on every render, so a wizard passing the current step's names places an earlier step's error once it moves back there
- `useIconsData.ts` — state, an effect
- `useListParams.ts` — the router, the URL
- `useLiveLeaderboard.ts` — state, a ref, an effect, the router
- `useRankTransition.ts` — state, an effect (a timer). The diff itself is computed during RENDER, not in an effect: a synchronous setState in an effect cascades a second render, which this project refuses
- `useRowFlip.ts` — refs and a LAYOUT effect, the one place this project uses one: FLIP measures where each row was, lets React place it, translates it back and animates that away, and an effect running after paint would show the row in its new place for a frame first. Thirty lines rather than a motion library, for research R19's reason — the venue's phones pay for every kilobyte. Shared by the visitor board and the staff table so an overtake looks the same on both
- `useStaffEventSurface.ts` — the route's own PARAMETERS (`useParams`), plus the pathname through `useStaffWorkspace`. A Super Admin's screens are addressed by event; an Admin's event comes from their credential and never from the URL, so the answer is never absent for them. `{ optional: true }` returns null instead of throwing for the ONE surface where no event is a meaningful answer — the fee form, which writes a GLOBAL fee on the platform's own fees page (spec 030 FR-032). It absorbed `useStaffEventSurfaceIfAny`, which was a five-line wrapper that threw
- `useStaffWorkspace.ts` — the URL. Which of the two SHARED workspaces a screen is in, read from the address rather than threaded down as `workspace="admin"` — a restated literal can disagree with the address, and a panel handed the wrong one calls the other workspace's API and reads as a permissions bug (spec 030 FR-029). It picks between two route SHAPES rather than naming a prefix: an Admin's `/admin/event/x` carries no event id because theirs comes from the session, while a Super Admin's is `/super-admin/events/:id/x`. That is why it is not the prefix hook narrowed
- `useStaffWorkspacePrefix.ts` — the URL. The workspace as a ROUTE prefix, for a scan destination or a sign-out destination, across all five workspaces. The Gate Keeper used to be an exception here — screens `/gate-keeper`, API `/gate` — and migration 000060 renamed the API to match, so all five now spell their prefix the same way in both places
- `useTermsAgreement.ts` — state
- `useToastSlot.ts` — refs and `useId`. One toast at a time for one caller, with a FRESH id per toast: reusing one id across `toast.dismiss` let Sonner's late dismissal delete a fast answer before it painted — every Buy Ticket refusal vanished in the acceptance suite on 2026-09-24. Every surface that replaces its own toast goes through this

**`hooks/admin/`**

- `useAdminAttendees.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useAdminEventOptions.ts` — a TanStack Query read, which is client-only. The events a Super Admin may place an account on (FR-199) — the FIRST question their create wizard asks, and the one that scopes every organisation control below it. An event Admin never calls it: their role names exactly one event, so the question has a single possible answer
- `useAdminEventPackages.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useAdminEventTicketTypes.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useAdminEvents.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useAdminFees.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useAdminOrders.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useAdminOrganisationOptions.ts` — a TanStack Query read, which is client-only. Keyed on the query STRING so a search term and a Super Admin's chosen event cannot share a cache entry, and `enabled` is what makes it lazy — no request until a picker opens, and none at all before an event is chosen (FR-198, FR-199)
- `useAdminScannerOptions.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useSocialPlatforms.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it

**`hooks/event/`**

- `useCurrentEventSlug.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useEventBrand.ts` — a TanStack Query read, which is client-only. The current event's name and logo for the guest header (spec 031 FR-004), fetched in the browser because its caller is a leaf inside a layout that has no event — but from this application's own `/api/events/{slug}/brand`, never the API's (Principle X). Deliberately the twin of `useEventSocialLinks.ts` beside it rather than a new arrangement; `enabled: slug !== ""` keeps it idle wherever no single event is named
- `useEventSocialLinks.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useEventTerms.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useEvents.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it

**`hooks/order/`**

- `useOrderDetail.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it

**`hooks/payment/`**

- `useCheckoutStatus.ts` — state, a ref, an effect, the DOM
- `useOrderHolds.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useOrderNotifications.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it

**`hooks/points/`**

- `useVisitorLeaderboard.ts` — state, an effect, and `EventSource` to the same-origin `/api/leaderboard/{eventId}/stream`. Every frame replaces the top twenty; the only per-viewer part is `changed`, which carries the viewer's OWN entry id and nothing else (spec 029 FR-007), so the hook counts those notices and never learns who else moved. `identified` is a DEPENDENCY: the visitor token is read from the cookie when the connection is made, so identifying re-opens the stream — otherwise the subscriber stays anonymous for its whole life and the standing card sits at a stale total under a board that is updating. A browser without `EventSource` keeps the server-rendered board

**`hooks/scan/`**

- `useQrScanner.ts` — state, a ref, an effect

**`hooks/ticket/`**

- `useCheckAvailability.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useGenders.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `usePackages.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useTicketTypes.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it

**`hooks/upload/`**

- `useDropZone.ts` — state, a ref
- `useObjectUrl.ts` — an effect

**`lib/client/`**

- `apply-invalidations.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it

**`providers/`**

- `query-providers.tsx` — state

## Where configuration lives

Configuration for a tool invoked from here lives here. Both Playwright configs,
`tsconfig.e2e.json` and the `.env.e2e*` files sit at this level; `__test__/` holds the
specs, the support modules, the UAT profile and generated output (frontend-architecture-refactor FR-028g).

The rule is positional, not a list: a reporter config or an env template added later
belongs at the root too, rather than beside the tests because that is where its
neighbours used to sit. The `.e2e` infix is what separates the suite's env files from the
application's, which sit beside them — and it is deliberately not a `NODE_ENV` value,
since Next.js auto-loads `.env.<NODE_ENV>`.

**Generated output is the other half of the rule, and it stays in `__test__/`** — reports,
results, and the suite's own production build in `__test__/.next-e2e/`. That last one is
placement with a reason, not taste: `next build` appends its build directory's generated
types to **this package's** `tsconfig.json`, and `__test__` is already in that file's
`exclude`, so the injected entries are inert. At the frontend root they would not be, and
the suite's route types would enter the program `next build` type-checks.

## The acceptance suite builds what it tests

`bun run test:e2e` builds the frontend and serves the build — not `next dev`. It rebuilds
every run, so it cannot pass against source you have since edited. `E2E_DEV_SERVER=true`
switches to the dev server as an **iteration aid**; it is never a default and never the
gate. Every run prints which stack it used.

Throttling is **on** by default at the shipped thresholds, and every scenario presents its
own client address so no two share an allowance. **A new spec file needs its own entry in
`CLIENT_SUBNETS`** (`__test__/support/env.ts`); reuse one and an unrelated scenario
starts failing with "Too many attempts." The address must be **public** — the API's
extractor walks past loopback and RFC1918 as proxy hops, so a private one is silently
ignored and everything pools again.

**A context the scenario LAUNCHES ITSELF gets none of that.** `clientIdentity` is a fixture, so
it reaches only the context Playwright builds for the scenario. The fake-camera browsers in the
scan specs call `chromium.launch()` themselves and sent no address at all — pooling every one of
them behind the runner's loopback, which the staff-login limit and the account lockout both
count, and which only bites in a FULL run. They take an address from their own range now
(`clientAddressHeaders`); anything else that launches its own context must do the same.

## Toolchain

**Bun is the package manager and the runtime; `npx` does not exist here and Node is not
required.** Bun resolves the local binaries itself, so no `PATH` export is needed.

**But it only RUNS them itself while node is absent, and that is the sharpest edge in this
toolchain.** Every binary under `node_modules/.bin` carries a `#!/usr/bin/env node`
shebang. With no node on `PATH`, Bun executes them on its own runtime; with node on
`PATH`, Bun honours the shebang and hands them to **Node**. Same command, different
runtime, no message either way — so a tool can behave one way in your terminal and another
way somewhere that happens to have node, and nothing in the output names the cause.

**Git hooks are exactly that somewhere.** Husky's wrapper sources
`~/.config/husky/init.sh`, a machine-local file whose job is to put nvm's node on `PATH`
for hooks. It is not in this repository and not every machine has one — which is worse
than if every machine did, because the split is per-developer. Anything whose behaviour
depends on the runtime must therefore **pin it rather than assume it**: `bun --bun <binary>`
forces Bun regardless of the shebang. `build`, `dev`, `start`, the four `test:unit*`
scripts and the `next build` inside `scripts/check-route-modes.mjs` all pin. Add a script
that cares, and pin it too.

**The unit tier runs on Vitest, invoked through `bun run`** (`bun run test:unit`
etc. — see `package.json`'s scripts and `vitest.config.ts`). This reverted a brief move to
Bun's own `bun test` runner: `bunfig.toml` and `bun-test.setup.ts` are gone, replaced by
`vitest.config.ts` and `vitest.setup.ts`. Bun still executes the `vitest` binary and still
runs everything ELSE (dev, build, lint, the e2e suite) — only the unit-test RUNNER changed.

**Those four scripts run `bun --bun vitest`, and the pin is the requirement rather than a
preference.** Run Vitest on Node and happy-dom's `localStorage` is never installed: Node
22+ defines a global `localStorage` of its own, and Vitest's `populateGlobal` declines to
overwrite a global that already exists, so `window.localStorage` arrives missing its
methods. Every test then dies in `vitest.setup.ts`'s `beforeEach` on
`window.localStorage.clear()`. Measured 2026-09-21: 2788 passing tests became 2788
identical `TypeError`s, **only inside `git commit`** and never in a terminal, because the
hook is the only place node was on `PATH`. Nothing in those 2788 messages named a runtime.
`vitest.setup.ts` now refuses to start and says so instead; it tests for the `clear`
METHOD, not for a truthy object, because the two installed Node versions disagree about
which one is missing (v26 leaves `localStorage` undefined, v25 leaves a truthy object with
no methods on it).
`@vitest/coverage-istanbul` is deliberate, not `@vitest/coverage-v8`: V8 coverage
instruments through node:inspector's V8 profiler API, which Bun's JavaScriptCore runtime
does not implement — Vitest's own docs list Bun among the runtimes the `v8` provider does
not work on.

`tsconfig.json`'s `include` lists `vitest.setup.ts` and `vitest-matchers.d.ts` explicitly,
ahead of the blanket `**/*.ts`/`**/*.tsx` globs, and `compilerOptions.types` separately
force-includes jest-dom's own `vitest.d.ts` augmentation. Both are load-bearing, not
tidiness: without the `include` ordering, a bare `tsc --noEmit` (`bun run typecheck`) loses
jest-dom's `declare module "vitest"` augmentation for most test files, and every
`toBeInTheDocument` becomes a false TS2339 — reproduced with an otherwise byte-identical
config and file list, only the array order differed. `next build`'s own checker does not
honor `include` order the same way, which is what the `types` entry is for; each fix covers
a checker the other does not, so both stay.

```bash
bun install --frozen-lockfile
bun run lint --max-warnings=0
bun run test:unit
bun run build       # the typecheck of record
```

**The acceptance tier is NOT an exception. Run it with a bare `bun run test:e2e`, and do
not put Node on `PATH`** — doing so is what breaks it.

```bash
bun run test:e2e      # correct. No PATH preamble.
```

"Bare" is about the PATH preamble, not the scope. An agent runs only the specs of the feature
it is working on — `bun run test:e2e -- user-management` — and the full run belongs to the
maintainer (constitution v8.1.0, Principle VIII "Who runs what"). The rule above is unchanged
either way: no Node in sight.

This file used to say the opposite, and the wrong advice has now cost three separate sessions
a full suite run. The delegation is the same one described at the top of this section: with
node on `PATH`, Bun hands `playwright` to Node.

**The failure it used to produce no longer reproduces, and this paragraph is kept as a
record rather than as a live warning.** It read: `"type": "module"` makes Playwright load
`playwright.config.ts` as ESM; the config used `__dirname`; Bun defines that in ESM as a
CommonJS shim and Node does not; so under Node the run died before a single test executed,
with `ReferenceError: __dirname is not defined in ES module scope`. Both configs have since
moved to `import.meta.dirname` — which this file also used to forbid — so that specific
error is gone. Checked 2026-09-21: `bun run test:e2e -- --list` reports the same 442 tests
in 25 files with and without node on `PATH`.

**Run it without Node anyway.** Not because the old error is waiting, but because the
delegation is still real and a full acceptance run has never been made green under Node —
`--list` only proves the config parses. Identical test counts are not an identical run: the
two even report different source columns for the same test, which is the runtime showing
through on the one thing that was cheap to measure.

**`bun --bun` is the fix for the tiers that pin it, and is NOT to be added here on a
hunch.** The unit tier and `build:check` pin deliberately, having been measured both ways.
Pinning the acceptance tier would put Playwright's own Node-shaped internals on Bun, which
is a bigger change than it looks and which nobody has run to completion. If you want it
pinned, earn it with a full green run first, and then rewrite this paragraph.
