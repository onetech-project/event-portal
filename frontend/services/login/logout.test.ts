import { beforeEach, describe, expect, it, mock } from "bun:test";

const endSession = mock();
const redirect = mock((to: string) => {
  // The real one throws to unwind the request, and code after it never runs.
  // Modelling that is the point: a test where `redirect` returns normally would
  // pass even if the sign-out continued doing work afterwards.
  throw new Error(`NEXT_REDIRECT:${to}`);
});

mock.module("@/lib/server/session", () => ({
  endSession: () => endSession(),
}));

mock.module("next/navigation", () => ({
  redirect: (to: string) => redirect(to),
}));

const { logout } = await import("./logout");

beforeEach(() => {
  endSession.mockReset();
  redirect.mockClear();
});

/**
 * Deleting the cookie is the whole of it, and that is enough for the case the
 * requirement names: a second tab opened before the sign-out (frontend-architecture-refactor FR-011).
 *
 * Under browser storage that tab had to be *told*, through a storage event and
 * an in-memory listener set, because it held its own copy of the session in
 * React state. A cookie has no copies — the next request from either tab simply
 * arrives without one and the gatekeeper sends it to the login screen.
 */
describe("logout", () => {
  it("clears the session and sends the admin to the login screen", async () => {
    await expect(logout()).rejects.toThrow("NEXT_REDIRECT:/admin/login");

    expect(endSession).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledWith("/admin/login");
  });

  // Order matters. Redirecting first would leave the cookie in place, because
  // `redirect` throws and the deletion would never run.
  it("clears the session before redirecting, not after", async () => {
    await logout().catch(() => {});

    expect(endSession.mock.invocationCallOrder[0]).toBeLessThan(
      redirect.mock.invocationCallOrder[0],
    );
  });

  // Signing out is not a privileged operation: someone with no session asking
  // to have none is a no-op, not a refusal, and must still land on the login
  // screen rather than an error.
  it("does not require a session to sign out", async () => {
    await expect(logout()).rejects.toThrow("NEXT_REDIRECT");

    expect(redirect).toHaveBeenCalledWith("/admin/login");
  });
});
