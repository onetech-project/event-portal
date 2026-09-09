/**
 * Where the STAFF session credential lives, and the rules that keep it there.
 *
 * One cookie serves all five roles (spec 027). It was `admin_session` when the
 * console was the only signed-in surface; the name moved with the concept
 * rather than being left as a description of one role among five. Renaming a
 * cookie signs everyone out once, which is the whole cost.
 *
 * The credential moved out of browser storage and into a cookie page script
 * cannot read (frontend-architecture-refactor FR-006). That exchange trades one attack for another and
 * both halves are addressed — see `sessionCookieOptions` below for this half,
 * and the action origin check for the other.
 */

import { cookies } from "next/headers";

/**
 * The session cookie's name.
 *
 * `__Host-` is not used, and deliberately: that prefix requires `Secure`, which
 * this application cannot set over plain HTTP in local development, so the
 * cookie would simply be dropped there and the admin console would be unusable
 * on a developer's machine. `Secure` is applied in deployed environments only
 * (FR-013), which a name-level prefix cannot express.
 */
export const SESSION_COOKIE = "staff_session";

/**
 * Records when the session was due to end, so an expiry can be explained after
 * the credential itself is gone.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * This exists because `Max-Age` is derived from the token's own expiry, which
 * means the browser discards the session cookie at the exact moment the token
 * dies. At that point "your session expired" and "you have never signed in" are
 * indistinguishable — the evidence went with the cookie.
 *
 * Browser storage had no such problem: the entry sat there after expiry and the
 * old client guard read the timestamp beside it. So this is not a new feature,
 * it is the price of the move, and the login screen's expiry message is exactly
 * the kind of behaviour a rewrite drops silently while every test stays green.
 *
 * Carries no credential — an instant, nothing else — and outlives the session by
 * a month so the explanation is still available to someone coming back from
 * leave. Deleted on an explicit sign-out, because that is not an expiry and
 * saying so would be wrong.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const SESSION_EXPIRY_COOKIE = "staff_session_expiry";

/**
 * Which workspace the signed-in account owns, so the gatekeeper can refuse
 * another one before any of its markup is produced (spec 027 FR-037).
 *
 * A ROUTING hint and never a grant — see `lib/staff/workspace.ts` for why
 * forging it buys nothing. It is httpOnly like the session itself, not because
 * secrecy matters here but because a value page script can rewrite is a value
 * that will eventually be rewritten by something other than this application.
 */
export const WORKSPACE_COOKIE = "staff_workspace";

/**
 * The organisation an operator acts as, for their workspace header.
 *
 * A cookie for the same reason the brand colour is one: the header renders on
 * every page of the workspace, and re-resolving the actor per page would be a
 * round trip to display a string that cannot change within a session.
 *
 * It is a LABEL and nothing else. Nothing is authorised by it, and a tampered
 * value shows the wrong name over a page whose every read the API still scopes
 * to the real organisation.
 */
export const ORGANISATION_COOKIE = "staff_org";

/**
 * The acting event's brand colour, so a workspace layout can brand itself
 * without a round trip on every page render.
 *
 * A CACHE with a known staleness bound, stated rather than glossed: it is
 * written once at sign-in, so an admin changing the colour mid-shift does not
 * reach an operator until their next sign-in. That is the price of there being
 * no staff read endpoint for the event yet; when one exists, this cookie should
 * go rather than be kept in sync.
 *
 * Carries no credential — a hex string — and is validated before use anyway:
 * `brandStyleSheet` refuses anything that is not `#RRGGBB(AA)`, so a tampered
 * value produces no stylesheet rather than an injected one.
 */
export const BRAND_COOKIE = "staff_brand";

/** How long the expiry marker outlives the session it describes. */
const EXPIRY_MARKER_GRACE_SECONDS = 30 * 24 * 60 * 60;

