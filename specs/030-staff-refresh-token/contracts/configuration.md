# Configuration Contract: Staff Session Refresh

**Feature**: [spec.md](../spec.md) · **Research**: [research.md](../research.md) §R6

Rewritten 2026-09-18. The withdrawn design had two settings
(`STAFF_REFRESH_TOKEN_ENABLED`, `STAFF_REFRESH_TOKEN_TTL`); **both are removed** and replaced by
the four below. Read by `backend/pkg/config/config.go` `Load()` at startup; a change takes effect
on restart, never on rebuild (FR-016). The frontend has no setting of its own.

## Variables

| Variable | Type | Default | Better Auth's name |
|----------|------|---------|--------------------|
| `SESSION_REFRESH_ENABLED` | boolean | `false` | — (Better Auth's `disableSessionRefresh`, inverted) |
| `SESSION_TTL` | Go duration (`168h`; **no `d` unit**) | `168h` (7 days) | `session.expiresIn` |
| `SESSION_UPDATE_AGE` | Go duration; **`0s` is legal** | `24h` | `session.updateAge` |
| `JWT_TTL` | Go duration | `15m` | the `jwt` plugin's expiry |

**`SESSION_TTL` is the length in BOTH modes**, and only the end it is counted from changes: from
the last use with refresh on, from sign-in with it off.

There used to be a second setting for the off mode, and it was called `JWT_TTL` — a name left
over from before spec 030, when sign-in minted a JWT. It named no JWT, defaulted to `12h`, and
was findable by nobody looking for a session setting. It is folded away: `JWT_TTL` now means the
stateless token's lifetime and nothing else. **An unconfigured deployment with refresh off
therefore gets a 168h session rather than a 12h one** — the one behaviour change the rename
carries.

**`0s` for the update age means refresh on every use** — Better Auth's `updateAge: 0`. It is a
legal value, not an unset one, and the validation below must not treat it as missing.

## Startup refusals

Appended to the same error list `Load` already reports in one pass. Each names the variable and a
value that would be accepted (FR-020):

| Condition | Message |
|-----------|---------|
| any of them malformed | `<NAME> must be a duration such as 12h, got "<v>"` / `must be a boolean` *(existing loader wording)* |
| `SESSION_TTL` ≤ 0 while refresh is on | `SESSION_TTL must be positive, got <v>; set a duration such as 168h (7 days)` |
| `SESSION_UPDATE_AGE` < 0 | `SESSION_UPDATE_AGE must not be negative, got <v>; set 0s to refresh on every request, or a duration such as 24h` |
| `SESSION_UPDATE_AGE` > `SESSION_TTL` while refresh is on | `SESSION_UPDATE_AGE (<v>) must not exceed SESSION_TTL (<v>); a session would expire before it could ever be refreshed` |
| `JWT_TTL` ≤ 0 | `JWT_TTL must be positive, got <v>; set a short duration such as 15m` |

**Deliberately NOT refused:** `JWT_TTL` greater than the session lifetime. A stateless
token outliving its session is exactly what constitution 10.0.0 admits; refusing it would refuse
the feature. The documentation states the exposure instead.

## `backend/.env.example` block (FR-021)

Replaces the `STAFF_REFRESH_TOKEN_*` block. It MUST say:

1. **Off by default.** Unset, a session lasts `SESSION_TTL` from sign-in and never slides — exactly
   as before this feature.
2. **What turning it on does.** Using a session pushes its end to now + `SESSION_TTL`, at
   most once per `SESSION_UPDATE_AGE`. Staff who keep working are never asked for their
   password again.
3. **There is no absolute ceiling.** An account used once a week never has to sign in again.
   Ending such a session is a revocation, not a wait.
4. **`0s` refreshes on every request**, at the cost of a write per request.
5. **Write 7 days as `168h`.** Go durations have no day unit; `7d` is refused.
6. **`JWT_TTL` is a revocation window, not a convenience.** A revoked, deactivated or
   signed-out staff member keeps API access for up to that long, because the token is accepted
   on its signature alone. Fifteen minutes is the default; lowering it is the only way to
   shorten the window. The console is unaffected — it uses the cookie, which revokes on the next
   request.
7. **Rotating `JWT_SECRET`** invalidates every issued stateless token. It does NOT invalidate
   sessions: those are random credentials, not signed ones.

Shipped example values: `SESSION_REFRESH_ENABLED=true`, `SESSION_TTL=168h`,
`SESSION_UPDATE_AGE=24h`, `JWT_TTL=15m`.

## Acceptance rig (`frontend/playwright.config.ts`)

| Instance | Settings |
|----------|----------|
| `api` (8100) | `SESSION_REFRESH_ENABLED: String(env.staffRefreshEnabled)`, `SESSION_TTL: "24h"`, `SESSION_UPDATE_AGE: "0s"`, `JWT_TTL: "15m"` |
| `api-throttle` (8102) | all unset — it keeps proving an unconfigured deployment starts with refresh off |

**The update age is `0s` on the rig on purpose**: every request refreshes, so a scenario can watch a
session slide without waiting out a throttle. `E2E_STAFF_REFRESH_ENABLED` keeps its name so
nothing outside this spec has to change.
