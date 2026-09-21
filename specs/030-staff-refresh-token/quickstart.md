# Quickstart: Validating Staff Session Refresh (Better Auth model)

**Feature**: [spec.md](spec.md) · **Contracts**: [http-api.md](contracts/http-api.md), [configuration.md](contracts/configuration.md), [frontend.md](contracts/frontend.md)

Rewritten 2026-09-18 with the model. The withdrawn guide drove `POST /auth/refresh` and a
rotating token; there is no such endpoint now.

---

## 0. Prerequisites

```bash
# From the repository root.
REDIS_PORT=6380 docker compose up -d postgres redis mailpit objectstore objectstore-init
```

**Migration 000058 is REPLACED, not followed** (research R7), and it is already applied locally
from the withdrawn design. So migrate DOWN first, then up, on BOTH databases:

```bash
# down one on each, then up
docker compose run --rm --entrypoint migrate migrate -path=/migrations \
  -database='postgres://ticketing:ticketing@postgres:5432/ticketing?sslmode=disable' down 1
docker compose run --rm --entrypoint migrate migrate -path=/migrations \
  -database='postgres://ticketing:ticketing@postgres:5432/ticketing_test?sslmode=disable' down 1
docker compose run --rm migrate up
docker compose run --rm --entrypoint migrate migrate -path=/migrations \
  -database='postgres://ticketing:ticketing@postgres:5432/ticketing_test?sslmode=disable' up
```

**Expected:** both report version `58`, and `\d sessions` shows `token_hash` and
`last_renewed_at` — and NOT `refresh_generation`. Every pre-existing session row is gone; that is
the migration doing what its comment says.

Never run the Go suite and the acceptance suite at once: they share `ticketing_test`.

---

## 1. Configuration refuses bad values (FR-020; US3 #6)

From `backend/`, each must exit non-zero **before** listening, naming the setting:

| Command | Expected |
|---------|----------|
| `SESSION_REFRESH_ENABLED=true SESSION_TTL=7d go run ./cmd/api` | `must be a duration such as 12h, got "7d"` |
| `SESSION_REFRESH_ENABLED=true SESSION_TTL=0s go run ./cmd/api` | `SESSION_TTL must be positive` … `such as 168h` |
| `SESSION_UPDATE_AGE=-1h go run ./cmd/api` | `must not be negative` … `set 0s to refresh on every request` |
| `SESSION_REFRESH_ENABLED=true SESSION_TTL=1h SESSION_UPDATE_AGE=24h go run ./cmd/api` | `must not exceed SESSION_TTL` … `would expire before it could ever be refreshed` |
| `JWT_TTL=0s go run ./cmd/api` | `JWT_TTL must be positive` … `such as 15m` |
| `SESSION_UPDATE_AGE=0s go run ./cmd/api` | **starts** — zero is legal and means refresh on every use |
| `go run ./cmd/api` *(nothing set)* | starts; refresh off |

---

## 2. The session slides, by hand

Start the API with `SESSION_REFRESH_ENABLED=true SESSION_TTL=2m
SESSION_UPDATE_AGE=0s JWT_TTL=15m` and sign a staff account in.

