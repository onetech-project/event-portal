"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { LedgerEntry, ProofLink } from "@/types/points/admin";

/**
 * The two writes the ledger screen makes.
 *
 * The history itself is a READ and travels the other way, through the server
 * component that renders it (Principle X). Fetching a proof is also a read —
 * but it MINTS a credential, so it is an action: a route handler would publish
 * a way for a browser to ask for a presigned URL by entry id, and that is one
 * more surface than this needs.
 */

export type AdjustInput = {
  email: string;
  /** Signed decimal string. Negative takes points away. */
  delta: string;
  reason?: string;
};

export type AdjustResult = ActionResult<AdjustInput> & { entry?: LedgerEntry };

/**
 * Corrects a visitor's balance (FR-110 to FR-114).
 *
 * Any amount, either direction, no cap and no approval step. The control is
 * accountability rather than restriction: the entry names the admin who made
 * it, sits in the append-only ledger beside the movement it corrects, and
 * counts toward the leaderboard on the same terms as anything else.
 */
export async function adjustBalance(input: AdjustInput): Promise<AdjustResult> {
  try {
    await requireAdminSession();
    const entry = await adminFetch<LedgerEntry>("/admin/points/adjust", {
      method: "POST",
      body: { email: input.email, delta: input.delta, reason: input.reason },
    });
    return { status: "success", entry };
  } catch (error) {
    // FR-114's refusal names the email field, so it lands on the input that
    // caused it rather than in a banner.
    return actionFailure<AdjustInput>(error);
  }
}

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
