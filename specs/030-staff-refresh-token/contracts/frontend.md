# Frontend Contract: Staff Session Refresh and Path-Derived Staff Workspace

**Feature**: [spec.md](../spec.md) · **API**: [http-api.md](./http-api.md) · **Research**: [research.md](../research.md) §R6, §R7, §R11

This covers the application's own surfaces: the cookies it holds, what the request gatekeeper
does with them, the modules that change, and the hook that replaces the `workspace` prop.
Placement follows `frontend/AGENTS.md`:

- `proxy.ts` holds only the framework's exports;
- the judgement lives in `lib/server/gatekeeper.ts` as pure functions;
- writes stay server actions.

---

## 1. Cookies

Rewritten 2026-09-18 with the model change. The refresh cookie is **gone**; there is one
credential again, and it is opaque.

Every cookie keeps today's attributes (`sessionCookieOptions`): `httpOnly`, `SameSite=Lax`,
`Path=/`, `Secure` in production (FR-022; Principle X).

| Name | Holds | Max-Age | Written at | Deleted at |
|------|-------|---------|------------|------------|
| `staff_session` | the opaque session credential — **not a JWT, nothing decodes it** | until `expires_at` as reported at sign-in | sign-in | sign-out; a refused request |
| `staff_workspace`, `staff_brand`, `staff_org` | routing hint and labels | the same | sign-in | sign-out; a refused request |
| `staff_session_expiry` | when the session was last known to end | that instant + 30 days | sign-in | sign-out only |

**`staff_refresh` is removed**, and `startSession` deletes any left in a browser from the
withdrawn design — otherwise a jar keeps a credential no deployment will ever accept again.

**The expiry marker can lag, and that is bounded.** The session's end moves on the API side with
every refresh, and the application server is not told. So the marker holds the end **as last
reported** — at sign-in. Its only job is the sign-in screen's wording, and a lagging marker can
only say "expired" about a session that has indeed expired by then, never the reverse: a session
that slid forward is still live, and the API says so before the marker is ever consulted.

## 2. The gatekeeper (`proxy.ts` + `lib/server/gatekeeper.ts`)

**It refreshes nothing.** Using the session refreshes it, and every staff request already uses it, so
the whole refresh branch — the call, the outcome, the cookie writes — is deleted.

**It does ASK, and that is a change from this contract as first written** (added 2026-09-18,
during implementation). The first draft had the gatekeeper decide on the cookie's presence alone
and accepted, in §2.2 below, that a dead session would render one page's worth of API refusals.
That is not what US2 acceptance scenario 4 requires — "sent to the sign-in screen and not shown
an error page" — and on the till, the booth and the gate it is not even reached, because those
landing pages read nothing from the API until a code is scanned. A revoked cashier sat looking
at a working-looking till.

So `proxy.ts` resolves the credential once per staff navigation
(`lib/server/staff-session-check.ts`) and, when the API answers 401, clears the credential
cookies and lets the ordinary not-signed-in path send them to their workspace's sign-in screen.

- **Only when a credential is present.** A signed-out visitor is never asked about.
- **Never for a server action.** An action POSTs to the page's own address, so it arrives here
  like a navigation; redirecting it would throw away what was typed and replace a refusal the
  person can read with one they cannot (spec 026 FR-019b). Recognised by `next-action`.
- **Never for a route handler.** They are outside the matcher, and their callers — `fetch`,
  `EventSource` — take a redirect as a file to save or a stream to reconnect to.
- **An outage signs nobody out.** Anything that is not a clean 401 is `unknown` and changes
  nothing (FR-014).
- **It refreshes too**, because resolving is refreshing. One extra write per navigation at an update
  age of zero, none at the shipped 24h.

### 2.1 Matcher

Back to the five workspace prefixes. The `"/api/admin/:path*"` and `"/api/super-admin/:path*"`
entries added for refresh are **removed**: those route handlers read the cookie and call the API
like any other caller, the API refreshes, and their own 401 is the only answer their callers can
act on.

```ts
export const config = {
  matcher: [
    "/super-admin", "/super-admin/:path*",
    "/admin", "/admin/:path*",
    "/tenant", "/tenant/:path*",
    "/game-master", "/game-master/:path*",
    "/gate-keeper", "/gate-keeper/:path*",
  ],
};
```

### 2.2 The decision

`decide(request, now)` — the pre-feature signature, with one change: **it cannot read an expiry
out of the credential**, because the credential is opaque. So:

| Cookie (as `proxy.ts` presents it) | Expiry marker | Decision |
|--------|---------------|----------|
| present | any | `continue` |
| absent | in the past | redirect to the workspace's sign-in with `next=` and `reason=expired` |
| absent | absent or in the future | redirect with `next=` and no reason |

