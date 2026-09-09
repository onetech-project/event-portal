# Specification Quality Checklist: Event-Scoped RBAC, Tenant & Booth Point Capture

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-08-31
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification

**Status: 16/16 pass.** No open product decisions remain.

## Structural integrity (verified 2026-08-31)

- 128 functional requirements, sequential FR-001..FR-139, no gaps.
- 24 success criteria, 38 assumptions, 8 dependencies — all sequential.
- Every `FR-0xx`, `SC-0xx` and `A-xx` cross-reference resolves to something that exists.
- 0 `[NEEDS CLARIFICATION]` markers.

## Clarifications resolved

| Question | Answer | Encoded in |
|----------|--------|------------|
| `(admin)` → `(super-admin)`? | Yes; today's admin *is* the Super Admin | FR-038, FR-039, A-15 |
| Sign-in credential | **Every role signs in by username & password except Super Admin**, who alone uses an email address | FR-007, FR-016–FR-020, FR-048, A-18–A-21 |
| Point rule | **Multiple only** — `floor(amount ÷ step) × pointsPerStep`, defaults Rp10.000 / 10 | FR-066, FR-067, SC-005, A-23 |
| Game master repeat awards | **Configurable**, "unlimited" expressible, default 1 | FR-071, FR-098, FR-099, A-22 |
| Tenant/Booth hierarchy | **Organisational entities** under an event, each owning users | FR-003–FR-008, A-24, A-25 |
| Admin console scope | Sign-in, tenant mgmt, booth mgmt, leaderboard mgmt — designs in draft | FR-118–FR-132, D-07 |
| Super Admin layout | Sidebar dashboard, design-system default palette | FR-133, A-29 |
| What mutates points | **Only** tenant sale, booth award, admin adjustment — never booking, registration, settlement, expiry, cancellation or gate admission | FR-102, SC-017 |
| Admin power over points | Change freely — any amount, either direction, no cap, no approval; every adjustment is a ledger entry naming its author | FR-109–FR-113, SC-018, A-31, A-32 |
| Staff onboarding | **Created directly, no email anywhere** — initial password shown once, handed over out of band; no invitation entity, token or expiry. Every user can change their own password | FR-041–FR-051, SC-020, A-17 |
| User-management scope | Admin is confined to their own event and can never create an Admin; Super Admin's authority is a strict **superset** across every event | FR-042, FR-043, FR-044, SC-021 |
| Revenue visibility | **Not a display rule — a storage rule.** The transaction amount is never persisted; only the derived points are. An organiser cannot see merchant revenue even with database access | FR-089, SC-006, A-28 |
| Point identity | Balances key on **(event, email)**, not on a ticket — several tickets sharing a holder address form one balance and one competitor. The ledger still records which ticket each interaction came through | FR-101, FR-105, FR-126, A-03, A-34, A-35 |
| Leaderboard storage | Per-email totals cached and updated on commit, but the **ledger stays authoritative** — rebuildable, flush costs only latency, outage never blocks awarding, drift reconcilable | FR-127, FR-134–FR-138, SC-022–SC-024 |
| Interaction limits | Tenant sales **unlimited** (no cap by ticket, email, tenant or day). Booth awards capped by a **per-booth setting** the admin edits — unlimited or a maximum, counted **per ticket, never per email** | FR-071, FR-089, FR-100, FR-122, A-06, A-22 |
| Multi-ticket holders | 5 tickets earn 5 booth awards. Sharing one holder email → all 5 land on one balance; 5 different emails → 5 balances. Both intended; the shared-email case means the leaderboard partly measures tickets bought | A-34, US3 scenarios 9–10 |
| Permission shape | **A permission is a route** (`method` + `path`); `parent_id` groups for the picker and grants nothing; only leaves are grantable. `roles.label` dropped — the name is the label, human-readable | FR-014, FR-015, data-model.md |
| Seeder guard | Every registered route must have a permission row and vice versa, **enforced by a test** — a missing seed makes a route unreachable, since the middleware fails closed | FR-015 |
| Session handling | **Both carriers, session authoritative.** Cookie for browsers, JWT carrying the session id for a planned mobile app; the session is checked every request, so a JWT grants nothing alone. Redis may cache, PostgreSQL decides, a flush signs nobody out. `token_epoch` retired | FR-021, FR-024–FR-028, A-36 |
| Event brand assets | Banner **and** logo in object storage on a **public-read, non-listable** prefix; `banner_url` retained as fallback; a guest page may show them but must not fail without them | FR-059–FR-064, A-37 |
| Auth as a domain | **One domain named `auth`**, not split. Splitting would put the session lookup and actor resolution across a boundary Principle II forbids joining, costing **two** round trips per request. Other domains reach it only through an injected interface | Principle I/II, A-38 |
| Refunds | **Do not exist** in this system and the spec must not imply one — verified against `order_statuses`, the backend, the seeded terms and Principle VI | A-33, Out of Scope |
| Award limit reset | **Every limit carries a period**: LIFETIME, DAY, WEEK or MONTH, resetting at midnight **Asia/Jakarta** (the server runs UTC; a UTC boundary lands at 07:00 local). The event setting is a GLOBAL a booth overrides — read at award time, not copied at creation — and a booth's limit is a named mode (INHERIT/UNLIMITED/FIXED) rather than an overloaded NULL | FR-070, FR-071, FR-072, FR-100, FR-123, FR-124, A-22 |
| Upload metadata | **One `uploads` table for every purpose.** `proof_uploads` → `uploads`, `transaction_id` → `ref_id` (UUID, **no FK**, NULL until the owning change is saved), plus `type_id` → a seeded `master_upload_type`. `event_id`/`tenant_id` **dropped** — `ref_id` is the only identifier and means *what claimed this*, never *who owns this*; both survive in the object key. At most one live brand row per `(type_id, ref_id)`. Access policy derived from the type in code, never stored; the owning event is resolved, never read from a column or parsed from the key | FR-060, FR-064, FR-091, FR-093, FR-094, FR-095 |

