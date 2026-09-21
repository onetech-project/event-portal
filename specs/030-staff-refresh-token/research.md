# Research: Staff Session Refresh (Better Auth model)

**Feature**: [spec.md](spec.md) · **Plan**: [plan.md](plan.md) · **Date**: 2026-09-18

**This file was rewritten on 2026-09-18.** Its previous contents described a rotating refresh
token with replay detection, which the clarification session withdrew. That design was built
and verified before the change; what is left of it in the working tree is inventoried in R9 and
removed by the new tasks.

Nothing here is marked NEEDS CLARIFICATION: five clarifications settled the model, and
constitution 10.0.0 settled whether it may ship.

---

## R1. The session credential: random, presented whole, stored hashed

**Decision.** A session's credential is 32 bytes from a cryptographic RNG, encoded base64url.
The row stores **only its SHA-256 hash**, under a unique index; a request is resolved by hashing
what it presented and looking that up.

**Rationale.**

- **FR-023 forbids deriving it from anything a client sees.** The previous design's raw session
  id failed that twice over: it is the row's primary key AND it sits in every JWT payload. A
  random secret has no such relationship to anything.
- **FR-012 forbids storing it presentably.** A hash satisfies that with no key management: there
  is nothing to rotate, unlike the HMAC scheme the withdrawn design needed.
- **No key, because nothing needs to be re-derivable.** The withdrawn design derived tokens so a
  simultaneous refresh could be handed the winner's token. Sliding has no such problem: the
  credential never changes, so two requests refreshing at once both simply push a date.
- **SHA-256 without a salt or a KDF is correct here**, and the reason is worth stating so nobody
  "upgrades" it to bcrypt: the input is 32 bytes of uniform randomness, not a password. There is
  no dictionary to attack and no work factor worth paying on the authentication path.

**Alternatives considered.**

- *Keep the HMAC-derived token from the withdrawn design.* Rejected: it exists to make tokens
  reproducible, and nothing in the new model needs that. It would also keep a second secret.
- *Store the credential in plaintext* (what several session libraries do). Rejected by FR-012.
- *Reuse the row id as the credential.* Rejected — this is precisely the carrier removed earlier
  in this feature's own history, for the reason in FR-023.

---

## R2. Refresh: one statement, the database's clock, throttled by the update age

**Decision.** Resolving a session and refreshing it are **one round trip**. The existing
`ResolveActor` query becomes a CTE that conditionally updates first and selects after:

```sql
WITH refreshed AS (
    UPDATE sessions
       SET expires_at = now() + <lifetime>, last_renewed_at = now(), last_used_at = now()
     WHERE token_hash = $1
       AND expires_at > now()
       AND <refresh enabled>
       AND now() - last_renewed_at >= <update age>
    RETURNING id
)
SELECT … FROM sessions s JOIN users u … WHERE s.token_hash = $1 AND s.expires_at > now();
```

**Rationale.**

