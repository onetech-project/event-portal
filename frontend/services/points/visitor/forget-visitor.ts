"use server";

import { clearVisitorToken } from "@/lib/server/visitor";

/**
 * Forgets the visitor this DEVICE has been showing (spec 029 FR-081).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT IS NOT A SIGN-OUT, AND MUST NOT BE CALLED ONE.
 *
 * Identification is an assertion: an address that holds a ticket, typed into a
 * box, with no password and no proof of possession (Constitution Principle XII,
 * FR-019). There is no session to end and no account to leave — what exists is a
 * cookie on this phone saying which visitor the board has been drawing, and this
 * deletes it. The next read has no token, so the board offers "COME JOIN US!"
 * again, exactly as it does on a phone that has never identified anybody.
 *
 * Which is precisely why it is worth having at a venue: phones get handed
 * around, and the person holding it should be able to stop the board calling
 * them somebody else.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * NOTHING IS TOLD TO THE API. The token is a signed claim the server never
 * stored — there is no session row to revoke, so a request would be a round trip
 * that changes nothing. A token copied off the device before this keeps working
 * until it expires, and that is the same exposure Principle XII already accepts
 * on the way in; it is recorded rather than implied.
 *
 * ONE EVENT, like the cookie it deletes (FR-020): a visitor identified at two
 * events stays recognised at the other one, because being forgotten here says
 * nothing about there.
 */
export async function forgetVisitor(eventId: string): Promise<void> {
  await clearVisitorToken(eventId);
}
