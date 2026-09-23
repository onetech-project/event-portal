import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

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

const { resetVisitorUsername } = await import("./reset-username");

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({
    username: "JAVER_04817263",
    username_is_default: true,
  });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
  revalidatePath.mockReset();
});

const bodyOf = (call: number) =>
  (adminFetch.mock.calls[call]?.[1] as { body: Record<string, unknown> }).body;

describe("resetVisitorUsername", () => {
  it("sends the email in the BODY, never in the path", async () => {
    /*
      THE ASSERTION THIS FILE EXISTS FOR (research R16).

      A path is written to access logs, proxies and browser history. Moving the
      address there would be invisible in every screenshot of a working feature
      and would scatter visitor addresses across infrastructure nobody audits.
    */
    await resetVisitorUsername({ workspace: "admin" }, "ada@example.com");

    const [path] = adminFetch.mock.calls[0] as [string];
    expect(path).not.toContain("ada@example.com");
    expect(path).not.toContain("%40");
    expect(bodyOf(0)).toEqual({ email: "ada@example.com" });
  });

  it("takes the event from the credential on the admin route", async () => {
    // The event Admin's route names no event: it comes from their session, so
    // another event's visitor is unreachable from it.
    await resetVisitorUsername({ workspace: "admin" }, "ada@example.com");

    expect(adminFetch).toHaveBeenCalledWith(
      "/admin/leaderboard/username-reset",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("names the event in the path on the super-admin route", async () => {
    await resetVisitorUsername(
      { workspace: "super-admin", eventId: "e-1" },
      "ada@example.com",
    );

    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/events/e-1/username-reset",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("sends no replacement name", async () => {
    // The API DELETES the chosen row, which returns the visitor to the
    // automatic handle and lets a later prefix change rename them (FR-037).
    // A name sent from here would pin them to a literal instead.
    await resetVisitorUsername({ workspace: "admin" }, "ada@example.com");

    expect(Object.keys(bodyOf(0))).toEqual(["email"]);
  });

  it("refetches the board rather than patching it in the browser", async () => {
    await resetVisitorUsername({ workspace: "admin" }, "ada@example.com");

    expect(revalidatePath).toHaveBeenCalledWith("/admin/leaderboard");
    expect(revalidatePath).toHaveBeenCalledWith("/admin/attendees");
  });

  it("revalidates the super admin's own list, not the event admin's", async () => {
    await resetVisitorUsername(
      { workspace: "super-admin", eventId: "e-1" },
      "ada@example.com",
    );

    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/attendees");
    expect(revalidatePath).not.toHaveBeenCalledWith("/admin/leaderboard");
  });

  it("revalidates the Super Admin's board for that event", async () => {
    // The reset is offered on the Super Admin's leaderboard too, which is one
    // address per event — so it is THAT event's board that is refetched.
    await resetVisitorUsername(
      { workspace: "super-admin", eventId: "e-1" },
      "ada@example.com",
    );

    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/leaderboard/e-1");
  });

  it("reports a refusal instead of revalidating", async () => {
    // An address holding no ticket at this event is refused
    // (VISITOR_NOT_REGISTERED). Revalidating anyway would redraw a board that
    // did not change and read as a reset that worked.
    adminFetch.mockRejectedValue(
      Object.assign(new Error("Email address not registered."), {
        status: 404,
        code: 404003,
      }),
    );

    const outcome = await resetVisitorUsername(
      { workspace: "admin" },
      "stranger@example.com",
    );

    expect(outcome.status).toBe("error");
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
