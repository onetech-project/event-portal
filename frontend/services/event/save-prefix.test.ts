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
    return { username_prefix: "jive" };
  },
}));
mock.module("next/cache", () => ({ revalidatePath: () => {} }));

const { savePrefix } = await import("./save-prefix");

/**
 * The visitor handle prefix (spec 028 FR-037), set from the event detail's
 * Prefix tab (spec 027 FR-230).
 *
 * The validation here mirrors the COLUMN'S CHECK rather than inventing a rule:
 * without that constraint an organiser could set a prefix containing a space or
 * a quote and every visitor at the event would carry it in their handle.
 */
describe("savePrefix", () => {
  it("writes the Admin's own event without naming one", async () => {
    calls.length = 0;
    const result = await savePrefix({ workspace: "admin" }, "jive");

    expect(result.status).toBe("success");
    expect(calls[0].path).toBe("/admin/event/prefix");
  });

  it("names the event on the Super Admin's route", async () => {
    calls.length = 0;
    await savePrefix({ workspace: "super-admin", eventId: "e-1" }, "jive");

    expect(calls[0].path).toBe("/super-admin/events/e-1/prefix");
  });

  it("trims before sending", async () => {
    calls.length = 0;
    await savePrefix({ workspace: "admin" }, "  jive  ");

    expect(calls[0].init?.body).toHaveProperty("username_prefix", "jive");
  });

  it.each([
    ["a space", "has space"],
    ["a quote", "quote'd"],
    ["empty", ""],
    ["over twenty characters", "waytoolongprefixvalue1"],
    ["a dot", "ji.ve"],
  ])("refuses %s before reaching the API", async (_label, value) => {
    calls.length = 0;
    const result = await savePrefix({ workspace: "admin" }, value);

    expect(result.status).toBe("error");
    expect(calls).toHaveLength(0);
  });

  it("accepts the characters the column's CHECK admits", async () => {
    for (const value of ["jive", "JIVE_2026", "a-b_c", "x"]) {
      calls.length = 0;
      const result = await savePrefix({ workspace: "admin" }, value);
      expect(result.status).toBe("success");
    }
  });
});
