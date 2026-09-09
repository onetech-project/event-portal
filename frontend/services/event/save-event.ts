"use server";

import { revalidatePath } from "next/cache";

import { queryFamilies, queryKeys } from "@/lib/query-key";

import { type ActionResult } from "@/lib/action-state";
import { toApiDateTime } from "@/lib/format";
import { eventFormSchema, type EventForm } from "@/schema/event/event-form";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { EventAdminView } from "@/types/event/event";

export type EventResult = ActionResult<EventForm>;

/**
 * The API's field names, where they differ from the form's, so a validation
 * message lands under the input that produced it (frontend-architecture-refactor FR-016).
 */
const FIELD_NAMES = {
  start_date: "startDate",
  end_date: "endDate",
  banner_url: "bannerUrl",
} as const;

/** Creates an event. */
export async function createEvent(values: EventForm): Promise<EventResult> {
  return save(values, (body) =>
    adminFetch<EventAdminView>("/super-admin/events", { method: "POST", body }),
  );
}

/** Updates one. */
export async function updateEvent(
  id: string,
  values: EventForm,
): Promise<EventResult> {
  if (!id) return { status: "error", message: "No event to update." };

  return save(
    values,
    (body) =>
      adminFetch<EventAdminView>(`/super-admin/events/${id}`, {
        method: "PUT",
        body,
      }),
    id,
  );
}

async function save(
  values: EventForm,
  call: (body: unknown) => Promise<EventAdminView>,
  id?: string,
): Promise<EventResult> {
  // Re-validated here even though the form's resolver already did (FR-015a).
  // The client check is a convenience for the person typing; this function is
  // reachable by direct POST, so its argument is input rather than something
  // already vouched for.
  const parsed = eventFormSchema.safeParse(values);
  if (!parsed.success) {
    return { status: "error", fieldErrors: schemaErrors(parsed.error.issues) };
  }

  try {
    await requireAdminSession();
    await call({
      name: parsed.data.name,
      slug: parsed.data.slug,
      description: parsed.data.description || null,
      venue: parsed.data.venue,
      address: parsed.data.address,
      start_date: toApiDateTime(parsed.data.startDate),
      end_date: toApiDateTime(parsed.data.endDate),
      banner_url: parsed.data.bannerUrl ? parsed.data.bannerUrl : null,
      scale: parsed.data.scale ? Number(parsed.data.scale) : null,
      status: parsed.data.status,
    });
  } catch (error) {
    return actionFailure<EventForm>(error, FIELD_NAMES);
  }

  // The list and, when there is one, the detail behind it. Both are server
  // components now, so this is what makes the write visible (FR-020).
  // The FRAMEWORK's cache, never the browser's. What reaches a query cache is
  // the `invalidates` this action returns (FR-005b-i).
  revalidatePath("/super-admin/events");
  if (id) revalidatePath(`/super-admin/events/${id}`);
  // The list is a FAMILY, not a key: it is keyed on the query string it was
  // fetched with, and this action cannot know which pages or filters a
  // browser holds (FR-005b-i).

  return {
    status: "success",
    invalidates: [
      queryFamilies.adminEvents,
      queryKeys.adminEventOptions,
      ...(id ? [queryKeys.adminEvent(id)] : []),
      queryKeys.events,
    ],
  };
}

function schemaErrors(
  issues: { path: PropertyKey[]; message: string }[],
): EventResult["fieldErrors"] {
  const errors: EventResult["fieldErrors"] = {};
  for (const issue of issues) {
    const field = issue.path[0] as keyof EventForm & string;
    errors[field] ??= issue.message;
  }
  return errors;
}
