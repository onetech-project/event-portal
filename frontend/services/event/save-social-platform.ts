"use server";

import { revalidatePath } from "next/cache";

import { queryKeys } from "@/lib/query-key";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";

/**
 * The shared social platform master (spec 024).
 *
 * One list for every event, so a write here changes what every authoring
 * dropdown offers and what mark every saved link renders with. That is why it
 * has its own screen and its own actions rather than living under an event.
 */
export type SocialPlatformInput = {
  name: string;
  /** Catalog-qualified icon value; a bare key means lucide. */
  icon: string;
};

/** Adds a platform to the master list. */
export async function createSocialPlatform(
  input: SocialPlatformInput,
): Promise<ActionResult> {
  return write(() =>
    adminFetch<unknown>("/super-admin/social-media", {
      method: "POST",
      body: toBody(input),
    }),
  );
}

/** Renames one, or changes its mark. */
export async function updateSocialPlatform(
  id: number,
  input: SocialPlatformInput,
): Promise<ActionResult> {
  if (!Number.isInteger(id) || id <= 0) {
    return { status: "error", message: "Unknown platform." };
  }

  return write(() =>
    adminFetch<void>(`/super-admin/social-media/${id}`, {
      method: "PUT",
      body: toBody(input),
    }),
  );
}

/**
 * Retires or restores a platform.
 *
 * There is no delete: a row that saved links point at must keep resolving, and
 * the database refuses a delete that would orphan one. Retiring takes it out of
 * the authoring dropdown while every link already saved against it keeps its
 * name and mark.
 */
export async function setSocialPlatformActive(
  id: number,
  isActive: boolean,
): Promise<ActionResult> {
  if (!Number.isInteger(id) || id <= 0) {
    return { status: "error", message: "Unknown platform." };
  }

  return write(() =>
    adminFetch<void>(`/super-admin/social-media/${id}/active`, {
      method: "PUT",
      body: { is_active: isActive },
    }),
  );
}

/**
 * The shared authorisation and revalidation.
 *
 * Two paths are revalidated, not one. The master screen is the obvious one; the
 * event detail screen renders the same list in its authoring dropdown, and a
 * platform retired here has to leave that dropdown as well.
 */
async function write(call: () => Promise<unknown>): Promise<ActionResult> {
  try {
    await requireAdminSession();
    await call();
  } catch (error) {
    return actionFailure(error);
  }

  // The FRAMEWORK's cache, never the browser's. What reaches a query cache is
  // the `invalidates` this action returns (FR-005b-i).
  revalidatePath("/super-admin/social-media");
  revalidatePath("/super-admin/events", "layout");
  // Both surfaces, for the reason above: the catalogue, and the per-event
  // links whose authoring dropdown renders the same list.
  return {
    status: "success",
    invalidates: [queryKeys.socialPlatforms],
  };
}

/**
 * The API validates the icon against a fixed catalogue and answers 400004 for
 * anything outside it — and "" is outside it, so "no icon" travels as null.
 */
function toBody(input: SocialPlatformInput) {
  return {
    name: input.name.trim(),
    icon: input.icon === "" ? null : input.icon,
  };
}
