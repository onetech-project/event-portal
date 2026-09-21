import { beforeEach, describe, expect, it, vi } from "vitest";

const apiRequest = vi.hoisted(() => vi.fn());
const toApiError = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", () => ({
  apiRequest: (...args: unknown[]) => apiRequest(...args),
  toApiError: (...args: unknown[]) => toApiError(...args),
}));

const { adminFetchBlob } = await import("./api-blob");

function pdf(disposition?: string): Response {
  const headers = new Headers({ "Content-Type": "application/pdf" });
  if (disposition !== undefined) {
    headers.set("Content-Disposition", disposition);
  }
  return new Response(new Blob([new Uint8Array([37, 80, 68, 70])]), {
    status: 200,
    headers,
  });
}

describe("adminFetchBlob", () => {
  beforeEach(() => {
    apiRequest.mockReset();
    toApiError.mockReset();
  });

  it("asks for the path with the admin credential attached", async () => {
    apiRequest.mockResolvedValue(
      pdf('attachment; filename="tickets-ORD-1.pdf"'),
    );

    await adminFetchBlob("/super-admin/orders/ord-1/tickets");

    expect(apiRequest).toHaveBeenCalledWith(
      "/super-admin/orders/ord-1/tickets",
      {
        auth: true,
      },
    );
  });

  it("hands back the bytes and the name the server gave them", async () => {
    apiRequest.mockResolvedValue(
      pdf('attachment; filename="tickets-ORD-1.pdf"'),
    );

    const file = await adminFetchBlob("/super-admin/orders/ord-1/tickets");

    expect(file.filename).toBe("tickets-ORD-1.pdf");
    expect(new Uint8Array(await file.blob.arrayBuffer())).toEqual(
      new Uint8Array([37, 80, 68, 70]),
    );
  });

  it("decodes an RFC 5987 filename rather than passing the encoding through", async () => {
    apiRequest.mockResolvedValue(
      pdf("attachment; filename*=UTF-8''receipt%20ORD%2D1.pdf"),
    );

    const file = await adminFetchBlob("/super-admin/orders/ord-1/receipt");

    expect(file.filename).toBe("receipt ORD-1.pdf");
  });

  it("reports no name rather than inventing one when the header is absent", async () => {
    // A proxy that strips Content-Disposition must not produce a file called
    // "undefined" — the caller supplies its own fallback (spec 026 FR-008).
    apiRequest.mockResolvedValue(pdf());

    const file = await adminFetchBlob("/super-admin/orders/ord-1/tickets");

    expect(file.filename).toBe("");
  });

  it("throws the envelope's error rather than returning a body of error text", async () => {
    // The refusal still rides the JSON envelope, and the caller branches on the
    // numeric code — so a failure must not arrive as a zero-byte "PDF".
    const refusal = new Error("registration has no receipt");
    apiRequest.mockResolvedValue(
      new Response('{"code":400007}', { status: 400 }),
    );
    toApiError.mockResolvedValue(refusal);

    await expect(
      adminFetchBlob("/super-admin/orders/ord-1/receipt"),
    ).rejects.toBe(refusal);
  });
});
