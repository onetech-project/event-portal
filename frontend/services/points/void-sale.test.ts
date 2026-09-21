import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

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

const { voidSale } = await import("./void-sale");

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ status: "voided" });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
  revalidatePath.mockReset();
});

describe("voidSale", () => {
  it("POSTs to the void route and names no verb the server does not offer", async () => {
    const result = await voidSale("t1", "s1");

    expect(result).toEqual({ status: "success" });
    const [path, options] = adminFetch.mock.calls[0] as [
      string,
      { method: string },
    ];
    expect(path).toBe("/admin/tenants/t1/transactions/s1/void");
    // POST, never DELETE. Nothing is removed — the API appends a compensating
    // ledger entry, and a DELETE here would imply an erasure Principle XI
    // forbids the system from ever performing (FR-184).
    expect(options.method).toBe("POST");
  });

  it("percent-encodes both ids, so a crafted id cannot reach another route", async () => {
    await voidSale("../other", "s/1");

    expect(adminFetch.mock.calls[0][0]).toBe(
      "/admin/tenants/..%2Fother/transactions/s%2F1/void",
    );
  });

  it("refetches the page rather than letting the client patch a total", async () => {
    await voidSale("t1", "s1");

    // A void moves a BALANCE and a RANKING as well as this row. The screen is a
    // server component, so the server recomputes them; a client patching its own
    // copy is how the two drift apart.
    expect(revalidatePath).toHaveBeenCalledWith("/admin/tenants/t1");
  });

  it("passes the API's already-voided sentence through verbatim", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(
        409,
        API_CODES.saleAlreadyVoided,
        "That sale has already been voided. Its points were reversed then.",
      ),
    );

    const result = await voidSale("t1", "s1");

    expect(result.status).toBe("error");
    // The whole value of this refusal is the sentence: an admin who clicked
    // twice has to learn the first click worked, not read "Something went
    // wrong" and go looking for a sale that never moved.
    expect(result.message).toContain("already been voided");
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("authorises itself — being on an admin page is not authorisation", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const result = await voidSale("t1", "s1");

    expect(result.status).toBe("error");
    // The guard runs BEFORE the call, so no void is attempted at all. Stubbing
    // `readSessionToken` underneath rather than the guard itself is what makes
    // the real `requireAdminSession` the thing under test.
    expect(adminFetch).not.toHaveBeenCalled();
  });
});
