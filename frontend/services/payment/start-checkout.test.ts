import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";

const apiFetch = vi.hoisted(() => vi.fn());
const revalidatePath = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    apiFetch: (...args: unknown[]) => apiFetch(...args),
  };
});

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
}));

const { startCheckout } = await import("./start-checkout");

const QR = {
  qr_string: "00020101021226…",
  expires_at: "2026-08-18T12:15:00+07:00",
  order_id: "ord-1",
  qr_image_url: "https://example.test/qr.png",
  ext_ref_id: "EXT-1",
};
const FORMS = { attendees: [{ slot_id: "slot-1", name: "Rina" }] };

beforeEach(() => {
  apiFetch.mockReset().mockResolvedValue(QR);
  revalidatePath.mockReset();
});

describe("startCheckout", () => {
  it("posts the holder forms and returns the QR payload", async () => {
    const result = await startCheckout("ORD-20260818-A1B2C3D4", FORMS);

    expect(result).toEqual({ status: "success", payment: QR });
    expect(apiFetch).toHaveBeenCalledWith(
      "/ticket/checkout/ORD-20260818-A1B2C3D4",
      { method: "POST", body: FORMS },
    );
  });

  it("encodes the order number into the path", async () => {
    await startCheckout("ORD/1", FORMS);

    expect(apiFetch.mock.calls[0][0]).toBe("/ticket/checkout/ORD%2F1");
  });

  /**
   * Deliberately no `revalidatePath` (frontend-architecture-refactor FR-005b, FR-020).
   *
   * The order screen reads its live state through a client query, and a server
   * cache invalidation does nothing for that. Refreshing it is the CALLER's
   * obligation — the checkout form invalidates the order key on success. This
   * test exists because adding a revalidate here would look like a fix and
   * would silently do nothing.
   */
  it("does not invalidate a server cache the screen does not read from", async () => {
    await startCheckout("ORD-20260818-A1B2C3D4", FORMS);

    expect(revalidatePath).not.toHaveBeenCalled();
  });

  /**
   * The failure carries the API's error whole, not just a message. An
   * already-started payment returns the current QR payload alongside 409004,
   * and the screen shows that code rather than an error — flattening the
   * failure to a sentence throws the payload away and turns a recoverable state
   * into a dead end.
   */
  it("carries the code and data of an already-started payment", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(
        409,
        API_CODES.paymentAlreadyStarted,
        "Payment has already started for this order.",
        { qr_string: "00020101021226…" },
      ),
    );

    const result = await startCheckout("ORD-20260818-A1B2C3D4", FORMS);

    expect(result.status).toBe("error");
    expect(result.code).toBe(API_CODES.paymentAlreadyStarted);
    expect(result.data).toEqual({ qr_string: "00020101021226…" });
  });

  it("keeps the code even when the message is not fit to show", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(500, API_CODES.internal, "gateway: connection reset"),
    );

    const result = await startCheckout("ORD-20260818-A1B2C3D4", FORMS);

    expect(result.code).toBe(API_CODES.internal);
    expect(result.message).toBe("Something went wrong. Please try again.");
    expect(JSON.stringify(result)).not.toContain("connection reset");
  });

  // The visitor forms did not match the order's tickets — the guest can fix
  // that, so the API's own explanation survives.
  it("repeats a mismatched-forms refusal in the API's words", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(
        400,
        API_CODES.validation,
        "The visitor forms do not match the order's tickets.",
      ),
    );

    const result = await startCheckout("ORD-20260818-A1B2C3D4", FORMS);

    expect(result.message).toBe(
      "The visitor forms do not match the order's tickets.",
    );
  });

  // No retry: a blind second attempt races the idempotent-return branch.
  it("calls the API exactly once, even on failure", async () => {
    apiFetch.mockRejectedValue(new ApiError(500, API_CODES.internal, "boom"));

    await startCheckout("ORD-20260818-A1B2C3D4", FORMS);

    expect(apiFetch).toHaveBeenCalledTimes(1);
  });
});
