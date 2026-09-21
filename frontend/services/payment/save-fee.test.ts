import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";
import { queryFamilies } from "@/lib/query-key";

import { API_CODES, ApiError } from "@/lib/server/api";

const adminFetch = vi.hoisted(() => vi.fn());
const readSessionToken = vi.hoisted(() => vi.fn());
const revalidatePath = vi.hoisted(() => vi.fn());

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

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
}));

const { saveFee, deleteFee } = await import("./save-fee");

function validFee() {
  return {
    name: "Service fee",
    fee_type: "PERCENTAGE",
    value: "2.5",
    position: 1,
    is_active: true,
  };
}

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ id: "fee-1" });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
  revalidatePath.mockReset();
});

describe("saveFee", () => {
  it("posts a new fee and refreshes the master list", async () => {
    const result = await saveFee(validFee());

    // The write names what it changed; the browser applies it (FR-005b-i).
    expect(result).toEqual({
      status: "success",
      invalidates: [queryFamilies.adminFees],
    });
    expect(adminFetch).toHaveBeenCalledWith("/super-admin/fees", {
      method: "POST",
      body: expect.objectContaining({ name: "Service fee", value: "2.5" }),
    });
    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/fees");
  });

  it("PUTs to the fee's own address when updating", async () => {
    await saveFee(validFee(), "fee-1");

    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/fees/fee-1",
      expect.objectContaining({ method: "PUT" }),
    );
  });

  /**
   * An empty box means "no charge", not "unset". The API requires a decimal
   * string and would refuse the blank, so an admin clearing the field to waive
   * a fee would get a validation error instead of a waived fee.
   */
  it("reads a cleared amount as zero rather than sending a blank", async () => {
    await saveFee({ ...validFee(), value: "" });

    expect(adminFetch.mock.calls[0][1].body.value).toBe("0");
  });

  it("trims the name and refuses one that is only whitespace", async () => {
    const result = await saveFee({ ...validFee(), name: "   " });

    expect(result.fieldErrors?.name).toBe("Name is required.");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const result = await saveFee(validFee());

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  /**
   * The API owns every rule here — which types exist, what range a percentage
   * may take, whether a position collides — so its field names already match
   * the form's and nothing needs mapping.
   */
  it("surfaces the API's field errors under the API's own names", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(400, API_CODES.validation, "Validation failed.", {
        position: "Position 1 is taken.",
        value: "A percentage may not exceed 100.",
      }),
    );

    const result = await saveFee(validFee());

    expect(result.fieldErrors).toEqual({
      position: "Position 1 is taken.",
      value: "A percentage may not exceed 100.",
    });
  });

  it("does not repeat an internal error to the admin", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(500, API_CODES.internal, "pq: numeric overflow"),
    );

    const result = await saveFee(validFee());

    expect(result.message).toBe("Something went wrong. Please try again.");
    expect(JSON.stringify(result)).not.toContain("pq:");
  });
});

describe("deleteFee", () => {
  it("deletes and refreshes the master list", async () => {
    const result = await deleteFee("fee-1");

    // The write names what it changed; the browser applies it (FR-005b-i).
    expect(result).toEqual({
      status: "success",
      invalidates: [queryFamilies.adminFees],
    });
    expect(adminFetch).toHaveBeenCalledWith("/super-admin/fees/fee-1", {
      method: "DELETE",
    });
    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/fees");
  });

  it("refuses with no identifier rather than calling DELETE on the collection", async () => {
    const result = await deleteFee("");

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    await deleteFee("fee-1");

    expect(adminFetch).not.toHaveBeenCalled();
  });
});