- **One query per request was already the rule** (`auth.sql`, `ResolveActor`: "ONE round trip per
  request… a second query here would be a second round trip on every authenticated request").
  Sliding must not cost a second one.
- **The update age is what keeps this cheap.** At Better Auth's default, a staff member making
  hundreds of requests an hour causes ONE write a day. With it at zero the write happens every
  request, which is the operator's explicit choice (FR-004).
- **The database's clock decides both comparisons.** Expiry and the update-age threshold are
  evaluated in the same statement against `now()`, so the frontend host's, the API host's and
  PostgreSQL's ideas of "now" cannot disagree about whether a session lives.
- **The SELECT reads the row as it stands after the UPDATE**, inside one statement's snapshot,
  so the actor returned is never a copy of something already changed.

**Alternatives considered.**

- *Renew asynchronously after responding.* Rejected: a refresh dropped on a restart silently
  shortens someone's session, and the failure is invisible until they are signed out early.
- *Renew in a transaction wrapping the handler.* Rejected: it holds a row lock for the whole
  request, and Principle IV's "no long transactions on the request path" reasoning applies.
- *Renew only on navigations, in the frontend.* Rejected: Better Auth refreshes on any authenticated
  request, and a rule the API enforces cannot be defeated by a client that forgets.

---

## R3. Two carriers, one middleware, two very different paths

**Decision.** `Authenticate` branches on what the request presents:

| Presented | Path | Actor comes from | Renews? | Revocation |
|-----------|------|------------------|---------|------------|
| `staff_session` cookie | **stateful** | the session row, read fresh (R2) | yes | next request |
| `Authorization: Bearer <jwt>` | **stateless** | the JWT's claims | no | when the JWT expires |
| both | **cookie wins** | as above | yes | next request |

**Rationale.**

- **The cookie is tried first and wins**, because the console must keep next-request revocation
  (constitution 10.0.0: "never the browser's credential"). A request carrying both is a browser,
  and it is treated as one.
- **The stateless path reads no row at all.** That is its entire purpose; a lookup "just to be
  safe" would make it the slow path with none of the safety, since the JWT would still be
  accepted between issue and revocation.
- **A JWT is refused where a live session is required.** Issuing a new JWT (R5) and any future
  surface that says "re-authenticate" MUST take the cookie path.

**What the JWT carries.** The account id, the role id, the scope kind and the scoped ids
(event, tenant, booth), plus `iat`/`exp` and a `typ` distinguishing it from any other token this
system signs. It does NOT carry granted routes — see R4.

---

## R4. Authorization for the stateless path, without a database read

**Decision.** The route grants for a role are loaded **once at startup** into an immutable
in-process map, and the stateless path authorizes against that map using the role in the JWT.
The stateful path keeps reading grants per request exactly as it does today.

**Rationale.**

- **`role_permissions` is seed data.** Measured 2026-09-18: every write to it lives in a
  migration; no endpoint, service or admin screen writes it. So "read fresh per request" and
  "read once at startup" can differ only across a deployment, which is already true of every
  other migration-borne change.
- **Principle XIII still requires fresh reads for the session-resolved path**, and that is
  unchanged. The amendment admits a snapshot only for the stateless carrier, and this is that
  snapshot.
- **Putting grants in the JWT was rejected**: a role holds dozens of `METHOD /path` pairs, which
  would make the token large and, worse, would freeze the ROUTE TABLE into a credential — a
  route added by a migration would be missing from tokens issued before it.
- **The map is built from the same source the guard test reads**, so `permissions_test.go`
  continues to be what catches a forgotten seed.

**Cost, recorded.** A permission change now requires a restart to reach the stateless path. It
already required a migration; the restart is new and is named in the plan's operational notes.

---

## R5. Issuing a stateless token

**Decision.** `POST /api/v1/auth/token`, on the authenticated group. It requires a **cookie**
session, re-resolves it at that moment, and answers `{ token, expires_at }`.

**Rationale.**

- **Constitution 10.0.0 requires both**: minted only against a live session, and never
  self-refreshing. Mounting it where only the cookie authenticates is what makes the second true —
  a client holding only a JWT cannot mint its successor, so a copied token cannot roll its own
  window forward.
- **It is a permissioned route**, seeded like every other authenticated one, so the guard test
  covers it and no role reaches it by accident.
- **Better Auth's shape** is `GET /token`; a POST is used here because issuing a credential is
  not a safe method, and nothing in this codebase reads credentials from a GET.

---

## R6. Configuration: four settings, and what "off" means

**Decision.**

| Variable | Type | Default | Meaning |
|----------|------|---------|---------|
| `SESSION_REFRESH_ENABLED` | bool | `false` | whether using a session slides it |
| `SESSION_TTL` | duration | `168h` (7 days) | `expiresIn`: the lifetime a refresh sets |
| `SESSION_UPDATE_AGE` | duration | `24h` | `updateAge`; **zero is legal** and means every request |
| `JWT_TTL` | duration | `15m` | the stateless token's lifetime, and the revocation window |

**With refresh off**, a session lasts `JWT_TTL` from sign-in and never slides — today's
behaviour, unchanged, which is what FR-017 requires of an unconfigured deployment.

**Startup refusals** (FR-020), each naming the setting and a value that would work, reported in
`Load`'s single pass: a malformed duration; a zero or negative `SESSION_TTL`; a negative
`SESSION_UPDATE_AGE` (zero is valid); a zero or negative `JWT_TTL`; an update age
**longer than** the session lifetime, which would make a session unrenewable — it would expire
before it could ever be refreshed.

**Not validated, deliberately:** `JWT_TTL` against the session lifetime. A stateless token
outliving its session is exactly what the amendment admits, so a rule refusing it would refuse
the feature. The documentation states the exposure instead (FR-021).

---

## R7. The migration replaces 000058 rather than following it

**Decision.** `000058_session_refresh_rotation` is **rewritten in place** as
`000058_sliding_sessions`, because it is uncommitted and exists only in local databases. The
tasks migrate both databases DOWN first, replace the pair, and migrate up.

The new migration:

- adds `token_hash BYTEA NOT NULL` with a UNIQUE index, and `last_renewed_at TIMESTAMPTZ NOT NULL
  DEFAULT now()`;
- drops nothing that 000057 left behind, because 000058's own columns are the only ones in play;
- **DELETEs every existing session row**, with the reason in a comment: a session that predates
  the change has no credential in the new shape, and inventing one is impossible. Everyone signs
  in once. That is the same one-off cost the `admin_session` → `staff_session` rename paid, and
  it is recorded in SCHEMA.md.

**Rationale.** A migration chain that adds a rotation counter and then removes it in the next
number is a chain that tells a false story about what this feature did. Nothing downstream has
consumed 000058 — it is in no commit, no deployment and no other branch.

**Down migration.** Restores the previous shape and deletes sessions again for the same reason.

---

## R8. The frontend gets simpler, not more complex

**Decision.**

- **The cookie holds the opaque token.** Nothing decodes it, so `lib/server/gatekeeper.ts` stops
  reading an `exp` claim: whether a session is live is the API's answer, and the gatekeeper's
  local question becomes "is there a cookie, and does the expiry marker say it has passed".
- **`lib/server/refresh.ts` and every refresh call are DELETED.** Refresh has no client half at
  all now — using the session refreshes it, and every staff request already uses it.
- **`proxy.ts` loses its refresh branch** and its `/api/admin/*`, `/api/super-admin/*` matcher
  entries, which existed only so those routes could refresh. It returns to deciding and nothing
  else.
- **The expiry marker cookie stays and becomes more important**: it is now the only thing the
  frontend can read about when the session ends, and it is re-written on every response that
  refreshes… which the frontend cannot see. So it is written at sign-in with the session's end and
  **refreshed whenever the API's answer tells the application server a newer one** — which is
  the sign-in response and the token endpoint. Between those it may lag, and the consequence is
  bounded: a stale marker can only make the login screen say "expired" when the truth was
  "expired a little later", never the reverse.
- **`readSessionToken` keeps its name and its callers.** What it returns is now an opaque
  session token rather than a JWT, and every caller already treats it as an opaque string.

**What the application server sends upstream.** The session token, as a `staff_session` cookie
header. The `Authorization` slot is left for the stateless JWT, so the two carriers stay
distinguishable in the API and in a packet capture.

---

## R9. What the new tasks REMOVE (inventory, measured 2026-09-18)

The withdrawn design is implemented and green in the working tree. None of it is committed. The
new tasks delete it as they build; nothing here is kept "just in case", because a second
refresh mechanism half-present is exactly what Principle XIII's single-mechanism rule warns
about.

| File | Action |
|------|--------|
| `backend/internal/auth/refresh_token.go`, `refresh_token_test.go` | delete |
| `backend/internal/auth/refresh_handler_test.go` | delete |
| `backend/internal/auth/refresh_test.go` | rewrite as `session_refresh_test.go` |
| `backend/internal/auth/session.go` | remove `RefreshPolicy`, `Renew`, `RefreshRefusal`, the grace constant; keep `Sessions`, `Issue`, `Resolve`, `End*`, `Sweep` |
| `backend/internal/auth/service.go` | remove `Refresh`, `refuseRenewal`, `renewalUnavailable`; keep `actingContext` |
| `backend/internal/auth/handler.go` | remove `RegisterRenewalRoutes`/`refresh`; add the token endpoint (R5) |
| `backend/internal/auth/dto.go` | remove `RefreshRequest` and the two refresh fields; add the session credential and the token response |
| `backend/internal/auth/queries/auth.sql` | remove `RotateRefreshGeneration`, `GetRefreshState`; rewrite `CreateSession` and `ResolveActor` (R2) |
| `backend/internal/auth/repository.go` | remove `RotateRefresh`, `GetRefreshState`, `RefreshRotation`, `RefreshState` |
| `backend/pkg/config/config.go` | replace the two refresh settings with R6's four |
| `backend/cmd/api/main.go` | remove the refresh wiring; wire the new policy and the permission map |
| `frontend/lib/server/refresh.ts`, `refresh.test.ts` | delete |
| `frontend/proxy.ts` | remove refresh and the two `/api/*` matcher entries |
| `frontend/lib/server/gatekeeper.ts` | remove `needsRenewal`, `RENEW_MARGIN_MS`, `isStaffRouteHandlerPath`, the refresh argument |
| `frontend/lib/server/session.ts` | remove `REFRESH_COOKIE` from the cookie set |
| `frontend/__test__/specs/staff-session-refresh.spec.ts` | rewrite for sliding (R10) |

**Kept, and unaffected by the model change:**

- the **US5 workspace refactor**, complete and green — it shares nothing with this;
- the **leaderboard stream's session check** (`WithSessionCheck`), which matters more now: a
  stream outlives many refreshes;
- **retiring the raw session-id cookie carrier.** The cookie carrier returns, but carrying a
  random secret rather than the row id — which is what made the old one unsafe;
- `lib/server/client-address.ts`, extracted for the refresh module and now simply a better home
  for that rule.

---

## R10. Acceptance coverage (Principle VIII)

**The rig** sets `SESSION_REFRESH_ENABLED` from `E2E_STAFF_REFRESH_ENABLED` (the flag and
its name stay, so nothing outside this spec has to change), `SESSION_TTL=24h`,
`SESSION_UPDATE_AGE=0` and `JWT_TTL=15m`. An update age of zero makes every request
refresh, which is what lets a scenario observe sliding without waiting a day.

| Scenario | Requirement |
|----------|-------------|
| the session's end moves while a staff member works (read back through the API) | US1 #1, #2 |
| a returning browser is still signed in, and that visit refreshes again | US1 #3 |
| two requests at once both refresh and neither is refused | US1 #5, FR-008 |
| sign-out, deactivation, organisation deactivation and a password change each refuse the cookie on the NEXT request | US2, SC-003 |
| the sign-in screen says "expired" only when the session really expired | FR-015 |
| a JWT keeps working after its session is revoked, and stops at its expiry | US4 #3, SC-004 |
| a JWT cannot be minted once the session is gone | US4 #2 |
| no script can read either cookie | FR-022 |
| with refresh off, using a session does not move its end | US3 #1 |

**Excluded, with justification** (Principle VIII permits an explicit one):

- **A session expiring from disuse in a browser.** It needs a whole lifetime of real time, and
  the lifetime must exceed the update age. Covered by database-backed Go tests with a
  two-second lifetime.
- **The JWT's 15-minute window in a browser.** The console never holds a JWT, and waiting out
  the window would add 15 minutes to a run. Covered at API level with a short `JWT_TTL`
  in a Go test.

---

## R11. What this design gives up, in one place

So that no reader has to assemble it from three documents:

1. **A copied session cookie works until it expires or is revoked.** There is no rotation and
   nothing detects the copy. The withdrawn design detected it; this one does not.
2. **A stateless JWT outlives revocation** by up to its lifetime (constitution 10.0.0).
3. **A session has no absolute ceiling.** Used weekly, it never ends.
4. **A permission change reaches the stateless path only after a restart** (R4).

Each was accepted deliberately: 1 and 3 with the model on 2026-09-18, 2 with the amendment, 4
here. The first three are stated in the spec's Assumptions as well, where an operator will look.
