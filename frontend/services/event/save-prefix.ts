"use server";

import { revalidatePath } from "next/cache";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { StaffEventSurface } from "@/lib/staff/workspace";

/**
 * The visitor handle prefix (spec 028 FR-037), set from the event detail's
 * Prefix tab (spec 027 FR-230).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS CHANGES FUTURE HANDLES ONLY. HANDLES ALREADY ISSUED ARE NEVER RESTAMPED.
 *
 * `attendees.username` is a literal stamped when the slot is created, and every
 * list that displays one — the leaderboard, attendees, the ledger — reads that
 * stored column rather than the event's current prefix. So an event that
 * changes its prefix holds handles of two shapes from this moment on.
 *
 * That is correct: a display name already shown to a visitor must not change
 * under them. A backfill to "make the old ones match" would rewrite identities
 * people have already been looking at, and is pinned against by
 * `TestChangingThePrefixLeavesHandlesAlreadyIssuedAlone`.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Its own action and its own route, rather than a field on the event editor:
 * that form saves name, dates, venue and status together, and a careless save
 * there must not change every future visitor's display name.
 */
export type PrefixSurface = StaffEventSurface;

export type PrefixResult = ActionResult<{ username_prefix: string }>;

export async function savePrefix(
  surface: PrefixSurface,
  prefix: string,
): Promise<PrefixResult> {
  const value = prefix.trim();
  if (!/^[A-Za-z0-9_-]{1,20}$/.test(value)) {
    return {
      status: "error",
      fieldErrors: {
        username_prefix: "Use 1–20 letters, digits, hyphens or underscores.",
      },
    };
  }

  try {
    await requireAdminSession();
    await adminFetch<{ username_prefix: string; reissued: number }>(
      surface.workspace === "admin"
        ? "/admin/event/prefix"
        : `/super-admin/events/${encodeURIComponent(surface.eventId)}/prefix`,
      { method: "PUT", body: { username_prefix: value } },
    );
  } catch (error) {
    return actionFailure<{ username_prefix: string }>(error);
  }

  revalidatePath(
    surface.workspace === "admin"
      ? "/admin/event"
      : `/super-admin/events/${surface.eventId}`,
  );
  return { status: "success" };
}
