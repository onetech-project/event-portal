"use server";

import { revalidatePath } from "next/cache";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { StaffWorkspace } from "@/lib/staff/workspace";

/** Which console is removing it — the two surfaces differ only in scope. */
export type StoryWorkspace = StaffWorkspace;

/**
 * Removing an abusive story submission (spec 029 FR-067–FR-069).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT REVERSES. IT DOES NOT DELETE.
 *
 * The control is drawn as a bin and the copy says "Delete Point?", but nothing
 * is erased: the API appends a compensating entry for minus the award and
 * stamps the submission removed. Principle XI forbids editing ledger history,
 * and the reason it matters here is practical — "these points were granted on
 * an unverified claim and then removed by Sinta at 20:14" is exactly the
 * sentence a disputed removal needs afterwards.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A second removal is REFUSED BY THE API, not guarded here: two members of
 * staff on two devices cannot be serialised by this process, and a check in
 * this function would only make the race look handled.
 */
export async function reverseStorySubmission(
  submissionId: string,
  workspace: StoryWorkspace,
): Promise<ActionResult<never>> {
  try {
    await requireAdminSession();
    await adminFetch<{ submission_id: string }>(
      `/${workspace}/story-submissions/${encodeURIComponent(submissionId)}/reverse`,
      { method: "POST" },
    );

    // The list this was removed from, and the history that now carries both the
    // credit and its reversal.
    revalidatePath(`/${workspace}/story-management`);
    revalidatePath("/admin/ledger");
    return { status: "success" };
  } catch (error) {
    return actionFailure<never>(error);
  }
}
