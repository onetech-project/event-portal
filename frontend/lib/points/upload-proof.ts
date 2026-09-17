import { mintProofUpload } from "@/services/points/mint-upload";
import { compressForUpload } from "@/lib/upload/compress-image";

/** What the sale needs once an object has actually landed in the store. */
export type LandedProof = { uploadId: string; sizeBytes: number };

/**
 * One sentence for both ways an upload can fail — a refused response and a
 * connection that died. They are the same problem to the operator, and the fix
 * is the same: attach it again.
 */
export const UPLOAD_FAILED =
  "The document did not upload. Check the connection and attach it again.";

/**
 * Puts the payment proof in the object store and returns what to cite for it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ONE PLACE THE BROWSER TALKS TO SOMETHING THAT IS NOT THIS APPLICATION.
 *
 * `AGENTS.md`'s first rule is that the browser never addresses the ticketing
 * API, and this does not: it addresses the OBJECT STORE, at an address minted
 * for one upload, by a server action, seconds earlier. That is the bounded
 * object-transfer Principle X admits (constitution 6.11.0) and nothing else.
 * The image must not be relayed through the API (FR-092), so there is no
 * arrangement in which these bytes travel through a server action.
 *
 * Two properties of the POST are load-bearing and neither is obvious:
 *
 *   1. EVERY POLICY FIELD IS APPENDED BEFORE `file`, and `file` is last. S3
 *      ignores any field appearing after `file`, so a form built the other way
 *      round uploads an object with none of its constraints attached — no key
 *      restriction, no content-type pin, no size ceiling. It succeeds, which is
 *      what makes it dangerous.
 *   2. NO `Content-Type` HEADER IS SET. `fetch` derives `multipart/form-data`
 *      plus the boundary from the FormData body; setting the header by hand
 *      omits the boundary and the store rejects the whole request.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ## Why this is a module and not part of the picker
 *
 * It used to run the instant a file was chosen. That minted a credential — and
 * therefore wrote an `uploads` intent row — and pushed the bytes to the store
 * for a sale that might never be submitted, so every abandoned till session
 * left an orphan for the sweeper. Deferring it to submit means the store is
 * only ever written for a sale the operator actually committed to.
 *
 * The visible cost: the wait moved from picking to pressing. The operator now
 * waits at the moment they are already waiting for the sale, which is also when
 * they are still looking at the screen.
 *
 * ## COMPRESS, THEN MINT, THEN POST (spec 029 FR-076)
 *
 * In that order, and it is not interchangeable: the credential PINS the content
 * type and the claimed size, so minting before the re-encode would pin the
 * original's type — and the store would then refuse the JPEG this sends, or
 * accept it under a lie. The proof's claimed `file_size_bytes` is the
 * compressed size for the same reason.
 *
 * The 5 MB and type checks stay at PICK time, on the original
 * (`schema/points/transaction.ts`): an operator must be told at the camera, not
 * after a re-encode they never asked about.
 */
export async function uploadProof(
  file: File,
): Promise<{ proof: LandedProof } | { error: string }> {
  try {
    const compressed = await compressForUpload(file);
    const minted = await mintProofUpload(compressed.type);
    if (minted.status !== "success" || !minted.credential) {
      return {
        error:
          minted.message ??
          "The document could not be attached, so the sale cannot be recorded. Try again.",
      };
    }

    const body = new FormData();
    // Order matters. See the note above — this loop must stay before `file`.
    for (const [field, value] of Object.entries(minted.credential.fields)) {
      body.append(field, value);
    }
    body.append("file", compressed);

    // No headers at all: `fetch` supplies the multipart boundary.
    const response = await fetch(minted.credential.url, {
      method: "POST",
      body,
    });
    if (!response.ok) return { error: UPLOAD_FAILED };

    return {
      proof: {
        uploadId: minted.credential.upload_id,
        // The COMPRESSED size: it is what the store now holds, and what the
        // sale claims for the row.
        sizeBytes: compressed.size,
      },
    };
  } catch {
    // Every failure here — a refused upload, a dead connection, an
    // `ImageEncodeError` from the re-encode — is the same event to the
    // operator: the document did not land, attach it again.
    return { error: UPLOAD_FAILED };
  }
}
