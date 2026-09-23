"use server";

import { revalidatePath } from "next/cache";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { StaffEventSurface } from "@/lib/staff/workspace";

/**
 * An admin correcting a visitor's points from the leaderboard (spec 027 FR-223).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT SENDS A DELTA. IT NEVER SENDS A TARGET.
 *
 * The design drew a "New Total Points" box (node `1568-31132`) and that was
 * WITHDRAWN. A target has to name WHICH total — the leaderboard shows points
 * earned inside the event window (FR-127) while the balance is all-time, and no
 * console screen displays the balance at all. It is also read-modify-write on a
 * board that moves during an event: a booth award landing between the dialog
 * opening and Save leaves the result off the target, with nothing reporting it.
 *
 * A delta has neither problem. It is commutative, so a concurrent award does not
 * make it wrong, and what lands in the ledger is exactly what the admin typed.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THIS FILE IS NOT `services/admin/ledger.ts`, and that is deliberate. An
 * `adjustBalance` lived there until FR-221 made Visitor History read-only and
 * deleted it. That module is named for `/admin/ledger/:id/proofs`, which it
 * still serves for the TENANT Overview — putting a points WRITE back into a file
 * named for a ledger READ is how the next reader concludes Visitor History
 * writes again. It does not.
 *
 * The REASON is required, and refused here as well as at the API (FR-111, as
 * amended). Sending a blank one to be refused would make the round trip the
 * validation, and the admin waits for a network hop to be told what the form
 * already knew.
 *
 * TWO ROUTES, ONE ACTION, split by WHICH EVENT exactly as `resetVisitorUsername`
 * is. The event Admin's route takes the event from their credential, so another
 * event's visitor is unreachable from it; the Super Admin's names the event in
 * the path, because a GLOBAL credential carries no event to take.
 */
export type AdjustInput = {
  email: string;
  /** POSITIVE. The direction is `sign`, never a minus typed into the box. */
  amount: string;
  sign: "add" | "deduct";
  reason: string;
};

export async function adjustVisitorPoints(
  surface: StaffEventSurface,
  input: AdjustInput,
): Promise<ActionResult<AdjustInput>> {
  const reason = input.reason.trim();
  if (reason === "") {
    return {
      status: "error",
      message: "Say why this adjustment was made.",
      fieldErrors: { reason: "Say why this adjustment was made." },
    };
  }

  /*
    The sign is composed HERE, from the selector, and the amount is required to
    be positive. Allowing a minus sign in the box would give "deduct 5" two
    encodings — `−` with 5, and `+` with -5 — and `−` with -5 no defensible
    reading at all.
  */
  const magnitude = Number(input.amount);
  if (!Number.isFinite(magnitude) || magnitude <= 0) {
    return {
      status: "error",
      message: "Enter an amount greater than zero.",
      fieldErrors: { amount: "Enter an amount greater than zero." },
    };
  }

  try {
    await requireAdminSession();
    await adminFetch(
      surface.workspace === "admin"
        ? "/admin/points/adjust"
        : `/super-admin/events/${encodeURIComponent(surface.eventId)}/points/adjust`,
      {
        method: "POST",
        body: {
          email: input.email,
          delta: input.sign === "deduct" ? `-${input.amount}` : input.amount,
          reason,
        },
      },
    );

    // The leaderboard is a server component reading a ranking the server owns.
    // An adjustment moves a BALANCE and a RANKING as well as one row, so the
    // page is refetched rather than patched in the browser — a client editing
    // its own copy of totals the server derives is how the two drift apart.
    revalidatePath(
      surface.workspace === "admin"
        ? "/admin/leaderboard"
        : `/super-admin/leaderboard/${surface.eventId}`,
    );
    return { status: "success" };
  } catch (error) {
    // FR-114's refusal names the `email` field and FR-111's names `reason`.
    // The balance refusal names `delta`, which is what the API was SENT — the
    // dialog's box is `amount`, so the name is mapped here or the sentence has
    // no input to land on (FR-016b, 2026-09-17).
    return actionFailure<AdjustInput>(error, { delta: "amount" });
  }
}
