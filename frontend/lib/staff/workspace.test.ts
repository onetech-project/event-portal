import { describe, expect, it } from "bun:test";

import {
  WORKSPACE_PREFIXES,
  isLoginPath,
  loginPathFor,
  workspaceForPath,
  workspaceForRole,
} from "./workspace";

describe("workspaceForRole", () => {
  it("maps every seeded role to a workspace", () => {
    expect(workspaceForRole("Tenant")).toBe("/tenant");
    expect(workspaceForRole("Game Master")).toBe("/game-master");
    expect(workspaceForRole("Admin")).toBe("/admin");
    expect(workspaceForRole("Gate Keeper")).toBe("/gate-keeper");
    expect(workspaceForRole("Super Admin")).toBe("/super-admin");
  });

  it("returns null rather than guessing for an unknown role", () => {
    // A role this build has not heard of gets no workspace cookie, which the
    // gatekeeper reads as "cannot tell" and lets through — the API still
    // refuses whatever they should not have. Guessing a workspace here would
    // strand a new role behind a redirect loop on the day it is seeded.
    expect(workspaceForRole("Auditor")).toBeNull();
    expect(workspaceForRole(undefined)).toBeNull();
    expect(workspaceForRole("")).toBeNull();
  });

  it("does not match a role name case-insensitively", () => {
    // The names come from the API verbatim. Loosening the match would let a
    // near-miss silently succeed and hide a rename.
    expect(workspaceForRole("super admin")).toBeNull();
  });
});

describe("workspaceForPath", () => {
  it("finds the workspace a page belongs to", () => {
    expect(workspaceForPath("/super-admin")).toBe("/super-admin");
    expect(workspaceForPath("/super-admin/events")).toBe("/super-admin");
    expect(workspaceForPath("/tenant/scan")).toBe("/tenant");
    expect(workspaceForPath("/game-master/award")).toBe("/game-master");
  });

  it("returns null for a public path", () => {
    // The guest journey must never have a session evaluated for it.
    expect(workspaceForPath("/")).toBeNull();
    expect(workspaceForPath("/events/jive-2026")).toBeNull();
    expect(workspaceForPath("/tickets/TIX-0001")).toBeNull();
  });

  it("stops at a segment boundary", () => {
    // `/admin` must not claim `/administrators`, which is the bug a bare
    // startsWith would ship.
    expect(workspaceForPath("/administrators")).toBeNull();
    expect(workspaceForPath("/tenants")).toBeNull();
  });

  it("does not confuse the two hyphenated workspaces", () => {
    // `/game-master` and `/gate-keeper` share a four-character prefix, which is
    // exactly the sort of near-collision a sloppy match gets wrong.
    expect(workspaceForPath("/gate-keeper/scan")).toBe("/gate-keeper");
    expect(workspaceForPath("/game-master/scan")).toBe("/game-master");
  });

  it("prefers the longest match", () => {
    // `/admin` is a string prefix of nothing here today, but `/super-admin`
    // ends with it — so a scan that matched on substring rather than on a
    // leading segment would route the Super Admin's pages to the Admin.
    expect(workspaceForPath("/super-admin/orders")).toBe("/super-admin");
  });
});

describe("login paths", () => {
  it("gives every workspace its own sign-in screen", () => {
    // One per workspace because each NAMES the role it admits. The path grants
    // nothing — opening /admin/login makes nobody an admin.
    for (const prefix of WORKSPACE_PREFIXES) {
      expect(loginPathFor(prefix)).toBe(`${prefix}/login`);
      expect(isLoginPath(loginPathFor(prefix))).toBe(true);
    }
  });

  it("does not treat a page merely named login-ish as the sign-in screen", () => {
    expect(isLoginPath("/super-admin/login/help")).toBe(false);
    expect(isLoginPath("/super-admin/logins")).toBe(false);
    expect(isLoginPath("/login")).toBe(false);
  });
});
