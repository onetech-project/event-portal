# Feature Specification: Staff Session Refresh and Path-Derived Staff Workspace

*(Named "staff refresh token" when the directory was created. The model became Better Auth's
sliding session on 2026-09-18; the directory name stays so links keep working.)*

**Feature Branch**: `feat/ttl`

**Created**: 2026-09-17

**Status**: Draft

**Input**: User description: "i want to implement refersh token for the login user except for visitor leaderboard, but how long the refresh token last and enabled disabled should be configured from env"

## Context

Today a staff member (any of the five roles: Super Admin, Admin, Tenant, Game Master, Gate
Keeper) signs in once and gets a sign-in that lasts one fixed period, 12 hours by default.
When it ends they go back to the sign-in screen, whatever they were doing. Nothing refreshes it,
so a Gate Keeper at the door on a long event day gets signed out mid-shift, and the only way
to avoid that is a longer credential. A longer credential stays usable longer if someone
copies it.

**This feature adopts Better Auth's session model** (decided 2026-09-18, replacing an earlier
refresh-token design). A sign-in becomes a **sliding session**: it lasts a configured
lifetime, and simply using it pushes that lifetime forward, so staff who keep working are
never asked for their password. There is no second credential to exchange and nothing to
rotate — the refresh IS the session's expiry moving.

Two carriers present that one session, and they are not equivalent:

- **A session cookie** for the browser. The application server presents it to the API, which
  looks the session up on every request — so a revocation takes effect on the very next one.
- **A JWT** for the `Authorization` header, for API consumers such as the planned mobile app.
  It is **stateless**: accepted on its signature and expiry alone, with no lookup, which means
  a revoked staff member keeps API access until it expires. Its lifetime is what bounds that,
  and it is 15 minutes.

Whether refresh happens at all, the session lifetime, the update age and the JWT lifetime are
all set in the deployment's environment.

The **visitor leaderboard identity is excluded**. It is not a sign-in: Constitution Principle
XII records it as an asserted identity, not an account, and forbids calling it a login. It
gets no session, no refresh and no JWT, and nothing in this feature changes it.

**A second change travels with it (added at clarification).** Staff screens are told which
workspace they are in by hand-written values passed down the component tree. Three kinds exist:

- **which workspace's API to call** — the Admin/Super Admin shared screens (ticket types,
  packages, fees, prefixes, story proofs, leaderboard, brand settings, attendee actions);
- **where a scanned code goes** — the operator scan screens for Tenant, Game Master and Gate
  Keeper each receive their own workspace path as a literal;
- **where signing out returns to** — all five workspaces pass their own path to the sign-out
  action.

Each page already sits at an address that says which workspace it is, so all three read it
from there instead. Nothing a staff member sees changes.

**The address names the workspace; it is not an endpoint.** Four workspaces share a name with
their API prefix, and the Gate Keeper does not: its screens live under `/gate-keeper` while its
API is `/gate`. So the address is read to identify the *workspace*, and each screen maps that
identity to its own path exactly as it does today. Pasting the address into an API URL would
work for four workspaces and silently break the fifth.

**Terms used below**

- **Sign-in (session)**: what a password entry opens. It ends when the staff member signs out,
  when access is revoked, or when its lifetime runs out with nobody using it.
- **Session lifetime** (`expiresIn`): how long a session lasts from its last refresh.
- **Update age** (`updateAge`): how long must pass before using a session refreshes it again. It
  throttles the write; it does not itself extend anything.
- **Refresh**: the session's expiry being pushed to `now + session lifetime`. It happens
  because the session was USED, never through an endpoint of its own.
- **Session cookie**: the browser's carrier. The API resolves it against the session row on
  every request.
- **Stateless JWT**: the header carrier for API consumers, accepted on signature and expiry
  alone. Its lifetime is the revocation window.

## Clarifications

### Session 2026-09-17

- Q: How should the refresh token lifetime be counted? → A: From the original password
  sign-in, as an absolute ceiling. Refresh never extends it, and one lifetime setting governs it.
