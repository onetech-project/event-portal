"use server";

import { type ActionResult } from "@/lib/action-state";
import { queryFamilies, queryKeys } from "@/lib/query-key";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { MarkUsedResponse, ValidationResult } from "@/types/ticket/ticket";

/**
 * The door's answer: the ordinary action result, plus the verdict itself.
 *
 * The verdict travels with the result rather than being fetched separately
 * because the card that renders it and the admit button that acts on it have to
 * agree about which ticket they are describing — and a second round trip is
 * where that agreement gets lost.
 */
export type ValidateResult = ActionResult<{ code: string }> & {
  result?: ValidationResult;
};

/** Checks a ticket code at the gate. */
export async function validateTicket(code: string): Promise<ValidateResult> {
  const trimmed = code.trim();
  if (!trimmed) {
    return { status: "error", fieldErrors: { code: "Enter a ticket code." } };
  }

  try {
    await requireAdminSession();
    const result = await adminFetch<ValidationResult>(
      "/super-admin/tickets/validate",
      { method: "POST", body: { code: trimmed } },
    );
    return { status: "success", result };
  } catch (error) {
    return actionFailure<{ code: string }>(error);
  }
}

/**
 * Admits the holder, then re-checks.
 *
 * The re-check is not belt-and-braces: it is what makes the card describe the
 * ticket's new state rather than a locally assumed one. A second attempt on the
 * same code must be refused, and that refusal is only visible if the card is
 * showing what the server now believes.
 */
export async function markTicketUsed(code: string): Promise<ValidateResult> {
  const normalised = code.trim().toUpperCase();
  if (!normalised) return { status: "error", message: "No ticket to admit." };

  try {
    await requireAdminSession();
    await adminFetch<MarkUsedResponse>(
      `/super-admin/tickets/${encodeURIComponent(normalised)}/use`,
      { method: "POST" },
    );

    const result = await adminFetch<ValidationResult>(
      "/super-admin/tickets/validate",
      { method: "POST", body: { code: normalised } },
    );
    // The card is already correct — the re-check above is what makes it so. What
    // is stale is everything ELSE showing this ticket: the attendee list, and the
    // guest-facing lookup for this code (FR-005b-i).
    //
    // `validateTicket` names nothing by contrast, and that is not an oversight:
    // it is a lookup. Only this one admits anybody.
    return {
      status: "success",
      result,
      invalidates: [queryKeys.ticket(normalised), queryFamilies.adminAttendees],
    };
  } catch (error) {
    return actionFailure<{ code: string }>(error);
  }
}
