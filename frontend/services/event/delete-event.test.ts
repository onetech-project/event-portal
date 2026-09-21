import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";
import { queryFamilies, queryKeys } from "@/lib/query-key";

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

const { deleteEvent } = await import("./delete-event");

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue(undefined);
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
  revalidatePath.mockReset();
});

describe("deleteEvent", () => {
  it("deletes and refreshes the list", async () => {
    const result = await deleteEvent("evt-1");

    // The write names what it changed; the browser applies it (FR-005b-i).
    expect(result).toEqual({
      status: "success",
      invalidates: [
        queryFamilies.adminEvents,
        queryKeys.adminEventOptions,
        queryKeys.adminEvent("evt-1"),
        queryKeys.events,
      ],
    });
    expect(adminFetch).toHaveBeenCalledWith("/super-admin/events/evt-1", {
      method: "DELETE",
    });
    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/events");
  });

  it("refuses with no identifier rather than calling DELETE on the collection", async () => {
    const result = await deleteEvent("");

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const result = await deleteEvent("evt-1");

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});

/**
 * The refusal is the interesting path here, not the success (FR-019).
 *
 * An event with orders against it cannot be deleted. "This event has orders"
 * tells the admin they are being protected; "something went wrong" tells them
 * the button is broken, and they file a bug.
 */
describe("a refused deletion", () => {
  it("repeats the API's own explanation", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(
        409,
        API_CODES.notFound,
        "This event has orders and cannot be deleted.",
      ),
    );

    const result = await deleteEvent("evt-1");

    expect(result.message).toBe("This event has orders and cannot be deleted.");
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("does not repeat an internal error", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(500, API_CODES.internal, "pq: deadlock detected"),
    );

    const result = await deleteEvent("evt-1");

    expect(result.message).toBe("Something went wrong. Please try again.");
    expect(JSON.stringify(result)).not.toContain("deadlock");
  });
});
