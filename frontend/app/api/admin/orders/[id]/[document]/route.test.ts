import { beforeEach, describe, expect, it, mock } from "bun:test";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";

const adminFetchBlob = mock();

mock.module("@/lib/server/api", () => ({
  ...actualLibServerApi,
  adminFetchBlob: (...args: unknown[]) => adminFetchBlob(...args),
}));

const { GET } = await import("./route");

function call(id: string, document: string) {
  return GET({} as never, { params: Promise.resolve({ id, document }) });
}

function pdf(filename = "tickets-ORD-1.pdf") {
  return {
    blob: new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46])], {
      type: "application/pdf",
    }),
    filename,
  };
}

/**
 * The download endpoint (spec 026 US1, US2).
 *
 * A read-only route handler rather than a server action, because a download
 * reads (frontend-architecture-refactor FR-014a) and no page can host a PDF.
 */
describe("GET /api/admin/orders/[id]/[document]", () => {
  beforeEach(() => {
    adminFetchBlob.mockReset().mockResolvedValue(pdf());
  });

  it("answers the bytes, named as the server named them", async () => {
    const response = await call("ord-1", "tickets");

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    // FR-008: the emailed copy and the downloaded copy carry one name, from one
    // place. Rebuilding it here is how the two drift apart.
    expect(response.headers.get("Content-Disposition")).toBe(
      'attachment; filename="tickets-ORD-1.pdf"',
    );
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new Uint8Array([0x25, 0x50, 0x44, 0x46]),
    );
  });

  it("asks for the document the address names", async () => {
    await call("ord-1", "receipt");

    expect(adminFetchBlob).toHaveBeenCalledWith("/admin/orders/ord-1/receipt");
  });

  /**
   * The segment is checked against a closed set, not forwarded. Without this the
   * handler is a general channel to the admin API under an order's id — exactly
   * what FR-014a exists to prevent.
   */
  it("refuses a document it does not name, without calling the API", async () => {
    const response = await call("ord-1", "../../events");

    expect(response.status).toBe(404);
    expect(adminFetchBlob).not.toHaveBeenCalled();
  });

  it("encodes the order id", async () => {
    await call("ord 1/../x", "tickets");

    expect(adminFetchBlob).toHaveBeenCalledWith(
      "/admin/orders/ord%201%2F..%2Fx/tickets",
    );
  });

  /**
   * The refusal keeps the envelope. The client branches on the number — 401001
   * back to sign-in, 400007 to explain a registration has no receipt — so a
   * refusal that did not look like every other refusal would strand it
   * (spec 026 FR-014).
   */
  it("preserves the envelope code on a refusal", async () => {
    adminFetchBlob.mockRejectedValue(
      new ApiError(400, 400007, "A free registration has no payment receipt."),
    );

    const response = await call("ord-1", "receipt");

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      code: 400007,
      message: "A free registration has no payment receipt.",
    });
  });

  it("answers 401 when there is no session", async () => {
    adminFetchBlob.mockRejectedValue(
      new ApiError(401, API_CODES.unauthorized, "Your session has expired."),
    );

    const response = await call("ord-1", "tickets");

    expect(response.status).toBe(401);
    expect((await response.json()).code).toBe(API_CODES.unauthorized);
  });

  // Status 0 is no response at all, which is a bad gateway rather than a client
  // error the browser should stop retrying.
  it("reports a transport failure as a bad gateway", async () => {
    adminFetchBlob.mockRejectedValue(
      new ApiError(0, 0, "Network unreachable."),
    );

    expect((await call("ord-1", "tickets")).status).toBe(502);
  });

  it("does not leak an unexpected error to the operator", async () => {
    adminFetchBlob.mockRejectedValue(new Error("pq: connection refused"));

    const response = await call("ord-1", "tickets");

    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("pq:");
  });
});
