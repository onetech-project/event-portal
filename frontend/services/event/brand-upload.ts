"use server";

import { revalidatePath } from "next/cache";

import { type ActionResult } from "@/lib/action-state";
import { queryKeys } from "@/lib/query-key";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { EventWorkspace } from "@/services/event/save-event";
import type { UploadCredential } from "@/types/points/tenant";

/**
 * The two SERVER halves of putting a banner or logo on an event (spec 027
 * FR-252, FR-253).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE BYTES ARE NOT HERE, AND THAT IS THE POINT.
 *
 * Minting a credential and claiming the upload are writes against the ticketing
 * API, so they are actions. The FILE goes straight from the browser to the
 * object store at the minted address — it must not be relayed through the API
 * (FR-092), which is why the middle step lives in `lib/event/upload-brand-asset.ts`
 * and runs in the browser. Principle X's bounded object-transfer is that one
 * POST and nothing else.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE WORKSPACE PICKS THE ROUTE, and the two routes differ in SHAPE rather than
 * only in prefix (FR-245):
 *
 *   - An event Admin's carries NO event id. The event comes from the SESSION,
 *     which is what makes another event's branding unaddressable from that
 *     workspace.
 *   - A Super Admin's carries `:id`, because that role operates across events
 *     and has no event in their session.
 *
 * `auth.Authorize` fails CLOSED, so a request sent to the wrong one is refused
 * outright rather than quietly mis-scoped.
 */

/** Which image. The URL word, and the only two that exist at that address. */
export type BrandKind = "banner" | "logo";

export type MintBrandUploadResult = ActionResult<never> & {
  credential?: UploadCredential;
};

function uploadPath(
  workspace: EventWorkspace,
  eventId: string,
  kind: BrandKind,
): string {
  return workspace === "admin"
    ? `/admin/brand/${kind}/upload`
    : `/super-admin/events/${eventId}/brand/${kind}/upload`;
}

function assetPath(
  workspace: EventWorkspace,
  eventId: string,
  kind: BrandKind,
): string {
  return workspace === "admin"
    ? `/admin/brand/${kind}`
    : `/super-admin/events/${eventId}/brand/${kind}`;
}

/**
 * Mints a single-purpose, time-limited credential for one image.
 *
 * The content type is sent so the store can pin it into the policy: what comes
 * back can write THAT type, at THAT key, under the size ceiling, and nothing
 * else (FR-093).
 */
export async function mintBrandUpload(
  eventId: string,
  workspace: EventWorkspace,
  kind: BrandKind,
  contentType: string,
): Promise<MintBrandUploadResult> {
  if (workspace === "super-admin" && !eventId) {
    return { status: "error", message: "No event to attach an image to." };
  }
  try {
    await requireAdminSession();
    const credential = await adminFetch<UploadCredential>(
      uploadPath(workspace, eventId, kind),
      { method: "POST", body: { content_type: contentType } },
    );
    return { status: "success", credential };
  } catch (error) {
    return actionFailure<never>(error);
  }
}

/**
 * Makes a landed upload the event's banner or logo.
 *
 * The size is what the STORE holds rather than what the browser claimed — it is
 * recorded so an over-limit object that somehow landed is visible to an audit.
 */
export async function attachBrandAsset(
  eventId: string,
  workspace: EventWorkspace,
  kind: BrandKind,
  uploadId: string,
  sizeBytes: number,
): Promise<ActionResult<never>> {
  if (workspace === "super-admin" && !eventId) {
    return { status: "error", message: "No event to attach an image to." };
  }
  if (!uploadId) {
    return { status: "error", message: "Upload an image first." };
  }

  try {
    await requireAdminSession();
    await adminFetch<{ url: string }>(assetPath(workspace, eventId, kind), {
      method: "PUT",
      body: { upload_id: uploadId, size_bytes: sizeBytes },
    });
  } catch (error) {
    return actionFailure<never>(error);
  }

  // The FRAMEWORK's cache. What reaches a query cache is `invalidates`.
  if (workspace === "admin") revalidatePath("/admin/event");
  else revalidatePath(`/super-admin/events/${eventId}`);

  return {
    status: "success",
    invalidates: [queryKeys.adminEvent(eventId), queryKeys.events],
  };
}
