import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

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

const { readGateTicket } = await import("./read-ticket");

beforeEach(() => {
  adminFetch
    .mockReset()
    .mockResolvedValue({ ticket_code: "ABC", status: "ACTIVE" });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
});

describe("readGateTicket", () => {
  it("reads the gate's own route and names no event", async () => {
    await readGateTicket("ABC234DEFG");

    expect(adminFetch).toHaveBeenCalledWith("/gate-keeper/tickets/ABC234DEFG");
    // The event comes from the credential. Sending it too would create a second
    // place the scoping is decided, and eventually the two would disagree.
    expect(adminFetch.mock.calls[0]).toHaveLength(1);
  });

  it("escapes a code that would otherwise become URL syntax", async () => {
    await readGateTicket("AB/C?D#E");
    expect(adminFetch).toHaveBeenCalledWith(
      "/gate-keeper/tickets/AB%2FC%3FD%23E",
    );
  });

  it("trims what the scanner hands over", async () => {
    await readGateTicket("  ABC234DEFG \n");
    expect(adminFetch).toHaveBeenCalledWith("/gate-keeper/tickets/ABC234DEFG");
  });
});
