"use server";

import { revalidatePath } from "next/cache";

import { queryKeys } from "@/lib/query-key";

import { type ActionResult } from "@/lib/action-state";
import { toApiDateTime } from "@/lib/format";
import {
  packageFormSchema,
  type PackageForm,
} from "@/schema/ticket/package-form";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { PackageAdminView } from "@/types/ticket/package";

export type PackageResult = ActionResult<PackageForm>;

const FIELD_NAMES = {
  sales_start: "salesStart",
  sales_end: "salesEnd",
  is_active: "isActive",
} as const;

/**
 * Creates or updates a package.
 *
 * A package owns no inventory: what it can sell is derived per request from its
 * constituents' remaining quota. So there is no quota field here, and the
 * composition records only which ticket types are in the bundle — one of each
 * per unit, which is why `quantity_per_unit` is a constant rather than an input.
 */
export async function savePackage(
  eventId: string,
  values: PackageForm,
  id?: string,
): Promise<PackageResult> {
  if (!eventId) return { status: "error", message: "No event to add to." };

  const parsed = packageFormSchema.safeParse(values);
  if (!parsed.success) {
    const fieldErrors: PackageResult["fieldErrors"] = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as keyof PackageForm & string;
      fieldErrors[field] ??= issue.message;
    }
    return { status: "error", fieldErrors };
  }

  const body = {
    event_id: eventId,
    name: parsed.data.name,
    description: parsed.data.description ?? "",
    price: parsed.data.price,
    sales_start: toApiDateTime(parsed.data.salesStart),
    sales_end: toApiDateTime(parsed.data.salesEnd),
    is_active: parsed.data.isActive,
    components: parsed.data.components.map((ticketTypeId) => ({
      ticket_type_id: ticketTypeId,
      quantity_per_unit: 1,
    })),
  };

  try {
    await requireAdminSession();
    await adminFetch<PackageAdminView>(
      id ? `/super-admin/packages/${id}` : "/super-admin/packages",
      { method: id ? "PUT" : "POST", body },
    );
  } catch (error) {
    return actionFailure<PackageForm>(error, FIELD_NAMES);
  }

  // The FRAMEWORK's cache, never the browser's. What reaches a query cache is
  // the `invalidates` this action returns (FR-005b-i).
  revalidatePath(`/super-admin/events/${eventId}`);
  return {
    status: "success",
    invalidates: [
      queryKeys.adminPackages(eventId),
      queryKeys.adminEvent(eventId),
    ],
  };
}

/** Removes one. */
export async function deletePackage(
  eventId: string,
  id: string,
): Promise<ActionResult> {
  if (!id) return { status: "error", message: "No package to delete." };

  try {
    await requireAdminSession();
    await adminFetch<void>(`/super-admin/packages/${id}`, { method: "DELETE" });
  } catch (error) {
    return actionFailure(error);
  }

  if (eventId) revalidatePath(`/super-admin/events/${eventId}`);
  return {
    status: "success",
    invalidates: [
      queryKeys.adminPackages(eventId),
      queryKeys.adminEvent(eventId),
    ],
  };
}
