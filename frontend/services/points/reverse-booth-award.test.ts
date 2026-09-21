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

const { reverseBoothAward } = await import("./reverse-booth-award");

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ status: "reversed" });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
  revalidatePath.mockReset();
});

describe("reverseBoothAward", () => {
  it("POSTs to the reverse route and names no verb the server does not offer", async () => {
    const result = await reverseBoothAward("b1", "e1");

    expect(result).toEqual({ status: "success" });
    const [path, options] = adminFetch.mock.calls[0] as [
      string,
      { method: string },
    ];
    expect(path).toBe("/admin/booths/b1/awards/e1/reverse");
    /*
      POST, never DELETE. Nothing is removed — the API appends a compensating
      ledger entry that names the award it cancels, and the row leaves the
      Activity list because the API filters on that name. A DELETE here would
      imply an erasure Principle XI forbids the system from ever performing,
      and the append-only trigger would refuse anyway.
    */
    expect(options.method).toBe("POST");
  });

  it("percent-encodes both ids, so a crafted id cannot reach another route", async () => {
    await reverseBoothAward("../other", "e/1");

    expect(adminFetch.mock.calls[0][0]).toBe(
      "/admin/booths/..%2Fother/awards/e%2F1/reverse",
    );
  });

  it("refetches the page rather than letting the client patch a total", async () => {
    await reverseBoothAward("b1", "e1");

    // A removal moves a BALANCE and a RANKING as well as this row. The screen
    // is a server component, so the server recomputes them; a client patching
    // its own copy is how the two drift apart.
    expect(revalidatePath).toHaveBeenCalledWith("/admin/booths/b1");
  });

  it("passes the API's already-removed sentence through verbatim", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(
        409,
        API_CODES.awardAlreadyReversed,
        "That award has already been removed. Its points were deducted then.",
      ),
    );

    const result = await reverseBoothAward("b1", "e1");

    expect(result.status).toBe("error");
    /*
      The whole value of this refusal is the sentence, and it only survives
      because 409014 is in SPEAKABLE_CODES — an unregistered code renders as
      "Something went wrong", which would leave an admin unsure whether the
      first removal landed and tempt them to press again.
    */
    expect(result.message).toContain("already been removed");
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("does not guard the second removal itself", async () => {
    /*
      FR-186, asserted as an ABSENCE.

      Two admins on two devices cannot be serialised by this process, so the
      refusal has to come from the database — a partial unique index on
      `reverses_ledger_entry_id`, which rejects the compensating INSERT. A check
      in this function would only make the race look handled.

      What that means here: a repeat call still REACHES the API. If this action
      ever started short-circuiting locally, the second request would stop being
      sent and the index would stop being the thing that decides.
    */
    await reverseBoothAward("b1", "e1");
    await reverseBoothAward("b1", "e1");

    expect(adminFetch).toHaveBeenCalledTimes(2);
  });

  it("authorises itself — being on an admin page is not authorisation", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const result = await reverseBoothAward("b1", "e1");

    expect(result.status).toBe("error");
    // The guard runs BEFORE the call, so no removal is attempted at all.
    // Stubbing `readSessionToken` underneath rather than the guard itself is
    // what makes the real `requireAdminSession` the thing under test.
    expect(adminFetch).not.toHaveBeenCalled();
  });
});
