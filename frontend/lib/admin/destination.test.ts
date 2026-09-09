import { describe, expect, it } from "bun:test";

import { DEFAULT_ADMIN_DESTINATION, safeDestination } from "./destination";

/**
 * The login redirect contract (frontend-architecture-refactor T041, research R11).
 *
 * Behaviour that existed before this refactor, was documented nowhere, and was
 * covered by no test — which is exactly why it needed one before being rebuilt
 * on the server. Its producer moved from the client route guard to the
 * gatekeeper, and a rewrite that dropped it would have cost the login screen its
 * memory of where the admin was headed, silently.
 */
describe("safeDestination", () => {
  it("honours a same-origin admin path", () => {
    expect(safeDestination("/super-admin/orders?status=PAID")).toBe(
      "/super-admin/orders?status=PAID",
    );
  });

  // The open-redirect guard. Each of these would otherwise send someone who has
  // just been handed an authenticated session somewhere we did not choose.
  it.each([
    ["a protocol-relative URL", "//evil.example/admin/"],
    ["an absolute URL", "https://evil.example/admin/events"],
    ["a path outside the admin area", "/events/summer-fest"],
    ["a scheme", "javascript:alert(1)"],
    ["a bare fragment", "#/admin/events"],
    ["empty", ""],
    ["absent", null],
  ])("refuses %s", (_label, next) => {
    expect(safeDestination(next)).toBe(DEFAULT_ADMIN_DESTINATION);
  });

  // `//evil.example` begins with a slash, so any guard written as
  // `startsWith("/")` waves it straight through to another origin.
  it("is not fooled by a leading slash alone", () => {
    expect(safeDestination("//evil.example/admin/")).not.toContain("evil");
  });

  it("folds the login route back to the default", () => {
    expect(safeDestination("/super-admin/login")).toBe(
      DEFAULT_ADMIN_DESTINATION,
    );
    expect(safeDestination("/super-admin/login?next=/admin/fees")).toBe(
      DEFAULT_ADMIN_DESTINATION,
    );
  });

  // "/super-admin" and "/administrator-tools" both fail the `/super-admin/` prefix, and
  // that is deliberate: the second is not ours, and the first has a default.
  it("requires the trailing slash on the prefix", () => {
    expect(safeDestination("/adminevil")).toBe(DEFAULT_ADMIN_DESTINATION);
    expect(safeDestination("/super-admin")).toBe(DEFAULT_ADMIN_DESTINATION);
  });
});
