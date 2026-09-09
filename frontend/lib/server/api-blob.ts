/**
 * Authenticated admin endpoints that answer with bytes rather than JSON.
 *
 * Its own module because `api.ts` is at the 500-line ceiling the directory
 * contract sets, and because these two are a distinct shape: everything there
 * returns a parsed envelope, everything here returns a file.
 */
import { apiRequest, toApiError } from "@/lib/server/api";

/**
 * A file the API returned as raw bytes, with the name the server gave it.
 *
 * The only endpoints answering this way are the admin document downloads (spec
 * 026): a PDF is bytes, and wrapping it in the JSON envelope would mean
 * base64-inflating a document to carry a code that is always 200000. Errors on
 * those routes still ride the envelope, because the caller branches on the code.
 */
export type DownloadedFile = {
  blob: Blob;
  /** From Content-Disposition, or "" when the header is absent or unparseable. */
  filename: string;
};

/**
 * Calls an authenticated admin endpoint that answers with bytes rather than JSON.
 *
 * A sibling of adminFetch rather than a flag on it: the return type differs, and
 * a boolean argument that changes what a function returns is harder to read than
 * two functions.
 *
 * It runs on this side because the credential does. The cookie is `HttpOnly`
 * (FR-006), so the browser cannot attach it and cannot reach the API at all —
 * the bytes are fetched here and streamed back through the read-only route
 * handler at `app/api/super-admin/orders/[id]/[document]`, which is the only
 * caller. That also keeps the token out of the URL: a query-string credential
 * would be a working admin session written into API logs, proxy logs and
 * browser history (FR-016).
 */
export async function adminFetchBlob(path: string): Promise<DownloadedFile> {
  const response = await apiRequest(path, { auth: true });

  if (!response.ok) {
    throw await toApiError(response);
  }

  return {
    blob: await response.blob(),
    filename: filenameFromDisposition(
      response.headers.get("Content-Disposition"),
    ),
  };
}

function filenameFromDisposition(header: string | null): string {
  if (!header) {
    return "";
  }
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header);
  return match ? decodeURIComponent(match[1].trim()) : "";
}
