# Data Model: Staff Session Refresh (Better Auth model)

**Feature**: [spec.md](spec.md) · **Research**: [research.md](research.md) · **Date**: 2026-09-18

Rewritten with the model change. `SCHEMA.md` remains the source of truth for the database and
moves in the same commit as the migration.

---

## 1. `sessions` (existing table, SCHEMA.md §23)

Migration **`000058_sliding_sessions`**, which REPLACES the uncommitted
`000058_session_refresh_rotation` (research R7).

| Column | Type | Null | Meaning |
|--------|------|------|---------|
| `id` | UUID PK | no | *existing*. Identifies the row. **It is not a credential** and nothing presents it |
| `user_id` | UUID → `users(id)` ON DELETE CASCADE | no | *existing* |
| `expires_at` | TIMESTAMPTZ | no | *existing, now MOVES*. Refresh sets it to `now() + SESSION_TTL`. With refresh off it is sign-in + `SESSION_TTL` and never changes |
| `created_at` | TIMESTAMPTZ | no | *existing*. When the password was accepted. Nothing computes expiry from it any more — the model has no absolute ceiling |
| `last_used_at` | TIMESTAMPTZ | no | *existing*. Stamped by the same statement that resolves the session |
| `ip_address`, `user_agent` | INET, TEXT | yes | *existing*. Captured at sign-in, never changed by a refresh |
| **`token_hash`** | BYTEA | **no** | **new**. SHA-256 of the credential the client presents. The credential itself is never stored |
| **`last_renewed_at`** | TIMESTAMPTZ | **no**, default `now()` | **new**. When the expiry last moved. The update age is measured from here |

**Removed from the withdrawn design**: `refresh_generation`, `refresh_rotated_at` and their two
CHECK constraints. They existed for rotation, which no longer happens.

**Index added**: `UNIQUE (token_hash)`. It is the lookup for every authenticated request, so it
is not optional — and unique because two sessions sharing a credential would make "which session
is this?" unanswerable.

**Existing rows**: the migration DELETES them. A session created before this change has no
credential in the new shape and none can be invented, so everyone signs in once. That is the
cost the `admin_session` → `staff_session` rename already paid, and the comment says so.

**What is deliberately NOT stored**

- **The credential.** Only its hash (FR-012). There is no key to rotate, because there is nothing
  to derive: a random secret is compared by hashing what arrives.
- **Any counter, epoch or version.** Nothing beside the row ends access (Principle XIII).
- **Anything about issued JWTs.** They are stateless by definition; a record of them would be the
  denylist the constitution forbids.

---

## 2. Session lifecycle

```mermaid
stateDiagram-v2
    [*] --> Live: sign-in (credential minted, hash stored,\nexpires_at = now + lifetime)

    Live --> Live: used, update age NOT passed\n(last_used_at moves; expiry does not)
    Live --> Live: used, update age passed\n(expires_at = now + lifetime, last_renewed_at = now)

    Live --> [*]: sign-out / password change elsewhere /\nadmin reset / deactivation / role move / delete\n(DELETE row)
    Live --> Expired: expires_at <= now, nobody used it
    Expired --> [*]: the sweeper reclaims the row
```

**Invariants**

1. **A request is authenticated by the hash of what it presented**, never by an id it carries.
2. **Refresh only moves a LIVE session.** The same statement that refreshes requires
   `expires_at > now()`, so nothing resurrects an expired session.
3. **Refresh changes only `expires_at`, `last_renewed_at` and `last_used_at`.** When the sign-in
   began, and the device and address it began from, are never rewritten (FR-005).
4. **With refresh off, `expires_at` never moves after sign-in.**
5. **Deleting the row is the only early end**, for both carriers — with the JWT's bounded window
   as the amendment's admitted exception.

---

## 3. The session credential (presented, never stored)

| Property | Value |
|----------|-------|
| source | `crypto/rand`, 32 bytes |
| wire form | base64url without padding, ~43 characters |
| stored | `sha256(raw bytes of the decoded credential)` in `token_hash` |
| compared | by hashing the presentation and matching the unique index; the lookup is the comparison |
| rotated | never — the credential lives as long as the session does |

**Why no salt and no password hash.** The input is 32 bytes of uniform randomness, not something
a person chose. There is no dictionary to resist and no reason to pay a work factor on the
authentication path.

**Why a hash at all**, given the above: so that a leaked database backup is not a bag of working
credentials (FR-012).

---

## 4. The stateless token (issued, never stored)

Signed with HS256 using `JWT_SECRET`, as the existing token issuer does.

| Claim | Meaning |
|-------|---------|
| `sub` | the staff user's id |
| `typ` | `"staff_access"` — distinguishes it from any other token this system signs, and is REQUIRED on verification |
| `rid` | the role id, from which the route grants are resolved through the startup map (R4) |
| `scope`, `eid`, `tid`, `bid` | the scope kind and the scoped event / tenant / booth ids |
| `iat`, `exp` | issued-at and expiry; `exp` is `iat + JWT_TTL` and is REQUIRED |

**It carries no session id**, and that is deliberate: nothing resolves one, so including it would
invite a future reader to "just check" and turn the stateless path into the slow path.

**It is a SNAPSHOT.** Every value above was true when the session was re-resolved at issue
(FR-009b). By its expiry it may be stale — that is the window constitution 10.0.0 admits.

---

## 5. Refresh configuration (process configuration, not persisted)

| Field (`config.Config`) | Env | Type | Default | Rules |
|-------------------------|-----|------|---------|-------|
| `SessionRefreshEnabled` | `SESSION_REFRESH_ENABLED` | bool | `false` | parses as a boolean |
| `SessionTTL` | `SESSION_TTL` | duration | `168h` | > 0 |
| `SessionUpdateAge` | `SESSION_UPDATE_AGE` | duration | `24h` | ≥ 0 (**zero is legal**: refresh on every use) and ≤ `SessionTTL` |
| `JWTTTL` | `JWT_TTL` | duration | `15m` | > 0 |
| `JWTTTL` | `JWT_TTL` | duration | `15m` | the STATELESS token's lifetime. It named the session's off-mode lifetime until the rename, and named no JWT at all |

Read once at startup; a change takes effect on restart (FR-016).

---

## 6. Staff workspace surface (frontend types — DELIVERED, unchanged)

`StaffWorkspace` and `StaffEventSurface` in `lib/staff/workspace.ts`, read from the address by
`useStaffWorkspacePrefix()`, `useStaffWorkspace()`, `useStaffEventSurface()` and
`useStaffEventSurfaceIfAny()`. The model change does not touch them. See
[contracts/frontend.md](contracts/frontend.md) §4.