`needsRenewal`, `RENEW_MARGIN_MS`, `isStaffRouteHandlerPath`, the `RenewalState` argument and the
`{ kind: "unavailable" }` decision are all **removed**, along with `decodeClaims` — nothing
decodes anything any more.

**`decide` is unchanged by the session check**, deliberately. When the API says the session has
ended, `proxy.ts` deletes the credential cookies from the REQUEST before calling this — so the
"absent" rows above are what runs, and a revocation reuses the same path a plain sign-out does
rather than adding a fourth decision. It also means the marker still governs the wording: a
revocation leaves it in the future, so the screen does not claim an expiry (FR-015).

### 2.3 Presenting the session upstream

`lib/server/api.ts` sends the credential as a **cookie header**, not a bearer:

```ts
outgoing.Cookie = `staff_session=${token}`;
```

The `Authorization` slot is left for the stateless JWT, which this application never holds — so
the two carriers stay distinguishable in the API, in a log and in a packet capture.
`readSessionToken()` keeps its name and every caller; what it returns is now opaque.

## 3. Server actions and route handlers

- `services/auth/sign-in.ts` stores the new response shape; its return value is unchanged.
- `services/login/logout.ts` is unchanged: `POST /auth/logout` deletes the row, `endSession()`
  clears the cookies.
- `requireAdminSession()`, `adminFetch`, `openAdminStream` and every route handler are unchanged
  — they read the cookie and call the API, which refreshes.
- `lib/server/refresh.ts` and `refresh.test.ts` are **deleted**.

## 4. `useStaffWorkspace` / `useStaffEventSurface` (new; `hooks/useStaffWorkspace.ts`)

```ts
"use client";

/**
 * Which of the five staff workspaces this screen is in, as the route prefix
 * `lib/staff/workspace.ts` already defines. For IN-APP NAVIGATION ONLY: the
 * sign-out destination and the operator scan destination.
 *
 * MUST NOT be interpolated into an API path (FR-037). The Gate Keeper's API is
 * `/gate` while its screens are `/gate-keeper`, so a URL built from this would
 * work in four workspaces and 404 in the fifth.
 */
export function useStaffWorkspacePrefix(): WorkspacePrefix;

/** Which workspace's API this screen calls, from the address it is displayed at. */
export function useStaffWorkspace(): StaffWorkspace;

/**
 * The workspace plus, for a Super Admin, the event in the address.
 * Throws when the address names no event on a Super Admin screen.
 */
export function useStaffEventSurface(): StaffEventSurface;
```

**Behaviour** (FR-029 to FR-038):

| `usePathname()` | `useParams().id` | `useStaffWorkspacePrefix()` | `useStaffWorkspace()` | `useStaffEventSurface()` |
|---|---|---|---|---|
| `/admin`, `/admin/event`, `/admin/story-management` | any | `"/admin"` | `"admin"` | `{ workspace: "admin" }` |
| `/super-admin/events/abc/…` | `"abc"` | `"/super-admin"` | `"super-admin"` | `{ workspace: "super-admin", eventId: "abc" }` |
| `/super-admin/events/new`, `/super-admin/story-management` | absent | `"/super-admin"` | `"super-admin"` | **throws** `Error("… Super Admin screen whose address names no event")` |
| `/tenant`, `/tenant/TIX-0001` | any | `"/tenant"` | **throws** `Error("… not an Admin or Super Admin screen")` | **throws** |
| `/game-master`, `/game-master/TIX-0001` | any | `"/game-master"` | **throws** | **throws** |
| `/gate-keeper`, `/gate-keeper/TIX-0001` | any | `"/gate-keeper"` | **throws** | **throws** |
| `/`, `/events/…`, or anything outside a workspace | any | **throws** `Error("… is not a staff workspace")` | **throws** | **throws** |

The mapping is `workspaceForPath` from `lib/staff/workspace.ts`, the gatekeeper's own
(FR-030). A thrown error renders the nearest error boundary, which is a visible failure and
never a fallback (FR-032, FR-038).

### 4.1 Components: before → after

The **consumers** are the client components that choose an API path or call a server action
with a workspace or surface. Each drops its `workspace` / `surface` prop and calls the hook:

