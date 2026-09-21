import { beforeEach, describe, expect, it, vi } from "vitest";

const clearVisitorToken = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/visitor", () => ({
  clearVisitorToken: (...args: unknown[]) => clearVisitorToken(...args),
}));

const { forgetVisitor } = await import("./forget-visitor");

beforeEach(() => {
  clearVisitorToken.mockReset().mockResolvedValue(undefined);
});

describe("forgetVisitor", () => {
  it("deletes THIS event's cookie and nothing else", () => {
    /*
      One event, like the cookie it deletes (FR-020). A visitor identified at
      two events stays recognised at the other one: being forgotten here says
      nothing about there, and a phone handed back at one venue must not empty
      the board at another.
    */
    void forgetVisitor("ev-1");

    expect(clearVisitorToken).toHaveBeenCalledWith("ev-1");
    expect(clearVisitorToken).toHaveBeenCalledTimes(1);
  });

  it("tells the API nothing", async () => {
    /*
      There is no session to end. The token is a signed claim the server never
      stored, so a revocation request would be a round trip that changes
      nothing — and calling it a sign-out is what Principle XII forbids.
    */
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await forgetVisitor("ev-1");

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
