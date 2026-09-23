"use server";

import { revalidatePath } from "next/cache";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { StaffEventSurface } from "@/lib/staff/workspace";

/**
 * The leaderboard's duration (FR-126, FR-130, FR-131).
 *
 * Setting it alters NO balance, NO ledger entry and NO award. The window
 * decides which entries are COUNTED; the entries themselves are untouched,
 * which is what makes changing it safe mid-event — and why this action returns
 * only the window. There is nothing else it touched.
 *
 * The ranking itself is a READ and travels the other way, through the server
 * component that renders it (Principle X).
 *
 * TWO ROUTES, ONE ACTION, split by WHICH EVENT the same way `savePrefix` and
 * `resetVisitorUsername` are: the event Admin's route takes the event from
 * their credential, the Super Admin's names it in the path because a GLOBAL
 * credential carries none — and a route that read it from the session would
 * have nothing to read.
 */
export type WindowInput = {
  /** ISO instants, or null for unbounded on that side. */
  from: string | null;
  to: string | null;
};

export type WindowResult = ActionResult<WindowInput> & { window?: WindowInput };

export async function setLeaderboardWindow(
  surface: StaffEventSurface,
  input: WindowInput,
): Promise<WindowResult> {
  let window: WindowInput;
  try {
    await requireAdminSession();
    window = await adminFetch<WindowInput>(
      surface.workspace === "admin"
        ? "/admin/leaderboard"
        : `/super-admin/events/${encodeURIComponent(surface.eventId)}/leaderboard`,
      { method: "PUT", body: { from: input.from, to: input.to } },
    );
  } catch (error) {
    return actionFailure<WindowInput>(error);
  }

  /*
    ONLY THE SUPER ADMIN'S BOARD IS REVALIDATED, and the asymmetry is kept on
    purpose. The Admin's branch has never revalidated anything: the dialog's
    `router.refresh()` re-reads the one board that screen can show, and adding a
    call here would change a flow this action was only widened to share.

    The Super Admin has one board PER EVENT, each at its own address. Purging
    that address is what stops Back, after switching events, restoring the
    board as it was before the save.
  */
  if (surface.workspace === "super-admin") {
    revalidatePath(`/super-admin/leaderboard/${surface.eventId}`);
  }
  return { status: "success", window };
}