| Step | Request | Expected |
|------|---------|----------|
| a | `POST /auth/login` | `data.session_token` is ~43 opaque characters — **not** three dot-separated JWT parts; `expires_at` about 2 minutes out |
| b | `SELECT token_hash IS NOT NULL, expires_at FROM sessions` | the hash is present; **the credential itself appears nowhere in the row** |
| c | wait 90s, then `GET /auth/me` with `Cookie: staff_session=<token>` | 200, and the row's `expires_at` has moved to about 2 minutes from NOW |
| d | keep calling every 60s for 5 minutes | still 200 — the session outlives its own lifetime because it keeps being used (US1 #2) |
| e | stop for longer than 2 minutes, then call again | 401 — nobody used it, so it expired (US1 #4) |
| f | sign in again, then `POST /auth/logout`, then call with the copied cookie | 401 on the next request (US2 #1) |

**The throttle (US3 #4).** Restart with `SESSION_TTL=2m SESSION_UPDATE_AGE=1m` and
sign in again; then call `GET /auth/me` within the first minute. `expires_at` does **not** move,
and neither does `last_renewed_at`. Call again after the minute has passed and both move.

> The update age must be **at or under** the lifetime, so `SESSION_UPDATE_AGE=24h` cannot be
> demonstrated against a two-minute lifetime — startup refuses that pair outright, naming both
> values (§1). An earlier draft of this section asked for exactly that combination; the API was
> right and the instruction was wrong.

---

## 3. The two carriers behave differently (US4)

Still with the API above:

| Step | Request | Expected |
|------|---------|----------|
| a | `POST /auth/token` with the session cookie | 200 with a JWT and `expires_at` = now + 15m |
| b | `GET /auth/me` with `Authorization: Bearer <jwt>` and no cookie | 200, and **no session row is read** — check with `log_statement=all` or by deleting the row first |
| c | delete the session (sign out), then repeat (b) | **still 200** until the JWT expires — the window constitution 10.0.0 admits |
| d | repeat with the session COOKIE | 401 immediately |
| e | `POST /auth/token` with the deleted session's cookie | 401 — a token cannot be minted once the session is gone (US4 #2) |
| f | `POST /auth/token` with only the JWT | 401 — it never mints its successor |

**Log check:** `grep -E "staff_session=|eyJ|token_hash" <api log>` returns nothing (FR-024).

---

## 4. Backend tests

```bash
cd backend && ./scripts/test.sh ./internal/auth/... ./internal/points/... ./pkg/config/... ./cmd/api/...
```

Must include: the credential's mint/hash/compare; sliding with the update age passed and not
passed; expiry from disuse (a two-second lifetime); every revocation route refusing the cookie on
the next request; the stateless path reading no row; a JWT surviving its session's deletion until
expiry; the token endpoint refusing a dead session and refusing a JWT; config refusals in one
pass; the stream closing when its check fails; `permissions_test.go` and `architecture_test.go`
still green.

---

## 5. Frontend unit tests

```bash
cd frontend && bun run test:unit
```

Covers `gatekeeper.test.ts` (rewritten), `session.test.ts` (rewritten), `api.test.ts` (the
credential travels as a `Cookie` header), and the delivered workspace hooks and components.

---

## 6. Workspace refactor check (SC-008) — already delivered

```bash
cd frontend && grep -rnE 'workspace="(admin|super-admin)"|surface=\{\{ *workspace|destination="/|logout\.bind\(null, *"|workspace="/' \
  app components --include='*.tsx' | grep -v '\.test\.'
```

**Expected:** no output.

---

## 7. Acceptance suite (scoped: the implementing agent's run)

Kill anything on 3100, 8100, 8101, 8102 first.

```bash
cd frontend
bun run test:e2e -- specs/staff-session-refresh.spec.ts specs/admin-console.spec.ts \
  specs/profile.spec.ts specs/staff-rbac.spec.ts specs/user-management.spec.ts
# the delivered refactor, which must still pass untouched
bun run test:e2e -- specs/admin-event.spec.ts specs/event-admin.spec.ts specs/event-fees.spec.ts \
  specs/story-mission.spec.ts specs/visitor-leaderboard.spec.ts specs/tenant-pos.spec.ts \
  specs/booth-awards.spec.ts specs/operator-scan.spec.ts specs/gate-keeper.spec.ts
```

A scoped pass is evidence about those flows and **not** the acceptance gate (Principle VIII).

### Maintainer's runs

```bash
cd frontend && bun run test:e2e                                  # refresh on (rig default)
cd frontend && E2E_STAFF_REFRESH_ENABLED=false bun run test:e2e  # refresh off: SC-002
cd frontend && E2E_CACHE_ENABLED=false bun run test:e2e          # Principle VII
cd frontend && E2E_RATE_LIMIT_ENABLED=false bun run test:e2e     # Principle IX
```

---

## 8. Manual console walk-through (optional, headed)

1. API at `SESSION_TTL=2m`, `SESSION_UPDATE_AGE=0s`, refresh on.
2. Sign in as an Admin, then use the console continuously for 5 minutes.
   **Expected:** never sent to sign-in — each click slides the session (US1 #2).
3. Leave it idle for 3 minutes, then click something.
   **Expected:** the sign-in screen, saying the session expired (US1 #4, FR-015).
4. Sign in again; in a second browser, have a Super Admin deactivate the account.
   **Expected:** the first browser lands on sign-in at its next click, with **no** "expired"
   message — a revocation is not an expiry (FR-015).