- Q: Should replacing the `workspace="admin"|"super-admin"` prop with a `usePathname`-based
  hook be part of spec 030? → A: Yes, include it in spec 030. Shared Admin/Super Admin
  components derive their workspace (and the Super Admin's event) from the page address
  instead of a value passed down by each parent.
- Q: When the env sets neither the refresh-token switch nor its lifetime, should refresh tokens
  be on or off? → A: Off when unset. Existing deployments behave exactly as today until an
  operator opts in.
- Q: When refresh tokens are on, should every staff sign-in get one automatically, or only when
  the user ticks "Keep me signed in"? → A: Automatic. There is no checkbox, and the sign-in
  screen is unchanged.
- Q: With refresh tokens on, what should set the access credential's lifetime? → A: The
  existing access lifetime setting, unchanged. No third setting and no compiled-in ceiling;
  the configuration documentation advises shortening it when refresh tokens are turned on.

### Session 2026-09-18 — the model changes to Better Auth's

**These five answers SUPERSEDE the refresh-token design above.** The rotating refresh token,
its replay detection and the absolute ceiling are withdrawn; what replaces them is Better
Auth's session model. The superseded answers are kept because they record what was tried and
why the change was deliberate, not because any of them still holds.

- Q: Which part of Better Auth's model do you want — the sliding expiry only, or its
  single-token design too? → A: **The full model.** No separate refresh token. One session
  credential, refreshed in place, with its expiry pushed forward as it is used. Accepted with
  it: rotation and replay detection go, so a copied credential works until it expires or the
  session is revoked, and nothing detects that it was copied.
- Q: With one credential, what should the browser's cookie hold? → A: **Both carriers.** A
  stateful session cookie for the browser, and a JWT for the `Authorization` header — Better
  Auth's core session plus its `jwt` plugin.
- Q: Should the bearer JWT still be checked against the session on every request, or be
  trusted on its signature alone? → A: **Signature alone, truly stateless.** No database
  lookup. **This contradicts Constitution Principle XIII and cannot ship until that principle
  is amended** (see Assumptions).
- Q: How long may a revoked staff member keep working — the stateless JWT's lifetime? → A:
  **15 minutes**, Better Auth's `jwt` plugin default.
- Q: How should the sliding lifetime be configured? → A: **Better Auth's defaults, both
  settable**: a 7-day session lifetime (`expiresIn`) and a 24-hour update age (`updateAge`),
  so the expiry is pushed to `now + 7 days` the first time a session is used after 24 hours
  have passed. Plus: **every setting here is env-configurable**, the switch and all three
  durations.
- Q: Which hard-coded per-workspace values should move to the path-derived hook? → A: All five
  workspaces. Beyond the Admin/Super Admin API choice: the operator scan screens' destination
  (Tenant, Game Master, Gate Keeper) and every workspace's sign-out destination. Recorded with
  it: the Gate Keeper's API prefix (`/gate`) differs from its address (`/gate-keeper`), so the
  address identifies the workspace and never supplies an endpoint string.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Stay signed in for as long as you keep working (Priority: P1)

A Gate Keeper signs in at the start of an event day and scans tickets for many hours. An Admin
keeps the console open all day, and comes back to it every day that week. Neither is asked for
their password again: each request they make pushes their session's end further out. They sign
in again only after a stretch of not working at all — a whole session lifetime with nothing
from them — or when they sign out.

**Why this priority**: This is the reason the feature exists. Without it, turning refresh on
changes nothing a staff member can see.

**Independent Test**: With refresh on and a short session lifetime and update age, sign in as
any staff role, keep working past several lifetimes' worth of elapsed time, and confirm no
sign-in screen appears. Then stop for longer than the lifetime and confirm the next request
asks for a password.

**Acceptance Scenarios**:

1. **Given** refresh is on and a staff member is signed in, **When** they make a request after
   the update age has passed, **Then** their session's end moves to the full lifetime from now,
   and nothing about the request changes for them.
2. **Given** a staff member working continuously, **When** more time passes than the session
   lifetime, **Then** they are still signed in, because using it kept moving the end.
3. **Given** refresh is on and a staff member closed the browser while signed in, **When** they
   return within the session lifetime, **Then** they land on the page they asked for, still
   signed in, and that visit refreshes it again.
4. **Given** a session nobody has used, **When** its lifetime runs out, **Then** the next
   request sends them to the sign-in screen, which says the session expired.
5. **Given** two requests arriving together after the update age, **When** both would refresh,
   **Then** both succeed: pushing the same expiry forward twice is not a conflict.

### User Story 2 - Ending a sign-in ends the session (Priority: P1)

A staff member signs out on a shared door device, an Admin deactivates a Tenant's account, or
someone changes their password after a suspected leak. The session row goes, so the cookie
that named it is refused on the very next request. A stateless JWT already issued is the one
exception, and it is bounded: it stops working when it expires, within 15 minutes by default.

**Why this priority**: This carries the same P1 as Story 1 because Story 1 must not ship
without it. A sliding session that survives a sign-out is a credential nothing can stop.

**Independent Test**: Sign in and keep a copy of the session cookie. End the sign-in by each
route below, present the copy, and confirm it is refused on the first attempt. Separately,
hold a JWT issued just before the revocation and confirm it stops working by its expiry.

**Acceptance Scenarios**:

1. **Given** a signed-in staff member, **When** they sign out, **Then** the session cookie they
   held is refused on its next use.
2. **Given** a signed-in staff member, **When** their account is deactivated, their role is
   revoked, their organisation is deactivated, or an administrator resets their password,
   **Then** their session cookie is refused on its next use.
3. **Given** a staff member signed in on two devices, **When** they change their own password
   on one, **Then** the other device is signed out and the current device stays signed in.
4. **Given** a session that has been ended, **When** the staff member makes their next request,
   **Then** they are sent to the sign-in screen and not shown an error page.
5. **Given** a stateless JWT issued moments before its session was revoked, **When** it is
   presented, **Then** it is ACCEPTED until it expires — the window FR-009a admits — and
   refused from then on.

### User Story 3 - Operators control every value from the environment (Priority: P2)

An operator decides, per deployment, whether sessions refresh, how long one lasts, how often
using it refreshes it, and how long a stateless JWT is good for. UAT might run short lifetimes to
see expiry behaviour; production runs Better Auth's defaults. All four are environment
settings, applied by a restart, with no rebuild and nothing compiled in.

**Why this priority**: The user asked for it explicitly — "make sure all the config is on env
as well" — and it is what makes the feature safe to roll out and to withdraw. It ranks below
Stories 1 and 2 because it governs a behaviour that has to exist first.

**Independent Test**: Start with refresh off and confirm sign-in behaves as it did before the
feature. Restart with it on and a short lifetime and update age, and confirm a session slides
while used and expires when left. Restart with an invalid value and confirm the service
refuses to start and names the setting.

**Acceptance Scenarios**:

1. **Given** refresh is off, **When** a staff member uses their session, **Then** its expiry
   does not move, and the sign-in ends exactly as it did before this feature.
2. **Given** a deployment that sets none of the four settings, **When** the service starts,
   **Then** refresh is off and staff sign-in behaves exactly as it did before this feature.
3. **Given** an update age of zero, **When** any authenticated request arrives, **Then** the
   session is refreshed on every one of them.
4. **Given** an update age not yet reached, **When** a request arrives, **Then** the session's
   expiry does NOT move, and no write is made for it.
5. **Given** the operator shortens the session lifetime and restarts, **When** an existing
   session is next used, **Then** the NEW lifetime decides when it ends.
6. **Given** a malformed duration, a negative lifetime, or an update age longer than the
   session lifetime, **When** the service starts, **Then** it refuses to start, names the
   setting and a value that would work, and reports every other configuration problem in the
   same pass.

### User Story 4 - An API consumer trades speed for a bounded revocation window (Priority: P3)

The planned mobile app wants a credential it can present without a cookie and without the API
reading a row for every request. It gets a stateless JWT: signature and expiry only. The cost
is stated rather than discovered — a staff member revoked at 10:00 keeps API access until
their JWT expires, which is 15 minutes by default, and the deployment can lower that.

**Why this priority**: Nothing in the console needs it — the browser uses the session cookie,
which revokes immediately. It ranks lowest because it serves a client that does not exist
yet, and because it is the part that costs a constitutional guarantee.

**Independent Test**: Obtain a JWT for a live session, revoke the session, and confirm the JWT
still works until it expires while the session cookie is refused at once. Then confirm a JWT
cannot be obtained at all once the session is gone.

**Acceptance Scenarios**:

1. **Given** a live session, **When** a JWT is requested, **Then** one is issued with the
   configured lifetime, and the session is re-checked at that moment (FR-009b).
2. **Given** a session that has been revoked, **When** a JWT is requested, **Then** none is
   issued.
3. **Given** a JWT issued before a revocation, **When** it is presented to the API, **Then** it
   is accepted until its expiry and refused afterwards — while the same account's session
   cookie is refused immediately.
4. **Given** a JWT and no session cookie, **When** any staff route is called, **Then** no
   session row is read for that request.

### User Story 5 - Staff screens know their workspace from their own address (Priority: P3)

A maintainer adds a panel to the event detail screen that both the Admin and the Super Admin
use. Today they must thread a workspace value through every component between the page and
the panel. If one link in that chain is wrong, the panel quietly calls the other workspace's
API. The same hand-written literal appears twice more: each operator scan screen is told its
own workspace path so a scanned code lands on the right screen, and each of the five
workspaces is told its own path so signing out returns to its sign-in screen. After this
change all three read the workspace from the address they are displayed at, as the sign-in
gatekeeper already does. Staff see no difference.

**Why this priority**: No staff member sees a change, so it ranks below every behaviour change
above. It is included here because the user asked for it at clarification.

**Independent Test**: Run the existing acceptance scenarios for the Admin and Super Admin
event detail, story management, leaderboard, brand settings and attendee screens, plus the
Tenant, Game Master and Gate Keeper scan-and-sign-out scenarios. Confirm they all pass
unchanged, and that no page or component hands a workspace value down for choosing an API, a
scan destination or a sign-out destination.

**Acceptance Scenarios**:

1. **Given** an Admin on their event screen, **When** they create, edit or delete a ticket
   type, package, fee or prefix, **Then** the change goes to the Admin's API exactly as today.
2. **Given** a Super Admin on a specific event's screen, **When** they perform the same
   actions, **Then** the change goes to the Super Admin's API for **that** event, as today.
3. **Given** the Admin and Super Admin story management and attendee screens, **When** a staff
   member views proofs or resets an attendee's username, **Then** the request reaches their own
   workspace's API, as today.
4. **Given** a shared screen displayed at an address that belongs to neither workspace,
   **When** it would call an API, **Then** it fails visibly and does not fall back to either
   workspace.
5. **Given** a Tenant, Game Master or Gate Keeper on their scan screen, **When** they scan a
   code, **Then** it opens the same screen in their own workspace as it does today, the Gate
   Keeper included, whose API prefix differs from its address.
6. **Given** a staff member in any of the five workspaces, **When** they sign out, **Then**
   they land on their own workspace's sign-in screen, as they do today.

---

### Edge Cases

- **Several requests at once from one staff member's browser** (several tabs, a page making
  several calls) all refresh the same session. That is not a conflict and nothing may treat it
  as one: two writes pushing the same expiry forward are idempotent.