### Non-obvious consequences the answers forced

- A username carries no event, so sign-in cannot disambiguate one → usernames must be
  **globally unique** (FR-009). Easiest thing to get wrong at schema time.
- A user attaches to exactly one Tenant or Booth (FR-008), which is what keeps username
  sign-in free of a context chooser the design does not have (A-25).
- The award limit had to move from *per game master* to **per Booth** (FR-095, A-22) — the
  hierarchy made per-user counting a farming hole: three operators at one booth would have
  tripled a visitor's take.
- There is **no invitation flow at all**: every account is created directly with an initial
  password shown once (FR-041, FR-045). That forced a companion requirement — any signed-in
  user can change their own password (FR-050) — because otherwise every credential stays known
  to whoever created it.
- The Figma "6-digit PIN" is a short secret → **lockout is mandatory**, not optional
  (FR-032, A-21). `input-otp` with `REGEXP_ONLY_DIGITS` is the purpose-built component (A-30).
- The Super Admin console is **re-laid out**, not merely relocated, so SC-013 asserts
  capability parity rather than markup parity.
- Moving every role except Super Admin onto usernames removed the **sign-in context chooser
  entirely** (FR-022): a username is bound to one scope, the Super Admin is bound to none, so
  no account ever has a choice to make. The cost is that a person administering three events
  holds three accounts (FR-052, A-25).

## Adversarial review — 2026-08-31

Ran 5 independent reviewers (consistency, constitution compliance, codebase reality,
testability, coverage) over the pre-hierarchy draft, then refutation-first verification.
30 findings raised; 8 verified; 3 survived; the remaining 22 were assessed directly.
**All findings that held are fixed.** The consequential ones:

