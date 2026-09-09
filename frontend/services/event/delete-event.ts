"use server";

import { revalidatePath } from "next/cache";

import { queryFamilies, queryKeys } from "@/lib/query-key";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";

/**
 * Deletes an event.
 *
 * The refusal is the interesting path, not the success: an event with orders
 * against it cannot be deleted, and the API says so with a code and a message
 * written for the person reading it. That message reaches the screen unchanged
 * (frontend-architecture-refactor FR-019) — "this event has orders" is actionable, "something went
 * wrong" is not, and the difference decides whether the admin understands they
 * are being protected or thinks the button is broken.
 */
export async function deleteEvent(id: string): Promise<ActionResult> {
  if (!id) return { status: "error", message: "No event to delete." };

  try {
    await requireAdminSession();
    await adminFetch<void>(`/super-admin/events/${id}`, { method: "DELETE" });
  } catch (error) {
    return actionFailure(error);
  }

  // The FRAMEWORK's cache, never the browser's. What reaches a query cache is
  // the `invalidates` this action returns (FR-005b-i).
  revalidatePath("/super-admin/events");
  return {
    status: "success",
    invalidates: [
      queryFamilies.adminEvents,
      queryKeys.adminEventOptions,
      queryKeys.adminEvent(id),
      queryKeys.events,
    ],
  };
}
