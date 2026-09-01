import { describe, expect, it } from "bun:test";

import { decide, type GatekeeperRequest } from "./gatekeeper";
import { SESSION_COOKIE, SESSION_EXPIRY_COOKIE } from "./session";

const NOW = Date.parse("2026-08-13T12:00:00Z");

/** A JWT-shaped token whose `exp` claim is what it says. Never verified. */
function token(expiresAt: number): string {
  const payload = Buffer.from(
    JSON.stringify({ sub: "admin", exp: Math.floor(expiresAt / 1000) }),
  )
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  return `header.${payload}.signature`;
}

function request(
  pathname: string,
  cookies: Record<string, string> = {},
  extra: Partial<GatekeeperRequest> = {},
): GatekeeperRequest {
  return {
    pathname,
    search: "",
    next: null,
    cookie: (name) => cookies[name],
    ...extra,
  };
}

const live = { [SESSION_COOKIE]: token(NOW + 3_600_000) };

describe("a protected route", () => {
  it("lets a valid session through", () => {
    expect(decide(request("/admin/orders", live), NOW)).toEqual({
      kind: "continue",
    });
  });

  it("sends an absent session to the login screen, remembering where it was headed", () => {
    const decision = decide(
      request("/admin/orders", {}, { search: "?status=PAID" }),
      NOW,
    );

    expect(decision).toEqual({
      kind: "redirect",
      to: "/admin/login?next=%2Fadmin%2Forders%3Fstatus%3DPAID",
    });
  });

  // A dead token still in hand is unambiguous, and normally a narrow window: the
  // cookie's Max-Age is the token's own lifetime, so the browser usually drops
  // it at the same instant. Clock skew and in-flight requests land here.
  it("treats a held-but-expired token as expired", () => {
    const decision = decide(
      request("/admin/orders", { [SESSION_COOKIE]: token(NOW - 1000) }),
      NOW,
    );

    expect(decision).toMatchObject({ kind: "redirect" });
    expect(decision).toHaveProperty(
      "to",
      expect.stringContaining("reason=expired"),
    );
  });

  /**
   * The ordinary expiry, and the one the marker cookie exists for: the admin
   * comes back the next morning to a session cookie the browser dropped hours
   * ago. Without the marker there is nothing left to distinguish "your session
   * expired" from "you have never signed in", and the message is lost with no
   * test failing anywhere.
   */
  it("explains an expiry after the credential itself is gone", () => {
    const decision = decide(
      request("/admin/orders", {
        [SESSION_EXPIRY_COOKIE]: new Date(NOW - 60_000).toISOString(),
      }),
      NOW,
    );

    expect(decision).toHaveProperty(
      "to",
      expect.stringContaining("reason=expired"),
    );
  });

  it("says nothing about expiry to someone who has never signed in", () => {
    const decision = decide(request("/admin/orders"), NOW);

    expect(decision).toHaveProperty(
      "to",
      "/admin/login?next=%2Fadmin%2Forders",
    );
  });

  // Signing out deletes the marker along with the session, so the login screen
  // does not announce an expiry to someone who left deliberately.
  it("says nothing about expiry when the marker is still in the future", () => {
    const decision = decide(
      request("/admin/orders", {
        [SESSION_EXPIRY_COOKIE]: new Date(NOW + 60_000).toISOString(),
      }),
      NOW,
    );

    expect(decision).not.toHaveProperty(
      "to",
      expect.stringContaining("reason"),
    );
  });

  it.each([
    ["not a JWT", "nonsense"],
    ["missing its payload", "header"],
    ["carrying no exp claim", "header.eyJzdWIiOiJhZG1pbiJ9.signature"],
  ])("treats a token %s as unusable", (_label, value) => {
    expect(
      decide(request("/admin/orders", { [SESSION_COOKIE]: value }), NOW),
    ).toMatchObject({ kind: "redirect" });
  });
});

describe("the login route", () => {
  it("is reachable without a session", () => {
    expect(decide(request("/admin/login"), NOW)).toEqual({ kind: "continue" });
  });

  // FR-009. Otherwise a signed-in admin who clicks a stale bookmark is shown a
  // sign-in form they do not need.
  it("sends an authenticated requester into the admin area", () => {
    expect(decide(request("/admin/login", live), NOW)).toEqual({
      kind: "redirect",
      to: "/admin/events",
    });
  });

  it("honours a destination they arrived carrying", () => {
    expect(
      decide(request("/admin/login", live, { next: "/admin/fees" }), NOW),
    ).toEqual({ kind: "redirect", to: "/admin/fees" });
  });

  it("refuses one that points off-origin", () => {
    expect(
      decide(
        request("/admin/login", live, { next: "//evil.example/admin/" }),
        NOW,
      ),
    ).toEqual({ kind: "redirect", to: "/admin/events" });
  });
});
