import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

const apiFetch = vi.hoisted(() => vi.fn());
const readVisitorToken = vi.hoisted(() => vi.fn());
const clearVisitorToken = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    apiFetch: (...args: unknown[]) => apiFetch(...args),
  };
});
vi.mock("@/lib/server/visitor", () => ({
  readVisitorToken: (...args: unknown[]) => readVisitorToken(...args),
  clearVisitorToken: (...args: unknown[]) => clearVisitorToken(...args),
}));

const { changeUsername } = await import("./change-username");

beforeEach(() => {
  apiFetch.mockReset().mockResolvedValue({ username: "Arjuna" });
  readVisitorToken.mockReset().mockResolvedValue("visitor-token-1");
  clearVisitorToken.mockReset();
});

describe("changeUsername", () => {
  it("saves the trimmed name with the visitor's token", async () => {
    const result = await changeUsername("ev-1", "  Arjuna  ");

    expect(result.status).toBe("success");
    expect(result.username).toBe("Arjuna");
    expect(apiFetch.mock.calls[0][0]).toBe(
      "/leaderboard/ev-1/visitor/username",
    );
    expect(apiFetch.mock.calls[0][1]).toMatchObject({
      method: "PUT",
      visitorToken: "visitor-token-1",
      body: { username: "Arjuna" },
    });
  });

  it("refuses an empty name at the field, without asking the API", async () => {
    const result = await changeUsername("ev-1", "   ");

    expect(result.fieldErrors?.username).toBe("Username must not be empty");
    expect(apiFetch).not.toHaveBeenCalled();
  });

  // A taken name is the unique index's answer, and it belongs under the box.
  it("puts a taken name's refusal under the field", async () => {
    apiFetch.mockRejectedValue(
      new actualLibServerApi.ApiError(
        409,
        409017,
        "This username is already taken.",
      ),
    );

    const result = await changeUsername("ev-1", "Dotmod");

    expect(result.fieldErrors?.username).toBe(
      "This username is already taken.",
    );
  });

  it("puts the API's own rule under the field when it refuses the shape", async () => {
    apiFetch.mockRejectedValue(
      new actualLibServerApi.ApiError(400, 400001, "Refused.", {
        username: "That name is reserved: it looks like an automatic name.",
      }),
    );

    const result = await changeUsername("ev-1", "JAVER_04817263");

    expect(result.fieldErrors?.username).toBe(
      "That name is reserved: it looks like an automatic name.",
    );
  });

  it("asks the visitor to identify themselves when this device has not", async () => {
    readVisitorToken.mockResolvedValue(null);

    const result = await changeUsername("ev-1", "Arjuna");

    expect(result).toEqual({ status: "error", identify: true });
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("forgets a token the API refuses, and asks for the email again", async () => {
    apiFetch.mockRejectedValue(
      new actualLibServerApi.ApiError(401, 401002, "Enter the email address."),
    );

    const result = await changeUsername("ev-1", "Arjuna");

    expect(clearVisitorToken).toHaveBeenCalledWith("ev-1");
    expect(result).toEqual({ status: "error", identify: true });
  });
});
