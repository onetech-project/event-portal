"use server";

import { revalidatePath } from "next/cache";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { StaffEventSurface } from "@/lib/staff/workspace";

/**
 * Staff taking back a username a visitor chose (spec 029 FR-041, US7).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT DELETES THE CHOICE. IT DOES NOT ASSIGN A REPLACEMENT.
 *
 * The API removes the visitor's chosen row, which returns them to the automatic
 * `{prefix}_########` handle their ticket was stamped with — and, because that
 * name is derived rather than stored for them any more, a later prefix change
 * renames them along with every other default (FR-037). Writing a new name here
 * instead would pin the offender to a literal that no prefix change reaches.
 *
 * There is nothing to undo: the visitor may choose again, subject to the same
 * rules, and the removed name is not reserved.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * TWO ROUTES, ONE ACTION, and the difference is WHICH EVENT rather than which
 * permission. The event Admin's route takes the event from their credential, so
 * another event's visitor is unreachable from it; the Super Admin's names the
 * event in the path because they act across all of them. `savePrefix` splits the
 * same way for the same reason.
 *
 * THE EMAIL TRAVELS IN THE BODY, never in the path (research R16): a path is
 * written to access logs, proxies and browser history, and a visitor's address
 * is not something to scatter across them for the sake of a REST shape.
 */
export type UsernameResetSurface = StaffEventSurface;

export type UsernameReset = { email: string };

export async function resetVisitorUsername(
  surface: UsernameResetSurface,
  email: string,
): Promise<ActionResult<UsernameReset>> {
  try {
    await requireAdminSession();
    await adminFetch<{ username: string; username_is_default: boolean }>(
      surface.workspace === "admin"
        ? "/admin/leaderboard/username-reset"
        : `/super-admin/events/${encodeURIComponent(surface.eventId)}/username-reset`,
      { method: "POST", body: { email } },
    );
  } catch (error) {
    // FR-041's refusals name the visitor: an address holding no ticket at this
    // event is `VISITOR_NOT_REGISTERED`, and it lands on the email rather than
    // in a banner with nothing to point at.
    return actionFailure<UsernameReset>(error);
  }

  /*
    THE BOARD IS THE POINT, and it is a server component reading a ranking the
    server owns. The row the reader clicked is on it, and so is the podium, so
    the page is refetched rather than patched in the browser (the same reasoning
    as `adjustVisitorPoints`). The attendee list is revalidated too — it does not
    display the handle today, but it is where a Super Admin performs this, and a
    surface that refuses to acknowledge a write performed on it reads as a
    failure.

    A Super Admin's board is one address PER EVENT, so it is that event's board
    that is revalidated — the reset can be made from it now as well as from the
    attendee list.
  */
  if (surface.workspace === "admin") {
    revalidatePath("/admin/leaderboard");
    revalidatePath("/admin/attendees");
  } else {
    revalidatePath(`/super-admin/leaderboard/${surface.eventId}`);
    revalidatePath("/super-admin/attendees");
  }
  return { status: "success" };
}
