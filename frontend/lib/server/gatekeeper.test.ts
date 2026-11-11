import { describe, expect, it } from "vitest";

import { decide, type GatekeeperRequest } from "./gatekeeper";
import {
  SESSION_COOKIE,
  SESSION_EXPIRY_COOKIE,
  WORKSPACE_COOKIE,
} from "./session";

const NOW = Date.parse("2026-08-13T12:00:00Z");

/**
 * A credential shaped like the real thing (spec 030): 43 base64url characters
 * of randomness, with NOTHING inside to read.
 *
 * The tests it replaced built a JWT and set its `exp`, because the gatekeeper
 * used to open the token and judge the expiry itself. It cannot now, and no
 * amount of shaping this value changes any decision — which is the property the
 * cases below are really asserting.
 */
const CREDENTIAL = "Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2RlZmdoaWo";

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

const live = { [SESSION_COOKIE]: CREDENTIAL };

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

  /*
   * A REAL REGRESSION, held in place so nobody "fixes" it by decoding the
   * credential (spec 030, contracts/frontend.md §2.2).
   *
   * The credential used to be a JWT and this could read its `exp`, so a held
   * but dead token was redirected here. It is opaque now — and with a sliding
   * session there is no expiry to read even in principle, because the end moves
   * on the API side and this application is never told. So a request holding a
   * dead session renders one page's worth of API refusals, and the next
   * navigation lands on sign-in. The API is the boundary; this never was.
   */
  it("lets a dead session through, because it cannot tell", () => {
    const marker = new Date(NOW - 1000).toISOString();

    expect(
      decide(
        request("/super-admin/orders", {
          [SESSION_COOKIE]: CREDENTIAL,
          [SESSION_EXPIRY_COOKIE]: marker,
        }),
        NOW,
      ),
    ).toEqual({ kind: "continue" });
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

  /*
   * Two cases at once. Signing out deletes the marker along with the session,
   * so the login screen does not announce an expiry to someone who left
   * deliberately — and with a SLIDING session the marker is only a lower bound,
   * written at sign-in and never updated, so a future one says nothing either
   * way. Both resolve to "no reason", which is the safe direction: "expired" is
   * claimed only when the last known end has definitely passed.
   */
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

  /*
   * NOTHING ABOUT THE VALUE IS INSPECTED, and that is the requirement rather
   * than an omission. A credential is opaque: the only thing that can say
   * whether one is good is the API, and a shape check here would refuse a
   * perfectly valid credential the day its encoding changed.
   */
  it.each([
    ["shaped like nothing in particular", "nonsense"],
    ["shaped like a JWT", "header.eyJzdWIiOiJhZG1pbiJ9.signature"],
    ["a session row id", "6ba7b810-9dad-11d1-80b4-00c04fd430c8"],
  ])("carries a cookie %s through untouched", (_label, value) => {
    expect(
      decide(request("/super-admin/orders", { [SESSION_COOKIE]: value }), NOW),
    ).toEqual({ kind: "continue" });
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
    expect(decide(request("/events/manjo-2026", asTenant), NOW)).toEqual({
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

/**
 * What the gatekeeper NO LONGER does (spec 030, contracts/frontend.md §2).
 *
 * `needsRenewal`, `RENEW_MARGIN_MS`, `isStaffRouteHandlerPath`, the
 * `RenewalState` argument and the `unavailable` decision are all gone, with the
 * tests that covered them. They existed because an earlier draft of this
 * feature refreshed the session HERE; the API refreshes now, in the same statement
 * that resolves it, so there is nothing for this file to attempt and nothing
 * for it to make of the answer.
 *
 * The one behaviour worth keeping a case for is the matcher's consequence: the
 * staff route handlers are outside it entirely, so nothing decides them.
 */
describe("the application's own staff endpoints", () => {
  /*
   * They are not matched by `proxy.ts` any more, so `decide` is never asked
   * about them. Were one to arrive anyway, it must not be redirected: the
   * callers are EventSource and fetch, which take an HTML sign-in page as a
   * stream to reconnect to or a file to save. The handler's own 401 is what
   * they can act on.
   */
  it("is not redirected if one reaches the gatekeeper at all", () => {
    // It falls through as an unclassified path rather than by a rule of its
    // own — `workspaceForPath` returns nothing for `/api/...`, so the
    // ownership check does not apply.
    expect(decide(request("/api/admin/leaderboard/stream", live), NOW)).toEqual(
      { kind: "continue" },
    );
  });
});
