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

const { saveBrandColor } = await import("./brand");

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ brand_primary_color: "#1E88E5" });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
});

describe("saveBrandColor", () => {
  it("stores a colour", async () => {
    await saveBrandColor("#1E88E5");

    expect(adminFetch).toHaveBeenCalledWith("/admin/brand", {
      method: "PUT",
      body: { brand_primary_color: "#1E88E5" },
    });
  });

  // Clearing is a real operation: null means the design system's own palette,
  // the same path an unbranded workspace takes. Omitting the field would leave
  // the old colour in place.
  it("clears with an explicit null", async () => {
    await saveBrandColor(null);

    const body = adminFetch.mock.calls[0][1].body as Record<string, unknown>;
    expect(body).toHaveProperty("brand_primary_color", null);
  });

  it("names the field when the API refuses the value", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(400, API_CODES.validation, "Refused.", {
        brand_primary_color: "Enter a colour as #RRGGBB or #RRGGBBAA.",
      }),
    );

    const result = await saveBrandColor("red");

    expect(result.fieldErrors).toMatchObject({
      brandPrimaryColor: "Enter a colour as #RRGGBB or #RRGGBBAA.",
    });
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);
    const result = await saveBrandColor("#1E88E5");

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});
