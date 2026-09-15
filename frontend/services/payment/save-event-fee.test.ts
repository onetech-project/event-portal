import { describe, expect, it, mock } from "bun:test";

const calls: Array<{ path: string; init?: Record<string, unknown> }> = [];

mock.module("@/lib/server/action-result", () => ({
  requireAdminSession: async () => "token",
  actionFailure: (error: unknown) => ({
    status: "error",
    message: String(error),
  }),
}));
mock.module("@/lib/server/api", () => ({
  adminFetch: async (path: string, init?: Record<string, unknown>) => {
    calls.push({ path, init });
    return {};
  },
}));
mock.module("next/cache", () => ({ revalidatePath: () => {} }));

const { saveEventFee, deleteEventFee } = await import("./save-event-fee");

/**
 * An event fee reaches a different route from a global one (spec 027 FR-228),
 * and the difference is the whole security property: `/admin/fees` takes its
 * event from the session and REFUSES a body that names one.
 */
describe("saveEventFee", () => {
  it("posts to the Admin's own-event route without naming an event", async () => {
    calls.length = 0;
    await saveEventFee({ workspace: "admin" }, fee());

    expect(calls[0].path).toBe("/admin/fees");
    // Sending one would be REFUSED upstream, not ignored (Principle XIII).
    expect(calls[0].init?.body).not.toHaveProperty("event_id");
  });

  it("names the event on the Super Admin's route", async () => {
    calls.length = 0;
    await saveEventFee({ workspace: "super-admin", eventId: "e-1" }, fee());

    expect(calls[0].path).toBe("/super-admin/fees");
    expect(calls[0].init?.body).toHaveProperty("event_id", "e-1");
  });

  it("updates in place when given an id", async () => {
    calls.length = 0;
    await saveEventFee({ workspace: "admin" }, fee(), "fee-9");

    expect(calls[0].path).toBe("/admin/fees/fee-9");
    expect(calls[0].init?.method).toBe("PUT");
  });

  /** An empty box means "no charge", not "unset" — the API refuses a blank. */
  it("sends zero rather than an empty value", async () => {
    calls.length = 0;
    await saveEventFee({ workspace: "admin" }, fee({ value: "" }));

    expect(calls[0].init?.body).toHaveProperty("value", "0");
  });

  it("refuses a blank name before reaching the API", async () => {
    calls.length = 0;
    const result = await saveEventFee(
      { workspace: "admin" },
      fee({ name: " " }),
    );

    expect(result.status).toBe("error");
    expect(calls).toHaveLength(0);
  });
});

describe("deleteEventFee", () => {
  it("carries the scope as a query parameter for a Super Admin", async () => {
    calls.length = 0;
    await deleteEventFee({ workspace: "super-admin", eventId: "e-2" }, "f-1");

    // The route has no body, so the scope it is authorising against travels in
    // the address.
    expect(calls[0].path).toBe("/super-admin/fees/f-1?event_id=e-2");
  });

  it("carries no scope for an Admin, whose event is their session's", async () => {
    calls.length = 0;
    await deleteEventFee({ workspace: "admin" }, "f-1");

    expect(calls[0].path).toBe("/admin/fees/f-1");
  });

  it("refuses an empty id before reaching the API", async () => {
    calls.length = 0;
    const result = await deleteEventFee({ workspace: "admin" }, "");

    expect(result.status).toBe("error");
    expect(calls).toHaveLength(0);
  });
});

function fee(over: Record<string, unknown> = {}) {
  return {
    name: "Service",
    fee_type: "PERCENT",
    value: "5",
    position: 1,
    is_active: true,
    ...over,
  } as Parameters<typeof saveEventFee>[1];
}
