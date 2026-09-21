import { beforeEach, describe, expect, it, vi } from "vitest";

import { PROOF_MAX_BYTES } from "@/schema/points/transaction";

const mintProofUpload = vi.hoisted(() => vi.fn());
vi.mock("@/services/points/mint-upload", () => ({
  mintProofUpload: (...args: unknown[]) => mintProofUpload(...args),
}));

/*
  The re-encode is STUBBED, and has to be: happy-dom has no canvas, so the real
  one throws here and every case below would collapse into "upload failed".
  What it stands in for is exercised in `lib/upload/compress-image.test.ts`, and
  proved end to end by the acceptance suite reading JPEG bytes back out of the
  store after a PNG was attached.
*/
const compressForUpload = vi.fn();
vi.mock("@/lib/upload/compress-image", () => ({
  compressForUpload: (...args: unknown[]) => compressForUpload(...args),
  ImageEncodeError: class ImageEncodeError extends Error {},
}));

const { uploadProof, UPLOAD_FAILED } = await import("./upload-proof");

const CREDENTIAL = {
  upload_id: "upload-1",
  url: "https://store.example/proofs",
  fields: { key: "proofs/e/t/abc.jpg", policy: "p", "x-amz-signature": "s" },
  expires_at: "2026-09-01T10:00:00Z",
  max_bytes: PROOF_MAX_BYTES,
};

/** A File of a stated size without allocating the bytes. */
function fileOf(name: string, type: string, size: number): File {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

let sent: { url: string; init: RequestInit } | null = null;
let uploadOk = true;

beforeEach(() => {
  mintProofUpload.mockReset().mockResolvedValue({
    status: "success",
    credential: CREDENTIAL,
  });
  // The compressed file: a JPEG, renamed, and smaller than the original.
  compressForUpload
    .mockReset()
    .mockImplementation(async () => fileOf("receipt.jpg", "image/jpeg", 700));
  sent = null;
  uploadOk = true;
  globalThis.fetch = vi.fn((url: string, init: RequestInit) => {
    sent = { url, init };
    return Promise.resolve({ ok: uploadOk } as Response);
  }) as unknown as typeof fetch;
});

describe("uploadProof", () => {
  it("mints a credential and reports the landed upload", async () => {
    const result = await uploadProof(fileOf("receipt.jpg", "image/jpeg", 1024));

    expect(mintProofUpload).toHaveBeenCalledWith("image/jpeg");
    expect(sent?.url).toBe(CREDENTIAL.url);
    // The COMPRESSED size, because that is what the store now holds (FR-076).
    expect(result).toEqual({
      proof: { uploadId: "upload-1", sizeBytes: 700 },
    });
  });

  /*
    COMPRESS, THEN MINT, THEN POST. The credential pins the content type, so
    minting first would pin the ORIGINAL's — and the store would then refuse
    the JPEG that follows, or accept it under a lie.
  */
  it("re-encodes before minting, and uploads what it produced", async () => {
    const original = fileOf("receipt.png", "image/png", 4096);

    await uploadProof(original);

    expect(compressForUpload).toHaveBeenCalledWith(original);
    expect(mintProofUpload).toHaveBeenCalledWith("image/jpeg");
    const uploaded = (sent?.init.body as FormData).get("file") as File;
    expect(uploaded.type).toBe("image/jpeg");
    expect(uploaded.name).toBe("receipt.jpg");
  });

  it("reports a re-encode that failed as an upload that did not land", async () => {
    compressForUpload.mockRejectedValue(new Error("no canvas"));

    const result = await uploadProof(fileOf("receipt.png", "image/png", 4096));

    expect(result).toEqual({ error: UPLOAD_FAILED });
    expect(mintProofUpload).not.toHaveBeenCalled();
  });

  /**
   * The dangerous one, because getting it wrong SUCCEEDS.
   *
   * S3 ignores every field that appears after `file`, so a form built the other
   * way round uploads an object with none of its constraints attached — no key
   * restriction, no content-type pin, no size ceiling — and returns 204. And no
   * `Content-Type` header: `fetch` derives `multipart/form-data` plus the
   * boundary from the FormData body, and setting the header by hand omits the
   * boundary, which the store rejects outright.
   */
  it("appends every policy field before the file, and sets no Content-Type", async () => {
    await uploadProof(fileOf("receipt.jpg", "image/jpeg", 1024));

    const body = sent?.init.body as FormData;
    const keys = [...body.keys()];
    expect(keys[keys.length - 1]).toBe("file");
    for (const field of Object.keys(CREDENTIAL.fields)) {
      expect(keys.indexOf(field)).toBeLessThan(keys.indexOf("file"));
    }
    expect(sent?.init.headers).toBeUndefined();
  });

  it("reports a refused upload rather than a landed one", async () => {
    uploadOk = false;

    const result = await uploadProof(fileOf("receipt.jpg", "image/jpeg", 1024));

    expect(result).toEqual({ error: UPLOAD_FAILED });
  });

  it("reports a connection that died the same way", async () => {
    globalThis.fetch = vi.fn(() =>
      Promise.reject(new TypeError("Failed to fetch")),
    ) as unknown as typeof fetch;

    const result = await uploadProof(fileOf("receipt.jpg", "image/jpeg", 1024));

    expect(result).toEqual({ error: UPLOAD_FAILED });
  });

  /**
   * A mint that fails and an upload that fails are different steps, and saying
   * so is the difference between "try again" and "something is misconfigured".
   */
  it("names the step when the credential cannot be minted", async () => {
    mintProofUpload.mockResolvedValue({
      status: "error",
      message: "Uploads are not configured for this event.",
    });

    const result = await uploadProof(fileOf("receipt.jpg", "image/jpeg", 1024));

    expect(result).toEqual({
      error: "Uploads are not configured for this event.",
    });
    expect(sent).toBeNull();
  });

  it("falls back to its own words when the mint refuses silently", async () => {
    mintProofUpload.mockResolvedValue({ status: "error" });

    const result = await uploadProof(fileOf("receipt.jpg", "image/jpeg", 1024));

    expect(result).toEqual({
      error:
        "The document could not be attached, so the sale cannot be recorded. Try again.",
    });
  });
});
