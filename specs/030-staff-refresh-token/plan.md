# Implementation Plan: Staff Session Refresh and Path-Derived Staff Workspace

**Branch**: `feat/ttl` | **Date**: 2026-09-18 (re-planned) | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/030-staff-refresh-token/spec.md`

**Note**: This plan was rewritten on 2026-09-18. The previous one described a rotating refresh
token with replay detection; the clarification session replaced that model with Better Auth's,
and constitution 10.0.0 admitted the part of it the constitution previously forbade. The
withdrawn implementation is in the working tree, uncommitted, and is removed by these tasks
(research.md §R9).

## Summary

**Three changes, one release.**

**1. A sliding staff session.** A sign-in lasts `SESSION_TTL` (7 days by default), and
**using it pushes that end forward**, throttled by `SESSION_UPDATE_AGE` (24 hours) so the
write happens at most once per interval. There is no refresh endpoint and no second credential:
resolving a session and refreshing it are one statement (R2). There is no absolute ceiling — a
session ends by disuse or by revocation.

**2. Two carriers that revoke differently.** The console holds an opaque **session cookie**,
32 random bytes stored only as a hash, which the API resolves on every request. An API consumer
may hold a **stateless JWT** (`JWT_TTL`, 15 minutes), accepted on signature and expiry
alone — the fenced exception constitution 10.0.0 admits. It is minted only against a live
session, never refreshes itself, and is never the browser's credential.

**3. Path-derived staff workspace — ALREADY DELIVERED.** Every hand-written per-workspace value
now comes from the address through `useStaffWorkspacePrefix()` / `useStaffWorkspace()` /
`useStaffEventSurface()`. Done, unit-tested and lint-clean before the model changed; it shares
no files with the session work and needs nothing further but its scoped acceptance run.

## Technical Context

**Language/Version**: Go 1.26.5 (backend); TypeScript 5 on Bun, Next.js 16.3.3, React 19.2.4

**Primary Dependencies**: Echo v4.15.4, pgx v5.10.0, sqlc, golang-jwt v5.3.1 (the stateless
token), `crypto/rand` and `crypto/sha256` (the session credential — no new module); on the
frontend, `next/server` and `next/navigation`. Playwright 1.62 for acceptance.

**Storage**: PostgreSQL. `sessions` gains `token_hash` (unique) and `last_renewed_at`, and loses
the rotation columns; migration `000058` is rewritten in place (R7) because it is uncommitted
and local-only. SCHEMA.md moves with it. Redis is untouched: no session is cached.

**Testing**: Go unit and database-backed (`backend/scripts/test.sh`); frontend unit
(`bun run test:unit`); Playwright acceptance, with `staff-session-refresh.spec.ts` rewritten.

**Target Platform**: Linux containers. The Go API behind the Next.js application server; browsers
never call the API.

**Performance Goals**:

- Authentication stays **one round trip per request** — the refresh rides inside the existing
  `ResolveActor` query as a CTE (R2).
- At the default update age, a staff member costs **one session write per day**, not one per
  request. At `SESSION_UPDATE_AGE=0` it is one per request, by the operator's choice.
- The stateless path reads **no rows at all**.

**Constraints**:

- No cache call and no gateway call on the authentication path (AGENTS.md).
- `points` must not import `auth`; the stream check stays an injected closure (Principle II).
- Fail closed: a resolver error is 401 or 503, never an allow (Principle XIII, unchanged).
- No session credential, JWT or hash in any log (FR-024).
- One clock decides: expiry and the update-age threshold are both evaluated by PostgreSQL.

**Scale/Scope**: five staff roles, a handful of concurrent staff per event. About 11 backend
files and 1 migration; about 5 frontend files (mostly deletions); 1 acceptance spec rewritten.
The delivered workspace refactor already touched 34 component, page and layout files.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

**Constitution version: 10.0.0** (amended 2026-09-18 for this feature; see its Sync Impact
Report). The amendment is what makes this plan admissible at all — without it, FR-009a is a
straight violation of Principle XIII.

| Principle | Verdict | How this plan complies |
|-----------|---------|------------------------|
| **I. Modular Monolith** | PASS | All of it lands in `internal/auth` and `cmd/api` wiring. No new process. |
| **II. Domain Isolation** | PASS | The stream's session check stays an injected `func(echo.Context) error` from `cmd/api`. `architecture_test.go` unchanged. |
| **III. DTO Isolation** | PASS | `SignInResponse` changes shape; a new token-response DTO is added. No sqlc row crosses a handler. |
| **IV. Transactional Integrity** | PASS | Refresh is one conditional statement, not a read-then-write, so concurrent requests cannot both "win" — and there is nothing to win: they set the same value. No lock is held across a handler. |
| **V. Payment Gateway Abstraction** | N/A | Untouched. |
| **VI. Guest-First MVP Scope** | PASS | Staff only. The guest journey and the visitor identity are untouched; the gatekeeper still evaluates no session on public routes. |
| **VII. Cache as a Disposable Read Accelerator** | PASS | No session is cached, in Redis or anywhere. |
| **VIII. End-to-End Acceptance Coverage** | PASS, with two written exclusions | See the block below. |
| **IX. Request Throttling** | PASS | No throttle added or changed. Refresh has no endpoint to throttle — it happens inside already-authenticated requests. |
| **X. Frontend Rendering and Data Boundary** | PASS | The cookie stays `httpOnly`, `SameSite=Lax`, `Secure` in production. The browser still never calls the API. The gatekeeper stops refreshing and returns to deciding only. |
| **XI. Points as an Append-Only Ledger** | N/A | Untouched. |
| **XII. Visitor Identity Is an Assertion** | PASS | No session, no cookie, no JWT reaches it. Its route handlers stay outside the matcher. |
| **XIII. The Session Is the Authority** | PASS **under 10.0.0**, and only because of it | See below. |

**Principle XIII, rule by rule, against the amended text.**

1. **PostgreSQL owns every session.** Yes. Nothing is cached; the row is the session.
2. **Revocation deletes the row.** Unchanged — and with rotation gone there is now exactly one
   way a session ends early.
3. **A credential that NAMES a session grants nothing on its own.** The cookie carrier resolves
   the row on every request, and every browser-facing credential is of that kind.
4. **The one stateless carrier, fenced.** Each clause is met by construction:
   - *never the browser's credential* — the console holds the cookie; the frontend never
     requests or stores a JWT;
   - *minted only against a live session* — the token endpoint is on the authenticated group and
     re-resolves at issue (R5);
   - *never self-renewing* — it authenticates nothing that can mint a token, because the endpoint
     takes the cookie path;
   - *short and deployment-configured* — `JWT_TTL`, env-read at startup, 15 minutes;
   - *no wider authority* — claims carry the role and scope the session had at issue, and the
     route map is the same one the stateful path uses (R4);
   - *window documented where the setting lives* — FR-021 and the `.env.example` block;
   - *no denylist* — none is introduced; time is the only bound.
5. **Ending a credential is one mechanism.** Deleting the row. No epoch, no denylist, no version
   column — and the rotation counter that prompted the question last time is gone entirely.
6. **Only existence and expiry may be cached.** Nothing is cached. The route map loaded at
   startup is **seed data, not session data** (R4) — it says what a ROLE may do, never whether a
   session lives.
7. **Fails CLOSED.** A resolver error is 401 or 503. The refresh riding inside the same statement
   cannot turn an error into an allow.

**End-to-end acceptance (Principle VIII) — always applicable, never omit this row:**

- [x] **Does this feature touch a flow the suite covers?** Yes: admin console auth. Specs that
      change or must be re-run: `staff-session-refresh.spec.ts` (rewritten),
      `admin-console.spec.ts`, `profile.spec.ts`, `staff-rbac.spec.ts`, `user-management.spec.ts`.
      For the delivered workspace refactor: `admin-event`, `event-admin`, `event-fees`,
      `story-mission`, `visitor-leaderboard`, `tenant-pos`, `booth-awards`, `operator-scan`,
      `gate-keeper`.
- [x] **Which new scenarios cover the new flow?** research.md §R10's table — sliding observed
      through the API, revocation on the next request, the JWT's window, and refresh-off.
- [x] **Is it a bugfix in a covered flow?** No.
- [x] **Does anything change under `E2E_CACHE_ENABLED=false`?** No: no cache is involved.
      `E2E_STAFF_REFRESH_ENABLED=false` remains the maintainer's second run (SC-002).

**Gate result: PASS.** Nothing to record in Complexity Tracking: the one deviation this feature
needs was resolved by amending the constitution rather than by carrying a justification, which
is what Governance asks for when a principle itself has to change.

**Governance documents already moved with the amendment** (constitution 10.0.0): PRD.md §1.3 and
ARCHITECTURE.md §3.8 describe the sliding session and the two carriers. **SCHEMA.md moves with
the migration**, in the implementation commit, per the repository rule.

## Project Structure

### Documentation (this feature)

```text
specs/030-staff-refresh-token/
├── spec.md              # rewritten 2026-09-18 for the Better Auth model
├── plan.md              # this file
├── research.md          # R1–R11, rewritten
├── data-model.md        # sessions' new shape, the credential, the claims, config
├── quickstart.md        # validation guide
├── contracts/
│   ├── http-api.md      # sign-in response, the two carriers, the token endpoint
│   ├── configuration.md # the four settings and their refusals
│   └── frontend.md      # cookies, the simplified gatekeeper, the workspace hooks (delivered)
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks) — REGENERATED, the current file is stale
```

### Source Code (repository root)

```text
backend/
├── migrations/
│   ├── 000058_sliding_sessions.up.sql      # REPLACES 000058_session_refresh_rotation
│   └── 000058_sliding_sessions.down.sql
├── pkg/config/config.go        # the four settings (R6); the two refresh settings removed
├── internal/auth/
│   ├── queries/auth.sql        # CreateSession by hash; ResolveActor refreshes in a CTE (R2);
│   │                           #   RotateRefreshGeneration + GetRefreshState removed
│   ├── session_token.go        # NEW: mint 32 random bytes, hash, constant-time compare
│   ├── session.go              # Issue stores a hash; RenewalPolicy replaces RefreshPolicy;
│   │                           #   Renew/RefreshRefusal/grace removed
│   ├── claims.go               # NEW: the stateless token's claims and the route map (R4)
│   ├── middleware.go           # two carriers (R3); cookie first
│   ├── service.go              # SignIn returns the credential; IssueToken; Refresh* removed
│   ├── handler.go              # POST /auth/token; the refresh route removed
│   ├── dto.go                  # session credential + token response; refresh fields removed
│   ├── repository.go           # hash lookup; rotation methods removed
│   └── *_test.go               # refresh_*_test.go deleted; session_refresh_test.go added
├── internal/points/handler.go  # UNCHANGED (the stream check stays)
└── cmd/api/main.go             # new policy + route map wiring; refresh wiring removed

