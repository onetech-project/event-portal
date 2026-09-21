import { beforeEach, describe, expect, it, vi } from "vitest";

const endSession = vi.hoisted(() => vi.fn());
const adminFetch = vi.hoisted(() => vi.fn());
const redirect = vi.hoisted(() =>
  vi.fn((to: string) => {
    // The real one throws to unwind the request, and code after it never runs.
    // Modelling that is the point: a test where `redirect` returns normally would
    // pass even if the sign-out continued doing work afterwards.
    throw new Error(`NEXT_REDIRECT:${to}`);
  }),
);

vi.mock("@/lib/server/session", () => ({
  endSession: () => endSession(),
}));

vi.mock("@/lib/server/api", () => ({
  adminFetch: (...args: unknown[]) => adminFetch(...args),
}));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => redirect(to),
}));

const { logout } = await import("./logout");

beforeEach(() => {
  endSession.mockReset();
  adminFetch.mockReset().mockResolvedValue(undefined);
  redirect.mockClear();
});

describe("logout", () => {
  /**
   * THE REGRESSION, and it was reported from the field.
   *
   * One action serves five surfaces — the console, the Admin shell and all
   * three operator headers — and it redirected to `/super-admin/login`
   * unconditionally. A cashier signing out was shown the Super Admin's screen
   * and asked for credentials it would never accept. It was a leftover from the
   * per-role login split: the gatekeeper moved onto `loginPathFor` and this did
   * not.
   */
  it.each([
    ["/tenant", "/tenant/login"],
    ["/game-master", "/game-master/login"],
    ["/gate-keeper", "/gate-keeper/login"],
    ["/admin", "/admin/login"],
    ["/super-admin", "/super-admin/login"],
  ] as const)("sends %s back to its own sign-in screen", async (from, to) => {
    await expect(logout(from)).rejects.toThrow(`NEXT_REDIRECT:${to}`);

    expect(endSession).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledWith(to);
  });

  /**
   * The credential stops working, rather than merely being forgotten.
   *
   * Deleting the cookie used to be the whole of it, so a token copied before
   * sign-out kept working until it expired. The session is the authority now,
   * and ending it refuses the next request however valid the signature.
   */
  it("ends the session on the API, not just in the browser", async () => {
    await logout("/tenant").catch(() => {});

    expect(adminFetch).toHaveBeenCalledWith("/auth/logout", { method: "POST" });
  });

  /**
   * Revocation is best-effort ON PURPOSE.
   *
   * A sign-out that fails visibly and leaves someone signed in at a booth is
   * worse than one that silently fails to revoke — the operator is walking away
   * from the till either way.
   */
  it("still signs out when the API cannot be reached", async () => {
    adminFetch.mockRejectedValue(new Error("connection refused"));

    await expect(logout("/tenant")).rejects.toThrow(
      "NEXT_REDIRECT:/tenant/login",
    );

    expect(endSession).toHaveBeenCalledTimes(1);
  });

  /**
   * Order matters, twice over. Redirecting first would leave the cookie in
   * place, because `redirect` throws and the deletion would never run — and
   * revoking after `endSession` would send the request with no token to
   * authenticate it.
   */
  it("revokes, then clears, then redirects", async () => {
    await logout("/tenant").catch(() => {});

    expect(adminFetch.mock.invocationCallOrder[0]).toBeLessThan(
      endSession.mock.invocationCallOrder[0],
    );
    expect(endSession.mock.invocationCallOrder[0]).toBeLessThan(
      redirect.mock.invocationCallOrder[0],
    );
  });

  // Signing out is not a privileged operation: someone with no session asking
  // to have none is a no-op, not a refusal, and must still land on the login
  // screen rather than an error.
  it("does not require a session to sign out", async () => {
    adminFetch.mockRejectedValue(new Error("no session"));

    await expect(logout("/admin")).rejects.toThrow(
      "NEXT_REDIRECT:/admin/login",
    );
  });
});
