"use server";

import { revalidatePath } from "next/cache";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";

/**
 * Voiding one tenant sale (spec 027 FR-184).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT REVERSES. IT DOES NOT DELETE.
 *
 * The button that calls this is drawn as a bin, and the word in the requirement
 * is "delete", but nothing is removed: the API appends a compensating
 * ADMIN_ADJUSTMENT entry for minus the points the sale awarded and stamps the
 * sale as voided. Constitution Principle XI forbids editing or deleting ledger
 * history outright, and a correction MUST be a new entry.
 *
 * That distinction is why this action exists rather than a DELETE call: the
 * verb the server offers is POST … /void, and naming it `voidSale` here keeps
 * the client from implying an erasure the system will never perform.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A second void is REFUSED by the API, not guarded here. Two admins on two
 * devices cannot be serialised by this process; the database lock and the
 * statement's own `voided_at IS NULL` are what make it impossible, and a check
 * in this function would only make the race look handled.
 */
export async function voidSale(
  tenantID: string,
  saleID: string,
): Promise<ActionResult<never>> {
  try {
    await requireAdminSession();
    await adminFetch<{ status: string }>(
      `/admin/tenants/${encodeURIComponent(tenantID)}/transactions/${encodeURIComponent(saleID)}/void`,
      { method: "POST" },
    );

    // The page is a server component reading the list, so it is refetched here
    // rather than patched in the browser. A void moves a BALANCE and a RANKING
    // as well as this row, and a client patching its own copy of totals the
    // server owns is how the two drift apart.
    revalidatePath(`/admin/tenants/${tenantID}`);
    return { status: "success" };
  } catch (error) {
    // An already-voided sale arrives as 409013 with a message saying the first
    // void worked. It passes through verbatim: an admin who clicked twice needs
    // that sentence, not "Something went wrong".
    return actionFailure<never>(error);
  }
}
