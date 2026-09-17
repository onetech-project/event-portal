/**
 * Where the VISITOR TOKEN lives (spec 029 research R3, R4).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * AN ASSERTION, NOT A SESSION — AND THIS MODULE MUST NEVER CALL IT ONE.
 *
 * A visitor identifies themselves by typing an email that holds a ticket. There
 * is no password and no proof of possession, so anyone who knows an attendee's
 * address can act as them (Constitution Principle XII). The token only proves the
 * API's throttled, ticket-checked identification accepted that email for that
 * event. Nothing here is "signed in", and nothing here is an account.
 *
 * What Principle XII does NOT waive is how the value is handled. It sits in a
 * cookie page script cannot read, with the same-site policy staff cookies carry,
 * and every write that uses it is a server action behind the framework's origin
 * check. Weak identity, full hygiene.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * One cookie PER EVENT, named by the event's id rather than its slug: two
 * events' identities stay independent (FR-006), and an organiser editing a custom
 * slug mid-event does not drop everyone's recognition.
 */

import { cookies } from "next/headers";

import { sessionCookieOptions, sessionMaxAge } from "./session";

/** The visitor cookie's name for one event. */
export function visitorCookieName(eventId: string): string {
  return `visitor_${eventId}`;
}

/**
 * The cookie's attributes — the staff cookie's exactly, so the two cannot drift
 * on HttpOnly, SameSite or Secure. Only the lifetime differs, and that comes from
 * the token's own expiry.
 */
export function visitorCookieOptions(maxAge: number) {
  return sessionCookieOptions(maxAge);
}

/**
 * The visitor token for an event, or null when this device has not identified
 * itself there. Null outside a request scope as well, so an import at build time
 * cannot fail the build.
 */
export async function readVisitorToken(
  eventId: string,
): Promise<string | null> {
  try {
    const store = await cookies();
    return store.get(visitorCookieName(eventId))?.value ?? null;
  } catch {
    return null;
  }
}

/** Stores the token. Callable only from a server action or route handler. */
export async function setVisitorToken(
  eventId: string,
  token: string,
  expiresAt: string,
): Promise<void> {
  const store = await cookies();
  store.set(
    visitorCookieName(eventId),
    token,
    visitorCookieOptions(sessionMaxAge(expiresAt)),
  );
}

/**
 * Forgets the token — used when the API says it no longer verifies, so the next
 * screen asks for the email again rather than failing on every read.
 */
export async function clearVisitorToken(eventId: string): Promise<void> {
  const store = await cookies();
  store.delete(visitorCookieName(eventId));
}
