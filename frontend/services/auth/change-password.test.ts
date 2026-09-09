import { beforeEach, describe, expect, it, mock } from "bun:test";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";

const adminFetch = mock();
const readSessionToken = mock();

mock.module("@/lib/server/api", () => ({
  ...actualLibServerApi,
  adminFetch: (...args: unknown[]) => adminFetch(...args),
}));

mock.module("@/lib/server/session", () => ({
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
      new ApiError(401, API_CODES.unauthorized, "Incorrect."),
    );

    const result = await changePassword({
      currentPassword: "wrong",
      newPassword: "a-new-one",
    });

    expect(result.fieldErrors?.currentPassword).toBe(
      "That password is not correct.",
    );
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
