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
- **The key decides visibility, and the key comes from the server.** `brand/*` is
  publicly readable and `proofs/*` is not, enforced by the bucket policy rather than by
  anything this app asserts. A client-chosen key would let a proof be written to the
  public prefix, so the server chooses every key and the browser is handed one.

## Seven lint rules refuse a commit

Run `bun run lint --max-warnings=0` before you believe anything is finished; the commit
hook runs it anyway. The four custom rules live in `eslint-rules/` and each explains
itself at the top of its file.

**Exemptions are configuration, not code.** `eslint-rules/untested-baseline.json` holds
both halves of what `test-required` skips: `patterns` are whole categories (framework
shells, tooling, vendor output) and each MUST carry a `reason` — the rule refuses to load
without one. `modules` is the exact list of individually-known untested files, which may
shrink and MUST NOT grow. Do not add a pattern to record a single debt.

The one exemption still in code is the server-component rule, and it stays there because it
is computed from the `"use client"` directive rather than listed. `exemptions.test.ts` holds
that list in step with `bunfig.toml`'s coverage exclusions.

The one that surprises people: **rule 5 counts exported components, not declared ones.** A
sub-component used only inside its own file is fine. A second `export function Foo()` is
not.

## Things that bite

- **`page.tsx` is always a server component.** If you need a hook, the page renders a
  client component that has it — it does not become one.
- **`proxy.ts` holds `proxy` and `config` and nothing else.** Every decision it makes lives
  in `lib/server/gatekeeper.ts`, because the framework compiles that file apart from the
  application and its execution context is the least like everything else in the tree.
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

**`app/(super-admin)/`**

- `error.tsx` — an effect

**`app/(visitor)/`**

- `error.tsx` — an effect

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

- `event-time-dialog.tsx` — state, a transition, the router, an event handler, a callback passed to a client child
- `leaderboard-table.tsx` — state (the rank-transition diff), a callback passed to a client child. It holds NO state any more: the search and the page moved into the address when the leaderboard began paging on the server (spec 027 FR-171), so what earns the directive now is only the render functions in its column definitions, which cannot cross the server boundary
- `live-leaderboard.tsx` — an event handler, a callback passed to a client child

**`components/admin/ledger/`**

- `adjust-dialog.tsx` — state, a transition, the router, an event handler
- `ledger-table.tsx` — state, a transition, an event handler

**`components/admin/organisation/`**

- `booth-form.tsx` — state, a transition, an event handler, a callback passed to a client child
- `booth-list.tsx` — state, the router, an event handler, a callback passed to a client child
- `tenant-form.tsx` — state, a transition, an event handler, a callback passed to a client child
- `tenant-list.tsx` — state, the router, an event handler, a callback passed to a client child

**`components/admin/settings/`**

- `brand-form.tsx` — state, a transition, the router, an event handler
- `point-settings-form.tsx` — state, a transition, the router, an event handler

**`components/admin/staff/`**

- `issued-credential.tsx` — state, an event handler

**`components/admin/tenant/`**

