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

const { adjustVisitorPoints } = await import("./adjust-visitor-points");

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ id: "e-1" });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
  revalidatePath.mockReset();
});

const base = { email: "ada@example.com", amount: "500", reason: "Mis-scan" };

/** The event Admin's console: their event is the one their credential names. */
const ADMIN = { workspace: "admin" } as const;
/** The Super Admin's board for one event, named by the address it is at. */
const SUPER = { workspace: "super-admin", eventId: "e-1" } as const;

describe("adjustVisitorPoints", () => {
  it("sends a NEGATIVE delta when the direction is deduct", async () => {
    /*
      THE ASSERTION THIS FILE EXISTS FOR (FR-223).

      The selector defaults to `+`, so an omitted click produces the OPPOSITE
      entry — a 1,000-point swing on a live ranking, carrying a valid author and
      reason. Every other test here passes against a control stuck on add.
    */
    await adjustVisitorPoints(ADMIN, { ...base, sign: "deduct" });

    expect(adminFetch).toHaveBeenCalledWith(
      "/admin/points/adjust",
      expect.objectContaining({
        method: "POST",
        body: expect.objectContaining({ delta: "-500" }),
      }),
    );
  });

  it("sends a POSITIVE delta when the direction is add", async () => {
    await adjustVisitorPoints(ADMIN, { ...base, sign: "add" });

    const body = (adminFetch.mock.calls[0]?.[1] as { body: { delta: string } })
      .body;
    expect(body.delta).toBe("500");
  });

  it("sends a DELTA, never a target total", async () => {
    // The design drew "New Total Points" and it was withdrawn: a target has to
    // name which total, and is read-modify-write on a board that moves.
    await adjustVisitorPoints(ADMIN, { ...base, sign: "deduct" });

    const body = adminFetch.mock.calls[0]?.[1] as {
      body: Record<string, unknown>;
    };
    expect(Object.keys(body.body)).toEqual(["email", "delta", "reason"]);
  });

  it("refuses a blank reason without calling the API", async () => {
    // Refused here as well as at the endpoint. Sending it to be refused would
    // make the round trip the validation, and the admin waits for a network hop
    // to be told what the form already knew.
    const outcome = await adjustVisitorPoints(ADMIN, {
      ...base,
      reason: "   ",
      sign: "add",
    });

    expect(outcome.status).toBe("error");
    expect(outcome.fieldErrors?.reason).toBeTruthy();
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("trims the reason before sending it", async () => {
    // Leading whitespace would otherwise decide how the text reads on Visitor
    // History's second line, where a dispute is settled.
    await adjustVisitorPoints(ADMIN, {
      ...base,
      reason: "  Mis-scan  ",
      sign: "add",
    });

    const body = (adminFetch.mock.calls[0]?.[1] as { body: { reason: string } })
      .body;
    expect(body.reason).toBe("Mis-scan");
  });

  it("refuses a non-positive amount without calling the API", async () => {
    for (const amount of ["0", "-5", "", "abc"]) {
      adminFetch.mockClear();
      const outcome = await adjustVisitorPoints(ADMIN, {
        ...base,
        amount,
        sign: "add",
      });
      expect(outcome.status).toBe("error");
      expect(adminFetch).not.toHaveBeenCalled();
    }
  });

  it("files the API's `delta` refusal under the amount box", async () => {
    /*
      The API names what it was SENT, and it was sent a `delta`. The dialog's
      box is `amount`, so without this mapping the balance refusal had no input
      to land on and the admin read a generic line (FR-016b, 2026-09-17).
    */
    const sentence =
      "The number of points deducted must not exceed the current total points.";
    adminFetch.mockRejectedValue(
      new actualLibServerApi.ApiError(
        400,
        actualLibServerApi.API_CODES.validation,
        sentence,
        { delta: sentence },
      ),
    );

    const outcome = await adjustVisitorPoints(ADMIN, {
      ...base,
      sign: "deduct",
    });

    expect(outcome.status).toBe("error");
    expect(outcome.fieldErrors?.amount).toBe(sentence);
    expect(outcome.fieldErrors).not.toHaveProperty("delta");
  });

  it("refetches the leaderboard rather than patching it in the browser", async () => {
    // An adjustment moves a BALANCE and a RANKING as well as one row. A client
    // editing its own copy of totals the server derives is how the two drift.
    await adjustVisitorPoints(ADMIN, { ...base, sign: "add" });

    expect(revalidatePath).toHaveBeenCalledWith("/admin/leaderboard");
  });

  /*
    A GLOBAL credential carries no event, so the Super Admin's route names it in
    the PATH. Sent to the Admin's route instead, the API would look the visitor
    up at an event the session does not have and answer "holds no ticket".
  */
  it("names the event in the path for a Super Admin", async () => {
    await adjustVisitorPoints(SUPER, { ...base, sign: "deduct" });

    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/events/e-1/points/adjust",
      {
        method: "POST",
        body: { email: "ada@example.com", delta: "-500", reason: "Mis-scan" },
      },
    );
  });

  it("escapes an event id rather than letting it reshape the path", async () => {
    await adjustVisitorPoints(
      { workspace: "super-admin", eventId: "a/../b" },
      { ...base, sign: "add" },
    );

    expect(adminFetch.mock.calls[0]?.[0]).toBe(
      "/super-admin/events/a%2F..%2Fb/points/adjust",
    );
  });

  it("refetches that event's board for a Super Admin, not the Admin's", async () => {
    await adjustVisitorPoints(SUPER, { ...base, sign: "add" });

    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/leaderboard/e-1");
    expect(revalidatePath).not.toHaveBeenCalledWith("/admin/leaderboard");
  });

  it("revalidates nothing when a Super Admin's adjustment is refused", async () => {
    adminFetch.mockRejectedValue(
      new actualLibServerApi.ApiError(
        404,
        actualLibServerApi.API_CODES.notFound,
        "Event not found.",
      ),
    );

    const outcome = await adjustVisitorPoints(SUPER, { ...base, sign: "add" });

    expect(outcome.status).toBe("error");
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
