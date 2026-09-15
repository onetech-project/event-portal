"use server";

import { revalidatePath } from "next/cache";

import { queryKeys } from "@/lib/query-key";

import { type ActionResult } from "@/lib/action-state";
import { parseRupiah } from "@/lib/format/rupiah";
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
  /**
   * Which workspace is saving — it picks the API route.
   *
   * SECOND, not last-and-optional, deliberately: a defaulted parameter would
   * let a caller forget it and silently reproduce the bug this fixed, where
   * every save from the Admin workspace went to the Super Admin's route and
   * was refused.
   */
  workspace: "admin" | "super-admin",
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
    // THE DISPLAY FORM BECOMES THE API'S DECIMAL HERE, at the same boundary
    // every other field mapping lives at: the box holds `150.000,00` and the
    // server owns exact arithmetic, so it is handed `150000.00`. `priceString`
    // has already refused anything `parseRupiah` cannot read, so the `?? ""`
    // is unreachable and present only to satisfy the type.
    price: parseRupiah(parsed.data.price) ?? "",
    sales_start: toApiDateTime(parsed.data.salesStart),
    sales_end: toApiDateTime(parsed.data.salesEnd),
    is_active: parsed.data.isActive,
    // THE REAL QUANTITY (spec 027 FR-249). This was hard-coded to 1, so every
    // save through the console flattened `package_tickets.quantity` — a package
    // of two adult tickets could exist in the database and could not survive an
    // edit here.
    components: parsed.data.components.map((component) => ({
      ticket_type_id: component.ticketTypeId,
      quantity_per_unit: component.quantity,
    })),
  };

  try {
    await requireAdminSession();
    await adminFetch<PackageAdminView>(
      // The workspace picks the route — see `deletePackage` below.
      id ? `/${workspace}/packages/${id}` : `/${workspace}/packages`,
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

/**
 * Removes one. Refused by the API where orders already reference it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE WORKSPACE PICKS THE ROUTE, AND IT IS NOT OPTIONAL.
 *
 * This control lives on a SHARED panel that both workspaces mount (spec 027
 * FR-245). An event Admin holds `DELETE /admin/packages/:id` and does not hold the
 * Super Admin's; sending every delete to the `/super-admin` route would give an
 * Admin a button that always 403s, and `auth.Authorize` fails CLOSED so nothing
 * about the failure would say why.
 *
 * The Admin's route forces the event from the session, so no id here can widen
 * the scope.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function deletePackage(
  eventId: string,
  id: string,
  workspace: "admin" | "super-admin",
): Promise<ActionResult> {
  if (!id) return { status: "error", message: "No package to delete." };

  try {
    await requireAdminSession();
    await adminFetch<void>(`/${workspace}/packages/${id}`, {
      method: "DELETE",
    });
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
