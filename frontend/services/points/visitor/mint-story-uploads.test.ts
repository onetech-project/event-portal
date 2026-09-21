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

const { mintStoryUploads } = await import("./mint-story-uploads");

const CREDENTIALS = (["follow_event", "follow_platform", "story"] as const).map(
  (role, i) => ({
    role,
    upload_id: `up-${i}`,
    url: "https://store.example/bucket",
    fields: { key: `stories/e1/${i}.jpg` },
    expires_at: "2026-09-18T10:10:00Z",
    max_bytes: 5_242_880,
  }),
);

beforeEach(() => {
  apiFetch.mockReset().mockResolvedValue({ credentials: CREDENTIALS });
  readVisitorToken.mockReset().mockResolvedValue("visitor-token-1");
  clearVisitorToken.mockReset();
});

describe("mintStoryUploads", () => {
  it("asks for all three roles as JPEG, with the visitor's token", async () => {
    const result = await mintStoryUploads("ev-1");

    expect(result.status).toBe("success");
    expect(result.credentials).toEqual(CREDENTIALS);
    expect(apiFetch.mock.calls[0][0]).toBe(
      "/leaderboard/ev-1/story/upload-credentials",
    );
    expect(apiFetch.mock.calls[0][1]).toMatchObject({
      method: "POST",
      visitorToken: "visitor-token-1",
      // The browser re-encodes before asking (FR-076), and the credential pins
      // the type it was minted for — so all three are JPEG.
      body: {
        files: [
          { role: "follow_event", content_type: "image/jpeg" },
          { role: "follow_platform", content_type: "image/jpeg" },
          { role: "story", content_type: "image/jpeg" },
        ],
      },
    });
  });

  it("asks the visitor to identify themselves when this device has not", async () => {
    readVisitorToken.mockResolvedValue(null);

    const result = await mintStoryUploads("ev-1");

    expect(result).toEqual({ status: "error", identify: true });
    expect(apiFetch).not.toHaveBeenCalled();
  });

  /*
    A token the API no longer accepts is worse than none: every later step fails
    the same way, and the visitor is left pressing a button that cannot work.
  */
  it("forgets a token the API refuses, and asks for the email again", async () => {
    apiFetch.mockRejectedValue(
      new actualLibServerApi.ApiError(401, 401002, "Enter the email address."),
    );

    const result = await mintStoryUploads("ev-1");

    expect(clearVisitorToken).toHaveBeenCalledWith("ev-1");
    expect(result).toEqual({ status: "error", identify: true });
  });

  it("speaks the refusal when the store is unavailable", async () => {
    apiFetch.mockRejectedValue(
      new actualLibServerApi.ApiError(
        503,
        503003,
        "Uploads are unavailable right now. Please try again in a few minutes.",
      ),
    );

    const result = await mintStoryUploads("ev-1");

    expect(result.status).toBe("error");
    expect(result.message).toBe(
      "Uploads are unavailable right now. Please try again in a few minutes.",
    );
    expect(result.identify).toBeUndefined();
  });
});
