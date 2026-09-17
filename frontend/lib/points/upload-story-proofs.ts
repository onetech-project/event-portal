import { compressForUpload } from "@/lib/upload/compress-image";
import { mintStoryUploads } from "@/services/points/visitor/mint-story-uploads";
import type { StoryProofRole } from "@/types/points/visitor";

/** One sentence for every way the three proofs can fail to land. */
export const STORY_UPLOAD_FAILED =
  "The photos did not upload. Check the connection and try again.";

/** What a claim cites once the objects are actually in the store. */
export type LandedStoryProofs = {
  uploads: Record<StoryProofRole, string>;
  sizes: Record<StoryProofRole, number>;
};

/** The three files a visitor attached, by role. */
export type StoryFiles = Record<StoryProofRole, File>;

/**
 * Puts a story claim's three proofs in the object store (spec 029 FR-052,
 * FR-053, FR-076).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * COMPRESS, THEN MINT, THEN POST — and the order is not interchangeable.
 *
 * The credential pins the content type, so minting before the re-encode would
 * pin whatever the camera produced and the store would refuse the JPEG that
 * follows. Compressing all three FIRST also means a visitor whose phone cannot
 * encode learns it before any credential is minted, leaving no orphan rows
 * behind.
 *
 * The bytes go straight from here to the store, never through the API
 * (Principle X, FR-092). Two properties of that POST are load-bearing:
 *
 *   1. EVERY POLICY FIELD IS APPENDED BEFORE `file`. S3 ignores any field after
 *      it, so a form built the other way round uploads an object with none of
 *      its constraints attached — and SUCCEEDS.
 *   2. NO `Content-Type` HEADER. `fetch` derives the multipart boundary from
 *      the FormData; setting the header by hand omits it and the store refuses
 *      the request.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function uploadStoryProofs(
  eventId: string,
  files: StoryFiles,
): Promise<
  { proofs: LandedStoryProofs } | { error: string; identify?: boolean }
> {
  let compressed: Partial<Record<StoryProofRole, File>> = {};
  try {
    compressed = {
      follow_event: await compressForUpload(files.follow_event),
      follow_platform: await compressForUpload(files.follow_platform),
      story: await compressForUpload(files.story),
    };
  } catch {
    return { error: STORY_UPLOAD_FAILED };
  }

  const minted = await mintStoryUploads(eventId);
  if (minted.status !== "success" || !minted.credentials) {
    return {
      error: minted.message ?? STORY_UPLOAD_FAILED,
      ...(minted.identify ? { identify: true } : {}),
    };
  }

  const uploads = {} as Record<StoryProofRole, string>;
  const sizes = {} as Record<StoryProofRole, number>;

  for (const credential of minted.credentials) {
    const file = compressed[credential.role];
    if (file === undefined) return { error: STORY_UPLOAD_FAILED };

    const body = new FormData();
    // Order matters. See the note above — this loop must stay before `file`.
    for (const [field, value] of Object.entries(credential.fields)) {
      body.append(field, value);
    }
    body.append("file", file);

    try {
      // No headers at all: `fetch` supplies the multipart boundary.
      const response = await fetch(credential.url, { method: "POST", body });
      if (!response.ok) return { error: STORY_UPLOAD_FAILED };
    } catch {
      return { error: STORY_UPLOAD_FAILED };
    }

    uploads[credential.role] = credential.upload_id;
    sizes[credential.role] = file.size;
  }

  return { proofs: { uploads, sizes } };
}
