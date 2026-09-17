# Contract: Directory Structure and Import Rules

**Feature**: [spec.md](../spec.md) — FR-028 to FR-034b · **Research**: [R6](../research.md)

This is the contract a contributor — human or agent — codes against. It is normative: the
lint step enforces it, so a violation refuses a commit rather than waiting for review.

---

## 1. The tree

```text
frontend/
├── __test__/                   # Acceptance suite (Playwright): specs, support,
│                               # uat, README, and ALL generated output — reports,
│                               # results, and the suite's own build directory
│                               # (FR-038g-iii). Its configuration lives at the
│                               # frontend root, not here (FR-028g, FR-038f); it
│                               # shares the app's manifest, ignore file and
│                               # lockfile (FR-038c-i, FR-038b-i).
├── app/
│   ├── (admin)/                # page.tsx = server component, always
│   ├── (visitor)/              # + loading.tsx or an inline Suspense boundary,
│   │                           # + not-found.tsx wherever the inherited one misfits
│   └── api/                    # Read-only route handlers ONLY — incl. the refetch
│                               # path for every hydrated read (server-boundary §3c)
├── components/
│   ├── ui/                     # Vendor-shaped primitives ONLY. EXEMPT from the
│   │                           # one-component rule. Components only — no data (§4a)
│   ├── icons/                  # Shared icon components, incl. the picker. NOT exempt.
│   ├── layout/                 # Page chrome — cross-cutting, not a domain
│   ├── admin/<domain>/
│   └── visitor/<domain>/
├── providers/
├── schema/<domain>/            # One schema definition, shared server + client
├── lib/
│   ├── server/                 # Server-only. Unreachable from client components.
│   ├── client/                 # Browser-side. Never addresses the ticketing API.
│   ├── <domain>/               # Domain helpers
│   ├── icons/                  # Generated icon data + the BRAND_ICONS map (§4a)
│   ├── test/<domain>/          # Test scaffolding — fixtures, render helpers (§5)
│   ├── query-key.ts
│   ├── constant.ts
│   └── <shared>.ts             # format, utils, env — belong to no domain
├── hooks/                      # Cross-cutting hooks at the root, camelCase, one per file
│   └── <domain>/               # Domain hooks — interactive reads and hydrated queries
├── services/<operation>/       # Server actions
├── types/<domain>/
├── store/                      # Empty. A placement rule, not a container.
├── instrumentation.ts          # Startup registration point
└── proxy.ts                    # Route gatekeeper — ENTRY POINT ONLY (§6)
```

## 2. Domain vocabulary

Domain directory names are drawn from **one closed set**, shared with the backend
(Constitution Principle I): `admin`, `event`, `order`, `payment`, `ticket`,
`notification`.

This applies to `components/*/`, `lib/`, `schema/`, `types/`, `hooks/` and `services/`
alike. A contributor given a domain name can find its helpers, types, schemas, hooks,
actions and components without searching.

Inside `hooks/<domain>/` the split goes one step further: **one file per hook**, named for
the hook it exports (`use-event-terms.ts`), because a hook is the unit anyone imports
(clarified 2026-08-18). There is no `hooks/queries/` level — every hook that survives US1
is a query, so the directory would separate nothing.

**`booking` is not in the set.** Today's `components/booking/` must be mapped onto the
domain it actually serves, not carried across. Anything that cannot be mapped is raised,
not invented.

**Cross-cutting code stays out of domains.** `format`, `env`, `utils`, query keys,
constants, page chrome and shared primitives belong to no domain, and filing them under an
arbitrary one destroys the ownership signal the grouping exists to give.

**A value derived from one domain but displayed on another's surface is filed by what it
describes, not by what it is computed from** (FR-031a, added 2026-08-27). Both the type and
the component that renders it.

The case that settles it: the per-order-status sold breakdown is cut along **order**
statuses but describes **ticket**-type and package inventory. `SoldBucket` goes under
`types/ticket/`, beside the `TicketTypeAdminView` and `PackageAdminView` fields that carry
it; `sold-breakdown.tsx` goes under `components/admin/ticket/`, beside the surfaces that
render it. Filing by origin would put a display shape no order screen reads in the order
domain, and separate the type from the two types that declare it as a field.

