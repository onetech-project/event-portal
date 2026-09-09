"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { SaleRecorded } from "@/types/points/tenant";

/**
 * Recording a tenant sale.
 *
 * ## The amount passes through here and never comes back
 *
 * `recordSale` takes an amount because the API needs one to apply FR-066's
 * rule. Nothing on the way back carries it: `SaleRecorded` has points and a
 * balance and no figure (FR-090). Do not add one to this module's result "for
 * the receipt" — there is no receipt.
 *
 * The server DOES store the figure now (Constitution v7.0.0); it simply returns
 * none. That makes this module's shape load-bearing rather than incidental:
 * until v7.0.0 there was no amount in the database to leak, so a widened result
 * type could not have shown one. Now it could.
 */

export type RecordSaleInput = {
  ticketCode: string;
  /** Decimal string from `parseRupiah`, never a JavaScript number. */
  amount: string;
  /** Ids of the upload intents whose objects have landed. */
  proofUploads: string[];
  proofSizeBytes?: number;
};

export type RecordSaleResult = ActionResult<{ amount: string }> & {
  sale?: SaleRecorded;
};

/**
 * Records the sale and credits the points.
 *
 * One call, because the API makes the transaction row, the ledger entry, the
 * balance move and the proof claim all-or-nothing (FR-086). Splitting it here
 * would reintroduce exactly the partial states that transaction exists to
 * prevent.
 *
 * The minimum is checked at the counter too (FR-079), but this is not where
 * that check matters: the API refuses below it independently (FR-080), and a
 * refusal arriving here is reported in the API's own words because it names the
 * figure the operator needs.
 */
export async function recordSale(
  input: RecordSaleInput,
): Promise<RecordSaleResult> {
  try {
    await requireAdminSession();
    const sale = await adminFetch<SaleRecorded>("/tenant/transaction", {
      method: "POST",
      body: {
        ticket_code: input.ticketCode,
        amount: input.amount,
        proof_uploads: input.proofUploads,
        ...(input.proofSizeBytes === undefined
          ? {}
          : { proof_size_bytes: input.proofSizeBytes }),
      },
    });
    return { status: "success", sale };
  } catch (error) {
    // A below-minimum refusal is a 400001 whose message names the floor, so it
    // reaches the operator in the API's own words.
    return actionFailure<{ amount: string }>(error);
  }
}
