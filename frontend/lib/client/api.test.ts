import { beforeEach, describe, expect, it, mock } from "bun:test";
import { stubGlobal } from "@/lib/test/globals";

import { ApiError } from "@/lib/api-client";

import { apiFetch } from "./api";

const fetchMock = mock();

beforeEach(() => {
  fetchMock.mockReset();
  stubGlobal("fetch", fetchMock);
});

function ok(body: unknown) {
  return { ok: true, status: 200, json: async () => body };
}

function failure(status: number, body: unknown) {
  return { ok: false, status, json: async () => body };
}

describe("apiFetch", () => {
  /**
   * The route handlers return their payload already unwrapped, so there is no
   * envelope to peel here. A wrapper that peeled one anyway would return
   * `undefined` for every read.
   */
  it("returns the handler's payload as-is", async () => {
    fetchMock.mockResolvedValue(ok({ order_number: "ORD-1", status: "PAID" }));

    await expect(apiFetch("/api/order/ORD-1")).resolves.toEqual({
      order_number: "ORD-1",
      status: "PAID",
    });
  });

  // Live state, every one of them. A cached read of a payment status is a wrong
  // answer that looks like a right one.
  it("never serves a read from the browser cache", async () => {
    fetchMock.mockResolvedValue(ok({}));

    await apiFetch("/api/order/ORD-1");

    expect(fetchMock).toHaveBeenCalledWith("/api/order/ORD-1", {
      cache: "no-store",
    });
  });

  /**
   * The business code survives the trip (FR-019). Callers branch on the number
   * — 404002 means "no terms authored", which the dialog words rather than
   * treating as a failure — and a wrapper that threw a bare Error would leave
   * them matching on message text.
   */
  it("throws an ApiError carrying the code and message the handler sent", async () => {
    fetchMock.mockResolvedValue(
      failure(404, { code: 404002, message: "No terms authored yet." }),
    );

    await expect(apiFetch("/api/events/jive/terms")).rejects.toMatchObject({
      status: 404,
      code: 404002,
      message: "No terms authored yet.",
    });
    await expect(apiFetch("/api/events/jive/terms")).rejects.toBeInstanceOf(
      ApiError,
    );
  });

  // A gateway or proxy failing in front of the route handler answers with HTML,
  // not JSON. The read must still fail with a usable status rather than a
  // parse error nobody can act on.
  it("survives a failure whose body is not JSON", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError("Unexpected token <");
      },
    });

    await expect(apiFetch("/api/order/ORD-1")).rejects.toMatchObject({
      status: 502,
      code: 502000,
      message: "Request failed with status 502.",
    });
  });

  it("falls back to a status-derived code when the body names none", async () => {
    fetchMock.mockResolvedValue(failure(500, {}));

    await expect(apiFetch("/api/order/ORD-1")).rejects.toMatchObject({
      code: 500000,
      message: "Request failed with status 500.",
    });
  });
});
