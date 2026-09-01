"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure } from "@/lib/server/action-result";
import { apiFetch } from "@/lib/server/api";
import { type RegistrationSubmission } from "@/types/ticket/registration";

/**
 * Submits a free ticket registration (spec 022, POST
 * /ticket/register/:ticketTypeId).
 *
 * A mutation, so it is an action (spec 018 FR-014). It is also the one guest
 * write with no order behind it: there is nothing held and nothing to reclaim,
 * so a duplicate submission is not a wasted seat but a second person's ticket
 * issued to the first.
 *
 * No retry, for that reason. An automatic retry on an ambiguous transport
 * failure could register the same person twice; the duplicate-email rule would
 * refuse the second, and the guest would then be told they are already
 * registered — by their own successful attempt. That is a failure invented
 * entirely by the retry, so there is none: `apiFetch` does not retry writes.
 */
export async function submitRegistration(
  ticketTypeId: string,
  submission: RegistrationSubmission,
): Promise<ActionResult> {
  if (!ticketTypeId) {
    return { status: "error", message: "This registration is not available." };
  }

  try {
    await apiFetch<{ registered: boolean }>(
      `/ticket/register/${encodeURIComponent(ticketTypeId)}`,
      { method: "POST", body: submission },
    );
    return { status: "success" };
  } catch (error) {
    return actionFailure(error);
  }
}
