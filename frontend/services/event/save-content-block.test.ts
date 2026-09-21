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

const { createContentBlock, updateContentBlock, deleteContentBlock } =
  await import("./save-content-block");

const ACTIVITY = {
  kind: "activities" as const,
  title: "Doors open",
  description: "Gates at 18:00",
  icon: "door-open",
  position: 1,
};

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ id: "blk-1" });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
  revalidatePath.mockReset();
});

describe("createContentBlock", () => {
  it("posts to the collection named by the kind", async () => {
    const result = await createContentBlock("evt-1", "super-admin", ACTIVITY);

    // The KIND is part of the key, so editing activities leaves the
    // guidelines beside it alone (FR-005b-i).
    expect(result).toEqual({
      status: "success",
      invalidates: [queryKeys.adminEventContent("evt-1", "activities")],
    });
    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/events/evt-1/activities",
      {
        method: "POST",
        body: {
          title: "Doors open",
          description: "Gates at 18:00",
          icon: "door-open",
          position: 1,
        },
      },
    );
    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/events/evt-1");
  });

  /**
   * "" is not a member of the icon catalogue, and the API answers 400004 for
   * anything outside it. Null is how "no icon" is expressed — the whole of the
   * difference between an optional decoration and a rejected submission.
   */
  it("sends a missing icon as null, never as an empty string", async () => {
    await createContentBlock("evt-1", "super-admin", { ...ACTIVITY, icon: "" });

    expect(adminFetch.mock.calls[0][1].body.icon).toBeNull();
  });

  // A guest star has a name and nothing else — no icon to omit or send.
  it("sends a guest star's name without an icon field at all", async () => {
    await createContentBlock("evt-1", "super-admin", {
      kind: "guest-stars",
      name: "Tulus",
      position: 2,
    });

    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/events/evt-1/guest-stars",
      expect.objectContaining({ body: { name: "Tulus", position: 2 } }),
    );
  });
});

/**
 * The kind is checked against the closed set before it becomes part of a URL.
 * These functions are invocable by direct POST, so the kind is input rather
 * than a parameter, no matter what the interface offers.
 */
describe("the kind is validated, not trusted", () => {
  it("refuses a kind outside the three collections", async () => {
    const result = await deleteContentBlock(
      "evt-1",
      "super-admin",
      "sponsors",
      "blk-1",
    );

    expect(result).toMatchObject({
      status: "error",
      message: "Unknown collection.",
    });
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses a kind carrying path traversal", async () => {
    const result = await deleteContentBlock(
      "evt-1",
      "super-admin",
      "../../admin",
      "blk-1",
    );

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses with no event", async () => {
    const result = await createContentBlock("", "super-admin", ACTIVITY);

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});

describe("updateContentBlock and deleteContentBlock", () => {
  it("PUTs to the block's own address", async () => {
    await updateContentBlock("evt-1", "super-admin", "blk-1", ACTIVITY);

    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/events/evt-1/activities/blk-1",
      expect.objectContaining({ method: "PUT" }),
    );
  });

  it("DELETEs the block's own address", async () => {
    await deleteContentBlock("evt-1", "super-admin", "guidelines", "blk-9");

    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/events/evt-1/guidelines/blk-9",
      { method: "DELETE" },
    );
  });

  it("refuses with no block identifier", async () => {
    const result = await updateContentBlock(
      "evt-1",
      "super-admin",
      "",
      ACTIVITY,
    );

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});

/**
 * These cards are shared with the event Admin's workspace, which holds
 * `/admin/event/<kind>` and NOT the Super Admin's `/super-admin/events/:id/…`.
 * `auth.Authorize` fails closed, so a write sent to the wrong one is refused
 * with 403001 — which is what every Admin save did until 2026-09-17.
 */
describe("the Admin workspace writes to its own routes", () => {
  it("POSTs to the session-scoped collection, with no event id", async () => {
    await createContentBlock("evt-1", "admin", {
      kind: "social-media",
      platform_id: 1,
      url: "https://instagram.com/board",
      username: "",
      leaderboard: false,
    });

    expect(adminFetch).toHaveBeenCalledWith(
      "/admin/event/social-media",
      expect.objectContaining({ method: "POST" }),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/admin/event");
  });

  it("PUTs and DELETEs the block under the same route", async () => {
    await updateContentBlock("evt-1", "admin", "blk-1", ACTIVITY);
    await deleteContentBlock("evt-1", "admin", "guest-stars", "blk-2");

    expect(adminFetch).toHaveBeenCalledWith(
      "/admin/event/activities/blk-1",
      expect.objectContaining({ method: "PUT" }),
    );
    expect(adminFetch).toHaveBeenCalledWith("/admin/event/guest-stars/blk-2", {
      method: "DELETE",
    });
  });

  // The query key still carries the event id: it is what the hydrated reads
  // are keyed on, whichever route wrote the block.
  it("invalidates the same key as the Super Admin's write", async () => {
    const result = await createContentBlock("evt-1", "admin", ACTIVITY);

    expect(result).toEqual({
      status: "success",
      invalidates: [queryKeys.adminEventContent("evt-1", "activities")],
    });
  });
});

describe("authorisation and rejection", () => {
  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const result = await createContentBlock("evt-1", "super-admin", ACTIVITY);

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  // 400004 names an icon the catalogue does not have. That is a correctable
  // mistake, so the API's wording survives (FR-019).
  it("repeats an unknown-icon refusal in the API's words", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(400, API_CODES.unknownIcon, 'Unknown icon "sparkle".'),
    );

    const result = await createContentBlock("evt-1", "super-admin", ACTIVITY);

    expect(result.message).toBe('Unknown icon "sparkle".');
    expect(result.code).toBe(API_CODES.unknownIcon);
  });
});
