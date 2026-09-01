import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";

const apiFetch = mock();
const startSession = mock();

mock.module("@/lib/server/api", () => ({
  ...actualLibServerApi,
  apiFetch: (...args: unknown[]) => apiFetch(...args),
}));

mock.module("@/lib/server/session", () => ({
  startSession: (...args: unknown[]) => startSession(...args),
}));

const { login } = await import("./login");

const CREDENTIALS = { email: "admin@example.com", password: "correct-horse" };

beforeEach(() => {
  apiFetch.mockReset();
  startSession.mockReset();
});

afterEach(() => {
  mock.restore();
});

describe("a successful sign-in", () => {
  beforeEach(() => {
    apiFetch.mockResolvedValue({
      token: "jwt-abc",
      expires_at: "2026-08-14T00:00:00+07:00",
    });
  });

  it("puts the credential where page script cannot read it", async () => {
    await login(CREDENTIALS);

    expect(startSession).toHaveBeenCalledWith(
      "jwt-abc",
      "2026-08-14T00:00:00+07:00",
    );
  });

  it("hands back where the admin was headed", async () => {
    const result = await login(CREDENTIALS, "/admin/fees");

    expect(result).toMatchObject({
      status: "success",
      redirectTo: "/admin/fees",
    });
  });

  // The guard is applied here as well as where the parameter was produced,
  // because this function is reachable by direct POST — `next` is input no
  // matter which screen normally supplies it.
  it("refuses a destination that points off-origin", async () => {
    const result = await login(CREDENTIALS, "//evil.example/admin/");

    expect(result.redirectTo).toBe("/admin/events");
  });
});

describe("a rejected sign-in", () => {
  // FR-015a. The form's resolver checked this already; this function cannot
  // treat its argument as having been checked.
  it("validates again even though the form did", async () => {
    const result = await login({ email: "not-an-email", password: "" });

    expect(result.status).toBe("error");
    expect(result.fieldErrors?.email).toBeTruthy();
    expect(result.fieldErrors?.password).toBeTruthy();
    expect(apiFetch).not.toHaveBeenCalled();
  });

  // FR-017 is structural now: the form still holds what was typed, so nothing
  // is echoed back. What must NOT come back is the password.
  it("never returns the password", async () => {
    const result = await login({ email: "bad", password: "correct-horse" });

    expect(JSON.stringify(result)).not.toContain("correct-horse");
  });

  it("passes the API's own words through for a refused credential", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(401, API_CODES.unauthorized, "Invalid email or password."),
    );

    const result = await login(CREDENTIALS);

    expect(result).toMatchObject({
      status: "error",
      message: "Invalid email or password.",
    });
    expect(startSession).not.toHaveBeenCalled();
    expect(result.redirectTo).toBeUndefined();
  });

  // Telling an admin their details are incorrect when the API is simply
  // unreachable sends them to reset a password that was never the problem.
  it("does not blame the credential for a failure that was not about it", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(500, API_CODES.internal, "sql: connection refused"),
    );

    const result = await login(CREDENTIALS);

    expect(result.message).toBe(
      "Something went wrong signing you in. Please try again.",
    );
    expect(result.message).not.toContain("sql");
  });
});
