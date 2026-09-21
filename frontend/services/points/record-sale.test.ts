import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";
import type { SaleRecorded } from "@/types/points/tenant";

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

const { recordSale } = await import("./record-sale");

const RECORDED: SaleRecorded = {
  transaction_id: "6d1f0f0e-0000-4000-8000-000000000001",
  visitor_name: "Budi Santoso",
  points_awarded: "50",
  balance_after: "180",
};

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue(RECORDED);
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
});

describe("recordSale", () => {
  it("submits the sale and returns what the API recorded", async () => {
    const result = await recordSale({
      ticketCode: "ABC234DEFG",
      amount: "50000",
      proofUploads: ["upload-1"],
      proofSizeBytes: 2048,
    });

    expect(result).toEqual({ status: "success", sale: RECORDED });
    expect(adminFetch).toHaveBeenCalledWith("/tenant/transaction", {
      method: "POST",
      body: {
        ticket_code: "ABC234DEFG",
        amount: "50000",
        proof_uploads: ["upload-1"],
        proof_size_bytes: 2048,
      },
    });
  });

  /**
   * FR-090, asserted where it would actually be broken.
   *
   * The amount goes OUT and must not come back. The database holds no column
   * for it, but nothing in the database stops this module from returning it to
   * a screen — so the guarantee needs an assertion on this side too, and this
   * is the whole surface it could leak through.
   */
  it("returns no amount, because there is none to return", async () => {
    const result = await recordSale({
      ticketCode: "ABC234DEFG",
      amount: "123456",
      proofUploads: [],
    });

    expect(JSON.stringify(result)).not.toContain("123456");
  });

  it("omits the proof size when there is none rather than sending null", async () => {
    await recordSale({
      ticketCode: "ABC234DEFG",
      amount: "50000",
      proofUploads: [],
    });

    expect(adminFetch.mock.calls[0][1].body).not.toHaveProperty(
      "proof_size_bytes",
    );
  });

  // The API names the floor in its refusal, and that figure is the one thing
  // the operator needs; a generic message would send them guessing.
  it("passes a below-minimum refusal through in the API's own words", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(
        400,
        API_CODES.validation,
        "The minimum transaction is Rp 10000.",
      ),
    );

    const result = await recordSale({
      ticketCode: "ABC234DEFG",
      amount: "500",
      proofUploads: [],
    });

    expect(result.status).toBe("error");
    expect(result.message).toBe("The minimum transaction is Rp 10000.");
  });

  // Being rendered on an authenticated page authorises nothing: an action is
  // reachable by a direct POST. Remove the guard and this fails.
  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const result = await recordSale({
      ticketCode: "ABC234DEFG",
      amount: "50000",
      proofUploads: [],
    });

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});
