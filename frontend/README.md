# Ticketing — frontend

A Next.js application serving two audiences from one deployment: the **public** ticket
buying journey, and the **admin** console that runs it.

```bash
bun run dev          # http://localhost:3000
bun run build        # also the typecheck of record
bun run test:unit    # logic and components
bun run test:e2e     # Playwright — real browser, real API, real database,
                     # against a PRODUCTION BUILD it makes itself
```

The acceptance suite needs PostgreSQL, Redis and Mailpit up first; see
[`__test__/README.md`](__test__/README.md).

Its configuration lives here at the frontend root — `playwright.config.ts`,
`playwright.uat.config.ts`, `tsconfig.e2e.json` and the `.env.e2e*` files —
because that is where the suite is invoked from. `__test__/` holds the specs,
the support modules, the UAT profile and generated output (frontend-architecture-refactor FR-028g).

---

## The one rule everything else follows

**The browser never talks to the ticketing API.**

There is no published API address. `NEXT_PUBLIC_API_BASE_URL` does not exist — the address
is `API_BASE_URL`, read only on the server, and the JavaScript shipped to a visitor has no
way of knowing where the API lives. Every upstream call goes through one module,
[`lib/server/api.ts`](lib/server/api.ts), and only three kinds of caller may reach it:

| Caller | For |
|---|---|
| A **server component** | The reads that render a page |
| A **route handler** under `app/api/` | Reads the browser must repeat — a payment stream, a poll — where neither a page nor an action can host the response. **GET only.** |
| A **server action** under `services/` | Mutations, and nothing else |

A read never travels through an action. An action that only fetches is a read wearing an
action's clothes, and it defeats the point of both.

## The tree

```text
app/(admin)/ (public)/    page.tsx is ALWAYS a server component
app/api/                  read-only route handlers, GET only
components/ui/            shared primitives — vendor-shaped, exempt from two rules
components/icons/         shared
components/layout/        page chrome — cross-cutting, not a domain
components/admin/<domain>/
components/public/<domain>/
hooks/<domain>/           one file per hook; the surviving interactive reads
lib/server/               server-only. Unreachable from a client component.
lib/client/               browser-side. Never addresses the ticketing API.
lib/<domain>/             domain helpers
lib/{format,utils,query-key,api-client,action-state}.ts   belong to no domain
schema/<domain>/          one Zod definition, shared by the action and the form
services/<operation>/     server actions
types/<domain>/
store/                    empty — a placement rule, not a container
proxy.ts                  the route gatekeeper. ENTRY POINT ONLY.
```

**Domain names come from one closed set**, shared with the Go backend so a single
vocabulary describes both halves of the system: `admin`, `event`, `order`, `payment`,
`ticket`, `notification`. `booking` is not in it — what used to be `components/booking/`
now sits under the domain it actually serves.

Cross-cutting code stays out of domains. Filing `format` or `utils` under an arbitrary one
destroys the ownership signal the grouping exists to give.

## Six rules the commit gate enforces

A violation refuses the commit rather than waiting for a reviewer.

| # | Rule | Enforced by |
|---|---|---|
| 1 | `lib/server/**` is unreachable from any client component | `eslint-rules/no-server-imports-in-client.cjs` |
| 2 | `components/admin/**` ⇄ `components/public/**` may not import each other | `import/no-restricted-paths` |
| 3 | The API's address is referenced only inside `lib/server/**` | `import/no-restricted-paths` |
| 4 | No file exceeds 500 lines | `max-lines` |
| 5 | No file exports more than one React component | `eslint-rules/one-component-per-file.cjs` |
| 6 | A unit test sits beside the file it targets | `eslint-rules/test-colocation.cjs` |

Three needed custom rules, and each file says why at the top. The short version: rule 1
cannot be path-based because the client boundary is a **directive**, not a directory; rule
5 counts *exports* because `react/no-multi-comp` counts *declarations* and reports 84
errors against roughly a dozen real ones.

**Exemptions are declared in configuration, never left to judgement.** `components/ui/**`
is exempt from rules 4 and 5 — those files come from a component generator and splitting
them breaks regeneration. `**/*-data.ts` is exempt from rule 4; the icon catalogue is 8,785
generated lines nobody reads.

## Forms

React Hook Form owns form state, validation display and submission gating. The server
action is called from the submit handler as a **typed function** — not through
`useActionState`, which was tried and reversed.

- Field errors come back keyed to the **submitted** field names. The API answers
  `start_date`; the input is called `startDate`; a message filed under a name no input
  carries is a message nobody sees, so each action maps them.
- A rejected submission leaves the form exactly as the user left it. That is structural —
  the library still holds the values, so no action echoes them back.
- An in-flight submission blocks a second, via `formState.isSubmitting`.
- For writes that are **not** forms — a resend button, a booking dialog — use
  [`useAction`](lib/client/use-action.ts). Its guard is a ref rather than the pending flag,
  because two clicks in one tick both read the old flag and both fire, and on the booking
  path that means two orders holding two sets of seats.

## Errors

An action returns the API's own message when the user can act on it, and a generic line
when they cannot. `"pq: could not serialize access"` tells an admin nothing they can use
and more than they should know; `"Only 1 Regular ticket remains"` tells a guest exactly
what to do. The business **code** travels either way, so callers branch on the number
rather than on message text.

## Every write authorises itself

Being rendered onto an authenticated page authorises nothing — an action is reachable by a
direct POST, not only through the interface that offers it. Every admin action calls
`requireAdminSession()` first, and each has a test that fails if that line is removed.

## Client components

86 files carry `"use client"`. A file earns the directive by needing a browser capability —
state, an effect, an event handler, a DOM measurement — not by being convenient. Adding it
to a component that only renders props pushes the whole subtree into the bundle.

## Where the rules are written down

- [`AGENTS.md`](AGENTS.md) — the working rules, in short
- `specs/025-frontend-architecture-refactor/contracts/directory-contract.md` — normative
- `ARCHITECTURE.md` at the repository root — how the halves fit together
- `.specify/memory/constitution.md` — binding, and it supersedes all of the above
