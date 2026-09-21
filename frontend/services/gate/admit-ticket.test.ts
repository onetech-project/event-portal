import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";
import type { TicketAdmitted } from "@/types/gate/admission";

const adminFetch = vi.hoisted(() => vi.fn());
const readSessionToken = vi.hoisted(() => vi.fn());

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

const { admitTicket } = await import("./admit-ticket");

const ADMITTED: TicketAdmitted = { ticket_code: "ABC234DEFG", status: "USED" };

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue(ADMITTED);
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
});

describe("admitTicket", () => {
  it("posts the code to the gate route and names no event (FR-142)", async () => {
    const result = await admitTicket("ABC234DEFG");

    expect(result).toEqual({ status: "success", admitted: ADMITTED });
    expect(adminFetch).toHaveBeenCalledWith(
      "/gate-keeper/tickets/ABC234DEFG/use",
      {
        method: "POST",
      },
    );

    // The event is NOT a parameter, and that is the assertion. It comes from
    // the credential on the API side; sending it too would create a second
    // place the scoping is decided, and eventually the two would disagree.
    const [, options] = adminFetch.mock.calls[0];
    expect(options.body).toBeUndefined();
  });

  it("escapes a code that would otherwise become URL syntax", async () => {
    await admitTicket("AB/C?D#E");

    expect(adminFetch).toHaveBeenCalledWith(
      "/gate-keeper/tickets/AB%2FC%3FD%23E/use",
      { method: "POST" },
    );
  });

  it("trims what the scanner hands over", async () => {
    await admitTicket("  ABC234DEFG \n");

    expect(adminFetch).toHaveBeenCalledWith(
      "/gate-keeper/tickets/ABC234DEFG/use",
      {
        method: "POST",
      },
    );
  });

  /**
   * FR-143. The refusal names WHEN the ticket was used, and those words have to
   * survive the trip: `actionFailure` replaces the message of any code not in
   * SPEAKABLE_CODES with a generic line, which would turn "already used at
   * 09:14" into "something went wrong" — and a ticket passed back over a fence
   * would read as a system fault.
   */
  it("passes an already-used refusal through in the API's own words", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(
        409,
        API_CODES.ticketAlreadyUsed,
        "This ticket has already been used, at 2026-09-02T09:14:00+07:00.",
      ),
    );

    const result = await admitTicket("ABC234DEFG");

    expect(result.status).toBe("error");
    expect(result.message).toContain("already been used");
    expect(result.message).toContain("2026-09-02T09:14:00+07:00");
  });

  /**
   * A ticket belonging to another event comes back as NOT FOUND, and this is
   * where that has to stay unhelpful: anything hinting the code is real
   * elsewhere tells whoever presented it something they must not learn.
   */
  it("reports another event's ticket as simply not found", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(404, API_CODES.notFound, "No ticket matches that code."),
    );

    const result = await admitTicket("OTHER12345");

    expect(result.status).toBe("error");
    expect(result.message).toBe("No ticket matches that code.");
    expect(result.message).not.toMatch(/event|other|elsewhere/i);
  });
});