frontend/
├── proxy.ts                    # refresh and the /api/* matcher entries removed
├── lib/server/
│   ├── gatekeeper.ts           # needsRenewal / RENEW_MARGIN_MS / isStaffRouteHandlerPath removed
│   ├── refresh.ts, refresh.test.ts   # DELETED
│   ├── session.ts              # one credential cookie; REFRESH_COOKIE removed
│   └── api.ts                  # presents the session cookie upstream, not a bearer
├── hooks/useStaffWorkspace.ts  # DELIVERED, unchanged
└── __test__/
    ├── support/env.ts          # unchanged (the E2E flag keeps its name)
    ├── ../playwright.config.ts # the four rig settings (R10)
    └── specs/staff-session-refresh.spec.ts  # rewritten for sliding

SCHEMA.md                       # sessions' new shape, in the migration's commit
```

**Structure Decision**: unchanged — the existing `backend/` modular monolith and `frontend/` BFF.
The session work is confined to `internal/auth` plus configuration and wiring; the frontend's
share is mostly deletion. No directory is added.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

None. The single conflict this feature raised — a stateless carrier against Principle XIII — was
taken to the constitution and resolved there (10.0.0), with the exposure fenced and the voiding
condition named. Carrying it here as a justified violation would have been the wrong instrument:
Governance reserves that for deviations, not for a rule the project has decided to change.
