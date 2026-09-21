import { beforeEach, describe, expect, it, vi } from "vitest";

import { stubGlobal } from "@/lib/test/globals";

import { downloadFilename, fetchOrderDocument, saveBlob } from "./download";

function stubObjectURL() {
  const createObjectURL = vi.fn(() => "blob:fake-url");
  const revokeObjectURL = vi.fn(() => {});
  stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
  return { createObjectURL, revokeObjectURL };
}

describe("saveBlob", () => {
  it("hands the blob to the browser under the given filename", () => {
    const { createObjectURL } = stubObjectURL();
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this);
    });

    const blob = new Blob(["%PDF-1.4"], { type: "application/pdf" });
    saveBlob(blob, "tickets-ORD-1.pdf");

    expect(createObjectURL).toHaveBeenCalledWith(blob);
    expect(clicked).toHaveLength(1);
    expect(clicked[0].download).toBe("tickets-ORD-1.pdf");
    expect(clicked[0].href).toBe("blob:fake-url");
  });

  // An un-revoked object URL keeps the document in memory and fetchable for the
  // life of the page — the "link outlives the download" case FR-016 rules out.
  it("revokes the object URL after the click", () => {
    const order: string[] = [];
    const revokeObjectURL = vi.fn(() => {
      order.push("revoke");
    });
    stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => "blob:fake-url"),
      revokeObjectURL,
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
      order.push("click");
    });

    saveBlob(new Blob(["x"]), "f.pdf");

    expect(revokeObjectURL).toHaveBeenCalledWith("blob:fake-url");
    expect(order).toEqual(["click", "revoke"]);
  });

  it("revokes the object URL even when the click throws", () => {
    const { revokeObjectURL } = stubObjectURL();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
      throw new Error("popup blocked");
    });

    expect(() => saveBlob(new Blob(["x"]), "f.pdf")).toThrow("popup blocked");

    expect(revokeObjectURL).toHaveBeenCalledWith("blob:fake-url");
  });

  it("leaves no anchor behind in the document", () => {
    stubObjectURL();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    saveBlob(new Blob(["x"]), "f.pdf");

    expect(document.querySelectorAll("a")).toHaveLength(0);
  });
});

describe("downloadFilename", () => {
  it("prefers the name the server assigned", () => {
    expect(downloadFilename("tickets-ORD-1.pdf", "fallback.pdf")).toBe(
      "tickets-ORD-1.pdf",
    );
  });

  // A proxy stripping Content-Disposition should still produce a file an operator
  // can identify, not "download.pdf" among five others.
  it("falls back to the caller's name when the server sent none", () => {
    expect(downloadFilename("", "tickets-ORD-1.pdf")).toBe("tickets-ORD-1.pdf");
    expect(downloadFilename("   ", "tickets-ORD-1.pdf")).toBe(
      "tickets-ORD-1.pdf",
    );
  });
});

/**
 * The fetch half (spec 026 US1, US2).
 *
 * The address is this application's own — never the ticketing API's
 * (frontend-architecture-refactor FR-001) — and the endpoint answers a PDF on
 * success and a JSON envelope on failure. Telling those apart before anything
 * reaches the operator's downloads is the whole job: FR-017 makes saving a file
 * on a failure the bad outcome, because it looks like success until someone is
 * refused at a door.
 */
describe("fetchOrderDocument", () => {
  const fetchMock = vi.fn();

  function pdfResponse(filename = "tickets-ORD-1.pdf") {
    return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  }

  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue(pdfResponse());
    stubGlobal("fetch", fetchMock);
  });

  it("asks this application, not the ticketing API", async () => {
    await fetchOrderDocument("ord-1", "tickets");

    const [url, init] = fetchMock.mock.calls[0];
    // A relative path: the origin is this app's, so the HttpOnly session cookie
    // is attached and the bearer token stays server-side (FR-006, FR-016).
    expect(url).toBe("/api/super-admin/orders/ord-1/tickets");
    expect(init).toEqual({ credentials: "same-origin" });
  });

  it("fetches the document the caller named", async () => {
    await fetchOrderDocument("ord-1", "receipt");

    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/super-admin/orders/ord-1/receipt",
    );
  });

  it("encodes the order id", async () => {
    await fetchOrderDocument("ord 1/x", "tickets");

    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/super-admin/orders/ord%201%2Fx/tickets",
    );
  });

  it("returns the bytes and the server's filename", async () => {
    const result = await fetchOrderDocument("ord-1", "tickets");

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.filename).toBe("tickets-ORD-1.pdf");
    expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(
      new Uint8Array([0x25, 0x50, 0x44, 0x46]),
    );
  });

  it("reports no filename rather than guessing when the header is stripped", async () => {
    fetchMock.mockResolvedValue(
      new Response(new Uint8Array([0x25]), { status: 200 }),
    );

    const result = await fetchOrderDocument("ord-1", "tickets");

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // "" so the caller's order-identifying fallback wins over "download.pdf".
    expect(result.filename).toBe("");
  });

  /**
   * THE REGRESSION. A refusal must arrive as a refusal — not as a blob whose
   * bytes are the JSON envelope, which is what a fetch that ignores the status
   * hands to `saveBlob`, and what an <a download> would have saved outright.
   */
  it("reports a refusal and returns no blob", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          code: 500000,
          message: "Could not render the document.",
        }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await fetchOrderDocument("ord-1", "tickets");

    expect(result).toEqual({
      ok: false,
      status: 500,
      code: 500000,
      message: "Could not render the document.",
    });
  });

  it("carries the envelope code the caller branches on", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ code: 401001, message: "Your session has expired." }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await fetchOrderDocument("ord-1", "tickets");

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe(401001);
  });

  // A proxy's own error page is not JSON. The operator still needs something
  // readable, and no file.
  it("still refuses readably when the body is not an envelope", async () => {
    fetchMock.mockResolvedValue(
      new Response("<html>502 Bad Gateway</html>", { status: 502 }),
    );

    const result = await fetchOrderDocument("ord-1", "tickets");

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(502);
    expect(result.message).toBe("Something went wrong. Please try again.");
  });

  it("reports a network failure rather than throwing at the caller", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const result = await fetchOrderDocument("ord-1", "tickets");

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(0);
    expect(result.message).toBe("Something went wrong. Please try again.");
  });
});
