"use server";

import { redirect } from "next/navigation";

import { adminFetch } from "@/lib/server/api";
import { endSession } from "@/lib/server/session";
import { type WorkspacePrefix, loginPathFor } from "@/lib/staff/workspace";

/**
 * Signs a member of staff out, and lands them on THEIR OWN sign-in screen.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT TAKES THE WORKSPACE, AND THAT PARAMETER IS THE BUG FIX.
 *
 * This redirected to `/super-admin/login` unconditionally. One action serves
 * five surfaces — the console, the Admin shell, and all three operator headers
 * — so a cashier signing out was shown the Super Admin's screen and told to
 * enter credentials it would never accept.
 *
 * It was a leftover from the per-role login split: the gatekeeper was moved onto
 * `loginPathFor` and this was not. The workspace is passed in by the caller
 * rather than read from a cookie, because a cookie can be missing — `logout`
 * calls `endSession`, which deletes the workspace cookie, so reading it here
 * would mean racing our own teardown and needing a fallback for a case that
 * should not exist. The layout knows its own workspace statically; there is
 * nothing to guess.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ## The session is ENDED, not just forgotten
 *
 * Deleting the cookie used to be the whole of it, and the gap was recorded
 * rather than hidden: a token copied before sign-out kept working until it
 * expired. `POST /auth/logout` ends the session on the API, and a token whose
 * session is gone is refused on the next request however valid its signature.
 *
 * The revocation is best-effort ON PURPOSE. If the API is unreachable the
 * cookies must still go and the operator must still land on the login screen —
 * a sign-out that fails visibly and leaves someone signed in at a booth is
 * worse than one that silently fails to revoke. The failure is swallowed here
 * and nowhere else.
 */
export async function logout(workspace: WorkspacePrefix): Promise<never> {
  try {
    await adminFetch<void>("/auth/logout", { method: "POST" });
  } catch {
    // Deliberately swallowed — see above. The cookies go regardless.
  }
  await endSession();
  redirect(loginPathFor(workspace));
}
