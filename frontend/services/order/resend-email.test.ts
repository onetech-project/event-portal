import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";

const adminFetch = vi.hoisted(() => vi.fn());
const readSessionToken = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    adminFetch: (...args: unknown[]) => adminFetch(...args),
  };
});

vi.mock("@/lib/server/session", () => ({
  readSessionToken: () => readSessionToken(),
}));

const { resendTicketEmail } = await import("./resend-email");

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({
    message: "Tickets sent",
    sent_to: "buyer@example.com",
  });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
});

describe("resendTicketEmail", () => {
  /**
   * There is exactly one recipient — the order's buyer — and echoing the
   * address back is what lets support confirm they have helped the person on
   * the phone rather than mailed a typo for the second time.
   *
   * This is the deliberate difference from the guest resend, which is keyed by
   * the order number a guest holds and reports no address at all.
   */
  it("reports who the tickets actually went to", async () => {
    const result = await resendTicketEmail("ord-1");

    expect(result).toEqual({
      status: "success",
      message: "Tickets sent to buyer@example.com.",
    });
    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/orders/ord-1/resend-email",
      { method: "POST" },
    );
  });

  it("refuses with no order", async () => {
    const result = await resendTicketEmail("");

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const result = await resendTicketEmail("ord-1");

    expect(result.status).toBe("error");
    expect(result.message).toContain("sign in");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  // An unpaid order has no tickets to send. That is actionable — chase the
  // payment — so the API's wording survives.
  it("repeats a refusal the operator can act on", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(409, API_CODES.notFound, "This order has no tickets yet."),
    );

    const result = await resendTicketEmail("ord-1");

    expect(result.message).toBe("This order has no tickets yet.");
  });

  it("does not repeat a mail-server error to the operator", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(500, API_CODES.internal, "smtp: 421 service unavailable"),
    );

    const result = await resendTicketEmail("ord-1");

    expect(result.message).toBe("Something went wrong. Please try again.");
    expect(JSON.stringify(result)).not.toContain("smtp");
  });
});
