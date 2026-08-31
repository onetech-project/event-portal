/**
 * Handing a fetched file to the browser's downloads.
 *
 * The admin document downloads (spec 026) cannot use a plain <a download href>:
 * the endpoints require a bearer token, an anchor cannot set a header, and moving
 * the token into the URL would write a working admin credential into API logs,
 * proxy logs, and browser history (FR-016). So the bytes arrive through fetch and
 * this module does what the anchor would have done with them.
 */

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
