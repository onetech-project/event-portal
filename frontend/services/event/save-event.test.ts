import { beforeEach, describe, expect, it, mock } from "bun:test";

import * as actualLibServerApi from "@/lib/server/api";
import { queryFamilies, queryKeys } from "@/lib/query-key";

import { API_CODES, ApiError } from "@/lib/server/api";

const adminFetch = mock();
const readSessionToken = mock();
const revalidatePath = mock();

mock.module("@/lib/server/api", () => ({
  ...actualLibServerApi,
  adminFetch: (...args: unknown[]) => adminFetch(...args),
}));

// `requireAdminSession` is NOT mocked — the real one runs, reading through this
// (frontend-architecture-refactor FR-006e). Stubbing the guard itself would leave the thing under
// test exactly the thing not tested.
mock.module("@/lib/server/session", () => ({
  readSessionToken: () => readSessionToken(),
}));

mock.module("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
}));

const { createEvent, updateEvent } = await import("./save-event");

function validEvent() {
  return {
    name: "Jazz Night",
    slug: "jazz-night",
    description: "",
    venue: "Balai Sarbini",
    address: "Jl. Sudirman",
    startDate: "2026-09-01T19:00",
    endDate: "2026-09-01T23:00",
    bannerUrl: "",
    status: "DRAFT" as const,
  };
}

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ id: "evt-1" });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
  revalidatePath.mockReset();
});

describe("createEvent", () => {
  it("posts the event and refreshes the list", async () => {
    const result = await createEvent(validEvent());

    // A create has no id, so it names the list FAMILY and no single event.
    // The family is a prefix: it reaches every cached page and filter,
    // which an exact key could not (FR-005b-i).
    expect(result).toEqual({
      status: "success",
      invalidates: [
        queryFamilies.adminEvents,
        queryKeys.adminEventOptions,
        queryKeys.events,
      ],
    });
    expect(adminFetch).toHaveBeenCalledWith("/super-admin/events", {
      method: "POST",
      body: expect.objectContaining({ name: "Jazz Night", slug: "jazz-night" }),
    });
    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/events");
  });

  // An empty description and an empty banner are absent values, not empty
  // strings — the API distinguishes them and a "" banner fails its URL check.
  it("sends absent optional fields as null rather than empty strings", async () => {
    await createEvent(validEvent());

    expect(adminFetch.mock.calls[0][1].body).toMatchObject({
      description: null,
      banner_url: null,
      scale: null,
    });
  });

  // FR-015a: the form's resolver ran already, and this function cannot treat
  // its argument as having been checked — it is reachable by direct POST.
  it("re-validates and never calls the API on a bad slug", async () => {
    const result = await createEvent({ ...validEvent(), slug: "Jazz Night" });

    expect(result.status).toBe("error");
    expect(result.fieldErrors?.slug).toBeTruthy();
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("reports one message per field rather than only the first failure", async () => {
    const result = await createEvent({
      ...validEvent(),
      name: "",
      venue: "",
    });

    expect(result.fieldErrors?.name).toBeTruthy();
    expect(result.fieldErrors?.venue).toBeTruthy();
  });
});

describe("authorisation", () => {
  // FR-006e. Being rendered onto an authenticated page authorises nothing.
  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const result = await createEvent(validEvent());

    expect(result.status).toBe("error");
    expect(result.message).toContain("sign in");
    expect(adminFetch).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("an API rejection", () => {
  // FR-016: the API answers in its own vocabulary and the form's inputs are
  // named in the interface's. A message filed under a name no input carries is
  // a message nobody sees.
  it("files a field error under the name the form submitted", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(400, API_CODES.validation, "Validation failed.", {
        start_date: "Must be in the future.",
        banner_url: "Not a URL.",
      }),
    );

    const result = await createEvent(validEvent());

    expect(result.fieldErrors).toEqual({
      startDate: "Must be in the future.",
      bannerUrl: "Not a URL.",
    });
    expect(result.fieldErrors).not.toHaveProperty("start_date");
  });

  // FR-019: a refusal the admin can act on keeps the API's own words.
  it("passes a speakable refusal through unchanged", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(404, API_CODES.notFound, "That event no longer exists."),
    );

    const result = await updateEvent("evt-1", validEvent());

    expect(result.message).toBe("That event no longer exists.");
  });

  it("does not repeat an internal error to the admin", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(500, API_CODES.internal, "sql: connection refused"),
    );

    const result = await updateEvent("evt-1", validEvent());

    expect(result.message).toBe("Something went wrong. Please try again.");
    expect(JSON.stringify(result)).not.toContain("sql");
  });

  it("leaves the cached list alone when the write did not happen", async () => {
    adminFetch.mockRejectedValue(new ApiError(500, API_CODES.internal, "boom"));

    await createEvent(validEvent());

    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("updateEvent", () => {
  it("refreshes the detail as well as the list", async () => {
    await updateEvent("evt-1", validEvent());

    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/events/evt-1",
      expect.objectContaining({ method: "PUT" }),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/events");
    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/events/evt-1");
  });

  it("refuses with no identifier rather than creating a second event", async () => {
    const result = await updateEvent("", validEvent());

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});
