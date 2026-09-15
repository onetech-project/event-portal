"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { ProofLink } from "@/types/points/admin";

/**
 * The ONE write this module makes, and it is a read that mints a credential.
 *
 * Named for the ENDPOINT rather than for a screen: `/admin/ledger/:id/proofs`
 * is what it calls, and its caller is the TENANT Overview list, not Visitor
 * History. Moving this file to a tenant-shaped path would send the next reader
 * looking for a second proofs route.
 *
 * `adjustBalance` was DELETED here on 2026-09-10 with FR-221. Visitor History
 * became a read-only table, `AdjustDialog` was its only caller, and the
 * capability kept its endpoint: `POST /admin/points/adjust` still answers, with
 * its permission and every refusal of FR-110 to FR-114 intact. It has no
 * console surface, deliberately, and that is not a gap awaiting a screen — a
 * free-hand balance edit detached from the sale or award that went wrong is the
 * one correction nothing can be checked against. The anchored reversals cover
 * the mistakes that actually occur: void a sale (FR-184), remove a booth award
 * (FR-186).
 *
 * The history itself is a READ and travels the other way, through the server
 * component that renders it (Principle X).
 */

export type ProofResult = ActionResult<never> & { proofs?: ProofLink[] };

/**
 * Mints short-lived links to one movement's proofs (FR-094).
 *
 * Requested WHEN AN ADMIN OPENS a movement, never for a whole page: a presigned
 * read is time-limited by design, so minting one per row would issue dozens
 * that expire before anyone clicks. The links are not stored anywhere — a
 * stored one is a permanent public address for a private object.
 */
export async function proofsForEntry(entryID: string): Promise<ProofResult> {
  try {
    await requireAdminSession();
    const proofs = await adminFetch<ProofLink[]>(
      `/admin/ledger/${encodeURIComponent(entryID)}/proofs`,
    );
    return { status: "success", proofs };
  } catch (error) {
    return actionFailure<never>(error);
  }
}
