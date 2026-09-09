"use server";

import { revalidatePath } from "next/cache";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";

/**
 * Removing one booth award from a booth's Activity list (spec 027 FR-186).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT REVERSES. IT DOES NOT DELETE.
 *
 * The control is a bin and the design's word is "delete", but nothing is
 * removed. The API appends a compensating ADMIN_ADJUSTMENT for minus the points
 * the award granted, and that entry NAMES the one it cancels. Constitution
 * Principle XI forbids editing or deleting ledger history outright; a
 * correction MUST be a new entry.
 *
 * The row leaves the list because the API filters out any award a reversal
 * names — not because anything was erased. Read the ledger afterwards and both
 * entries are there, which Principle XII requires.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `entryID` is a ledger entry id, not a row in some awards table: a booth award
 * IS a ledger entry. `boothID` travels with it so the API can scope the lookup
 * rather than trust the caller — an entry belonging to another booth finds
 * nothing.
 *
 * A second removal is REFUSED by the API, not guarded here. Two admins on two
 * devices cannot be serialised by this process, and the refusal comes from a
 * unique index rather than from anyone having looked first — a check in this
 * function would only make the race look handled.
 *
 * WHAT THIS DOES NOT DO: it does not give the ticket its allowance back. The
 * booth's per-ticket claim stands, so a visitor whose award was removed is
 * still counted as having played there this period (FR-186).
 */
export async function reverseBoothAward(
  boothID: string,
  entryID: string,
): Promise<ActionResult<never>> {
  try {
    await requireAdminSession();
    await adminFetch<{ status: string }>(
      `/admin/booths/${encodeURIComponent(boothID)}/awards/${encodeURIComponent(entryID)}/reverse`,
      { method: "POST" },
    );

    // The page is a server component reading the list, so it is refetched here
    // rather than patched in the browser. A removal moves a BALANCE and a
    // RANKING as well as this row, and a client patching its own copy of totals
    // the server owns is how the two drift apart.
    revalidatePath(`/admin/booths/${boothID}`);
    return { status: "success" };
  } catch (error) {
    // An already-removed award arrives as 409014 with a message saying the
    // first removal worked. It passes through verbatim: an admin who clicked
    // twice needs that sentence, not "Something went wrong".
    return actionFailure<never>(error);
  }
}
