<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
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

## Seven lint rules refuse a commit

Run `bun run lint --max-warnings=0` before you believe anything is finished; the commit
hook runs it anyway. The four custom rules live in `eslint-rules/` and each explains
itself at the top of its file.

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
  route against `scripts/route-modes.json` — 4 static, 36 dynamic. The
  acceptance suite cannot cover this: a prerendered shell and a per-request render are the
  same markup in the same browser. Reseed with
  `bun scripts/check-route-modes.mjs --write` only when the change is intended — the diff
  is the review.
- **`loading.tsx` may not state a figure.** Not a price, not a remaining count, not a
  status. A shell renders before its data exists, so any number in it is invented or
  stale — and `"2 left"` or `"PAID"` is a lie a guest will act on. The skeleton primitives
  take no data by construction, and a test sweeps every shell on disk for figures.
- **`revalidatePath` does nothing for a client query.** The order screen reads through
  TanStack Query; refreshing it after a write is the **caller's** job — invalidate the key.
  `services/payment/start-checkout.ts` deliberately has no `revalidatePath`, and a test
  holds that absence in place so nobody "fixes" it.
- **Domain names come from a closed set** shared with the backend: `admin`, `event`,
  `order`, `payment`, `ticket`, `notification`. Not `booking`. Not `ticket-type`. If your
  thing does not fit one, it is probably cross-cutting — `lib/` root, `components/ui/`,
  `components/layout/`.
- **A unit test sits beside its subject.** `foo.test.ts` next to `foo.ts`. A qualifier is
  allowed when one subject needs several files: `page.registration.test.tsx`.
- **`store/` is empty on purpose.** Read [`store/README.md`](store/README.md) before
  putting anything in it; the admission test is stricter than it looks, and nothing in the
  application has passed it yet.

## Every write authorises itself

Being rendered onto an authenticated page authorises nothing. Every admin action calls
`requireAdminSession()` before it does anything, and every one has a test that fails if
that line is removed. Do not stub the guard in a test — stub `readSessionToken` underneath
it, so the real thing runs.

## The client-component census

There are **65** files carrying `"use client"`, down from 86 before this
refactor. Each is listed with the browser capability that earns it. A file that only
renders props does **not** belong here: adding the directive pushes the whole subtree
into the bundle, and the boundary should sit as low in the tree as it can.

**`app/(admin)/`**

- `error.tsx` — an effect

**`app/(public)/`**

- `error.tsx` — an effect

**`app/(public)/events/[slug]/orders/[orderNumber]/checkout/`**

- `page.tsx` — renders a client-only primitive

**`components/admin/admin/`**

- `admin-nav.tsx` — the pathname
- `login-form.tsx` — state, the router
- `search-param-select.tsx` — a transition, the router

**`components/admin/event/`**

- `activities-card.tsx` — state
- `event-danger-zone.tsx` — state, a transition
- `event-editor.tsx` — state, the router
- `event-form.tsx` — state, form state
- `event-status-field.tsx` — an event handler
- `guest-stars-card.tsx` — state
- `guidelines-card.tsx` — state
- `icon-field.tsx` — state
- `new-event-panel.tsx` — state, the router
- `rich-text-editor.tsx` — an effect
- `rich-text-toolbar.tsx` — the window
- `terms-editor-card.tsx` — state

**`components/admin/order/`**

- `order-row-actions.tsx` — state, a transition

**`components/admin/payment/`**

- `fee-form.tsx` — state, the router
- `fee-manager.tsx` — state, a transition
- `order-payment-panel.tsx` — an event handler

**`components/admin/ticket/`**

- `package-form.tsx` — state, the router
- `packages-section.tsx` — state, a transition
- `qr-scanner.tsx` — state, an effect
- `ticket-gate.tsx` — state, a transition
- `ticket-type-form.tsx` — state, the router
- `ticket-types-section.tsx` — state, a transition
- `validation-result-card.tsx` — an event handler

**`components/layout/`**

- `site-nav.tsx` — the pathname

**`components/public/event/`**

- `event-frame.tsx` — the pathname

**`components/public/order/`**

- `dob-input.tsx` — an event handler
- `end-of-journey-dialog.tsx` — an event handler
- `gender-select.tsx` — an event handler
- `order-view.tsx` — an effect, the router
- `phone-input.tsx` — an event handler
- `registration-summary.tsx` — an event handler
- `resend-row.tsx` — state, an effect
- `terms-dialog.tsx` — state, the router
- `visitor-form.tsx` — form state, a query

**`components/public/payment/`**

- `checkout-view.tsx` — state, an effect
- `expiry-countdown.tsx` — state, an effect

**`components/public/ticket/`**

- `sales-countdown.tsx` — state, an effect
- `selectable-row.tsx` — an event handler
- `selection-summary.tsx` — state
- `stepper.tsx` — an event handler
- `ticket-selection.tsx` — state, a memo
- `verify-card.tsx` — state, the router

**`components/ui/`**

- `checkbox.tsx` — renders a client-only primitive
- `collapsible.tsx` — renders a client-only primitive
- `dialog.tsx` — renders a client-only primitive
- `icon-picker.tsx` — state, an effect
- `popover.tsx` — renders a client-only primitive
- `select.tsx` — renders a client-only primitive
- `tooltip.tsx` — renders a client-only primitive

**`hooks/event/`**

- `use-event-terms.ts` — a query

**`hooks/order/`**

- `use-order-detail.ts` — a query

**`hooks/payment/`**

- `use-order-holds.ts` — a query
- `use-order-notifications.ts` — a query

**`hooks/ticket/`**

- `use-check-availability.ts` — a mutation

**`lib/client/`**

- `use-action.ts` — state, a ref
- `use-block-action.ts` — state, a transition
- `use-is-truncated.ts` — state, an effect

**`lib/payment/`**

- `checkout-status.ts` — state, an effect

**`providers/`**

- `query-providers.tsx` — state

The seven under `components/ui/` are vendor-shaped primitives whose directive comes from
the library underneath them; leave them alone.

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

**The acceptance tier is the one exception, and it fails quietly without Node**
(frontend-architecture-refactor FR-065, research R40). `bun run test:e2e` is still the right
command — but Playwright's binary carries a `#!/usr/bin/env node` shebang, and Bun spawns it
with **Node when Node is on `PATH`** and **with itself when it is not**. Under Bun, Playwright's
TypeScript transform never engages, and the run dies parsing its own configuration:

```
50 | const scaled = (ms: number) => Math.round(ms * slowFactor);
                       ^ error: Expected ")" but found ":"
```

That is a TypeScript annotation in a `.ts` file, so the message points at the wrong thing. Keep
Node available for this tier:

```bash
export PATH="$HOME/.nvm/versions/node/<version>/bin:$PATH"   # acceptance tier only
bun run test:e2e
```

**Do not "fix" it with `bun --bun`** — that forces the failing path deliberately. And do not
strip the type annotations: `tsconfig.e2e.json` exists to type-check this tier.
