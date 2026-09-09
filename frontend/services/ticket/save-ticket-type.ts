"use server";

import { revalidatePath } from "next/cache";

import { queryKeys } from "@/lib/query-key";

import { type ActionResult } from "@/lib/action-state";
import { toApiDateTime } from "@/lib/format";
import {
  ticketTypeFormSchema,
  type TicketTypeForm,
} from "@/schema/ticket/ticket-type-form";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { TicketTypeAdminView } from "@/types/ticket/ticket-type";

export type TicketTypeResult = ActionResult<TicketTypeForm>;

/** The API's names for the fields whose form names differ (frontend-architecture-refactor FR-016). */
const FIELD_NAMES = {
  sales_start: "salesStart",
  sales_end: "salesEnd",
  event_start: "eventStart",
  event_end: "eventEnd",
} as const;

/**
 * Creates or updates a ticket type.
 *
 * One action for both because the payload is identical and the only difference
 * is whether an identifier came with it — splitting them would duplicate the
 * mapping below, which is exactly where the two would drift.
 *
 * NOTE ON `quota`: it is REMAINING quota, never an original allocation. The
 * number entered here is what is left to sell.
 */
export async function saveTicketType(
  eventId: string,
  values: TicketTypeForm,
  id?: string,
): Promise<TicketTypeResult> {
  if (!eventId) return { status: "error", message: "No event to add to." };

  const parsed = ticketTypeFormSchema.safeParse(values);
  if (!parsed.success) {
    const fieldErrors: TicketTypeResult["fieldErrors"] = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as keyof TicketTypeForm & string;
      fieldErrors[field] ??= issue.message;
    }
    return { status: "error", fieldErrors };
  }

  const body = {
    // Immutable on update, and ignored by the server there.
    event_id: eventId,
    name: parsed.data.name,
    // Sent even when blank, so clearing the field clears the stored remark; the
    // server normalises whitespace-only input back to null.
    description: parsed.data.description ?? "",
    price: parsed.data.price,
    quota: parsed.data.quota,
    sales_start: toApiDateTime(parsed.data.salesStart),
    sales_end: toApiDateTime(parsed.data.salesEnd),
    event_start: toApiDateTime(parsed.data.eventStart),
    event_end: toApiDateTime(parsed.data.eventEnd),
    // Sent on EVERY write. Update is an absolute full replace on the server, so
    // a body that omits this leaves the decision to the server's default rather
    // than to the admin looking at the form (spec 022 FR-004).
    is_visible: parsed.data.isVisible,
  };

  try {
    await requireAdminSession();
    await adminFetch<TicketTypeAdminView>(
      id ? `/super-admin/ticket-types/${id}` : "/super-admin/ticket-types",
      { method: id ? "PUT" : "POST", body },
    );
  } catch (error) {
    return actionFailure<TicketTypeForm>(error, FIELD_NAMES);
  }

  // The FRAMEWORK's cache, never the browser's. What reaches a query cache is
  // the `invalidates` this action returns (FR-005b-i).
  revalidatePath(`/super-admin/events/${eventId}`);
  // The hydrated inventory rows, and the event record whose detail screen
  // renders them (FR-005b-i). `revalidatePath` above reaches the framework's
  // cache; neither it nor `router.refresh()` reaches the browser's.
  return {
    status: "success",
    invalidates: [
      queryKeys.adminTicketTypes(eventId),
      queryKeys.adminEvent(eventId),
    ],
  };
}

/** Removes one. Refused by the API where orders already reference it. */
export async function deleteTicketType(
  eventId: string,
  id: string,
): Promise<ActionResult> {
  if (!id) return { status: "error", message: "No ticket type to delete." };

  try {
    await requireAdminSession();
    await adminFetch<void>(`/super-admin/ticket-types/${id}`, {
      method: "DELETE",
    });
  } catch (error) {
    return actionFailure(error);
  }

  if (eventId) revalidatePath(`/super-admin/events/${eventId}`);
  return {
    status: "success",
    invalidates: [
      queryKeys.adminTicketTypes(eventId),
      queryKeys.adminEvent(eventId),
    ],
  };
}
