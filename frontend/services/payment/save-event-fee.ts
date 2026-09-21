"use server";

import { revalidatePath } from "next/cache";

import { queryFamilies } from "@/lib/query-key";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { StaffEventSurface } from "@/lib/staff/workspace";
import type { FeeAdminView } from "@/types/payment/fee";

/**
 * An EVENT-scoped fee (spec 027 FR-228) — one applied to a single event's
 * bookings, alongside the global fees every event carries.
 *
 * Separate from `save-fee.ts`, which writes GLOBAL rows through
 * `/super-admin/fees`, because the two are different capabilities reaching
 * different routes. Folding them into one action with a nullable event would
 * put "reprice this event" and "reprice every event in the product" behind one
 * call and one argument.
 */
export type EventFeeForm = {
  name: string;
  fee_type: string;
  value: string;
  position: number;
  is_active: boolean;
};

export type EventFeeResult = ActionResult<EventFeeForm>;

/**
 * Which surface the write goes through.
 *
 * `admin` is the event Admin's own event, taken from their session — the
 * request carries NO event id, and the API refuses one in the body
 * (Principle XIII). `super-admin` names the event explicitly, because a Super
 * Admin has no single event of their own.
 */
export type FeeSurface = StaffEventSurface;

function pathFor(surface: FeeSurface, id?: string): string {
  const base =
    surface.workspace === "admin" ? "/admin/fees" : "/super-admin/fees";
  return id ? `${base}/${encodeURIComponent(id)}` : base;
}

/** Creates or updates a fee on one event. */
export async function saveEventFee(
  surface: FeeSurface,
  values: EventFeeForm,
  id?: string,
): Promise<EventFeeResult> {
  const name = values.name.trim();
  if (!name) {
    return { status: "error", fieldErrors: { name: "Name is required." } };
  }

  try {
    await requireAdminSession();
    await adminFetch<FeeAdminView>(pathFor(surface, id), {
      method: id ? "PUT" : "POST",
      body: {
        name,
        fee_type: values.fee_type,
        // An empty box means "no charge", not "unset" — the API requires a
        // decimal string and would refuse the blank.
        value: values.value === "" ? "0" : values.value,
        position: values.position,
        is_active: values.is_active,
        // ONLY on the Super Admin's surface. Sending this from /admin/fees is
        // refused rather than ignored: the Admin's event comes from their
        // session, and a scope a client can name is a scope a client can
        // change.
        ...(surface.workspace === "super-admin"
          ? { event_id: surface.eventId }
          : {}),
      },
    });
  } catch (error) {
    return actionFailure<EventFeeForm>(error);
  }

  // The FRAMEWORK's cache, never the browser's. What reaches a query cache is
  // the `invalidates` this action returns (FR-005b-i).
  revalidatePath(
    surface.workspace === "admin"
      ? "/admin/event"
      : `/super-admin/events/${surface.eventId}`,
  );
  return { status: "success", invalidates: [queryFamilies.adminFees] };
}

/** Removes a fee from one event. Global rows are refused by the API. */
export async function deleteEventFee(
  surface: FeeSurface,
  id: string,
): Promise<ActionResult> {
  if (!id) return { status: "error", message: "No fee to delete." };

  try {
    await requireAdminSession();
    // The Super Admin's DELETE carries the scope as a query parameter: the
    // route has no body, and the API authorises the row against the scope it
    // is told the caller is working in.
    const query =
      surface.workspace === "super-admin"
        ? `?event_id=${encodeURIComponent(surface.eventId)}`
        : "";
    await adminFetch<{ message: string }>(`${pathFor(surface, id)}${query}`, {
      method: "DELETE",
    });
  } catch (error) {
    return actionFailure(error);
  }

  revalidatePath(
    surface.workspace === "admin"
      ? "/admin/event"
      : `/super-admin/events/${surface.eventId}`,
  );
  return { status: "success", invalidates: [queryFamilies.adminFees] };
}
