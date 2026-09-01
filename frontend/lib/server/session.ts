/**
 * Where the admin session credential lives, and the rules that keep it there.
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
export const SESSION_COOKIE = "admin_session";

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
export const SESSION_EXPIRY_COOKIE = "admin_session_expiry";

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
    httpOnly: true,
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
): Promise<void> {
  const store = await cookies();
  const maxAge = sessionMaxAge(expiresAt);

  store.set(SESSION_COOKIE, token, sessionCookieOptions(maxAge));
  store.set(
    SESSION_EXPIRY_COOKIE,
    expiresAt,
    sessionCookieOptions(maxAge + EXPIRY_MARKER_GRACE_SECONDS),
  );
}

/**
 * Deletes the cookie.
 *
 * It does NOT revoke the credential: the API has no sign-out or refresh
 * endpoint, and the token is stateless until it expires. A copy captured before
 * sign-out stays valid for the rest of its lifetime. That is unchanged from the
 * browser-storage arrangement this replaces, and is recorded here so it is not
 * later mistaken for a regression introduced by the move.
 */
export async function endSession(): Promise<void> {
  const store = await cookies();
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
export async function readSessionToken(): Promise<string | null> {
  try {
    const store = await cookies();
    return store.get(SESSION_COOKIE)?.value ?? null;
  } catch {
    return null;
  }
}
