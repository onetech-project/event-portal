"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { TicketAdmitted } from "@/types/gate/admission";

/**
 * Admitting a ticket holder at the gate (spec 027 FR-141 to FR-143).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS AN ACTION AND NOT A PAGE.
 *
 * The tenant and booth scanners route to a destination page that RESOLVES the
 * code — a read, so it renders (Principle X). This one MARKS THE TICKET USED,
 * which is a mutation, and a mutation must never be what a GET does: a refresh,
 * a prefetch or a browser restoring a tab would each admit a ticket nobody
 * scanned.
 *
 * So the gate keeper's flow is the same scanner feeding a server action rather
 * than a navigation. That is the one place this workspace diverges from the
 * other two, and it diverges because the semantics differ, not the screen.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The EVENT is not a parameter. It comes from the credential on the API side,
 * which is what makes another event's ticket unaddressable from here — passing
 * it would create a second place the scoping could be decided, and one of them
 * would eventually be wrong.
 */
export type AdmitResult = ActionResult<never> & { admitted?: TicketAdmitted };

export async function admitTicket(code: string): Promise<AdmitResult> {
  try {
    await requireAdminSession();
    const admitted = await adminFetch<TicketAdmitted>(
      `/gate-keeper/tickets/${encodeURIComponent(code.trim())}/use`,
      { method: "POST" },
    );
    return { status: "success", admitted };
  } catch (error) {
    // 409011 carries "already used, at <time>" and 404001 "no such ticket".
    // Both are in SPEAKABLE_CODES, so `actionFailure` passes them through
    // verbatim — the person on the gate has to be able to act on the reason,
    // and a ticket from another event deliberately reads as not found.
    return actionFailure<never>(error);
  }
}
