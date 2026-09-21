# HTTP API Contract: Staff Session Refresh

**Feature**: [spec.md](../spec.md) · **Research**: [research.md](../research.md) · **Data model**: [data-model.md](../data-model.md)

Rewritten 2026-09-18 for the Better Auth model. The withdrawn contract described
`POST /auth/refresh` and a rotating refresh token; **there is no refresh endpoint** in this one.

Envelope and codes as before: `{ "code": <int>, "message": <string>, "data": <any> }`,
`200000` success, `401001` `UNAUTHORIZED`, `401003` `INVALID_CREDENTIALS`, `503001`
`AUTH_UNAVAILABLE`.

---

## 1. `POST /api/v1/auth/login` (changed: what it hands back)

**Unchanged:** the request body, every refusal, the rate limit and lockout on the group, and the
account-enumeration protections.

**Response 200 `data`:**

```jsonc
{
  "session_token": "H4s9…",                    // the credential; opaque, ~43 chars
  "expires_at": "2026-09-25T09:00:00+07:00",   // when the session ends if never used again
  "actor": { /* ActingContext, unchanged */ }
}
```

- **`token` is gone** and `session_token` replaces it. A client that stored the old field now
  stores nothing and fails at its next call rather than silently presenting an empty credential.
- **`expires_at` moves.** It is the session's end **as of this response**; using the session
  pushes it forward, and no response but this one reports it.

---

## 2. Presenting a session

The API accepts a session **two ways**, and they are not equivalent.

### 2.1 `Cookie: staff_session=<credential>` — stateful, and what the console uses

- The credential is hashed and looked up. The session must exist and be unexpired, and the
  account, role and organisation must still be entitled.
- **Every such request refreshes the session** when `SESSION_UPDATE_AGE` has passed since its
  last refresh — in the same statement that resolves it. When the update age has not passed,
  only `last_used_at` moves.
- Refusals are unchanged and indistinguishable to the caller: 401 `401001` "Sign in to continue."
  for a session that is missing, expired, revoked, inactive or unknown; 503 `503001` when the
  question could not be answered.

### 2.2 `Authorization: Bearer <jwt>` — stateless, for API consumers

- Verified by **signature, `exp` and `typ` only**. No row is read, nothing is refreshed.
- The actor is built from the claims (data-model §4); route grants come from the startup map.
- A revoked, deactivated or signed-out staff member is **still accepted** until the token
  expires. That is the exposure constitution 10.0.0 admits and `JWT_TTL` bounds.
- A malformed, wrongly-signed, expired or wrong-`typ` token is refused 401 `401001`, identical to
  every other refusal.

### 2.3 Both presented

**The cookie wins**, and the JWT is not examined. A request carrying a cookie is a browser, and a
browser must keep next-request revocation (constitution 10.0.0: "never the browser's
credential").

---

## 3. `POST /api/v1/auth/token` (new): minting a stateless token

**Mounted on the authenticated group**, so it is reached only by a live session, and **only the
cookie carrier authenticates it** — a JWT presented here is refused. That is what makes the
constitution's "never self-renewing" true by construction rather than by a check someone could
delete.

It is a seeded permission like every other authenticated route, held by all five roles.

**Request:** no body.

**Response 200 `data`:**

```jsonc
{
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9…",
  "expires_at": "2026-09-18T09:15:00+07:00"     // iat + JWT_TTL
}
```

Headers: `Cache-Control: no-store`.

**Refusals:** 401 `401001` when the session is gone, expired or no longer entitled — re-resolved
at this moment, not taken from the request's earlier resolution. 503 `503001` when that could not
be checked.

---

## 4. Authenticated staff routes (changed: what authenticates them)

- **Added:** the `staff_session` cookie carrying the opaque credential (§2.1). This is not the
  carrier removed earlier in this feature's history — that one carried the row **id**, which is
  readable from any token and is not a secret.
- **Changed:** a bearer JWT is now accepted **without** a session lookup (§2.2).
- **Unchanged:** `Authorize` still matches the request's method and Echo route pattern against
  the actor's grants; a route with no seeded permission is still unreachable; failures are still
  closed.

---

## 5. `GET /api/v1/admin/leaderboard/stream` (unchanged since the first plan)

The handler re-asks whether its session is still valid on every heartbeat and closes when it is
not. With sliding sessions this matters more, not less: one connection can outlive many
refreshes.

---

## 6. `POST /api/v1/auth/logout`, `/auth/password`, lifecycle routes (unchanged)

They delete session rows exactly as today. Because the credential is the row, deleting it refuses
the cookie on the next request. A JWT already issued survives until its expiry (§2.2).
