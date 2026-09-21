import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";
import type { UploadCredential } from "@/types/points/tenant";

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

const { mintProofUpload } = await import("./mint-upload");

const CREDENTIAL: UploadCredential = {
  upload_id: "6d1f0f0e-0000-4000-8000-000000000002",
  url: "https://store.example/proofs",
  fields: { key: "proofs/e/t/2026/09/01/abc.jpg", policy: "…" },
  expires_at: "2026-09-01T10:00:00Z",
  max_bytes: 5 * 1024 * 1024,
};

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue(CREDENTIAL);
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
});

describe("mintProofUpload", () => {
  it("names the content type so the store can pin it into the policy", async () => {
    const result = await mintProofUpload("image/jpeg");

    expect(result).toEqual({ status: "success", credential: CREDENTIAL });
    expect(adminFetch).toHaveBeenCalledWith("/tenant/upload-credential", {
      method: "POST",
      body: { content_type: "image/jpeg" },
    });
  });

  // A sale that cannot attach its evidence must say which STEP failed, or the
  // operator retries the wrong thing.
  it("passes the API's refusal of an unsupported type through", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(400, API_CODES.validation, "Attach a JPG or PNG image."),
    );

    const result = await mintProofUpload("image/svg+xml");

    expect(result.status).toBe("error");
    expect(result.message).toBe("Attach a JPG or PNG image.");
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const result = await mintProofUpload("image/jpeg");

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});
