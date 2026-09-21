import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";

const apiFetch = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    apiFetch: (...args: unknown[]) => apiFetch(...args),
  };
});

const { bookOrder, recordAgreement } = await import("./book-order");

const ITEMS = [{ ticket_type_id: "tt-1", quantity: 2 }];
const ORDER = {
  order_id: "ord-1",
  order_number: "ORD-20260818-A1B2C3D4",
  status: "PENDING",
  total_amount: "550000.00",
  expires_at: "2026-08-18T10:15:00Z",
};

beforeEach(() => {
  apiFetch.mockReset().mockResolvedValue(ORDER);
});

/**
 * The guest path uses `apiFetch`, not `adminFetch`, and carries no session —
 * booking is a public operation. The authorisation these tests care about is
 * therefore the API's own, which is why nothing here stubs a token.
 */
describe("bookOrder", () => {
  it("creates the order and hands the booking back whole", async () => {
    const result = await bookOrder("evt-1", ITEMS);

    expect(result).toEqual({ status: "success", order: ORDER });
    expect(apiFetch).toHaveBeenCalledWith("/ticket/book", {
      method: "POST",
      body: { event_id: "evt-1", items: ITEMS },
    });
  });

  it("refuses an empty selection without reaching the API", async () => {
    const result = await bookOrder("evt-1", []);

    expect(result).toMatchObject({
      status: "error",
      message: "Choose at least one ticket.",
    });
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("refuses with no event", async () => {
    const result = await bookOrder("", ITEMS);

    expect(result.status).toBe("error");
    expect(apiFetch).not.toHaveBeenCalled();
  });

  /**
   * This is the call that takes inventory out of circulation, so the quota
   * refusal is the one that matters most on the guest journey. Its wording tells
   * the guest whether to buy fewer or give up, and a generic failure tells them
   * neither.
   */
  it("repeats a quota refusal in the API's words, with its code", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(
        409,
        API_CODES.insufficientQuota,
        "Only 1 Regular ticket remains.",
      ),
    );

    const result = await bookOrder("evt-1", ITEMS);

    expect(result).toMatchObject({
      status: "error",
      message: "Only 1 Regular ticket remains.",
      code: API_CODES.insufficientQuota,
    });
    expect(result.order).toBeUndefined();
  });

  it("does not repeat an internal error to the guest", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(500, API_CODES.internal, "pq: could not serialize access"),
    );

    const result = await bookOrder("evt-1", ITEMS);

    expect(result.message).toBe("Something went wrong. Please try again.");
    expect(JSON.stringify(result)).not.toContain("serialize");
  });

  // No retry anywhere in this path: a second attempt could double-book seats
  // the first one already holds.
  it("calls the API exactly once, even on failure", async () => {
    apiFetch.mockRejectedValue(new ApiError(500, API_CODES.internal, "boom"));

    await bookOrder("evt-1", ITEMS);

    expect(apiFetch).toHaveBeenCalledTimes(1);
  });
});

describe("recordAgreement", () => {
  it("records the agreement against the order and the document read", async () => {
    apiFetch.mockResolvedValue(undefined);

    const result = await recordAgreement(
      "ord-1",
      "terms-9",
      "2026-08-01T00:00:00Z",
    );

    expect(result).toEqual({ status: "success" });
    expect(apiFetch).toHaveBeenCalledWith("/ticket/terms-condition/ord-1", {
      method: "POST",
      // The VERSION travels too: an admin edit preserves the terms row's id, so
      // the id alone could never report a change made mid-flow (spec 022).
      body: {
        agreed: true,
        event_terms_id: "terms-9",
        event_terms_updated_at: "2026-08-01T00:00:00Z",
      },
    });
  });

  it("encodes an order identifier into the path", async () => {
    apiFetch.mockResolvedValue(undefined);

    await recordAgreement("ord/1", "terms-9", "2026-08-01T00:00:00Z");

    expect(apiFetch.mock.calls[0][0]).toBe("/ticket/terms-condition/ord%2F1");
  });

  /**
   * The terms changed under the guest between reading and agreeing. That is
   * recoverable — re-read and agree again — and the message says so, which a
   * generic failure would not.
   */
  it("passes a changed-terms refusal through with its code", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(
        409,
        API_CODES.termsChanged,
        "The terms were updated. Please read them again.",
      ),
    );

    const result = await recordAgreement(
      "ord-1",
      "terms-9",
      "2026-08-01T00:00:00Z",
    );

    expect(result).toMatchObject({
      status: "error",
      code: API_CODES.termsChanged,
      message: "The terms were updated. Please read them again.",
    });
  });
});