Lint does not decide this — cross-domain type imports are permitted and already occur
(`types/ticket/registration.ts` imports `GenderOption` from `types/order/`). This rule
decides the question lint leaves open.

## 3. Import rules

| # | Rule | Enforcement |
|---|---|---|
| 1 | `lib/server/**` is unreachable from any client component | Custom rule (~20 lines) |
| 2 | `components/admin/**` ⇄ `components/public/**` may not import each other | `import/no-restricted-paths` |
| 3 | The ticketing API's address is referenced only inside `lib/server/**` | `no-restricted-imports` + 2 more mechanisms |
| 4 | No file exceeds 500 lines | `max-lines` |
| 5 | No file exports more than one React component | Custom rule |
| 6 | A unit test sits beside the file it targets | Custom rule |
| 7 | A form reads a server action's refusal through the shared form-error piece *(added 2026-09-17, FR-016c)* | Custom rule `contract/form-errors-shared` |

Rules 2, 3 and 4 use tooling already installed — `eslint-plugin-import` 2.32.0 and
`eslint-plugin-react` 7.37.5 arrive with the framework's config. **No new plugin is
required for any of the six.**

### Why rules 1, 5 and 6 need custom rules

- **Rule 1**: the client boundary is a **directive, not a directory**. No installed rule
  can express "this file carries `"use client"`". Prototyped; fires 23 times.
- **Rule 5**: `react/no-multi-comp` is the tempting answer and is the **wrong rule** — it
  counts *declarations*, not *exports*. Measured: **84 errors** on the current tree versus
  the 14 files that actually violate FR-033a. Shipping it would flag inline sub-components
  that the requirement permits.
- **Rule 6**: ESLint is a partial fit; a filename-to-subject existence check covers the
  half that matters.
- **Rule 7** *(added 2026-09-17)*: what it refuses is a form that can lose a refusal, and
  no installed rule knows what a server action's result is. It has two conditions
  (`contracts/refusals.md` §4): nothing but the shared piece, the action translation and
  tests may read `fieldErrors`; and a `"use client"` module that uses a `@/services/**`
  call's result must import `@/hooks/useFormErrors`, `@/lib/form-errors` or a hosting
  hook (`useAction`, `useBlockAction`, named in the rule's options). It landed with **no
  baseline** — every form was migrated in the change that turned it on — and is tested
  through ESLint's `Linter` API in `eslint-rules/form-errors-shared.test.ts`.

### Ordering constraint on rule 3

Rule 3's path-resolving backstop **cannot be enabled until `lib/env.ts` is split.** That
module mixes the API-address helpers with five QRIS merchant-identity getters that
legitimately belong in client code (FR-005j). Because the rule is file-granular, it
false-positives on a component importing only the merchant name. Verified by running the
real linter. The split is step 0 of the implementation sequence.

## 4. Exemptions

Declared in configuration, never left to judgement:

| Path | Exempt from | Why |
|---|---|---|
| `components/ui/**` | One-component rule **and the 500-line ceiling** | Vendor-shaped primitives — `dialog.tsx` exports 10 parts, `select.tsx` 9. Splitting breaks regeneration. The ceiling was added to this row on 2026-08-18: `icon-picker.tsx` is 504 lines, and the two ways to pass were to trim four lines (gaming the number) or split the file (breaking the regeneration the first exemption protects). A ceiling written for authored code does not apply to code this project does not author. |
| `**/*-data.ts` | 500-line ceiling | Generated output, not authored. The icon data is 8,785 lines. |
| `__test__/**` | Everything | Not application code. Excluded from the app's type-check, lint, unit runner, build context and image. That exclusion is also what makes this the right home for the suite's build output: the framework appends a custom build directory's generated types to the app's `tsconfig.json`, and the exclusion of this directory neutralises the entry (FR-038g-iii, research R28/R29). |

Measured with the exemptions in place: **exactly 3 files** violate the 500-line ceiling.

### 4a. `components/` holds components (FR-028f, added 2026-08-26)

The exemptions above are the reason this rule needs stating: `components/ui/**` is the one
path where the size and one-component rules are off, which makes it the path anything
awkward drifts into. It is for **vendor-shaped primitives**, and nothing else.

| Moves | To | Why |
|---|---|---|
| `icons-data.ts`, `brand-icons-data.ts` | `lib/icons/` | Data, not components. The `*-data.ts` ceiling exemption is by **filename**, so it travels with them |
| `brand-icons.tsx` (`BRAND_ICONS`) | `lib/icons/` | A `Record<string, IconType>` — a lookup table with no JSX |
| `icon-picker.tsx` | `components/icons/` | An application component, not a generated primitive |

**The move costs a split, and that is intended.** `icon-picker.tsx` is 550 lines exporting
two components; it passes today only under the `ui/**` exemption. Once it is filed as
authored code, FR-033a and FR-033b apply: `IconPicker`, `Icon` and `IconsColumnSkeleton`
become three files and `useIconsData` becomes `hooks/useIconsData.ts`. Extending the
exemption to `components/icons/**` is rejected — it would hand vendor-code relief to
authored code, which is the drift this rule corrects (research R17).

`components/icons/` must sit in the **shared** import zone alongside `components/ui`
(§3), or the audience that uses the picker cannot reach it.

### 4b. How code cites this specification (FR-054, added 2026-08-27)

Code and configuration cite this specification by **slug**, not by number:
`frontend-architecture-refactor FR-030`. Requirement ids keep their form.

**Why this one is different.** A merged specification's number never moves, so citing
`spec 021` is safe. This one has been renumbered four times (018 → 019 → 023 → 025 → 026),
and every renumber silently invalidated every citation. As of the rebase, 266 references
across 202 files read `spec 023` — which resolves to `specs/023-master-data-cache/`, a real
and unrelated specification. `frontend/eslint.config.mjs` carries 9 of them, and they are
the strings the commit gate quotes back when it refuses a commit (research R19).

**Citations of other specifications keep their numbers.** Only this one changes form, and
only because only this one keeps moving.

**Scope of the repair**: the 266 `spec 023` occurrences that mean this specification, the 19
`spec 025` occurrences, `.specify/feature.json`, the specification directory itself, and the
acceptance suite's own references — its README and environment templates. (`run-local.sh`
was on this list; FR-038g-iv deletes the script instead, so it needs no citation repair.)
Verified by SC-050.

