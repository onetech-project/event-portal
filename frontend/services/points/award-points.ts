"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { AwardRecorded } from "@/types/points/booth";

/**
 * Granting a booth's fixed award.
 *
 * Look at what this function does NOT take: an amount, a points override, a
 * file. That is FR-097 rather than a simplification — the value comes from the
 * booth's own configuration, so an operator cannot decide what a visitor is
 * worth, and there is no parameter here through which they could.
 *
 * The ticket is named by ID, not by code. The scan that precedes this already
 * returned one, and re-sending the code would let the two steps disagree about
 * which ticket is being credited.
 *
 * The limit is NOT checked here and must not be. It is enforced by a single
 * guarded statement in the database (research.md decision 3); a check in this
 * process would be a read-then-write that two operators scanning one wristband
 * at the same instant would both pass.
 */
export type AwardResult = ActionResult<never> & { award?: AwardRecorded };

export async function awardPoints(ticketID: string): Promise<AwardResult> {
  try {
    await requireAdminSession();
    const award = await adminFetch<AwardRecorded>("/game-master/award", {
      method: "POST",
      body: { ticket_id: ticketID },
    });
    return { status: "success", award };
  } catch (error) {
    // A spent allowance arrives as 409010 with a message naming the booth and
    // the limit. `actionFailure` passes it through verbatim because that code is
    // in SPEAKABLE_CODES — the operator has to be able to explain the refusal.
    return actionFailure<never>(error);
  }
}
