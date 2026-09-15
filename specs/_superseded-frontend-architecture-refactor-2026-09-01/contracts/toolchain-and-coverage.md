# Contract: Toolchain, Test Runner and the Coverage Gate

**Feature**: [spec.md](../spec.md) — FR-055 to FR-067 · **Research**: [R32–R39](../research.md)

This is the contract a contributor — human or agent — invokes. It is normative: the commit
hook runs it, so a violation refuses a commit rather than waiting for review.

It is written **by role**, not by product name, and that is deliberate. The Constitution
learned this lesson twice — Principle VIII was made path-independent so relocating the
acceptance suite needed no amendment, and this addendum's amendment makes the unit tier
tool-independent for the same reason (plan, Constitution Check 2026-08-28). A contract that
hard-codes `bun test` re-arms the trap that naming `Vitest` set.

---

## 1. The runner

One JavaScript runtime and one package manager for the frontend: **Bun 1.4** (FR-062).

| Concern | Answer |
|---|---|
| Lockfile | `bun.lock`, and **only** `bun.lock`. `package-lock.json` is deleted |
| Install | `bun install --frozen-lockfile` — in the image, and in any pipeline |
| Unit and component tests | `bun test`, colocated beside their subjects (FR-034) |
| Acceptance suite | Playwright, run under Bun (FR-065) |
| Image | `oven/bun` at every stage, started with `bun server.js` (FR-066) |

**Node is not a prerequisite of the frontend after this change** — with one conditional
exception. If the acceptance suite does not meet its bar under Bun (§5), Node is retained for
that tier alone and the specification records why. That fallback is a stated outcome, not a
silent tolerance.

---

## 2. Test discovery

`bun test` matches `*.test.*`, `*_test.*`, **`*.spec.*`** and `*_spec.*` by default. The
acceptance suite's files are `*.spec.ts`.

```toml
[test]
pathIgnorePatterns = ["__test__/**"]
```

**This entry is load-bearing and is not a tidy-up** (R39). Without it the unit runner collects
the entire Playwright suite and attempts to execute it — a failure that presents as extra
tests rather than as an error.

**Do not port the nested-`node_modules` exclusion** from the previous runner's configuration.
It existed because that runner's root-anchored pattern missed `__test__/node_modules/` and it
collected a dependency's own vendored tests. Bun ignores `node_modules` at any depth without
being told. A ported pattern here would be a rule nobody can explain.

---

## 3. The commit gate

Two commands, and only two (FR-043–FR-044a):

| Command | Job |
|---|---|
| the staged-file runner | Format and lint what is being committed |
| the **instrumented** full unit suite | Prove the change broke nothing, and hold the coverage floor |

**One run, not two** (FR-056). The coverage flag instruments the run; it does not select a
different set of tests. A hook that ran the suite plain and then again for coverage would pay
twice for one result.

**The full suite, not a subset** (FR-046). A change-filtered invocation exists and is
**declined**: selecting a subset trades affordability for the risk of breaking a test whose
file was not staged.

A bare, uninstrumented invocation stays available as a named script for local iteration. It
is not the gate.

---

## 4. Coverage

### 4a. What is measured

Everything shipped, **minus** this list (FR-057) — which is shared verbatim with §4c and not
restated there:

| Excluded | Why |
|---|---|
| `loading.tsx`, `layout.tsx`, `error.tsx`, `not-found.tsx` | Framework shells. A unit test of them is theatre; the acceptance suite is their real coverage |
| `types/**`, `*.d.ts` | No runtime behaviour to exercise |
| configuration, `scripts/` | Not shipped to a user |
| `__test__/**`, and the test files themselves | The suite and the tests are not the subject |

Everything else is in scope: every `page.tsx`, `route.ts`, component, `lib/`, `services/`,
`schema/`, `hooks/`, `providers/` and `store/` file.

### 4b. What the numbers mean — and what they do not

**Coverage sees only files a test loaded.** A module with no test at all is not counted at 0%;
it is **absent**. Adding untested modules therefore moves the figure **up**.

Read the two numbers as *depth over the tested set*. Breadth is §4c's job, and only §4c's.

| Property | Value |
|---|---|
| Metrics | Lines and functions. **Branch and statement coverage do not exist here** |
| Thresholds | Pinned to the measured baseline, rounded down ([data-model](../data-model.md) §14) |
| Default output | `lcov` under `coverage/`, already git-ignored |
| The per-file table | On demand, from the named coverage script — never on every commit |

Thresholds may be **raised** in a deliberate commit. They may not be lowered, and they may not
be self-updating: a run that rewrites its own configuration inside a commit hook leaves an
unstaged edit behind every commit.

### 4c. What coverage cannot see, and what covers it instead

**Every non-exempt source module has a colocated test file** (FR-058). Enforced by a lint rule
beside the five already in `frontend/eslint-rules/`, so a violation refuses a commit.

This is the **inverse** of the existing colocation rule, which requires a test to have a
subject. Together: no orphan tests, no untested modules.

| | Guarantees | Does not guarantee |
|---|---|---|
| The rule | A module has a test **file** beside it | That the file tests anything |
| Coverage | How deeply the loaded set is exercised | That every module is loaded |

**It ships with a committed baseline of 134 existing modules** (133 after the first was cleared) ([data-model](../data-model.md)
§15). The list may shrink. It may not grow. Without it, a whole-tree lint reports 138 errors on
its first run — the same day-one refusal that FR-059's baseline exists to prevent for coverage.

**Note where the rule actually bites.** The hook lints **staged files only**, so a listed
module stays unexamined until someone touches it. The whole-tree lint invocation is where the
baseline earns its keep.

---

## 5. The bar for moving the acceptance gate

The acceptance suite is what verifies every other item in this contract, so moving it is the
one change that cannot be verified by itself.

**It is accepted only on the suite's own bar: green in both cache modes** — cache enabled and
disabled (FR-065). A release note is evidence that it should work, not evidence that it does.
The failure mode is not a build error; it is a gate that still reports green while testing
less, which is the exact defect Principle VIII is written against.

---

## 6. What no test tier reaches

The acceptance suite builds and serves a production build. **It never starts the container.**
`bun server.js` against the standalone output is therefore exercised only in deployment, on
the payment path (FR-066).

A **container smoke check** covers that seam: build the image, start it, request a route,
confirm the response. It MUST be **shown red against a deliberately broken image** before it
is trusted — a check never seen fail proves nothing, which is the standard Principle VIII
already sets for a regression test.

The image also MUST NOT run as root. The Bun images create a `bun` user at uid 1000 but do
**not** switch to it, unlike the Node images this replaces, so `USER bun` is explicit and the
copies are `--chown=bun:bun` (R37).

---

## 7. Framework build settings

| Setting | Value | Note |
|---|---|---|
| Next.js | Pinned exactly — no caret | FR-006's requirements cite the **installed** docs; a range lets them drift |
| Turbopack | Already the default for `dev` and `build` | Verify; do not add a flag (R35) |
| React Compiler | `reactCompiler: true` | Stable in this major. Costs build time — it depends on Babel |
| `experimental` blocks | **None** | The Babel-free compiler port is experimental and is rejected on this specification's own precedent (FR-006f, FR-024g) |

---

## 8. What this contract does not claim

- **Not that the frontend is well covered.** Two numbers over a loaded set and a list of 138
  untested modules are what exist. The list is a floor under a known state, not a report card.
- **Not that the backend is covered.** `go test` still runs with no coverage profile
  (FR-061). Out of scope, recorded, not half-done.
- **Not that a colocated test file is a test.** §4c says what the rule can and cannot see.
