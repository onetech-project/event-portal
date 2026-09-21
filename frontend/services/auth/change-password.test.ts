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

const { changePassword } = await import("./change-password");

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ changed: true });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
});

describe("changePassword", () => {
  it("submits both passwords to the one authenticated route", async () => {
    const result = await changePassword({
      currentPassword: "old",
      newPassword: "a-new-one",
    });

    expect(result.status).toBe("success");
    expect(adminFetch).toHaveBeenCalledWith("/auth/password", {
      method: "POST",
      body: { current_password: "old", new_password: "a-new-one" },
    });
  });

  it("refuses an empty new password without calling the API", async () => {
    const result = await changePassword({
      currentPassword: "old",
      newPassword: "  ",
    });

    expect(result.fieldErrors?.newPassword).toBe("Enter a new password.");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  /**
   * A wrong current password must land on THAT field.
   *
   * Reported as a banner it reads as "something went wrong", and the user
   * retypes the new password rather than the one that was actually wrong.
   */
  it("puts a rejected current password against its own field", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(401, API_CODES.invalidCredentials, "Incorrect."),
    );

    const result = await changePassword({
      currentPassword: "wrong",
      newPassword: "a-new-one",
    });

    expect(result.fieldErrors?.currentPassword).toBe(
      "That password is not correct.",
    );
  });

  /**
   * An ENDED session is not a wrong password (spec 026 FR-019b).
   *
   * Both answered 401001 until 2026-09-17, and this action filed both under the
   * current-password field — so an admin whose session had been ended elsewhere
   * was told the password they typed correctly was wrong.
   */
  it("says the session ended, and blames no field, when the API refuses the session", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(401, API_CODES.unauthorized, "Sign in to continue."),
    );

    const result = await changePassword({
      currentPassword: "right",
      newPassword: "a-new-one",
    });

    expect(result.fieldErrors).toBeUndefined();
    expect(result.message).toBe("Sign in to continue.");
  });

  // Anything else gets the generic line: a user reading a database error learns
  // nothing they can act on, and it is not theirs to fix.
  it("does not repeat an internal failure to the user", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(500, API_CODES.internal, "sql: connection refused"),
    );

    const result = await changePassword({
      currentPassword: "old",
      newPassword: "a-new-one",
    });

    expect(result.message).not.toContain("sql");
    expect(result.message).toBe(
      "The password was not changed. Please try again.",
    );
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const result = await changePassword({
      currentPassword: "old",
      newPassword: "a-new-one",
    });

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});
