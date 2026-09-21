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

import type { LoginResponse } from "@/types/admin/session";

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
 * The cookie the WITHDRAWN design's refresh token lived in (spec 030).
 *
 * There is no refresh token any more — one credential lasts as long as the
 * session does — so nothing writes this. It is still named here because
 * `startSession` DELETES it: a browser that signed in during the withdrawn
 * design still has one in its jar, and a credential no deployment will ever
 * accept again should not sit there being attached to every request.
 *
 * Delete this constant once no jar can plausibly still hold one.
 */
const LEGACY_REFRESH_COOKIE = "staff_refresh";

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
 *
 * IT HOLDS THE END AS LAST REPORTED, AND IT CAN LAG (spec 030). A sliding
 * session's end moves on the API side with every request, and this application
 * is never told: only the sign-in response carries the value. So the marker is
 * a LOWER BOUND on the truth.
 *
 * That is the safe direction and the reason it is still useful. A marker in the
 * past is reliable — the session has indeed run out by then — so "expired" is
 * never claimed about a live session. A marker in the future says nothing, and
 * the gatekeeper words the redirect without a reason. It is also what keeps a
 * REVOCATION from being described as an expiry.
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
 * Every cookie that belongs to a live sign-in: the credential and the labels
 * rendered from it.
 *
 * The expiry marker is deliberately NOT here: it carries no credential, and it
 * is the only thing left that can tell the sign-in screen whether the session
 * expired or was revoked.
 */
export const SESSION_CREDENTIAL_COOKIES = [
  SESSION_COOKIE,
  WORKSPACE_COOKIE,
  BRAND_COOKIE,
  ORGANISATION_COOKIE,
] as const;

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

/** One cookie to write, with the lifetime it should carry. */
export type SessionCookieWrite = {
  name: string;
  value: string;
  maxAge: number;
};

/**
 * Which cookies a sign-in produces — as DATA rather than as a sequence of
 * writes, so what is stored can be asserted without a cookie store.
 *
 * ONE CREDENTIAL AND ONE LIFETIME (spec 030). The withdrawn design had two,
 * expiring days apart, and this function existed partly to keep the access
 * cookie and the label cookies from drifting to different ends. There is one
 * end now: the session's, as reported by this response. Every cookie carries
 * it, and the marker carries it plus a month.
 */
export function sessionCookieWrites(
  session: LoginResponse,
  workspace?: string | null,
  now = Date.now(),
): { set: SessionCookieWrite[]; remove: string[] } {
  const maxAge = sessionMaxAge(session.expires_at, now);

  const set: SessionCookieWrite[] = [
    { name: SESSION_COOKIE, value: session.session_token, maxAge },
  ];
  // A jar from the withdrawn design still holds one, and no deployment will
  // ever accept it again.
  const remove: string[] = [LEGACY_REFRESH_COOKIE];

  if (workspace) {
    set.push({ name: WORKSPACE_COOKIE, value: workspace, maxAge });
  }
  if (session.actor?.brand_primary_color) {
    set.push({
      name: BRAND_COOKIE,
      value: session.actor.brand_primary_color,
      maxAge,
    });
  }
  if (session.actor?.organisation_name) {
    set.push({
      name: ORGANISATION_COOKIE,
      value: session.actor.organisation_name,
      maxAge,
    });
  }

  // Outlives the session by a month, so someone back from leave still gets an
  // explanation rather than a bare sign-in screen.
  set.push({
    name: SESSION_EXPIRY_COOKIE,
    value: session.expires_at,
    maxAge: maxAge + EXPIRY_MARKER_GRACE_SECONDS,
  });

  return { set, remove };
}

/** Stores the credential. Callable only from a server action or route handler. */
export async function startSession(
  session: LoginResponse,
  workspace?: string | null,
): Promise<void> {
  const store = await cookies();
  const { set, remove } = sessionCookieWrites(session, workspace);

  for (const cookie of set) {
    store.set(cookie.name, cookie.value, sessionCookieOptions(cookie.maxAge));
  }
  for (const name of remove) {
    store.delete(name);
  }
}

/**
 * Deletes the cookies.
 *
 * It does not revoke anything by itself, and it does not need to: `logout`
 * calls `POST /api/v1/auth/logout` first, which deletes the session row. The
 * credential IS the row, so once it is gone the cookie is refused on the very
 * next request.
 *
 * That ordering is the whole of the guarantee, and it matters more with sliding
 * sessions than it did: a session has no ceiling to run out against, so
 * deleting these cookies without the call would leave a captured credential
 * working indefinitely rather than merely until a token expired.
 */
export async function endSession(): Promise<void> {
  const store = await cookies();
  for (const name of SESSION_CREDENTIAL_COOKIES) {
    store.delete(name);
  }
  store.delete(LEGACY_REFRESH_COOKIE);
  // Signing out is not expiring. Leaving the marker would have the login screen
  // announce an expiry to someone who deliberately signed out a second earlier.
  store.delete(SESSION_EXPIRY_COOKIE);
}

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

/**
 * The staff session credential, or null when there is no session.
 *
 * It keeps its name and every caller; what it returns is OPAQUE since spec 030
 * — nothing may decode it, and there is nothing inside to decode. Returns null
 * rather than throwing outside a request scope, so a module that happens to
 * import this at build time does not fail the build.
 */
export async function readSessionToken(): Promise<string | null> {
  try {
    const store = await cookies();
    return store.get(SESSION_COOKIE)?.value ?? null;
  } catch {
    return null;
  }
}