- `receipt-dialog.tsx` — state (which proof is on screen), an effect (an Embla subscription), a callback passed to a client child. The effect SUBSCRIBES and never seeds: a synchronous setState in an effect body cascades a render and `react-hooks/set-state-in-effect` refuses it, and the seed was unnecessary because a freshly mounted carousel is already on its first slide
- `tenant-detail-header.tsx` — state, a transition, the router, an event handler, a callback passed to a client child
- `tenant-detail-tabs.tsx` — a client-only primitive: which tab is open is selected state, held by Base UI's `Tabs`. It uses no browser API of its own, and both tables inside it are SERVER components passed through as children, so the rows never enter the bundle
- `tenant-sales-table.tsx` — state (the void's error message), a transition, an event handler. It replaced `tenant-visitors-table.tsx`, which listed one aggregated row per visitor: the Overview lists SALES now (FR-180), and a row has to be pressable to be voided
- `tenant-staff-table.tsx` — a callback passed to a client child. It renders no state of its own; what earns the directive is the column definitions' render functions, which cannot cross the server boundary

**`components/admin/users/`**

- `create-user-wizard.tsx` — state (four steps' answers, the field errors, and the issued credential), a transition, event handlers. The four steps are the design's; the THIRD collects nothing, because the system issues the password and discloses it once (FR-045) — it says what will happen instead of asking. Basic Info carries a username field the design does not draw, because FR-194 makes it typed rather than generated
- `delete-user-dialog.tsx` — a transition, and a callback passed to a client child. It owns no open state: `user === null` closes it, so the list holds the one piece of state and this cannot disagree with it. Reuses FR-185's ONE shared confirmation rather than adding a second
- `edit-user-dialog.tsx` — state (the fields, the field errors, and the PROPOSED password), a transition, event handlers. The proposal is generated in the browser and committed only on save (FR-196): wiring it to the reset endpoint would apply it the instant Generate was pressed, even if the admin then cancelled
- `event-combobox.tsx` — state (the typed term, and whether it has been opened), and a paged TanStack read. The ONE event picker: the roster's filter and the create wizard's placement picker both use it, because the same question deserves the same control and two drift on when they fetch and what they show for a value they have not loaded. Nothing is fetched until it is opened, and then a page of ten; scrolling asks for the next (FR-208). The endpoint was unpaginated and unsearchable until then, and still is for the admin order and attendee filters, which send no `limit` and would be filters that quietly lie if truncated
- `event-filter.tsx` — state (the typed term, and whether the picker has been opened), a transition, the router, the URL, a callback passed to a client child. The EVENT filter on the Super Admin's roster (FR-202). It loads the whole events catalogue rather than searching it — there is no event search endpoint, and an events list is small enough to render whole, unlike the tenants under one of them — but only once opened. Choosing an event CLEARS `tenant_id` and `booth_id`: they name organisations belonging to the old event, and keeping them leaves the roster filtered to a tenant that is not in the event the row says it is showing
- `generated-password-field.tsx` — a callback passed to a client child, and the clipboard by way of `useCopyToClipboard`. The Account Settings step (FR-045 as revised 2026-09-08): the credential is READONLY with only reroll and copy, so the creator never types it. COPYING is what unlocks the step, because the password is shown once and is not recoverable — but a REFUSED clipboard unlocks too and says so, since blocking on a permission would make the only screen that creates a staff account unusable
- `organisation-filter.tsx` — state (the typed term, and whether the picker has been opened), a transition, the router, the URL, a callback passed to a client child. The TENANT and BOOTH filters (FR-202), lazy through the same `AsyncCombobox` and hook the assignment pickers use (FR-198) — three filters each loading a list on mount would be the bounded prefetch that hook exists to replace, three times over. Never disabled: FR-203 makes both searchable across every event, and an event NARROWS them rather than unlocking them. The trigger names the chosen organisation even when the loaded page does not contain it, because a placeholder reading "All tenants" over a narrowed table explains an empty result as an unfiltered one
- `role-assignment-fields.tsx` — a callback passed to a client child, and Base UI's `Select`, which is a client-only primitive. Both selects pass a render function to `Select.Value` because it renders the raw VALUE by default — without it the trigger shows a role id and a UUID
- `roster-columns.tsx` — an event handler, a callback passed to a client child, and column definitions whose render functions cannot cross the server boundary. Split out of `user-management.tsx` when that file crossed the 500-line rule; the seam is the SURFACE (cards, filter row, dialogs, wiring) against what a ROW looks like, which change for different reasons
- `user-management.tsx` — state (the action's error message), an event handler, and a callback passed to a client child. The rows themselves earn it too: its column definitions carry render functions, which cannot cross the server boundary. ONE component serves both renderings of this surface (FR-191) — an event Admin's and a Super Admin's — because they differ only by the event column, the event filter leading the row, and the card set, and two copies would drift on exactly those. The filter row is a LIST rather than markup (FR-202): the order is the requirement, and a JSX block with a conditional in the middle states it twice in a form no test can read back
- `username-field.tsx` — state (the availability answer), an event handler, and a fetch on blur. The username is TYPED (FR-194) and globally unique (FR-009), so this masks WHITESPACE out as it is typed — a space in a username is invisible on the roster, survives a copy-paste, and fails a sign-in for a reason nobody can see — and asks the server on blur whether the name is free (FR-204). The answer is ADVISORY: nothing is gated on it, because a check one round trip old can be wrong by the time the account is created, and the API's 409 is still the enforcement. A check that could not answer SAYS so rather than claiming the name is free

**`components/auth/`**

- `staff-sign-in-form.tsx` — state, the router, an event handler

**`components/game-master/award/`**

- `award-panel.tsx` — state, a transition, the router

**`components/gate-keeper/`**

- `admission-panel.tsx` — state, a transition, the router, an event handler, a callback passed to a client child

**`components/icons/`**

- `icon-picker.tsx` — state, a ref, an effect, an event handler
- `icon.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `icons-column-skeleton.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it

**`components/layout/`**

- `help-link.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `pagination-section.tsx` — an event handler
- `sidebar-shell.tsx` — the URL
- `site-nav.tsx` — the pathname
- `social-row.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `theme-provider.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `theme-toggle.tsx` — state, an effect, an event handler, a callback passed to a client child

**`components/operator/`**

- `proof-drop-zone.tsx` — an event handler, a callback passed to a client child
- `qr-scanner-screen.tsx` — a ref, the router, an event handler, a callback passed to a client child
- `success-modal.tsx` — an effect, a callback passed to a client child
- `visitor-card.tsx` — state, an event handler, a callback passed to a client child

**`components/shared/`**

- `change-password-form.tsx` — state, a transition, an event handler
- `confirm-destructive-dialog.tsx` — a callback passed to a client child, and a client-only primitive (Base UI's `Dialog`). In `shared/` because two workspaces need it: admin voids a sale and deactivates a tenant, super-admin deletes events, ticket types, packages, fees and content blocks. It REPLACED three `window.confirm` calls, which Playwright dismisses by default — so those guards were never exercised by a browser test (FR-185)
- `ticket-scanner.tsx` — state, an effect, the camera

**`components/super-admin/admin/`**

- `console-shell.tsx` — the URL
- `list-pagination.tsx` — an effect
- `search-param-input.tsx` — state, a ref, an effect, a transition, the router, the URL, an event handler
- `search-param-select.tsx` — a transition, the router

**`components/super-admin/event/`**

- `activities-card.tsx` — state
- `event-danger-zone.tsx` — state, a transition
- `event-editor.tsx` — state, the router
- `event-form.tsx` — state, form state
- `event-list.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `event-status-field.tsx` — an event handler
- `guest-stars-card.tsx` — state
- `guidelines-card.tsx` — state
- `icon-field.tsx` — state
- `new-event-panel.tsx` — state, the router
- `rich-text-editor.tsx` — an effect
- `rich-text-toolbar.tsx` — the window
- `social-links-card.tsx` — state, an event handler
- `social-platform-manager.tsx` — state, an event handler
- `terms-editor-card.tsx` — state

**`components/super-admin/order/`**

- `attendee-table.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `order-row-actions.tsx` — state, a transition
- `order-table.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it

**`components/super-admin/payment/`**

- `fee-form.tsx` — state, the router
- `fee-manager.tsx` — state, a transition
- `order-payment-panel.tsx` — an event handler

**`components/super-admin/ticket/`**

- `package-form.tsx` — state, the router
- `packages-section.tsx` — state, a transition
- `ticket-gate.tsx` — state, a transition
- `ticket-type-form.tsx` — state, the router
- `ticket-types-section.tsx` — state, a transition
- `validation-result-card.tsx` — an event handler

**`components/tenant/transaction/`**

- `amount-field.tsx` — an event handler
- `confirm-dialog.tsx` — state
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
- `date-time-picker.tsx` — state, an event handler, a callback passed to a client child
- `dialog.tsx` — renders a client-only primitive
- `dropdown-menu.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `popover.tsx` — renders a client-only primitive
- `select.tsx` — renders a client-only primitive
- `separator.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `sheet.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `sidebar.tsx` — state, an effect, the DOM, an event handler
- `sonner.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `switch.tsx` — renders a client-only primitive. Vendored by `shadcn add switch` for the booth editor's single "Use Special Points" control (FR-187)
- `table.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `tabs.tsx` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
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
- `visitor-form.tsx` — form state, a query

**`components/visitor/payment/`**

- `checkout-view.tsx` — state, an effect
- `expiry-countdown.tsx` — state, an effect

**`components/visitor/ticket/`**

- `sales-countdown.tsx` — state, an effect
- `selectable-row.tsx` — an event handler
- `selection-summary.tsx` — state
- `stepper.tsx` — an event handler
- `ticket-selection.tsx` — state, a memo

**`hooks/`**

- `useAction.ts` — state, a ref
- `useBlockAction.ts` — state, a transition, the router
- `useCopyToClipboard.ts` — state, and the CLIPBOARD. Resolves to a boolean instead of throwing: `navigator.clipboard` is absent in an insecure context and refusable by permission, and `?.writeText(v).then(…)` on an absent clipboard throws a TypeError in exactly the browsers the optional chain was meant to protect. `copied` gates a control — the create wizard will not advance until the issued password has been taken — and `reset()` re-locks it when the password is rerolled. It owns no wording: a toast belongs to the surface, whose words depend on what was copied
- `useDebounce.ts` — state, an effect (a timer)
- `useIconsData.ts` — state, an effect
- `useIsTruncated.ts` — state, an effect, the DOM
- `useListParams.ts` — the router, the URL
- `useLiveLeaderboard.ts` — state, a ref, an effect, the router
- `useRankTransition.ts` — state, an effect (a timer). The diff itself is computed during RENDER, not in an effect: a synchronous setState in an effect cascades a second render, which this project refuses
- `useTermsAgreement.ts` — state

**`hooks/admin/`**

- `useAdminAttendees.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useAdminEventOptions.ts` — a TanStack Query read, which is client-only. The events a Super Admin may place an account on (FR-199) — the FIRST question their create wizard asks, and the one that scopes every organisation control below it. An event Admin never calls it: their role names exactly one event, so the question has a single possible answer
- `useAdminEventPackages.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useAdminEventTicketTypes.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useAdminEvents.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useAdminFees.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useAdminOrders.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useAdminOrganisationOptions.ts` — a TanStack Query read, which is client-only. Keyed on the query STRING so a search term and a Super Admin's chosen event cannot share a cache entry, and `enabled` is what makes it lazy — no request until a picker opens, and none at all before an event is chosen (FR-198, FR-199)
- `useSocialPlatforms.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it

**`hooks/event/`**

- `useCurrentEventSlug.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useEventSocialLinks.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useEventTerms.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useEvents.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it

**`hooks/order/`**

- `useOrderDetail.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it

**`hooks/payment/`**

- `useCheckoutStatus.ts` — state, a ref, an effect, the DOM
- `useOrderHolds.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it
- `useOrderNotifications.ts` — REVIEW: no browser API used directly — check whether a client-only primitive earns it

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

## Toolchain

**Bun runs everything** (frontend-architecture-refactor FR-062). There is one package
manager and one runtime; `npx` does not exist here and Node is not required. Bun resolves
the local binaries itself, including the ones carrying a `#!/usr/bin/env node` shebang, so
no `PATH` export is needed any more.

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
a full suite run. The mechanism, written down so nobody rediscovers it a fourth time:

- `"type": "module"` in `package.json` makes Playwright load `playwright.config.ts` as ESM.
- That config uses `__dirname` (line 12, anchoring the html reporter's output directory).
- **Bun defines `__dirname` in ESM as a CommonJS compatibility shim. Node does not.**
- So with Node on `PATH`, Bun spawns Playwright with Node and the run dies before a single
  test executes:

```
ReferenceError: __dirname is not defined in ES module scope
    at .../frontend/playwright.config.ts:12:29
```

The error names `__dirname`; the cause is Node being on `PATH` at all. Remove it and the
suite runs. **Do not "fix" it with `bun --bun`**, and do not rewrite the config to compute
its own directory — the working configuration is the one with no Node anywhere in sight.
