"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure } from "@/lib/server/action-result";
import { API_CODES, ApiError, apiFetch } from "@/lib/server/api";
import { setVisitorToken } from "@/lib/server/visitor";
import { identifySchema, type IdentifyInput } from "@/schema/points/visitor";
import type { VisitorIdentification } from "@/types/points/visitor";

/**
 * "COME JOIN US!" — a visitor tells the board which email holds their ticket
 * (spec 029 FR-014–FR-021).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO `requireAdminSession()` HERE, AND THAT IS NOT AN OMISSION.
 *
 * Every staff action in `services/` authorises itself because it acts on an
 * event's data with somebody's credential. This one has no credential to check:
 * the claim IS the input, the API decides whether the address holds a live
 * ticket, and the visitor identity is an assertion rather than an account
 * (Constitution Principle XII). Origin verification is the framework's
 * Origin-equals-Host check on every server action (research R4).
 *
 * What it does hold is the one piece of hygiene that matters: the token the API
 * returns is written into an HttpOnly cookie HERE, server-side, and never
 * travels to the page.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function identifyVisitor(
  eventId: string,
  input: IdentifyInput,
): Promise<ActionResult<IdentifyInput>> {
  const parsed = identifySchema.safeParse(input);
  if (!parsed.success) {
    const message =
      parsed.error.issues[0]?.message ?? "Enter a valid email address";
    return { status: "error", fieldErrors: { email: message } };
  }

  try {
    const identified = await apiFetch<VisitorIdentification>(
      `/leaderboard/${encodeURIComponent(eventId)}/visitor/identify`,
      { method: "POST", body: { email: parsed.data.email } },
    );
    await setVisitorToken(eventId, identified.token, identified.expires_at);
    return { status: "success" };
  } catch (error) {
    // FR-017's refusal belongs on the FIELD, under the box the visitor typed
    // into: the dialog stays open with the address intact so a typo can be
    // corrected, rather than closing on a banner they cannot act on.
    if (
      error instanceof ApiError &&
      error.code === API_CODES.visitorNotRegistered
    ) {
      return {
        status: "error",
        code: error.code,
        fieldErrors: { email: error.message },
      };
    }
    return actionFailure<IdentifyInput>(error);
  }
}
