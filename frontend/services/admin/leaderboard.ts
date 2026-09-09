"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";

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
 */
export type WindowInput = {
  /** ISO instants, or null for unbounded on that side. */
  from: string | null;
  to: string | null;
};

export type WindowResult = ActionResult<WindowInput> & { window?: WindowInput };

export async function setLeaderboardWindow(
  input: WindowInput,
): Promise<WindowResult> {
  try {
    await requireAdminSession();
    const window = await adminFetch<WindowInput>("/admin/leaderboard", {
      method: "PUT",
      body: { from: input.from, to: input.to },
    });
    return { status: "success", window };
  } catch (error) {
    return actionFailure<WindowInput>(error);
  }
}