- **Refresh turned on for staff who signed in while it was off.** Their sessions keep the
  expiry they already have. Using one refreshes it from then on; nothing is migrated.
- **Refresh turned off while sliding sessions exist.** Their expiry stops moving. Each ends at
  whatever instant it last slid to — up to a full lifetime later — and nothing shortens that
  except revocation. An operator turning the feature off to end long sessions must revoke them
  as well.
- **The session lifetime shortened below the age of existing sessions.** They are refused at
  their next use. Nobody is signed out mid-request.
- **A session used exactly at its expiry.** The database's clock decides, and one clock decides
  for every such comparison — the update age and the expiry are never judged against two.
- **A long-held live view** (a live leaderboard screen) MUST stop receiving data once its
  session has ended, and MUST reconnect without a sign-in prompt while it is still live.
- **A request in flight when the session is revoked** is refused as it is today. Refresh MUST
  NOT bring a revoked session back: only a LIVE session's expiry moves.
- **The session record cannot be read** (a storage outage). The request is refused as
  unavailable — never allowed — and the session is never ended because of the outage.
- **A malformed or unknown session credential** is refused and ends nothing.
- **A JWT presented after its session was revoked** is accepted until it expires (FR-009a).
  This is the one place in the system where a revocation does not take effect on the next
  request, and it exists only because that trade was chosen deliberately.
