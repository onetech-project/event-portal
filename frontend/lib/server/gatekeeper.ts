/**
 * Everything the route gatekeeper decides (frontend-architecture-refactor FR-007 to FR-010c).
 *
 * `proxy.ts` holds the entry point and the scope declaration; this holds the
 * judgement (FR-033h). The framework compiles that file apart from the
 * application and may deploy it in front of it, which makes it the wrong place
 * for logic to collect — and this is precisely the logic that wants unit tests,
 * which a file whose shape the framework owns is awkward to give them.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NOT THE SECURITY BOUNDARY.
 *
 * The API's rejection of an invalid credential is the boundary (FR-012). This
 * decides whether protected *content* is produced; it does not stop a protected
 * *action* being invoked — every server action authorises itself (FR-006e).
 *
 * Which is why the expiry check below reads the token's claim without verifying
 * its signature. Verification here would buy nothing: a forged token still fails
 * at the API, and the only thing this decides is whether to render a page or a
 * redirect.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { ADMIN_LOGIN_PATH, safeDestination } from "@/lib/admin/destination";
import {
  isLoginPath,
  loginPathFor,
  workspaceForPath,
} from "@/lib/staff/workspace";

import {
  SESSION_COOKIE,
  SESSION_EXPIRY_COOKIE,
  WORKSPACE_COOKIE,
} from "./session";

/** What the gatekeeper needs from a request, and nothing more. */
export type GatekeeperRequest = {
  pathname: string;
  /** The query string, including its leading `?`, or empty. */
  search: string;
  /** The `next` parameter, when the requester already carried one. */
  next: string | null;
  cookie: (name: string) => string | undefined;
};

/** What to do with it. */
export type GatekeeperDecision =
  { kind: "continue" } | { kind: "redirect"; to: string };

/**
 * Decides whether a request may proceed, expressed as data rather than as a
 * framework response — so it can be exercised without one.
 */
export function decide(
  request: GatekeeperRequest,
  now = Date.now(),
): GatekeeperDecision {
  const token = request.cookie(SESSION_COOKIE);
  const signedIn = Boolean(token) && !hasExpired(token, now);

  // Which workspace is being asked for, and which one this account owns. Both
  // may be null: a path outside every workspace, and a session from before the
  // workspace cookie existed.
  const requested = workspaceForPath(request.pathname);
  const owned = request.cookie(WORKSPACE_COOKIE);

  // An authenticated requester has no business on a login screen (FR-009).
  // Honour their `next` if they carried one — arriving from a stale link with a
  // destination still attached is the ordinary way this happens.
  if (isLoginPath(request.pathname)) {
    return signedIn
      ? { kind: "redirect", to: safeDestination(request.next) }
      : { kind: "continue" };
  }

  if (signedIn) {
    // Spec 027 FR-037: a workspace the role does not own is refused before any
    // of its markup, data or code is produced. Sent to their OWN workspace
    // rather than to a sign-in screen — they are signed in, and asking them to
    // authenticate again would be a lie about what went wrong.
    //
    // Absent cookie means "cannot tell", and cannot-tell continues: the API
    // refuses anything they should not have anyway, and refusing here on a
    // missing hint would lock out every session issued before this shipped.
    if (requested && owned && owned !== requested) {
      return { kind: "redirect", to: owned };
    }
    return { kind: "continue" };
  }

  // Remember where they were headed, so signing in does not dump them on the
  // admin home, and say why the session ended when it can be known.
  const parameters = new URLSearchParams({
    next: `${request.pathname}${request.search}`,
  });
  if (endedByExpiry(request, token, now)) {
    parameters.set("reason", "expired");
  }

  // To the sign-in screen of the workspace they were reaching for, so a tenant
  // cashier is not sent to the Super Admin's — and so the screen can name the
  // role it admits.
  const login = requested ? loginPathFor(requested) : ADMIN_LOGIN_PATH;
  return { kind: "redirect", to: `${login}?${parameters}` };
}

/**
 * Whether a present token has already died.
 *
 * Normally it has not: the cookie's `Max-Age` is the token's own lifetime, so
 * the browser discards it at the same instant. This covers the gap either side
 * of that — a clock a little out of step, a request already in flight.
 *
 * An undecodable token counts as expired. Something is wrong with it either way,
 * and sending the holder to sign in again is the useful answer.
 */
function hasExpired(token: string | undefined, now: number): boolean {
  if (!token) return true;

  const claims = decodeClaims(token);
  if (typeof claims?.exp !== "number") return true;

  return claims.exp * 1000 <= now;
}

/**
 * Whether the absent session ended by expiring, as opposed to never existing.
 *
 * Once the session cookie is gone the credential cannot answer this, so the
 * expiry marker does — see `SESSION_EXPIRY_COOKIE`. Without it the login screen
 * loses its explanation in every ordinary case, because the ordinary case is
 * coming back the next morning to a cookie the browser dropped hours ago.
 */
function endedByExpiry(
  request: GatekeeperRequest,
  token: string | undefined,
  now: number,
): boolean {
  // Still holding a token, and it is dead. Unambiguous.
  if (token) return true;

  const marker = request.cookie(SESSION_EXPIRY_COOKIE);
  if (!marker) return false;

  const expiry = Date.parse(marker);
  return !Number.isNaN(expiry) && expiry <= now;
}

/** The payload of a JWT, unverified. */
function decodeClaims(token: string): { exp?: number } | null {
  const payload = token.split(".")[1];
  if (!payload) return null;

  try {
    // base64url, which `atob` does not accept, and whose padding is optional.
    const base64 = payload.replaceAll("-", "+").replaceAll("_", "/");
    return JSON.parse(Buffer.from(base64, "base64").toString("utf8")) as {
      exp?: number;
    };
  } catch {
    return null;
  }
}
