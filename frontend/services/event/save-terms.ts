"use server";

import { revalidatePath } from "next/cache";

import { queryKeys } from "@/lib/query-key";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { EventWorkspace } from "@/services/event/save-event";
import type { EventTerms } from "@/types/event/event";

/**
 * Writes an event's terms and conditions.
 *
 * An upsert, because "not authored yet" is a state rather than an error — the
 * read answers 404002 while a document does not exist, and the editor offers the
 * same form either way.
 */
export async function saveEventTerms(
  eventId: string,
  /**
   * Which workspace is saving — it picks the route. An event Admin holds
   * `PUT /admin/event/terms` and not the Super Admin's route, which refused
   * every Admin save with 403001 until 2026-09-17. SECOND and required, for
   * `updateEvent`'s reason.
   */
  workspace: EventWorkspace,
  content: string,
): Promise<ActionResult<{ content: string }>> {
  if (!eventId) return { status: "error", message: "No event to write to." };

  const admin = workspace === "admin";
  try {
    await requireAdminSession();
    await adminFetch<EventTerms>(
      admin ? "/admin/event/terms" : `/super-admin/events/${eventId}/terms`,
      { method: "PUT", body: { content } },
    );
  } catch (error) {
    return actionFailure<{ content: string }>(error);
  }

  // The FRAMEWORK's cache, never the browser's. What reaches a query cache is
  // the `invalidates` this action returns (FR-005b-i).
  revalidatePath(admin ? "/admin/event" : `/super-admin/events/${eventId}`);
  return {
    status: "success",
    invalidates: [queryKeys.adminEventTerms(eventId)],
  };
}
