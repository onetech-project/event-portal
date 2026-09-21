import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";
import type { ValidationResult } from "@/types/ticket/ticket";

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

const { validateTicket, markTicketUsed } = await import("./validate-ticket");

// The real shape (types/ticket/ticket.ts): the verdict is `result`, not a
// `status`, and NOT_YET_VALID / EXPIRED are the server's call rather than
// something the gate device derives from its own clock (spec 015).
const VALID: ValidationResult = {
  result: "VALID",
  ticket_code: "TKT-ABC123",
  attendee_name: "Rina",
  ticket_type_name: "Regular",
  event_name: "Jazz Night 2026",
  event_start: "2026-09-01T12:00:00Z",
  event_end: "2026-09-01T23:00:00Z",
};

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue(VALID);
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
});

describe("validateTicket", () => {
  it("returns the verdict alongside the result", async () => {
    const result = await validateTicket("TKT-ABC123");

    expect(result).toEqual({ status: "success", result: VALID });
    expect(adminFetch).toHaveBeenCalledWith("/super-admin/tickets/validate", {
      method: "POST",
      body: { code: "TKT-ABC123" },
    });
  });

  // A code read off a phone screen or typed at a gate arrives with whitespace
  // more often than not.
  it("trims what was scanned before sending it", async () => {
    await validateTicket("  TKT-ABC123 \n");

    expect(adminFetch.mock.calls[0][1].body.code).toBe("TKT-ABC123");
  });

  it("refuses an empty code against the input that produced it", async () => {
    const result = await validateTicket("   ");

    expect(result.fieldErrors?.code).toBe("Enter a ticket code.");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const result = await validateTicket("TKT-ABC123");

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  /**
   * An unknown or already-used ticket is an answer, and the door staff need the
   * API's own wording for it — "already admitted at 19:04" and "no such ticket"
   * lead to different conversations with the person at the gate.
   */
  it("repeats the API's verdict wording for a refused ticket", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(404, API_CODES.notFound, "No ticket with that code."),
    );

    const result = await validateTicket("TKT-NOPE");

    expect(result).toMatchObject({
      status: "error",
      message: "No ticket with that code.",
    });
    expect(result.result).toBeUndefined();
  });
});

describe("markTicketUsed", () => {
  /**
   * The re-check is not belt-and-braces: it is what makes the card describe the
   * ticket's new state rather than a locally assumed one. A second attempt on
   * the same code must be refused, and that refusal is only visible if the card
   * shows what the server now believes.
   */
  it("admits, then re-reads the ticket rather than assuming the new state", async () => {
    adminFetch
      .mockResolvedValueOnce({ message: "Admitted." })
      .mockResolvedValueOnce({ ...VALID, result: "ALREADY_USED" });

    const result = await markTicketUsed("tkt-abc123");

    expect(adminFetch).toHaveBeenNthCalledWith(
      1,
      "/super-admin/tickets/TKT-ABC123/use",
      { method: "POST" },
    );
    expect(adminFetch).toHaveBeenNthCalledWith(
      2,
      "/super-admin/tickets/validate",
      {
        method: "POST",
        body: { code: "TKT-ABC123" },
      },
    );
    expect(result.result?.result).toBe("ALREADY_USED");
  });

  it("upper-cases the code so a lower-case scan admits the same ticket", async () => {
    await markTicketUsed("tkt-abc123");

    expect(adminFetch.mock.calls[0][0]).toContain("TKT-ABC123");
  });

  it("refuses an empty code", async () => {
    const result = await markTicketUsed("  ");

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    await markTicketUsed("TKT-ABC123");

    expect(adminFetch).not.toHaveBeenCalled();
  });

  // A second admission of the same ticket is the case the gate exists to catch.
  it("reports a second admission in the API's words, with no verdict", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(409, API_CODES.notFound, "Already admitted at 19:04."),
    );

    const result = await markTicketUsed("TKT-ABC123");

    expect(result.message).toBe("Already admitted at 19:04.");
    expect(result.result).toBeUndefined();
  });

  // If admission succeeded but the re-read failed, the card must not claim a
  // verdict it does not have.
  it("returns no verdict when the re-read fails after a successful admission", async () => {
    adminFetch
      .mockResolvedValueOnce({ message: "Admitted." })
      .mockRejectedValueOnce(
        new ApiError(500, API_CODES.internal, "upstream timeout"),
      );

    const result = await markTicketUsed("TKT-ABC123");

    expect(result.status).toBe("error");
    expect(result.result).toBeUndefined();
    expect(result.message).toBe("Something went wrong. Please try again.");
  });
});