## 5. Test placement

- **Unit and component tests**: beside their subject. Already true of all 36 existing
  files; this makes it enforced rather than customary.
- **Test *scaffolding*** — fixture modules, render helpers, fetch stubs shared by several
  tests — lives in **`lib/test/<domain>/`**, not beside the subject (FR-034c). It is a
  helper, and a `*-fixtures.tsx` in a route directory reads as application code to
  anything scanning the tree.
- **Acceptance tests**: `__test__/`, and nowhere else.
- **Both runners declare explicitly which files they match.** The acceptance runner must
  not rely on directory scoping alone — once unit tests are colocated throughout, the first
  person who tidies its `testDir` to the suite root turns it loose on every unit test in
  the application.

## 6. The gatekeeper's file

`proxy.ts` holds the `proxy` function and the `config` scope declaration, and nothing
else. Everything it decides — whether a session is usable, whether an absence was an
expiry, what a redirect carries — lives in `lib/server/gatekeeper.ts` (FR-033h).

Two reasons, and the second is the one that bites:

- The framework treats this file specially. It compiles it apart from the application,
  may deploy it in front of the application, and its own guidance is not to rely on
  shared modules or globals from it. Logic that accumulates there accumulates in the one
  file whose execution context is least like the rest of the codebase.
- It is the logic that most wants unit tests. A file whose shape the framework owns —
  one exported function, one exported config, invoked by the runtime rather than by a
  caller — is an awkward thing to test directly. A plain module beside it is not.

Named for what it is, rather than `middleware.ts`: that is the file convention this major
version deprecated and renamed away from, and reintroducing the word under `lib/` would
have contributors reading it as the old convention.

## 7. Script names

`npm test` is **contested** and must not be left implicit. The acceptance suite defines
`"test": "playwright test"` today and `AGENTS.md` documents `cd e2e && npm test`; the
application has no `test` script at all. After the move both live under `frontend/`.

**Contract**: name them `test:unit` and `test:e2e`, and update `AGENTS.md` in the same
commit. Leaving it implicit produces the worst outcome — `npm test` runs only the unit
suite while the acceptance gate *looks* co-located and is never invoked.