| Finding | Fix |
|---------|-----|
| **A-12 was wrong**: pre-signed upload *does* breach Principle X twice — the browser fetches a non-application endpoint, and the object PUT is a write path that is not a server action | A-12 rewritten to concede both; Principle X added as blocker 3; D-01 extended |
| **A-15 was factually wrong**: `frontend/app/(super-admin)/` does not exist at all, and the other route groups are empty and **untracked** — no spec created them | A-15 rewritten from a direct working-tree check; the group must be created, and each needs a committed file since Git ignores empty directories |
| Booth award had no default, making "never unset" contradict the unconfigured-award handling | Event default seeded at 10 points (FR-069); the unconfigured state removed entirely (A-26) |
| `events` is a Principle VII cached surface, so the new brand-colour write path had no invalidation duty | FR-058, A-27 |
| Per-client throttling would key on the application server's single address, so one operator's failures would refuse the whole venue | FR-033 (address forwarding, per Principle X) |
| Gate Keeper was creatable but had no credential path — the role was unreachable | FR-049 (created with an email identifier, like an Admin) |
| Revocation SC allowed a 60-second window, contradicting "no waiting" | FR-031 and SC-010 both now assert refusal on the *next* request |
| Minimum amount was enforced only by a disabled browser control | FR-080 (independent API refusal) |
| Ledger omitted which rule produced an award, so SC-005 was unverifiable after any config change | FR-103 records the configuration in force |
| The request's literal UI strings were dropped | FR-075, FR-081, FR-083, FR-088 carry them verbatim |
| `attendees.email` is nullable and blank holder emails are an exercised path | FR-077 requires a placeholder |
| `admins` has no display-name or active column to migrate | FR-012 seeds both |
| Operator scan's binary valid/invalid appeared to contradict the ticket domain's five-outcome, window-aware validation | A-07 and FR-076 state it as a deliberately narrower question, not a redefinition |
| Timing criteria had no device, network or trial baseline | Stated once above the Success Criteria |
| Governance table listed 5 "blockers", but two were not blocking | Restructured into 4 blockers and 3 constraints that need no amendment |

Refuted and correctly left alone: the claim that FR-007's single-identifier rule breaks
multi-role accounts (FR-052 keys on the identifier, not the person); that SC-009 contradicts
the per-booth limit; and two claims that Principle IX forbids lockout (it does not — its only
use of the word is about a misconfigured throttle refusing startup).

## Resolved — A-28 (was the last open decision)

"Don't show the revenue" turned out to be a **storage** rule, not a display rule: the
transaction amount is never written to the database. It is received, validated against the
minimum, converted to points, and discarded (FR-089). Hiding revenue is therefore a property
of the data model — an organiser cannot see merchant takings even with direct database access,
and no future screen can surface it by accident.

Three consequences are recorded in A-28 as the price of that guarantee:

1. A points dispute is settled by the proof image, not by arithmetic against a stored figure.
2. SC-005 can only be verified in flight, by a test that knows the amount it submitted.
3. The proof image is a photo of a QRIS payment and often shows the amount — so the database
   holds no figure, but the object store holds a picture of one. FR-093 restricts proofs to
   staff of the owning event; the residual is stated rather than glossed over.

## Constitution — amended, no longer blocking

**v6.7.0 → v6.8.0** admitted the feature: Principle VI's scope carve-out (loyalty points,
leaderboards, multi-organizer), Principle I's domain set (`auth`, `points`), Principle X's
bounded object-transfer, and the Technology Stack's object store — plus **Principle XI (Points
as an Append-Only Ledger)** binding what was admitted.

**v6.8.0 → v6.9.0** then added per-email point totals and the ranking over them to Principle
VII's enumerated cacheable surfaces, and admitted incremental update on commit for that surface
alone. Four constraints keep it a cache rather than a second source of truth: update after
commit and outside the transaction, every total rebuildable from the ledger, a reconciliation
that reports drift, and the ledger winning any disagreement.

Propagated to `PRD.md` §1.6 (both amendments) and `ARCHITECTURE.md`'s domain set (6.8.0).
`SCHEMA.md` deliberately untouched — neither amendment defines a table, and the repository rule
is that SCHEMA.md moves with the migration that realises one (D-02).

**Nothing blocks `/speckit-plan`.**

