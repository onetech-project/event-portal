import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";
import { queryKeys } from "@/lib/query-key";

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

const { saveEventTerms } = await import("./save-terms");

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ content: "<p>Terms</p>" });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
  revalidatePath.mockReset();
});

describe("saveEventTerms", () => {
  // An upsert: "not authored yet" is a state rather than an error, so the same
  // PUT serves the first write and every later one.
  it("PUTs the document whether or not one existed", async () => {
    const result = await saveEventTerms("evt-1", "super-admin", "<p>Terms</p>");

    // The write names what it changed; the browser applies it (FR-005b-i).
    expect(result).toEqual({
      status: "success",
      invalidates: [queryKeys.adminEventTerms("evt-1")],
    });
    expect(adminFetch).toHaveBeenCalledWith("/super-admin/events/evt-1/terms", {
      method: "PUT",
      body: { content: "<p>Terms</p>" },
    });
    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/events/evt-1");
  });

  // Empty is a legitimate value here — it is how an admin retracts a document
  // that should not have been published, and the API owns whether that is
  // allowed for this event.
  it("sends empty content rather than refusing it locally", async () => {
    await saveEventTerms("evt-1", "super-admin", "");

    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/events/evt-1/terms",
      expect.objectContaining({ body: { content: "" } }),
    );
  });

  // The event Admin holds `PUT /admin/event/terms` and NOT the Super Admin's
  // route; a save sent there is refused with 403001, which is what every Admin
  // save did until 2026-09-17.
  it("writes an Admin's terms to the session-scoped route", async () => {
    const result = await saveEventTerms("evt-1", "admin", "<p>Terms</p>");

    expect(adminFetch).toHaveBeenCalledWith("/admin/event/terms", {
      method: "PUT",
      body: { content: "<p>Terms</p>" },
    });
    expect(revalidatePath).toHaveBeenCalledWith("/admin/event");
    expect(result).toEqual({
      status: "success",
      invalidates: [queryKeys.adminEventTerms("evt-1")],
    });
  });

  it("refuses with no event rather than writing to an unknown path", async () => {
    const result = await saveEventTerms("", "super-admin", "<p>Terms</p>");

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const result = await saveEventTerms("evt-1", "super-admin", "<p>Terms</p>");

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("reports a rejection and leaves the cached page alone", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(404, API_CODES.notFound, "That event no longer exists."),
    );

    const result = await saveEventTerms("evt-1", "super-admin", "<p>Terms</p>");

    expect(result).toMatchObject({
      status: "error",
      message: "That event no longer exists.",
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
