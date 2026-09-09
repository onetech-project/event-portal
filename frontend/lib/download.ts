/**
 * Fetching an order's documents and handing them to the browser's downloads.
 *
 * The admin document downloads (spec 026) cannot use a plain <a download href>.
 * A refusal has to be readable: the endpoint answers a PDF on success and a JSON
 * envelope on failure, and an anchor navigating away would render the envelope
 * as a page — or, worse, save it as a file named like a ticket. So the bytes
 * arrive through fetch, the status is inspected, and this module does what the
 * anchor would have done only once the response is known to be a document.
 *
 * The address below is this application's OWN origin, never the ticketing API's
 * (frontend-architecture-refactor FR-001). The handler behind it attaches the
 * bearer token server-side from the `HttpOnly` cookie, so nothing here holds a
 * credential and the token never enters a URL (FR-016).
 */

/** The two documents an order can produce. Mirrors the handler's closed set. */
export type DocumentKind = "tickets" | "receipt";

/**
 * A fetched document, or the reason there is none.
 *
 * A result rather than a thrown error: the caller renders the message beside the
 * row, and the numeric envelope code is what it branches on (spec 026 FR-014).
 */
export type DocumentResult =
  | { ok: true; blob: Blob; filename: string }
  | { ok: false; status: number; code: number; message: string };

/**
 * Fetches one of an order's documents.
 *
 * The kind is a union rather than a path fragment, so a caller cannot aim this
 * at an arbitrary endpoint.
 *
 * Nothing is saved unless the response is a document. FR-017 makes that the
 * point of the whole function: an empty or placeholder file an operator carries
 * to the door is worse than an error they can read now, because it looks like
 * success until someone is refused at the gate.
 */
export async function fetchOrderDocument(
  orderId: string,
  kind: DocumentKind,
): Promise<DocumentResult> {
  let response: Response;
  try {
    response = await fetch(
      `/api/super-admin/orders/${encodeURIComponent(orderId)}/${kind}`,
      // The session cookie rides along; without it the handler answers 401.
      { credentials: "same-origin" },
    );
  } catch {
    // No response at all — the network, not the server.
    return {
      ok: false,
      status: 0,
      code: 0,
      message: "Something went wrong. Please try again.",
    };
  }

  if (!response.ok) {
    const failure = await readFailure(response);
    return { ok: false, status: response.status, ...failure };
  }

  return {
    ok: true,
    blob: await response.blob(),
    filename: filenameFromDisposition(
      response.headers.get("Content-Disposition"),
    ),
  };
}

/**
 * The code and message from a refusal's envelope.
 *
 * A refusal that is not JSON at all — a proxy's own error page, say — still has
 * to produce something an operator can read, so the status stands in for it.
 */
async function readFailure(
  response: Response,
): Promise<{ code: number; message: string }> {
  try {
    const body = (await response.json()) as { code?: number; message?: string };
    if (typeof body?.message === "string" && body.message !== "") {
      return {
        code: body.code ?? response.status * 1000,
        message: body.message,
      };
    }
  } catch {
    // Falls through to the generic message below.
  }
  return {
    code: response.status * 1000,
    message: "Something went wrong. Please try again.",
  };
}

/**
 * Reads the filename out of a Content-Disposition header.
 *
 * Returns "" rather than guessing when the header is missing or carries no
 * filename — the caller has the order number and can build a better fallback
 * than anything derivable here.
 */
function filenameFromDisposition(header: string | null): string {
  if (!header) return "";
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header);
  return match ? decodeURIComponent(match[1].trim()) : "";
}

/**
 * Saves a blob to the operator's downloads under the given filename.
 *
 * The object URL is revoked immediately after the click. That is not tidiness:
 * an un-revoked URL keeps the document alive in memory and stays fetchable for
 * the lifetime of the page, which is exactly the "download link outlives the
 * download" property FR-016 rules out.
 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  // Firefox only honours a click on a node that is in the document.
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    // Both in the finally, so a click the browser refuses leaves neither a live
    // object URL nor a stray anchor behind — repeated failures would otherwise
    // accumulate one of each per attempt.
    anchor.remove();
    URL.revokeObjectURL(url);
  }
}

/**
 * The filename to save under: the server's, when it sent one.
 *
 * Content-Disposition is authoritative — the server names the document, and both
 * the emailed copy and the downloaded copy get that name from one place, so they
 * cannot disagree (FR-008). A proxy that strips the header should degrade to a
 * correct, order-identifying name rather than to "download.pdf", which is why the
 * caller passes a fallback built from the order number it already has.
 */
export function downloadFilename(fromServer: string, fallback: string): string {
  return fromServer.trim() === "" ? fallback : fromServer;
}
