"use server";

import { revalidatePath } from "next/cache";

import { type ActionResult } from "@/lib/action-state";
import { queryKeys, type ContentBlockKind } from "@/lib/query-key";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { EventWorkspace } from "@/services/event/save-event";

/**
 * The three content-block collections shown on the guest detail page.
 *
 * They share a route shape but not a payload, and the union is written out
 * rather than flattened into a loose object because the difference is real: a
 * guest star has a name and nothing else, while an activity and a guideline each
 * carry an icon the API validates against a fixed catalogue.
 */
export type ContentBlockInput =
  | {
      kind: "activities";
      title: string;
      description: string;
      /** A lucide key from the shared catalogue; empty means none. */
      icon: string;
      position: number;
    }
  | { kind: "guest-stars"; name: string; position: number }
  /**
   * One event's link on one platform (spec 024). It carries no position and
   * no icon of its own: the order comes from the platform master, and the mark
   * is the platform's. What the event supplies is which platform and where it
   * points.
   */
  | {
      kind: "social-media";
      platform_id: number;
      url: string;
      /** The handle, with or without its '@' — the API stores it without. */
      username: string;
      /** Points the visitor mission at this account (spec 029 FR-080). */
      leaderboard: boolean;
    }
  | {
      kind: "guidelines";
      description: string;
      icon: string;
      position: number;
    };

const KINDS: ContentBlockKind[] = [
  "activities",
  "guest-stars",
  "guidelines",
  "social-media",
];

/** Adds a block to one of the three collections. */
export async function createContentBlock(
  eventId: string,
  /**
   * Which workspace is saving — it picks the route. SECOND, not
   * last-and-optional, for `updateEvent`'s reason: a default would let a caller
   * forget it and send an event Admin's write to the Super Admin's route again.
   */
  workspace: EventWorkspace,
  input: ContentBlockInput,
): Promise<ActionResult> {
  return write(eventId, workspace, input.kind, (path) =>
    adminFetch<unknown>(path, { method: "POST", body: toBody(input) }),
  );
}

/** Edits one in place — used by the reorder controls as well as the forms. */
export async function updateContentBlock(
  eventId: string,
  workspace: EventWorkspace,
  id: string,
  input: ContentBlockInput,
): Promise<ActionResult> {
  if (!id) return { status: "error", message: "Unknown block." };

  return write(eventId, workspace, input.kind, (path) =>
    adminFetch<void>(`${path}/${id}`, { method: "PUT", body: toBody(input) }),
  );
}

/** Removes one. */
export async function deleteContentBlock(
  eventId: string,
  workspace: EventWorkspace,
  kind: string,
  id: string,
): Promise<ActionResult> {
  if (!id) return { status: "error", message: "Unknown block." };

  return write(eventId, workspace, kind, (path) =>
    adminFetch<void>(`${path}/${id}`, { method: "DELETE" }),
  );
}

/**
 * The shared path, authorisation and revalidation.
 *
 * The kind is checked against the closed set before it becomes part of a URL.
 * These functions are invocable by direct POST, so it is input rather than a
 * parameter, no matter what the interface offers.
 *
 * THE WORKSPACE PICKS THE ROUTE. An event Admin holds `/admin/event/<kind>`,
 * whose event comes from the session, and not the Super Admin's
 * `/super-admin/events/:id/<kind>`; `auth.Authorize` fails CLOSED, so a write
 * sent to the wrong one is refused with 403001. This was hard-coded to the
 * Super Admin's route until 2026-09-17, and every Admin save was refused.
 */
async function write(
  eventId: string,
  workspace: EventWorkspace,
  kind: string,
  call: (path: string) => Promise<unknown>,
): Promise<ActionResult> {
  if (!eventId || !KINDS.includes(kind as ContentBlockKind)) {
    return { status: "error", message: "Unknown collection." };
  }

  const admin = workspace === "admin";
  try {
    await requireAdminSession();
    await call(
      admin ? `/admin/event/${kind}` : `/super-admin/events/${eventId}/${kind}`,
    );
  } catch (error) {
    return actionFailure(error);
  }

  // The FRAMEWORK's cache, never the browser's. What reaches a query cache is
  // the `invalidates` this action returns (FR-005b-i).
  revalidatePath(admin ? "/admin/event" : `/super-admin/events/${eventId}`);
  // The kind is part of the key, so a change to activities does not discard
  // the guidelines beside it. It is safe to narrow here because `kind` was
  // checked against the closed set above.
  return {
    status: "success",
    invalidates: [
      queryKeys.adminEventContent(eventId, kind as ContentBlockKind),
    ],
  };
}

/**
 * `icon: null` rather than an empty string when none was chosen.
 *
 * The API validates the key against a fixed catalogue and answers 400004 for
 * anything outside it — and "" is outside it. Null is how "no icon" is
 * expressed, and the distinction is the whole of the difference between an
 * optional decoration and a rejected submission.
 */
function toBody(input: ContentBlockInput) {
  if (input.kind === "guest-stars") {
    return { name: input.name, position: input.position };
  }

  if (input.kind === "social-media") {
    return {
      platform_id: input.platform_id,
      url: input.url,
      username: input.username,
      leaderboard: input.leaderboard,
    };
  }

  const icon = input.icon === "" ? null : input.icon;

  return input.kind === "activities"
    ? {
        title: input.title,
        description: input.description,
        icon,
        position: input.position,
      }
    : { description: input.description, icon, position: input.position };
}
