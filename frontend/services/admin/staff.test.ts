import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";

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

const { createUser, createGateKeeper, deactivateStaff, resetStaffPassword } =
  await import("./staff");

/*
  `createGateKeeper` carries these tests because it is the only creator LEFT.

  `createTenantUser` and `createBoothUser` were deleted with the screens that
  called them (FR-182), and they were the vehicle here. Nothing about what is
  being asserted was theirs: all three shared one `createUnder`, so the password
  absence, the event absence, the credential and the refusal paths are the same
  code on the same path. What is no longer assertable is "posts under the right
  organisation" for an organisation — there is no organisation creator to point
  at, which is the requirement rather than a gap in the tests.
*/

const CREDENTIAL = {
  id: "u-1",
  username: "budi",
  display_name: "Budi",
  role_name: "Tenant",
  initial_password: "K7MPQR3XTVWY",
};

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue(CREDENTIAL);
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
});

const body = () => adminFetch.mock.calls[0][1].body as Record<string, unknown>;

describe("creating staff", () => {
  /**
   * FR-045, asserted as an ABSENCE.
   *
   * The system issues the password and discloses it once. A creator-chosen one
   * would be a credential the creator both knows AND picked, so there must be
   * no field to supply it — not merely no input rendered for it.
   */
  it("never sends a password", async () => {
    await createGateKeeper({ username: "budi", displayName: "Budi" });

    expect(Object.keys(body())).toEqual(["username", "display_name", "email"]);
    expect(JSON.stringify(body())).not.toMatch(/password/i);
  });

  it("posts to the route its role is created under", async () => {
    await createGateKeeper({ username: "gate", displayName: "Gate" });
    expect(adminFetch.mock.calls[0][0]).toBe("/admin/gate-keepers");
  });

  /**
   * FR-182, asserted as an ABSENCE and deliberately not as a missing screen.
   *
   * A "use server" action is a reachable endpoint, so a console that offers no
   * button but still exports a creator has not removed the capability. This
   * fails the moment either is exported again, which is the point at which
   * someone is re-wiring a roster into an administration surface.
   */
  it("exports no way to create an organisation's staff", async () => {
    const staff = await import("./staff");

    expect(staff).not.toHaveProperty("createTenantUser");
    expect(staff).not.toHaveProperty("createBoothUser");
  });

  // Nothing here names an event: the API takes it from the session, which is
  // what makes another event's organisation unaddressable (FR-044).
  it("names no event on an admin-scoped creation", async () => {
    await createGateKeeper({ username: "budi", displayName: "Budi" });
    expect(body()).not.toHaveProperty("event_id");
  });

  /**
   * FR-042 is the exception: a Super Admin is bound to no event, so there is no
   * session to take one from and it must be NAMED. Defaulting would create an
   * administrator for a body nobody chose.
   *
   * The assertion moved to `createUser` below when `/super-admin/admins` lost
   * its screen (FR-182, 2026-09-08): an Admin is created through the same wizard
   * as every other role now, on the Super Admin's surface.
   */
  it("names the event when creating on the super-admin surface", async () => {
    await createUser(
      { username: "adm", displayName: "Adm", roleID: 3, eventID: "e-1" },
      "super-admin",
    );

    expect(adminFetch.mock.calls[0][0]).toBe("/super-admin/users?event_id=e-1");
    expect(body()).toHaveProperty("role_id", 3);
  });

  it("returns the credential the API disclosed", async () => {
    const result = await createGateKeeper({
      username: "budi",
      displayName: "Budi",
    });

    expect(result.credential?.initial_password).toBe("K7MPQR3XTVWY");
  });

  it("passes a taken-username refusal through", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(409, API_CODES.validation, "Refused.", {
        username:
          "That username is already taken. Usernames are unique across every event.",
      }),
    );

    const result = await createGateKeeper({
      username: "budi",
      displayName: "Budi",
    });

    expect(result.status).toBe("error");
    expect(result.fieldErrors).toMatchObject({
      username:
        "That username is already taken. Usernames are unique across every event.",
    });
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);
    const result = await createGateKeeper({
      username: "budi",
      displayName: "Budi",
    });

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});

describe("resetStaffPassword", () => {
  it("returns the new password, which is a different one", async () => {
    adminFetch.mockResolvedValue({ password: "NEW7PASSWORD" });

    const result = await resetStaffPassword("u-1");

    expect(adminFetch.mock.calls[0][0]).toBe("/admin/users/u-1/reset-password");
    expect(result.password).toBe("NEW7PASSWORD");
  });

  it("escapes the id on its way into the path", async () => {
    adminFetch.mockResolvedValue({ password: "x" });
    await resetStaffPassword("a/b");
    expect(adminFetch.mock.calls[0][0]).toBe(
      "/admin/users/a%2Fb/reset-password",
    );
  });

  it("refuses without a session", async () => {
    readSessionToken.mockResolvedValue(undefined);
    expect((await resetStaffPassword("u-1")).status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});

describe("deactivateStaff", () => {
  // Deactivation, never deletion: a user who awarded points stays in the table
  // or the ledger entries naming them stop resolving.
  it("patches deactivate rather than deleting", async () => {
    adminFetch.mockResolvedValue({});

    await deactivateStaff("u-1");

    expect(adminFetch.mock.calls[0][0]).toBe("/admin/users/u-1/deactivate");
    expect(adminFetch.mock.calls[0][1].method).toBe("PATCH");
  });

  it("refuses without a session", async () => {
    readSessionToken.mockResolvedValue(undefined);
    expect((await deactivateStaff("u-1")).status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});
