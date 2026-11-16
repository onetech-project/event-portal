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

const { submitStory } = await import("./submit-story");

const CLAIM = {
  story_link: "https://instagram.com/stories/manjo.expo/1",
  follow_event: "up-0",
  follow_platform: "up-1",
  story: "up-2",
};

const CREDITED = {
  submission_id: "sub-1",
  points_awarded: "100",
  points: "1100",
};

beforeEach(() => {
  apiFetch.mockReset().mockResolvedValue(CREDITED);
  readVisitorToken.mockReset().mockResolvedValue("visitor-token-1");
  clearVisitorToken.mockReset();
});

describe("submitStory", () => {
  it("cites the three uploads and returns what was credited", async () => {
    const result = await submitStory("ev-1", CLAIM);

    expect(result.status).toBe("success");
    expect(result.submission).toEqual(CREDITED);
    expect(apiFetch.mock.calls[0][0]).toBe("/leaderboard/ev-1/story");
    expect(apiFetch.mock.calls[0][1]).toMatchObject({
      method: "POST",
      visitorToken: "visitor-token-1",
      body: {
        story_link: "https://instagram.com/stories/manjo.expo/1",
        proofs: [
          { role: "follow_event", upload_id: "up-0" },
          { role: "follow_platform", upload_id: "up-1" },
          { role: "story", upload_id: "up-2" },
        ],
      },
    });
  });

  it("refuses something that is not a link at all, without asking the API", async () => {
    // Since 2026-09-16 the rule is "is this a link", not "is this an Instagram
    // Story" — so the case here is text that names no address, and a story on
    // another host is accepted rather than refused.
    const result = await submitStory("ev-1", {
      ...CLAIM,
      story_link: "not a link",
    });

    expect(result.fieldErrors?.story_link).toBe("Please enter a valid link.");
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("sends a link on any host to the API", async () => {
    const result = await submitStory("ev-1", {
      ...CLAIM,
      story_link: "https://example.com/stories/a/1",
    });

    expect(result.status).toBe("success");
    expect(apiFetch).toHaveBeenCalled();
  });

  it("refuses a claim missing a proof, without asking the API", async () => {
    const result = await submitStory("ev-1", { ...CLAIM, story: "" });

    expect(result.status).toBe("error");
    expect(apiFetch).not.toHaveBeenCalled();
  });

  // The API's own sentences: each says what the visitor should do next, which
  // is the whole reason they are speakable (contracts/frontend.md §7).
  it.each([
    [409019, "Daily submission limit reached. You can submit again tomorrow."],
    [409020, "This Instagram Story has already been submitted."],
    [
      409012,
      "This mission opens once your ticket has been scanned at the entrance.",
    ],
    [409018, "This event is not accepting story submissions."],
    [400009, "Please upload the required proof."],
    [
      503003,
      "Uploads are unavailable right now. Please try again in a few minutes.",
    ],
  ])("repeats the API's refusal %p", async (code, message) => {
    apiFetch.mockRejectedValue(
      new actualLibServerApi.ApiError(Math.floor(code / 1000), code, message),
    );

    const result = await submitStory("ev-1", CLAIM);

    expect(result.status).toBe("error");
    expect(result.message).toBe(message);
  });

  it("asks the visitor to identify themselves when this device has not", async () => {
    readVisitorToken.mockResolvedValue(null);

    const result = await submitStory("ev-1", CLAIM);

    expect(result).toEqual({ status: "error", identify: true });
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("forgets a token the API refuses, and asks for the email again", async () => {
    apiFetch.mockRejectedValue(
      new actualLibServerApi.ApiError(401, 401002, "Enter the email address."),
    );

    const result = await submitStory("ev-1", CLAIM);

    expect(clearVisitorToken).toHaveBeenCalledWith("ev-1");
    expect(result).toEqual({ status: "error", identify: true });
  });
});
