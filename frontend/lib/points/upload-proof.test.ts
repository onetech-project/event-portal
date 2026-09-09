import { beforeEach, describe, expect, it, mock } from "bun:test";

import { PROOF_MAX_BYTES } from "@/schema/points/transaction";

const mintProofUpload = mock();
mock.module("@/services/points/mint-upload", () => ({
  mintProofUpload: (...args: unknown[]) => mintProofUpload(...args),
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
  sent = null;
  uploadOk = true;
  globalThis.fetch = mock((url: string, init: RequestInit) => {
    sent = { url, init };
    return Promise.resolve({ ok: uploadOk } as Response);
  }) as unknown as typeof fetch;
});

describe("uploadProof", () => {
  it("mints a credential and reports the landed upload", async () => {
    const result = await uploadProof(fileOf("receipt.jpg", "image/jpeg", 1024));

    expect(mintProofUpload).toHaveBeenCalledWith("image/jpeg");
    expect(sent?.url).toBe(CREDENTIAL.url);
    expect(result).toEqual({
      proof: { uploadId: "upload-1", sizeBytes: 1024 },
    });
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
    globalThis.fetch = mock(() =>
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
