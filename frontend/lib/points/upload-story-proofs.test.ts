import { beforeEach, describe, expect, it, vi } from "vitest";

const mintStoryUploads = vi.hoisted(() => vi.fn());
const compressForUpload = vi.hoisted(() => vi.fn());

vi.mock("@/services/points/visitor/mint-story-uploads", () => ({
  mintStoryUploads: (...args: unknown[]) => mintStoryUploads(...args),
}));
vi.mock("@/lib/upload/compress-image", () => ({
  compressForUpload: (...args: unknown[]) => compressForUpload(...args),
  ImageEncodeError: class ImageEncodeError extends Error {},
}));

const { uploadStoryProofs, STORY_UPLOAD_FAILED } =
  await import("./upload-story-proofs");

const ROLES = ["follow_event", "follow_platform", "story"] as const;

function credentials() {
  return ROLES.map((role, index) => ({
    role,
    upload_id: `up-${index}`,
    url: `https://store.example/bucket/${role}`,
    fields: { key: `stories/e1/${role}.jpg`, policy: "p", signature: "s" },
    expires_at: "2026-09-18T10:10:00Z",
    max_bytes: 5_242_880,
  }));
}

function files() {
  return {
    follow_event: new File(["a"], "one.png", { type: "image/png" }),
    follow_platform: new File(["b"], "two.png", { type: "image/png" }),
    story: new File(["c"], "three.png", { type: "image/png" }),
  };
}

let posted: Array<{ url: string; init: RequestInit }> = [];
let uploadOk = true;

beforeEach(() => {
  posted = [];
  uploadOk = true;
  mintStoryUploads
    .mockReset()
    .mockResolvedValue({ status: "success", credentials: credentials() });
  compressForUpload.mockReset().mockImplementation(async (file: File) => {
    const out = new File(["j"], file.name.replace(/\.[^.]+$/, ".jpg"), {
      type: "image/jpeg",
    });
    Object.defineProperty(out, "size", { value: 512 });
    return out;
  });
  globalThis.fetch = vi.fn((url: string, init: RequestInit) => {
    posted.push({ url, init });
    return Promise.resolve({ ok: uploadOk } as Response);
  }) as unknown as typeof fetch;
});

describe("uploadStoryProofs", () => {
  it("re-encodes all three, mints, then posts each to its own address", async () => {
    const chosen = files();

    const result = await uploadStoryProofs("ev-1", chosen);

    expect(compressForUpload).toHaveBeenCalledTimes(3);
    // Compressed BEFORE minting: the credential pins the content type.
    expect(mintStoryUploads).toHaveBeenCalledWith("ev-1");
    expect(posted).toHaveLength(3);
    expect("proofs" in result && result.proofs.uploads).toEqual({
      follow_event: "up-0",
      follow_platform: "up-1",
      story: "up-2",
    });
    expect("proofs" in result && result.proofs.sizes.story).toBe(512);
  });

  /**
   * The dangerous one, because getting it wrong SUCCEEDS: S3 ignores every
   * field after `file`, so the object lands with none of its constraints — no
   * key restriction, no type pin, no size ceiling.
   */
  it("appends every policy field before the file, and sets no Content-Type", async () => {
    await uploadStoryProofs("ev-1", files());

    for (const { init } of posted) {
      const keys = [...(init.body as FormData).keys()];
      expect(keys[keys.length - 1]).toBe("file");
      expect(init.headers).toBeUndefined();
    }
  });

  it("uploads the JPEG it produced, not the file that was picked", async () => {
    await uploadStoryProofs("ev-1", files());

    const uploaded = (posted[0].init.body as FormData).get("file") as File;
    expect(uploaded.type).toBe("image/jpeg");
    expect(uploaded.name).toBe("one.jpg");
  });

  it("mints nothing when a phone cannot re-encode", async () => {
    compressForUpload.mockRejectedValue(new Error("no canvas"));

    const result = await uploadStoryProofs("ev-1", files());

    expect(result).toEqual({ error: STORY_UPLOAD_FAILED });
    expect(mintStoryUploads).not.toHaveBeenCalled();
  });

  it("passes on the reason a credential was refused", async () => {
    mintStoryUploads.mockResolvedValue({
      status: "error",
      message:
        "Uploads are unavailable right now. Please try again in a few minutes.",
    });

    const result = await uploadStoryProofs("ev-1", files());

    expect(result).toEqual({
      error:
        "Uploads are unavailable right now. Please try again in a few minutes.",
    });
    expect(posted).toHaveLength(0);
  });

  it("says when the visitor must identify themselves again", async () => {
    mintStoryUploads.mockResolvedValue({ status: "error", identify: true });

    const result = await uploadStoryProofs("ev-1", files());

    expect("identify" in result && result.identify).toBe(true);
  });

  it("reports a refused push rather than a landed claim", async () => {
    uploadOk = false;

    const result = await uploadStoryProofs("ev-1", files());

    expect(result).toEqual({ error: STORY_UPLOAD_FAILED });
  });
});
