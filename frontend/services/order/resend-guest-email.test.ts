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

const { resendGuestTicketEmail } = await import("./resend-guest-email");

const ORDER_NUMBER = "ORD-20260818-A1B2C3D4";

beforeEach(() => {
  apiFetch.mockReset().mockResolvedValue({ message: "Email sent." });
});

describe("resendGuestTicketEmail", () => {
  /**
   * The object, not a string. The wrapper serialises what it is given, and
   * pre-stringifying sends a JSON *string* as the whole body — which the server
   * cannot bind, and it answered "accepted" while sending nothing.
   */
  it("sends the order number as a JSON object, not a JSON string", async () => {
    await resendGuestTicketEmail(ORDER_NUMBER);

    expect(apiFetch).toHaveBeenCalledWith("/ticket/resend-email", {
      method: "POST",
      body: { order_id: ORDER_NUMBER },
    });
    expect(typeof apiFetch.mock.calls[0][1].body).toBe("object");
  });

  /**
   * Keyed by the order number the guest actually holds, and it never learns
   * where the mail went — distinct from the admin resend, which is keyed by the
   * order's identifier behind a session and does report the address.
   */
  it("never sends or returns an address", async () => {
    const result = await resendGuestTicketEmail(ORDER_NUMBER);

    expect(JSON.stringify(apiFetch.mock.calls[0][1])).not.toContain("@");
    expect(JSON.stringify(result)).not.toContain("@");
  });

  it("refuses with no order number", async () => {
    const result = await resendGuestTicketEmail("");

    expect(result.status).toBe("error");
    expect(apiFetch).not.toHaveBeenCalled();
  });
});

/**
 * The cooldown is a refusal the screen turns into a countdown rather than an
 * error. Losing the seconds would leave the button either permanently disabled
 * or permanently retryable, and neither tells the guest when to try again.
 */
describe("the one-per-minute cooldown", () => {
  it("returns the seconds remaining alongside the refusal", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(
        429,
        API_CODES.rateLimited,
        "That email was just sent. Please wait before asking again.",
        { retry_after_seconds: 43 },
      ),
    );

    const result = await resendGuestTicketEmail(ORDER_NUMBER);

    expect(result).toMatchObject({
      status: "error",
      code: API_CODES.rateLimited,
      retryAfterSeconds: 43,
    });
  });

  // "Too soon" and "failed" have opposite remedies — wait, versus try something
  // else — so the screen tells them apart by the code, not by the words.
  it("carries the code so the screen can tell 'too soon' from 'failed'", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(429, API_CODES.rateLimited, "Too many requests."),
    );

    const result = await resendGuestTicketEmail(ORDER_NUMBER);

    expect(result.code).toBe(API_CODES.rateLimited);
  });

  it("survives a refusal that names no seconds", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(429, API_CODES.rateLimited, "Too many requests."),
    );

    const result = await resendGuestTicketEmail(ORDER_NUMBER);

    expect(result.retryAfterSeconds).toBeUndefined();
    expect(result.message).toBe("Too many requests.");
  });

  it("ignores a non-numeric seconds value rather than passing it on", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(429, API_CODES.rateLimited, "Too many requests.", {
        retry_after_seconds: "soon",
      }),
    );

    const result = await resendGuestTicketEmail(ORDER_NUMBER);

    expect(result.retryAfterSeconds).toBeUndefined();
  });
});

describe("other failures", () => {
  it("reports an unknown order without a countdown", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(404, API_CODES.notFound, "Order not found."),
    );

    const result = await resendGuestTicketEmail(ORDER_NUMBER);

    expect(result.message).toBe("Order not found.");
    expect(result.retryAfterSeconds).toBeUndefined();
  });

  it("does not repeat an internal error to the guest", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(500, API_CODES.internal, "smtp: dial tcp refused"),
    );

    const result = await resendGuestTicketEmail(ORDER_NUMBER);

    expect(result.message).toBe("Something went wrong. Please try again.");
    expect(JSON.stringify(result)).not.toContain("smtp");
  });
});
