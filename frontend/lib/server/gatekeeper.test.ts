import { describe, expect, it } from "bun:test";

import { decide, type GatekeeperRequest } from "./gatekeeper";
import {
  SESSION_COOKIE,
  SESSION_EXPIRY_COOKIE,
  WORKSPACE_COOKIE,
} from "./session";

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
    expect(decide(request("/super-admin/orders", live), NOW)).toEqual({
      kind: "continue",
    });
  });

  it("sends an absent session to the login screen, remembering where it was headed", () => {
    const decision = decide(
      request("/super-admin/orders", {}, { search: "?status=PAID" }),
      NOW,
    );

    expect(decision).toEqual({
      kind: "redirect",
      to: "/super-admin/login?next=%2Fsuper-admin%2Forders%3Fstatus%3DPAID",
    });
  });

  // A dead token still in hand is unambiguous, and normally a narrow window: the
  // cookie's Max-Age is the token's own lifetime, so the browser usually drops
  // it at the same instant. Clock skew and in-flight requests land here.
  it("treats a held-but-expired token as expired", () => {
    const decision = decide(
      request("/super-admin/orders", { [SESSION_COOKIE]: token(NOW - 1000) }),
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
      request("/super-admin/orders", {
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
    const decision = decide(request("/super-admin/orders"), NOW);

    expect(decision).toHaveProperty(
      "to",
      "/super-admin/login?next=%2Fsuper-admin%2Forders",
    );
  });

  // Signing out deletes the marker along with the session, so the login screen
  // does not announce an expiry to someone who left deliberately.
  it("says nothing about expiry when the marker is still in the future", () => {
    const decision = decide(
      request("/super-admin/orders", {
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
      decide(request("/super-admin/orders", { [SESSION_COOKIE]: value }), NOW),
    ).toMatchObject({ kind: "redirect" });
  });
});

describe("the login route", () => {
  it("is reachable without a session", () => {
    expect(decide(request("/super-admin/login"), NOW)).toEqual({
      kind: "continue",
    });
  });

  // FR-009. Otherwise a signed-in admin who clicks a stale bookmark is shown a
  // sign-in form they do not need.
  it("sends an authenticated requester into the admin area", () => {
    expect(decide(request("/super-admin/login", live), NOW)).toEqual({
      kind: "redirect",
      to: "/super-admin/events",
    });
  });

  it("honours a destination they arrived carrying", () => {
    expect(
      decide(
        request("/super-admin/login", live, { next: "/super-admin/fees" }),
        NOW,
      ),
    ).toEqual({ kind: "redirect", to: "/super-admin/fees" });
  });

  it("refuses one that points off-origin", () => {
    expect(
      decide(
        request("/super-admin/login", live, { next: "//evil.example/admin/" }),
        NOW,
      ),
    ).toEqual({ kind: "redirect", to: "/super-admin/events" });
  });
});

describe("a workspace the role does not own (spec 027 FR-037)", () => {
  const asSuperAdmin = {
    ...live,
    [WORKSPACE_COOKIE]: "/super-admin",
  };
  const asTenant = { ...live, [WORKSPACE_COOKIE]: "/tenant" };

  it("refuses before any of that workspace's markup is produced", () => {
    // A redirect carries no page. The requirement is not "shows an error" — it
    // is that nothing of the other workspace is transmitted at all.
    expect(decide(request("/super-admin/orders", asTenant), NOW)).toEqual({
      kind: "redirect",
      to: "/tenant",
    });
  });

  it("sends them to their OWN workspace, not to a sign-in screen", () => {
    // They are signed in. Asking them to authenticate again would be a lie
    // about what went wrong, and they would authenticate successfully and land
    // right back here.
    const decision = decide(request("/game-master/award", asSuperAdmin), NOW);
    expect(decision).toEqual({ kind: "redirect", to: "/super-admin" });
  });

  it("lets them into their own workspace", () => {
    expect(decide(request("/tenant/scan", asTenant), NOW)).toEqual({
      kind: "continue",
    });
    expect(decide(request("/super-admin/events", asSuperAdmin), NOW)).toEqual({
      kind: "continue",
    });
  });

  it("continues when the workspace cannot be told", () => {
    // A session issued before the workspace cookie existed. Refusing on a
    // missing hint would sign out everyone already logged in at deploy time,
    // and the API refuses whatever they should not have regardless.
    expect(decide(request("/super-admin/orders", live), NOW)).toEqual({
      kind: "continue",
    });
  });

  it("does not refuse a workspace it cannot classify", () => {
    // A path outside every workspace is not this rule's business — the matcher
    // should not even route it here, and if it does, it is public.
    expect(decide(request("/events/jive-2026", asTenant), NOW)).toEqual({
      kind: "continue",
    });
  });

  it("still sends a signed-OUT visitor to sign in, remembering where", () => {
    // The ownership check must not run before the session check, or a
    // signed-out visitor would be bounced to a workspace they are not in.
    const decision = decide(request("/tenant/scan", {}), NOW);
    expect(decision).toEqual({
      kind: "redirect",
      to: "/tenant/login?next=%2Ftenant%2Fscan",
    });
  });

  it("sends a signed-out visitor to the sign-in screen of the workspace asked for", () => {
    // Not the Super Admin's. A booth operator reaching a bookmarked award page
    // should see their own sign-in — which is also the screen that names their
    // role, and the reason there are five.
    const decision = decide(request("/game-master/award", {}), NOW);
    expect(decision).toEqual({
      kind: "redirect",
      to: "/game-master/login?next=%2Fgame-master%2Faward",
    });
  });
});
