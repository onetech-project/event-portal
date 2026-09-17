import {
  attachBrandAsset,
  mintBrandUpload,
  type BrandKind,
} from "@/services/event/brand-upload";
import type { EventWorkspace } from "@/services/event/save-event";
import { compressForUpload } from "@/lib/upload/compress-image";

/**
 * One sentence for both ways an upload can fail — a refused response and a
 * connection that died. They are the same problem to the operator, and the fix
 * is the same: choose the image again.
 */
export const BRAND_UPLOAD_FAILED =
  "The image did not upload. Check the connection and choose it again.";

/**
 * Puts an event's banner or logo in the object store and claims it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ONE PLACE THIS FORM TALKS TO SOMETHING THAT IS NOT THIS APPLICATION.
 *
 * The browser never addresses the ticketing API, and this does not: it
 * addresses the OBJECT STORE, at an address minted for one upload, by a server
 * action, seconds earlier. That is the bounded object-transfer Principle X
 * admits, and nothing else. The image must not be relayed through the API
 * (FR-092), so there is no arrangement in which these bytes travel through a
 * server action.
 *
 * Two properties of the POST are load-bearing and neither is obvious:
 *
 *   1. EVERY POLICY FIELD IS APPENDED BEFORE `file`, and `file` is last. S3
 *      ignores any field appearing after `file`, so a form built the other way
 *      round uploads an object with none of its constraints attached — no key
 *      restriction, no content-type pin, no size ceiling. It SUCCEEDS, which is
 *      what makes it dangerous.
 *   2. NO `Content-Type` HEADER IS SET. `fetch` derives `multipart/form-data`
 *      plus the boundary from the FormData body; setting the header by hand
 *      omits the boundary and the store rejects the whole request.
 *
 * It is a POST with policy fields, not a PUT: the credential carries a `url`
 * and a `fields` map, which is a presigned POST form. A PUT would drop every
 * constraint the policy pins.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ## A BANNER IS COMPRESSED; A LOGO IS NOT (spec 029 FR-076, FR-077)
 *
 * A banner is a photograph across the top of a page, and a re-encode at quality
 * 0.7 is invisible on it. A logo is not: it is usually a PNG with a transparent
 * background, and JPEG has no transparency — compressing one would put a white
 * rectangle behind every organiser's mark, on every screen it appears on. So
 * the logo travels in its original format, at its original type, and FR-077
 * says so in as many words.
 *
 * ## Why it runs at SAVE and not when the file is chosen
 *
 * On the create path the event does not exist yet while its banner is being
 * chosen, so there is no id to mint against and nothing to claim the upload
 * for. Deferring the whole thing to save also means the store is only written
 * for an event the operator actually committed to — uploading on pick would
 * leave an orphan object and an unclaimed `uploads` row behind every abandoned
 * dialog.
 */
export async function uploadBrandImage(
  file: File,
  eventId: string,
  workspace: EventWorkspace,
  kind: BrandKind,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    // Compress FIRST, because the credential pins the content type — and only
    // for a banner (FR-077).
    const upload = kind === "banner" ? await compressForUpload(file) : file;
    const minted = await mintBrandUpload(eventId, workspace, kind, upload.type);
    if (minted.status !== "success" || !minted.credential) {
      return {
        ok: false,
        error: minted.message ?? BRAND_UPLOAD_FAILED,
      };
    }

    const body = new FormData();
    // Order matters. See the note above — this loop must stay before `file`.
    for (const [field, value] of Object.entries(minted.credential.fields)) {
      body.append(field, value);
    }
    body.append("file", upload);

    // No headers at all: `fetch` supplies the multipart boundary.
    const response = await fetch(minted.credential.url, {
      method: "POST",
      body,
    });
    // A FAILED PUSH MUST NOT BE CLAIMED. Claiming an upload whose object never
    // landed would make the event's banner a live row pointing at nothing, and
    // the guest page would render a broken image rather than none.
    if (!response.ok) return { ok: false, error: BRAND_UPLOAD_FAILED };

    const claimed = await attachBrandAsset(
      eventId,
      workspace,
      kind,
      minted.credential.upload_id,
      file.size,
    );
    if (claimed.status !== "success") {
      return { ok: false, error: claimed.message ?? BRAND_UPLOAD_FAILED };
    }

    return { ok: true };
  } catch {
    // Every failure here — a refused upload, a dead connection, an
    // `ImageEncodeError` from the re-encode — is the same event to the
    // operator: the image did not land, choose it again.
    return { ok: false, error: BRAND_UPLOAD_FAILED };
  }
}
