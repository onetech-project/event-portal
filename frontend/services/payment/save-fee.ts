"use server";

import { revalidatePath } from "next/cache";

import { queryFamilies } from "@/lib/query-key";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { FeeAdminView } from "@/types/payment/fee";

/**
 * The fee master's form.
 *
 * Not a Zod schema like the others, because the API owns every rule here — which
 * types exist, what range a percentage may take, whether a position collides —
 * and duplicating them locally would give two answers to the same question.
 * Field names are the API's throughout, so nothing needs mapping.
 */
export type FeeForm = {
  name: string;
  fee_type: string;
  value: string;
  position: number;
  is_active: boolean;
};

export type FeeResult = ActionResult<FeeForm>;

/** Creates or updates a fee. */
export async function saveFee(
  values: FeeForm,
  id?: string,
): Promise<FeeResult> {
  const name = values.name.trim();
  if (!name) {
    return { status: "error", fieldErrors: { name: "Name is required." } };
  }

  try {
    await requireAdminSession();
    await adminFetch<FeeAdminView>(
      id ? `/super-admin/fees/${encodeURIComponent(id)}` : "/super-admin/fees",
      {
        method: id ? "PUT" : "POST",
        body: {
          name,
          fee_type: values.fee_type,
          // An empty box means "no charge", not "unset" — the API requires a
          // decimal string and would refuse the blank.
          value: values.value === "" ? "0" : values.value,
          position: values.position,
          is_active: values.is_active,
        },
      },
    );
  } catch (error) {
    return actionFailure<FeeForm>(error);
  }

  // The FRAMEWORK's cache, never the browser's. What reaches a query cache is
  // the `invalidates` this action returns (FR-005b-i).
  revalidatePath("/super-admin/fees");
  return { status: "success", invalidates: [queryFamilies.adminFees] };
}

/** Removes a fee from the master list. */
export async function deleteFee(id: string): Promise<ActionResult> {
  if (!id) return { status: "error", message: "No fee to delete." };

  try {
    await requireAdminSession();
    await adminFetch<{ message: string }>(
      `/super-admin/fees/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
  } catch (error) {
    return actionFailure(error);
  }

  revalidatePath("/super-admin/fees");
  return { status: "success", invalidates: [queryFamilies.adminFees] };
}
