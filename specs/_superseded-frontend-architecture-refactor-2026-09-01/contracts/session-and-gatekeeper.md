# Contract: Session and Route Gatekeeper

**Feature**: [spec.md](../spec.md) — FR-006 to FR-013, FR-010a–f
**Research**: [R1, R11, R12](../research.md) · **Data model**: [§1, §2](../data-model.md)

---

## 1. The gatekeeper — `proxy.ts`

`proxy.ts` is the framework's own convention in this major version — `middleware.ts` is
deprecated and renamed — and it **defaults to the Node.js runtime**. That default is what
makes cookie handling, address forwarding and server-side logging possible inside it;
under the previous edge default, none of the three would work and the session check would
have needed a different JWT library.

### Scope — declared, never defaulted

The framework intercepts **every request** unless told otherwise. An unstated scope
therefore means a session check on every image, font and framework asset the guest journey
loads — on the path the Constitution makes guest-first by principle.

| Path | Gatekeeper behaviour |
|---|---|
| `/admin/*` except `/admin/login` | Evaluate session; redirect if absent or expired |
| `/admin/login` | Evaluate session; redirect **into** the admin area if valid (FR-009) |
| Every public route | **Do not evaluate a session at all** (FR-010a) |
| Static assets, fonts, framework internals | **Do not run** (FR-010b) |

The scope must be verifiable, not merely written: adding a public route must not require
remembering to exclude it, and accidentally widening the gatekeeper over the guest journey
must fail the acceptance suite rather than show up as a latency graph after release
(FR-010c).

### What it owns, and what it does not

**Owns**: authentication redirects only — the login bounce, the return to the originally
requested path, and redirecting an authenticated requester away from the login route.

**Does not own**: redirects that need domain data. The guest order-step routing decides
from the order's own status, so it belongs to the server component that already fetches
that order (FR-010d). Putting it here would fetch the same order twice per view on the
highest-traffic path, and would put domain logic inside the component whose entire job is
to know nothing about domains.

### Not the security boundary

The API's rejection of an invalid credential remains the boundary (FR-012). The gatekeeper
stops protected *content* being produced; it does not stop a protected *action* being
invoked — that is each action's own responsibility (FR-006e).

---

## 2. The session cookie

Full field table in [data-model.md §1](../data-model.md). The contract in brief:

`HttpOnly` · `SameSite=Lax` · `Path=/` · `Secure` in deployed environments only ·
`Max-Age` derived from the login response's `expires_at`.

### Three traps

**The expiry has no timezone normalisation.** The API computes it as `now + ttl` with no
UTC conversion, unlike neighbouring code that does normalise. `Max-Age` must be computed by
parsing that instant and differencing against the current time — never by string
manipulation, never by assuming UTC. Default lifetime is 12 hours.

**The acceptance suite cannot catch a `Secure` mistake locally.** The local profile drives
`http://localhost:3100`, and Chromium **exempts localhost from the `Secure` requirement** —
so a wrongly-unconditional `Secure` cookie passes locally and fails only on a real
hostname. The UAT profile drives a real deployment and is the only place these attributes
are load-bearing. That is where they must be proven.

**Sign-out deletes the cookie; it does not revoke the credential.** The API has no logout
or refresh endpoint and the token is stateless until it expires. A copy captured before
sign-out stays valid. This is unchanged from today and is recorded so it is not mistaken
for a regression introduced here.

---

## 3. The login redirect contract

Existing behaviour, undocumented and uncovered by the acceptance suite, that must survive
being rebuilt server-side. Research R11 found four things in the current login page that a
naive rewrite drops silently.

| Parameter | Rule |
|---|---|
| `next` | **Open-redirect guarded** — only same-origin paths beginning `/admin/` are honoured, and `/admin/login` folds back to the default |
| `reason=expired` | Renders a distinct informational message, **suppressed when a real error is present** |

Today's producer is the client guard the gatekeeper replaces. **The gatekeeper must produce
both parameters**, or the login screen loses its destination memory and its expiry
explanation — neither of which any existing test would catch.

Two more behaviours move with it: the page currently needs a Suspense boundary because it
reads search parameters on the client, and it validates credentials client-side with inline
field errors. A server action moves those errors to after submit, which is a **visible
change** and therefore must be checked against FR-039's behaviour-preservation bar rather
than assumed acceptable.

---

## 4. Cross-site request forgery

Moving the credential from browser storage into a cookie **trades one attack for another**,
and both halves must be addressed:

| | Browser storage | Cookie |
|---|---|---|
| Readable by page script | **Yes** — today's exposure | No |
| Attached automatically to cross-site requests | No | **Yes** — the new exposure |

Closed by three layers:

1. **`SameSite=Lax`** — the browser does not attach the cookie to cross-site writes.
2. **The action origin check** — covers every mutation by construction, because FR-014
   admits no other write path.
3. **Read-only route handlers** — the one browser-callable category with no framework
   origin check is forbidden from writing at all (FR-006d).

Verified by actually sending a forged cross-origin write carrying a valid session cookie
and observing that nothing changes (SC-032). An untested mitigation is an assumption.

---

## 5. What the acceptance suite already does, and does not, prove

**Does**: the suite drives the **real login form** and never seeds a token, so the cookie
migration does not break its arrangement — the form-driven sign-in works either way.

**Does not**: its unauthenticated-guard assertion passes under both the old client-effect
guard and the new gatekeeper, so **it will not force the design decision**. That has to be
made deliberately, and new scenarios must cover what the migration actually changes:
credential unreadable by script (SC-002), redirect present in the response with zero bytes
of admin content (SC-003), forged write rejected (SC-032), action invoked without the UI
refused (SC-034).

**Casualties in the middle tier** (FR-034a): three existing unit tests cover the mechanism
being deleted — the browser-storage session module, the client route guard, and the API
client's credential attach and 401 handling. Their subjects move to the cookie, the
gatekeeper and the server wrapper, and the new owners must arrive with equivalent tests.
Deleting a test because its subject moved is how coverage is lost while every suite stays
green.
