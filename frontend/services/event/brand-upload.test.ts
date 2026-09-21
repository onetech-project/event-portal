import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";
import { API_CODES, ApiError } from "@/lib/server/api";
import { queryKeys } from "@/lib/query-key";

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

// `requireAdminSession` is NOT mocked — the real one runs, reading through this.
// Stubbing the guard itself would leave the thing under test exactly the thing
// not tested.
vi.mock("@/lib/server/session", () => ({
  readSessionToken: () => readSessionToken(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
}));

const { mintBrandUpload, attachBrandAsset } = await import("./brand-upload");

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ upload_id: "up-1" });
  readSessionToken.mockReset().mockReturnValue("token");
  revalidatePath.mockReset();
});

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * THE WORKSPACE PICKS THE ROUTE, AND THE TWO ROUTES DIFFER IN SHAPE (FR-245).
 *
 * An event Admin's carries NO event id — the event comes from the SESSION, which
 * is what makes another event's branding unaddressable from that workspace. A
 * Super Admin's carries `:id`, because that role operates across events and has
 * no event in their session.
 *
 * `auth.Authorize` fails CLOSED, so a request sent to the wrong one is refused
 * outright rather than quietly writing to the wrong event.
 * ═══════════════════════════════════════════════════════════════════════════════
 */
describe("mintBrandUpload", () => {
  it("asks the Super Admin's by-id route", async () => {
    await mintBrandUpload("e1", "super-admin", "banner", "image/png");

    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/events/e1/brand/banner/upload",
      { method: "POST", body: { content_type: "image/png" } },
    );
  });

  it("asks the Admin's session-scoped route, which carries no id", async () => {
    await mintBrandUpload("e1", "admin", "logo", "image/jpeg");

    expect(adminFetch).toHaveBeenCalledWith("/admin/brand/logo/upload", {
      method: "POST",
      body: { content_type: "image/jpeg" },
    });
  });

  it("returns the credential on success", async () => {
    adminFetch.mockResolvedValue({ upload_id: "up-9", url: "https://s/b" });

    const result = await mintBrandUpload(
      "e1",
      "super-admin",
      "banner",
      "image/png",
    );

    expect(result.status).toBe("success");
    expect(result.credential?.upload_id).toBe("up-9");
  });

  /**
   * A Super Admin's route needs an id to address. Sending an empty one would
   * build `/super-admin/events//brand/...`, which is a different route or none.
   */
  it("refuses a Super Admin mint with no event", async () => {
    const result = await mintBrandUpload(
      "",
      "super-admin",
      "banner",
      "image/png",
    );

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  /** The Admin's route has no id in it, so there is nothing to be missing. */
  it("allows an Admin mint with no event, because the session carries it", async () => {
    const result = await mintBrandUpload("", "admin", "banner", "image/png");

    expect(result.status).toBe("success");
    expect(adminFetch).toHaveBeenCalledWith("/admin/brand/banner/upload", {
      method: "POST",
      body: { content_type: "image/png" },
    });
  });

  /**
   * FR-019: a refusal the operator can ACT on keeps the API's own words. The
   * store refuses an unsupported type as a validation error, and "upload a JPEG
   * or PNG" tells them what to do next.
   */
  it("passes a speakable refusal through unchanged", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(400, API_CODES.validation, "Upload a JPEG or PNG image."),
    );

    const result = await mintBrandUpload(
      "e1",
      "super-admin",
      "banner",
      "image/gif",
    );

    expect(result.status).toBe("error");
    expect(result.message).toBe("Upload a JPEG or PNG image.");
  });

  /**
   * An unconfigured object store is an INTERNAL code, and internal messages are
   * not repeated to an operator — they cannot act on them, and the text is
   * often an implementation detail. The refusal still arrives, in the app's own
   * words.
   */
  it("does not repeat an internal refusal", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(
        503,
        API_CODES.internal,
        "Image uploads are not configured.",
      ),
    );

    const result = await mintBrandUpload(
      "e1",
      "super-admin",
      "banner",
      "image/png",
    );

    expect(result.status).toBe("error");
    expect(result.message).toBe("Something went wrong. Please try again.");
  });
});

describe("attachBrandAsset", () => {
  it("claims through the Super Admin's by-id route", async () => {
    await attachBrandAsset("e1", "super-admin", "banner", "up-1", 2048);

    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/events/e1/brand/banner",
      { method: "PUT", body: { upload_id: "up-1", size_bytes: 2048 } },
    );
  });

  it("claims through the Admin's session-scoped route", async () => {
    await attachBrandAsset("e1", "admin", "logo", "up-1", 2048);

    expect(adminFetch).toHaveBeenCalledWith("/admin/brand/logo", {
      method: "PUT",
      body: { upload_id: "up-1", size_bytes: 2048 },
    });
  });

  /** Claiming nothing would clear the event's asset rather than set one. */
  it("refuses a claim with no upload", async () => {
    const result = await attachBrandAsset("e1", "super-admin", "banner", "", 0);

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("names the caches a new banner invalidates", async () => {
    const result = await attachBrandAsset(
      "e1",
      "super-admin",
      "banner",
      "up-1",
      2048,
    );

    expect(result.status).toBe("success");
    expect(result.invalidates).toEqual([
      queryKeys.adminEvent("e1"),
      queryKeys.events,
    ]);
    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/events/e1");
  });

  it("refreshes the Admin's own screen rather than the Super Admin's", async () => {
    await attachBrandAsset("e1", "admin", "banner", "up-1", 2048);

    expect(revalidatePath).toHaveBeenCalledWith("/admin/event");
  });

  it("leaves the caches alone when the claim did not happen", async () => {
    adminFetch.mockRejectedValue(new ApiError(500, API_CODES.internal, "boom"));

    const result = await attachBrandAsset(
      "e1",
      "super-admin",
      "banner",
      "up-1",
      2048,
    );

    expect(result.status).toBe("error");
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