/**
 * The cookie's attributes.
 *
 * `httpOnly` is the point of the whole exercise: page script cannot read it, so
 * a cross-site script cannot steal it.
 *
 * `sameSite: "lax"` is the first of the three layers that pay for that. A cookie
 * is attached by the browser automatically, which browser storage never was — so
 * moving the credential here opens a forgery surface that storing it in
 * `localStorage` did not have. Lax withholds it from cross-site writes while
 * still sending it on a top-level navigation, so an admin following a link into
 * the console from their email arrives signed in. `strict` would break that for
 * a threat the other two layers already close.
 *
 * `secure` in deployed environments only (FR-013). It cannot be unconditional:
 * local development is plain HTTP, where a `Secure` cookie is discarded.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ACCEPTANCE SUITE CANNOT CATCH A MISTAKE HERE LOCALLY.
 *
 * Chromium exempts `localhost` from the `Secure` requirement, and the local
 * profile drives `http://localhost:3100`. A wrongly-unconditional `Secure`
 * therefore passes every local run and fails only against a real hostname. The
 * UAT profile is the only place these attributes are load-bearing, and it is
 * where they have to be proven.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function sessionCookieOptions(maxAge: number) {
  return {
    // Script-unreadable, so an injected script cannot exfiltrate the session
    // even though it sits in the same browser as the page (FR-034).
    httpOnly: true,
    // `lax`, not `strict`: a member of staff following a link into their
    // workspace from a chat message must arrive signed in, and `strict` would
    // send them to sign-in instead. Writes are unaffected either way — every
    // mutation is a server action, which the framework's origin check covers.
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge,
  } as const;
}

/**
 * How long the cookie should live, from the instant the API says the token dies.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Computed by parsing that instant and differencing against now — never by
 * string manipulation and never by assuming UTC.
 *
 * The API builds it as `time.Now().Add(ttl)` with no timezone normalisation
 * (`internal/admin/jwt.go:32-33`), unlike neighbouring code that does normalise,
 * so it is serialised carrying the API host's local offset rather than as a `Z`
 * instant. Both are valid RFC 3339 and both parse correctly; what breaks is any
 * shortcut that treats the string as if it ended in `Z`, which would be wrong by
 * the host's offset — seven hours, here — in whichever direction hides best.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Clamped at zero. An expiry already in the past yields a cookie the browser
 * discards immediately, which is the correct outcome and better than a negative
 * `Max-Age` the specification leaves to the implementation.
 */
export function sessionMaxAge(expiresAt: string, now = Date.now()): number {
  const expiry = Date.parse(expiresAt);
  if (Number.isNaN(expiry)) return 0;
  return Math.max(0, Math.floor((expiry - now) / 1000));
}

/** Stores the credential. Callable only from a server action or route handler. */
export async function startSession(
  token: string,
  expiresAt: string,
  workspace?: string | null,
  brandColor?: string | null,
  organisationName?: string | null,
): Promise<void> {
  const store = await cookies();
  const maxAge = sessionMaxAge(expiresAt);

  store.set(SESSION_COOKIE, token, sessionCookieOptions(maxAge));
  if (workspace) {
    store.set(WORKSPACE_COOKIE, workspace, sessionCookieOptions(maxAge));
  }
  if (brandColor) {
    store.set(BRAND_COOKIE, brandColor, sessionCookieOptions(maxAge));
  }
  if (organisationName) {
    store.set(
      ORGANISATION_COOKIE,
      organisationName,
      sessionCookieOptions(maxAge),
    );
  }
  store.set(
    SESSION_EXPIRY_COOKIE,
    expiresAt,
    sessionCookieOptions(maxAge + EXPIRY_MARKER_GRACE_SECONDS),
  );
}

/**
 * Deletes the cookies.
 *
 * It does NOT revoke the credential — and as of spec 027 that is a GAP rather
 * than a property. The previous note here said the token was "stateless until
 * it expires" and that nothing could be done about it; that stopped being true
 * when the session became the authority. The API can now end a session, and a
 * token whose session is gone is refused on the next request however valid its
 * signature. What is missing is only the endpoint and the call: there is no
 * `POST /api/v1/auth/logout` yet, so a copy of the token captured before
 * sign-out still works until it expires. Recorded plainly so nobody reads the
 * old sentence and concludes the design forbids fixing it.
 */
export async function endSession(): Promise<void> {
  const store = await cookies();
  store.delete(WORKSPACE_COOKIE);
  store.delete(BRAND_COOKIE);
  store.delete(ORGANISATION_COOKIE);
  store.delete(SESSION_COOKIE);
  // Signing out is not expiring. Leaving the marker would have the login screen
  // announce an expiry to someone who deliberately signed out a second earlier.
  store.delete(SESSION_EXPIRY_COOKIE);
}

/**
 * The admin's bearer token, or null when there is no session.
 *
 * Returns null rather than throwing outside a request scope, so a module that
 * happens to import this at build time does not fail the build.
 */
/**
 * The acting event's brand colour, or null.
 *
 * Null covers three cases the caller must treat identically: a Super Admin, an
 * event with no colour, and a session predating this cookie. All three mean
 * "render in the design system's own palette", which is one code path.
 */
export async function readBrandColor(): Promise<string | null> {
  const store = await cookies();
  return store.get(BRAND_COOKIE)?.value ?? null;
}

/** The organisation an operator acts as, or null for a role scoped to none. */
export async function readOrganisationName(): Promise<string | null> {
  const store = await cookies();
  return store.get(ORGANISATION_COOKIE)?.value ?? null;
}

export async function readSessionToken(): Promise<string | null> {
  try {
    const store = await cookies();
    return store.get(SESSION_COOKIE)?.value ?? null;
  } catch {
    return null;
  }
}