- **A JWT presented for a session that never existed** is still accepted if the signature and
  expiry verify — nothing is looked up. Only the signing key and the short lifetime bound it,
  which is why FR-009b keeps issuance behind a live session.
- **The visitor leaderboard identity** is never given a session or a JWT, and neither grants
  anything on a visitor surface.
- **A shared staff screen at an address naming no workspace**, or a Super Admin event screen
  whose address carries no event, fails visibly instead of guessing (FR-032).
- **An edited address.** A staff member who changes `/admin/…` to `/super-admin/…` by hand
  only changes which API the screen asks. That API still authorizes the request and refuses a
  role that does not hold it, so the address is never a grant.

## Requirements *(mandatory)*

### Functional Requirements

**Issuing and refreshing (Better Auth's session model)**

- **FR-001**: When refresh is on, a successful staff sign-in MUST open a sliding session, for
  all five staff roles. The staff member makes no choice about it: the sign-in screen gains no
  "keep me signed in" option and is otherwise unchanged.
- **FR-002**: Using a session MUST refresh it. There is NO refresh endpoint and no second
  credential to present: any authenticated request is what refreshes, exactly as Better Auth's
  `getSession` does.
- **FR-003**: A refresh MUST set the session's end to **`now` + the session lifetime**. The
  lifetime therefore SLIDES: a staff member who keeps working is never asked for their
  password, and a session ends only when it goes unused for a whole lifetime, or is revoked.
  There is no absolute ceiling — Better Auth has none, and one was deliberately declined.
- **FR-004**: A refresh MUST be throttled by the **update age**: using a session refreshes it
  only once that much time has passed since its last refresh. An update age of zero MUST mean
  "refresh on every use".
- **FR-005**: A refresh MUST change nothing but the session's end and its last-used time. What
  the sign-in records — when it began, the device and address it began from — MUST be
  preserved, and no refresh may open a second session.
- **FR-006**: The session cookie's own lifetime MUST follow the session's, so a browser does
  not discard a credential the server would still accept.
- **FR-007**: For a staff member in the web console, refresh MUST be invisible: no sign-in
  prompt, no reload, no re-entry of data, and no action taken more than once.
- **FR-008**: Concurrent requests from one client MUST all succeed. Refresh is idempotent —
  two requests pushing the same expiry forward is not a conflict, and nothing about it may be
  treated as suspicious.

**The two carriers**

- **FR-009**: The **session cookie** MUST be resolved against the session row on every
  request. A session that is gone, expired or no longer entitled — an inactive account, a
  revoked role, an inactive organisation — MUST be refused on the very next request.
- **FR-009a**: The **stateless JWT** MUST be accepted on its signature and expiry alone, with
  no session lookup. It MUST carry a lifetime of its own, and that lifetime is the **only**
  bound on how long a revoked staff member keeps API access.
- **FR-009b**: The JWT MUST be obtainable only by a caller already holding a live session, and
  issuing one MUST re-check that session at that moment.
- **FR-009c**: Because FR-009a admits a revocation window, the **blast radius MUST be stated
  wherever the setting lives**: what a revoked account can still do, and for how long.

**Ending and refusing**

- **FR-010**: Signing out, a password change (other sign-ins only), an administrative password
  reset, account deactivation, role revocation and organisation deactivation MUST each end the
  affected sessions. For the session cookie that takes effect on the next request; for a
  stateless JWT, within its remaining lifetime (FR-009a).
- **FR-011**: Ending access MUST remain one mechanism: the session row is deleted. No list of
  refused tokens, counter or version marker may be introduced beside it.
- **FR-012**: A session credential MUST NOT be stored in a form that could be presented by
  someone who read the stored copy.
- **FR-013**: Every refusal MUST look identical to the caller, whatever the reason: expired,
  ended, revoked, malformed or disabled. The server's own logs MUST record which reason
  applied.
- **FR-014**: A failure to CHECK a session (for example, the record being unavailable) MUST
  refuse the request. It MUST NOT allow it, and MUST NOT end the session.
- **FR-015**: When a session ends because its lifetime ran out, the sign-in screen MUST explain
  that it expired. When it ends by an explicit sign-out, the screen MUST NOT say it expired.

**Configuration — every value, in the environment (2026-09-18)**

- **FR-016**: **Four settings**, all read from the deployment's environment at startup, all
  changeable by restart alone and never by rebuild:
  1. **the switch** — whether sessions refresh at all;
  2. **the session lifetime** (`expiresIn`), default 7 days;
  3. **the update age** (`updateAge`), default 24 hours;
  4. **the stateless JWT lifetime**, default 15 minutes.

  Nothing in this feature may be a compiled-in threshold. An operator who wants Better Auth's
  "refresh on every use" sets the update age to zero and gets exactly that.
- **FR-017**: With the switch unset, refresh MUST be off, and staff sign-in MUST behave exactly
  as it did before this feature: one credential, lasting the existing access lifetime, refreshed
  by nobody.
- **FR-018**: With refresh off, using a session MUST NOT move its expiry. Sessions opened
  while it was on keep whatever expiry they already have and simply run out.
- **FR-019**: The lifetime and update age in force at the moment of use MUST decide, so
  shortening either reaches sessions that already exist rather than only future ones.
- **FR-020**: An invalid configuration MUST refuse startup, naming the offending setting and a
  value that would work, reported together with every other configuration problem in one pass.
  That includes: a malformed or negative duration; a zero or negative session lifetime; a zero
  or negative JWT lifetime; an update age longer than the session lifetime (which would make a
  session unrenewable — it would expire before it could ever be refreshed).
- **FR-021**: The configuration documentation MUST state, beside the settings themselves:
  - that a session slides and therefore has no absolute ceiling — an account left signed in
    and used weekly never ends on its own;
  - **what the stateless JWT's lifetime costs**: a revoked, deactivated or signed-out staff
    member keeps API access for up to that long, and lowering it is the only way to shorten
    that window (FR-009c).

**Credential handling**

- **FR-022**: In the web console, the session cookie MUST be held where page script cannot
  read it, with the same same-site and forgery protections it has today (Principle X).
- **FR-023**: The session credential MUST be high-entropy and MUST NOT be derivable from
  anything a client can see. In particular it MUST NOT be the session's row id, which appears
  in the payload of every JWT that names it.
- **FR-024**: No session credential and no JWT, whole or partial, may appear in a log, an error
  response or an analytics event.
- *(FR-025 withdrawn 2026-09-18 with the refresh-token design. The numbering stops rather than
  shifts, because FR-026 onward are cited in code comments, contracts and tasks.)*

**Scope**

- **FR-026**: The visitor leaderboard identity MUST NOT be given a staff session, a session
  cookie or a JWT, and MUST NOT refresh. Nothing in this feature may describe that identity as a
  sign-in (Constitution Principle XII).
- **FR-027**: A staff session credential MUST NOT be accepted as identity by any surface other
  than the staff API, and a stateless JWT MUST be refused where a live session is required
  (FR-009b).

**Acceptance coverage**

- **FR-028**: Every flow in this specification visible to a staff member MUST arrive with
  acceptance-suite coverage (Constitution Principle VIII): a session sliding forward as it is
  used, the update-age throttle, a session left unused until it expires, refusal after each way
  a sign-in ends, the stateless JWT's revocation window, and behaviour with refresh off.

**Workspace selection in staff screens**

- **FR-029**: A screen shared by the Admin and Super Admin workspaces MUST determine which
  workspace's API it calls from the address it is displayed at. Its parent pages and
  intermediate components MUST NOT pass that choice down.
- **FR-030**: That determination MUST use the application's single existing definition of which
  address belongs to which workspace, the one the sign-in gatekeeper already uses, so a screen
  and the gatekeeper can never disagree about where a staff member is.
- **FR-031**: On a Super Admin event screen, the event a shared screen acts on MUST likewise
  come from the address, not from a value passed down.
- **FR-032**: If the address names no workspace, or a Super Admin event screen's address names
  no event, the shared screen MUST fail visibly and MUST NOT default to either workspace.
- **FR-033**: The address MUST remain a routing choice and never an authorization. Every request
  a shared screen makes is still authorized by the API, exactly as today.
- **FR-034**: Nothing a staff member can see may change as a result. Every existing acceptance
  scenario for the affected screens MUST pass unchanged, and a change that alters their
  behaviour is out of scope for this requirement group.
- **FR-035**: An operator scan screen (Tenant, Game Master, Gate Keeper) MUST determine where a
  scanned code takes the operator from the address it is displayed at. Its page MUST NOT pass
  that destination down.
- **FR-036**: Signing out MUST return a staff member to the sign-in screen of the workspace they
  were in, determined from the address rather than from a value written into each workspace's
  shell or layout. This covers all five workspaces.
- **FR-037**: The address MUST be read to identify **which workspace** a screen is in, and MUST
  NOT be used as an API path or route prefix by interpolation. The Gate Keeper is why: its
  screens are under `/gate-keeper` and its API is `/gate`. Each screen maps the identity to its
  own paths exactly as it does today, so the four workspaces whose names happen to match gain
  no shortcut that the fifth would fail.
- **FR-038**: A screen governed by FR-029, FR-035 or FR-036 that is displayed outside every
  staff workspace MUST fail visibly, as FR-032 requires, and MUST NOT fall back to a default
  workspace.

### Key Entities *(include if feature involves data)*

- **Staff sign-in (session)**: exists already, and remains the authority for whether a staff
  member may act through the cookie carrier. It gains a **credential of its own**, kept in a
  form nobody who reads the row can present, and its **end** now moves: a refresh sets it to
  `now` + the session lifetime. It also records **when it last refreshed**, which is what the
  update age throttles against. Deleting the row is still the one way access ends.
- **Session cookie**: the browser's carrier. It holds the session's credential, lives as long
  as the session does, and is script-unreadable and same-site as it is today.
- **Stateless JWT**: a bearer credential for API consumers, signed and short-lived, naming the
  account and its entitlements at the moment it was issued. It is **not** re-checked, so it is
  a snapshot: everything in it may be out of date by up to its own lifetime.
- **Refresh configuration**: four values, all from the environment — the switch, the session
  lifetime, the update age, and the JWT lifetime — validated against each other at startup.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With refresh on, a staff member who keeps working sees the sign-in screen
  **zero** times, however long they work — measured over a period longer than the configured
  session lifetime — and **100%** of their actions succeed on the first submission.
- **SC-002**: With refresh off or unset, **100%** of the existing staff sign-in and expiry
  acceptance scenarios pass unchanged.
- **SC-003**: After each of the six ways a sign-in ends (FR-010), **100%** of requests made
  with that session's COOKIE are refused on the **first** attempt, with no delay window.
- **SC-004**: A stateless JWT issued before a revocation stops working **within its configured
  lifetime** — 15 minutes by default — and **100%** of JWT issuance attempts for an ended
  session are refused.
- **SC-005**: An operator can change any of the four settings with a configuration change and a
  restart alone, in under 5 minutes and with **no** rebuild.
- **SC-006**: **100%** of invalid configurations stop the service at startup with a message
  naming the setting. None starts with a silently substituted value.
- **SC-007**: A session refreshes **at most once per update age**, measured as database writes
  per session per interval — so a staff member making hundreds of requests an hour costs at
  most one write an update age, not one per request.
- **SC-008**: **Zero** pages, layouts, shells or intermediate components pass a workspace,
  event, scan-destination or sign-out-destination value down to a staff screen, and **100%** of
  the existing acceptance scenarios for those screens — Admin, Super Admin, Tenant, Game Master
  and Gate Keeper — pass unchanged.

## Assumptions

- **This feature CHANGES a flow spec 026 delivered, and the change is deliberate.** Spec 026
  FR-019b sent a staff member whose session had ended to their workspace HOME with a worded
  refusal rather than to a sign-in screen, and its acceptance scenario recorded why: the browser
  still held the cookie, and a gatekeeper that sees a cookie sends its holder away from a sign-in
  screen, so a redirect there would have bounced straight back.
  That constraint is gone. The gatekeeper now resolves the credential on the navigation and
  clears it when the API says the session has ended, so the sign-in screen is reachable — and
  US2's acceptance scenario 4 requires it. A gate keeper mid-queue now lands on their own
  workspace's sign-in with the ticket they were scanning remembered in `next`, instead of being
  told to sign out and sign in again. `frontend/__test__/specs/gate-keeper.spec.ts` was updated in
  the same change and carries the reasoning.
  **The `signed_out` wording is NOT dead and must not be deleted**: the check answers `unknown`
  during an API outage, and a session can still end between the check and the page's own read.
  Both land on that branch, which is now a narrow race-guard rather than the ordinary path.

- **⚠ BLOCKING: this specification requires a constitution amendment.** FR-009a admits a
  stateless JWT that is accepted without resolving its session. Principle XIII
  (NON-NEGOTIABLE) says the opposite in as many words: *"a valid, unexpired, correctly-signed
  token whose session was revoked MUST be refused"*, and *"authorization fails CLOSED"*. The
  15-minute lifetime bounds the exposure but does not remove it. **No implementation of
  FR-009a may merge until Principle XIII is amended**, and Governance requires that amendment
  to move PRD.md, ARCHITECTURE.md and SCHEMA.md in the same change. The rest of this
  specification — the sliding session on the cookie carrier — fits the principle as written.
- **Refresh is off unless configured.** The shipped examples show Better Auth's defaults: a
  7-day session lifetime, a 24-hour update age, a 15-minute JWT. Those values live in the
  examples and in the startup refusals' suggested fixes, never as built-in defaults.
- **There is no absolute ceiling, deliberately.** Better Auth has none, and one was declined
  on 2026-09-18 after being specified on 2026-09-17. The consequence, recorded rather than
  discovered: a staff account used once a week never has to enter a password again, and a
  device left signed in at a venue stays signed in as long as something keeps using it. Ending
  it is a revocation, not a wait.
- **Rotation and replay detection are gone with the refresh token.** A copied session
  credential works until it expires or the session is revoked, and nothing notices it was
  copied. That was accepted with the model.
- **Refresh is automatic for every staff sign-in when on.** There is no "keep me signed in"
  choice. On a shared door device, signing out is how a staff member ends access.
- **One set of settings for all five roles.** No per-role lifetimes.
- **The browser uses the cookie; the JWT is for API consumers.** The application server
  presents the session cookie to the API on the browser's behalf, so the console keeps
  next-request revocation. The JWT path exists for the planned mobile app.
- **Refresh gets no new throttle.** It has no endpoint of its own to throttle: it happens
  inside requests that are already authenticated. The staff sign-in throttle and lockout are
  unchanged.
- **Workspace-selection scope** (widened at clarification). FR-029–FR-038 cover every
  hand-written per-workspace value in the staff console:
  - the Admin/Super Admin API choice in shared screens — the event detail panels (ticket types,
    packages, fees, prefixes, others), story proofs, leaderboard, brand settings, attendee
    actions and the new-event panel;
  - the scan destination on the Tenant, Game Master and Gate Keeper screens;
  - the sign-out destination in all five workspaces' shells, layouts and operator headers.

  **Display labels are not included.** "Super Admin" and "Event Admin" on the workspace shells
  name a workspace for a reader and select nothing; they stay as they are.
- **Out of scope**: the visitor leaderboard identity; a screen for staff to list or end their
  own other sign-ins; per-role lifetimes; changing configuration without a restart; the
  workspace display labels.
