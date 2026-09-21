"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { StaffEventSurface } from "@/lib/staff/workspace";
import type { Brand } from "@/types/points/admin";

/**
 * The event's brand colour (FR-057, FR-058).
 *
 * `null` CLEARS it, and clearing is a real operation rather than an omission:
 * null means the design system's own palette, which is exactly what an
 * unbranded workspace renders in.
 *
 * The API invalidates every cached list holding this event after the
 * transaction commits and outside it (FR-058, A-27). Nothing here needs to
 * arrange that — `events` is an enumerated cacheable surface under Principle
 * VII and this is a write path to it, so the duty is the existing one.
 *
 * One thing this does NOT do is update the colour in the current session's
 * cookie, so an admin who changes it sees the new colour on their next sign-in
 * rather than immediately. That is the stated staleness bound of the brand
 * cookie (`lib/server/session.ts`), not a defect introduced here.
 */
export type BrandResult = ActionResult<{ brandPrimaryColor: string }> & {
  brand?: Brand;
};

/**
 * Which surface the write goes through (spec 027 FR-230).
 *
 * `admin` is the caller's own event, taken from their session — that is what
 * makes another event's branding unaddressable from it. `super-admin` names the
 * event, because a Super Admin administers none and would otherwise have no
 * route to the Brand tab at all.
 */
export type BrandSurface = StaffEventSurface;

export async function saveBrandColor(
  color: string | null,
  surface: BrandSurface = { workspace: "admin" },
): Promise<BrandResult> {
  try {
    await requireAdminSession();
    const brand = await adminFetch<Brand>(
      surface.workspace === "admin"
        ? "/admin/brand"
        : `/super-admin/events/${encodeURIComponent(surface.eventId)}/brand`,
      {
        method: "PUT",
        body: { brand_primary_color: color },
      },
    );
    return { status: "success", brand };
  } catch (error) {
    return actionFailure<{ brandPrimaryColor: string }>(error, {
      brand_primary_color: "brandPrimaryColor",
    });
  }
}
