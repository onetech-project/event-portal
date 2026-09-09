import { beforeEach, describe, expect, it, mock } from "bun:test";

import * as actualLibServerApi from "@/lib/server/api";
import { queryKeys } from "@/lib/query-key";

import { API_CODES, ApiError } from "@/lib/server/api";

const adminFetch = mock();
const readSessionToken = mock();
const revalidatePath = mock();

mock.module("@/lib/server/api", () => ({
  ...actualLibServerApi,
  adminFetch: (...args: unknown[]) => adminFetch(...args),
}));

mock.module("@/lib/server/session", () => ({
  readSessionToken: () => readSessionToken(),
}));

mock.module("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
}));

const { savePackage, deletePackage } = await import("./save-package");

const TICKET_TYPE_A = "0195f2a1-0000-7000-8000-000000000001";
const TICKET_TYPE_B = "0195f2a1-0000-7000-8000-000000000002";

function validPackage() {
  return {
    name: "Weekend Pass",
    description: "",
    price: "250000",
    salesStart: "2026-07-01T00:00",
    salesEnd: "2026-08-31T00:00",
    isActive: true,
    components: [TICKET_TYPE_A, TICKET_TYPE_B],
  };
}

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ id: "pkg-1" });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
  revalidatePath.mockReset();
});

describe("savePackage", () => {
  it("posts a new package and refreshes the event", async () => {
    const result = await savePackage("evt-1", validPackage());

    // The write names what it changed; the browser applies it (FR-005b-i).
    expect(result).toEqual({
      status: "success",
      invalidates: [
        queryKeys.adminPackages("evt-1"),
        queryKeys.adminEvent("evt-1"),
      ],
    });
    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/packages",
      expect.objectContaining({ method: "POST" }),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/events/evt-1");
  });

  /**
   * A bundle grants exactly one of each constituent per unit, which is why
   * `quantity_per_unit` is a constant rather than an input — there is no
   * per-type quantity for anyone to enter, and none to get wrong.
   */
  it("expands each constituent to one per unit", async () => {
    await savePackage("evt-1", validPackage());

    expect(adminFetch.mock.calls[0][1].body.components).toEqual([
      { ticket_type_id: TICKET_TYPE_A, quantity_per_unit: 1 },
      { ticket_type_id: TICKET_TYPE_B, quantity_per_unit: 1 },
    ]);
  });

  // A bundle owns no inventory: what it can sell is derived per request from
  // its constituents' remaining quota, so there is nothing to send.
  it("sends no quota of its own", async () => {
    await savePackage("evt-1", validPackage());

    expect(adminFetch.mock.calls[0][1].body).not.toHaveProperty("quota");
  });

  it("refuses a bundle with no constituents", async () => {
    const result = await savePackage("evt-1", {
      ...validPackage(),
      components: [],
    });

    expect(result.fieldErrors?.components).toBeTruthy();
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses a constituent that is not an identifier", async () => {
    const result = await savePackage("evt-1", {
      ...validPackage(),
      components: ["not-a-uuid"],
    });

    expect(result.fieldErrors?.components).toBeTruthy();
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses with no event to add to", async () => {
    const result = await savePackage("", validPackage());

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const result = await savePackage("evt-1", validPackage());

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("maps the API's field names onto the form's", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(400, API_CODES.validation, "Validation failed.", {
        sales_end: "Must fall inside the event.",
        is_active: "Cannot activate an empty bundle.",
      }),
    );

    const result = await savePackage("evt-1", validPackage());

    expect(result.fieldErrors).toEqual({
      salesEnd: "Must fall inside the event.",
      isActive: "Cannot activate an empty bundle.",
    });
  });
});

describe("deletePackage", () => {
  it("deletes and refreshes the event", async () => {
    const result = await deletePackage("evt-1", "pkg-1");

    // The write names what it changed; the browser applies it (FR-005b-i).
    expect(result).toEqual({
      status: "success",
      invalidates: [
        queryKeys.adminPackages("evt-1"),
        queryKeys.adminEvent("evt-1"),
      ],
    });
    expect(adminFetch).toHaveBeenCalledWith("/super-admin/packages/pkg-1", {
      method: "DELETE",
    });
  });

  it("refuses with no identifier", async () => {
    const result = await deletePackage("evt-1", "");

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    await deletePackage("evt-1", "pkg-1");

    expect(adminFetch).not.toHaveBeenCalled();
  });
});