| Component | Hook |
|-----------|------|
| `components/shared/event-detail/ticket-form-dialog.tsx` | `useStaffWorkspace` |
| `components/shared/event-detail/tickets-panel.tsx` | `useStaffWorkspace` (its delete call) |
| `components/shared/event-detail/ticket-types-table.tsx` | `useStaffWorkspace` if it calls an action; otherwise it only drops the prop |
| `components/shared/event-detail/package-form-dialog.tsx` | `useStaffWorkspace` |
| `components/shared/event-detail/packages-panel.tsx` | `useStaffWorkspace` (its delete call) |
| `components/shared/event-detail/packages-table.tsx` | as `ticket-types-table.tsx` |
| `components/shared/event-detail/fee-tab.tsx`, `fee-tab-panel.tsx`, `fee-form-dialog.tsx` | `useStaffEventSurface` at the component that calls the action; the others drop the prop |
| `components/super-admin/payment/fee-form.tsx` | `useStaffEventSurface` |
| `components/shared/event-detail/prefix-form.tsx` | `useStaffEventSurface` |
| `components/admin/settings/brand-form.tsx` | `useStaffEventSurface` (drops the `{ workspace: "admin" }` default) |
| `components/super-admin/event/event-form.tsx` | `useStaffWorkspace` |
| `components/super-admin/event/new-event-panel.tsx` | stops passing `workspace="super-admin"`; `EventForm` derives it |
| `components/admin/story/story-submissions-table.tsx` | `useStaffWorkspace` |
| `components/admin/story/proof-viewer-dialog.tsx` | `useStaffWorkspace` (builds `/api/${workspace}/story-submissions/…`) |
| `components/admin/leaderboard/leaderboard-table.tsx` | `useStaffEventSurface` (replaces the literal `{ workspace: "admin" }`) |
| `components/super-admin/order/attendee-row-actions.tsx` | `useStaffEventSurface` |

### 4.2 Scan destination (FR-035) and sign-out destination (FR-036)

| Component | Change |
|-----------|--------|
| `components/operator/scan-workspace.tsx` | drops the `destination` prop for `useStaffWorkspacePrefix()`; `router.replace(`${prefix}/${encodeURIComponent(code)}`)` is otherwise unchanged, escaping included |
| `components/operator/operator-header.tsx` | drops the `workspace` prop; `logout.bind(null, useStaffWorkspacePrefix())` |
| `components/admin/admin-shell.tsx` | `signOut={logout.bind(null, "/admin")}` → the hook's value |
| `components/super-admin/admin/console-shell.tsx` | `signOut={logout.bind(null, "/super-admin")}` → the hook's value |

`services/login/logout.ts` keeps its `WorkspacePrefix` parameter and its body unchanged: a
server action cannot read the browser's address, so the client still supplies it — from the
address now instead of from a literal. `components/layout/sidebar-shell.tsx` keeps its
`signOut` callback prop, which carries no workspace.

The pages and layouts that stop passing these values:

- `app/(tenant)/tenant/(workspace)/page.tsx`, `app/(game-master)/game-master/(workspace)/page.tsx`,
  `app/(gate-keeper)/gate-keeper/(workspace)/page.tsx` — drop `destination="/…"`;
- `app/(tenant)/tenant/(workspace)/layout.tsx`,
  `app/(game-master)/game-master/(workspace)/layout.tsx`,
  `app/(gate-keeper)/gate-keeper/(workspace)/layout.tsx` — drop `workspace="/…"` from
  `OperatorHeader`.

The **forwarders** are server components. They stop passing the value down and change nothing
else:

- `app/(admin)/admin/(workspace)/event/page.tsx`
- `app/(admin)/admin/(workspace)/story-management/page.tsx`
- `app/(super-admin)/super-admin/(workspace)/events/[id]/page.tsx`
- `app/(super-admin)/super-admin/(workspace)/story-management/page.tsx`
- `components/shared/event-detail/others-tab.tsx`
- `components/super-admin/event/event-details-tab.tsx`

**Type consolidation.** `StaffWorkspace` and `StaffEventSurface` live in `lib/staff/workspace.ts`.
`EventWorkspace`, `StoryWorkspace`, `BrandSurface`, `PrefixSurface`, `FeeSurface` and
`UsernameResetSurface` become `export type X = StaffWorkspace | StaffEventSurface` re-exports in
their current files. Server action signatures do not change.

**Not in scope**, and left exactly as they are: `workspace="Super Admin"` and
`workspace="Event Admin"` in the shells. They are display labels — a name a reader sees — and
they select no API, no route and no destination.

---

## 5. Unit tests

| File | Covers |
|------|--------|
| `lib/server/gatekeeper.test.ts` *(rewritten back)* | §2.2's table: a cookie present continues; absent with a past marker redirects with `reason=expired`; absent with a future or missing marker redirects without it; the cross-workspace refusal and `next` sanitisation unchanged. The refresh cases are DELETED with the code they tested |
| `lib/server/session.test.ts` *(rewritten)* | `startSession` writes one credential cookie and the labels with the session's Max-Age; the marker holds the reported end; a leftover `staff_refresh` is deleted; `endSession` clears everything but the marker |
| `lib/server/refresh.test.ts` | **deleted with its module** |
| `lib/server/api.test.ts` *(extended)* | the credential goes upstream as a `Cookie` header and never as `Authorization` |
| `hooks/useStaffWorkspace.test.ts` | **unchanged — delivered**, every row of §4's table |
| the §4.1 / §4.2 component tests | **unchanged — delivered** |
