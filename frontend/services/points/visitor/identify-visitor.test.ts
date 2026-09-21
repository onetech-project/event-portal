import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

const apiFetch = vi.hoisted(() => vi.fn());
const setVisitorToken = vi.hoisted(() => vi.fn());
const requireAdminSession = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    apiFetch: (...args: unknown[]) => apiFetch(...args),
  };
});
vi.mock("@/lib/server/visitor", () => ({
  setVisitorToken: (...args: unknown[]) => setVisitorToken(...args),
}));

const { identifyVisitor } = await import("./identify-visitor");

const ACCEPTED = {
  token: "visitor-token-1",
  expires_at: "2026-10-15T08:00:00Z",
  visitor: {
    entry_id: "3f9c",
    username: "JAVER_04817263",
    username_is_default: true,
  },
};

beforeEach(() => {
  apiFetch.mockReset();
  apiFetch.mockResolvedValue(ACCEPTED);
  setVisitorToken.mockReset();
  requireAdminSession.mockReset();
});

describe("identifyVisitor", () => {
  it("asks the API about the email and holds the token in the cookie", async () => {
    const result = await identifyVisitor("ev-1", { email: "arjuna@gmail.com" });

    expect(result.status).toBe("success");
    expect(apiFetch.mock.calls[0][0]).toBe(
      "/leaderboard/ev-1/visitor/identify",
    );
    expect(apiFetch.mock.calls[0][1]).toMatchObject({
      method: "POST",
      body: { email: "arjuna@gmail.com" },
    });
    expect(setVisitorToken).toHaveBeenCalledWith(
      "ev-1",
      "visitor-token-1",
      "2026-10-15T08:00:00Z",
    );
  });

  it("refuses an empty or malformed address without asking the API", async () => {
    const empty = await identifyVisitor("ev-1", { email: "  " });
    expect(empty.fieldErrors?.email).toBe("Email address is required");

    const malformed = await identifyVisitor("ev-1", { email: "nope" });
    expect(malformed.fieldErrors?.email).toBe("Enter a valid email address");

    expect(apiFetch).not.toHaveBeenCalled();
    expect(setVisitorToken).not.toHaveBeenCalled();
  });

  // FR-017: the exact sentence, on the field, with nothing stored.
  it("puts an unregistered address's refusal under the box, and keeps no token", async () => {
    apiFetch.mockRejectedValue(
      new actualLibServerApi.ApiError(
        404,
        404003,
        "Email address not registered. Please contact the organizing committee if you're already registered.",
      ),
    );

    const result = await identifyVisitor("ev-1", {
      email: "stranger@example.com",
    });

    expect(result.status).toBe("error");
    expect(result.fieldErrors?.email).toBe(
      "Email address not registered. Please contact the organizing committee if you're already registered.",
    );
    expect(setVisitorToken).not.toHaveBeenCalled();
  });

  it("speaks the refusal when the challenge is switched off", async () => {
    apiFetch.mockRejectedValue(
      new actualLibServerApi.ApiError(
        503,
        503002,
        "The challenge is unavailable right now. Please try again later.",
      ),
    );

    const result = await identifyVisitor("ev-1", { email: "arjuna@gmail.com" });

    expect(result.status).toBe("error");
    expect(result.message).toBe(
      "The challenge is unavailable right now. Please try again later.",
    );
  });

  /*
    Principle XII: identification is an assertion, not a sign-in. There is no
    staff session to check, and checking one would refuse every visitor.
  */
  it("never asks for a staff session", async () => {
    await identifyVisitor("ev-1", { email: "arjuna@gmail.com" });

    expect(requireAdminSession).not.toHaveBeenCalled();
    const source = await readFile(
      join(import.meta.dirname, "identify-visitor.ts"),
      "utf-8",
    );
    // The comment above the action explains the absence, so this looks for the
    // CALL rather than the word.
    expect(source).not.toMatch(
      /^\s*(await |const \w+ = await )?requireAdminSession\(/m,
    );
    // And nothing here may call the visitor's assertion a sign-in (FR-074).
    expect(source.toLowerCase()).not.toMatch(
      /\b(sign in|sign-in|login|log in)\b/,
    );
  });
});
