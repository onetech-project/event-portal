"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { UploadCredential } from "@/types/points/tenant";

/**
 * Minting one direct-to-object-store upload.
 *
 * An ACTION rather than a route handler, because it writes: it inserts the
 * `uploads` intent row a sale later claims — typed `TENANT_PROOF`, with a NULL
 * `ref_id` until the sale claims it. Its sibling `record-sale.ts`
 * is the other half; the scan that precedes both is a read and travels the
 * other way, through the server component that renders the form.
 */

export type MintUploadResult = ActionResult<never> & {
  credential?: UploadCredential;
};

/**
 * Mints a single-purpose, time-limited credential for one upload.
 *
 * The content type is sent so the store can pin it into the policy: what comes
 * back can write THAT type, at THAT key, under the size ceiling, and nothing
 * else (FR-093). The browser then posts the file directly — it never travels
 * through the ticketing API (FR-092), which is the one place Principle X's
 * bounded object-transfer applies.
 */
export async function mintProofUpload(
  contentType: string,
): Promise<MintUploadResult> {
  try {
    await requireAdminSession();
    const credential = await adminFetch<UploadCredential>(
      "/tenant/upload-credential",
      { method: "POST", body: { content_type: contentType } },
    );
    return { status: "success", credential };
  } catch (error) {
    return actionFailure<never>(error);
  }
}
