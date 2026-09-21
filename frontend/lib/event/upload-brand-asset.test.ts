import { beforeEach, describe, expect, it, vi } from "vitest";

const mintBrandUpload = vi.hoisted(() => vi.fn());
const attachBrandAsset = vi.hoisted(() => vi.fn());
vi.mock("@/services/event/brand-upload", () => ({
  mintBrandUpload: (...args: unknown[]) => mintBrandUpload(...args),
  attachBrandAsset: (...args: unknown[]) => attachBrandAsset(...args),
}));

/*
  The re-encode is STUBBED because happy-dom has no canvas. Its own behaviour is
  pinned in `lib/upload/compress-image.test.ts`; what matters HERE is which kind
  goes through it — a banner does, a logo must not (FR-077).
*/
const compressForUpload = vi.fn();
vi.mock("@/lib/upload/compress-image", () => ({
  compressForUpload: (...args: unknown[]) => compressForUpload(...args),
  ImageEncodeError: class ImageEncodeError extends Error {},
}));

const { uploadBrandImage, BRAND_UPLOAD_FAILED } =
  await import("./upload-brand-asset");

const CREDENTIAL = {
  upload_id: "up-1",
  url: "https://store.example/bucket",
  fields: { key: "brand/e1.png", policy: "p", signature: "s" },
  expires_at: "2026-09-12T00:00:00Z",
  max_bytes: 5242880,
};

function image(name = "banner.png"): File {
  return new File(["x"], name, { type: "image/png" });
}

const realFetch = globalThis.fetch;
beforeEach(() => {
  mintBrandUpload
    .mockReset()
    .mockResolvedValue({ status: "success", credential: CREDENTIAL });
  attachBrandAsset.mockReset().mockResolvedValue({ status: "success" });
  compressForUpload
    .mockReset()
    .mockImplementation(
      async () => new File(["j"], "banner.jpg", { type: "image/jpeg" }),
    );
  globalThis.fetch = vi.fn(
    async () => new Response("", { status: 204 }),
  ) as never;
});

describe("uploadBrandImage", () => {
  it("mints, pushes the bytes to the store, then claims the upload", async () => {
    const result = await uploadBrandImage(
      image(),
      "e1",
      "super-admin",
      "banner",
    );

    expect(result).toEqual({ ok: true });
    expect(mintBrandUpload).toHaveBeenCalledWith(
      "e1",
      "super-admin",
      "banner",
      // A banner is re-encoded first, so the credential is pinned to JPEG.
      "image/jpeg",
    );
    expect(attachBrandAsset).toHaveBeenCalledWith(
      "e1",
      "super-admin",
      "banner",
      "up-1",
      1,
    );
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * THE WORKSPACE PICKS THE ROUTE (FR-245), and it is the ACTIONS that hold the
   * two shapes — this asserts the choice is PASSED THROUGH rather than
   * defaulted here. `auth.Authorize` fails CLOSED, so a request to the wrong
   * route is refused outright.
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("passes the workspace through to both halves", async () => {
    await uploadBrandImage(image(), "e1", "admin", "logo");

    expect(mintBrandUpload).toHaveBeenCalledWith(
      "e1",
      "admin",
      "logo",
      "image/png",
    );
    expect(attachBrandAsset).toHaveBeenCalledWith(
      "e1",
      "admin",
      "logo",
      "up-1",
      1,
    );
  });

  /**
   * The store's POST is a form whose POLICY FIELDS must all precede `file` — S3
   * ignores anything after it, so a form built the other way round uploads an
   * object with no key restriction, no content-type pin and no size ceiling,
   * and SUCCEEDS.
   */
  it("appends every policy field before the file", async () => {
    await uploadBrandImage(image(), "e1", "super-admin", "banner");

    const [, init] = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>)
      .mock.calls[0] as [string, { body: FormData }];
    const keys = [...init.body.keys()];

    expect(keys[keys.length - 1]).toBe("file");
    expect(keys.slice(0, -1).sort()).toEqual(["key", "policy", "signature"]);
  });

  /**
   * Claiming an upload whose object never landed would make the banner a live
   * row pointing at nothing, and the guest page would render a broken image
   * rather than none.
   */
  it("does not claim the upload when the push to the store failed", async () => {
    globalThis.fetch = vi.fn(
      async () => new Response("no", { status: 403 }),
    ) as never;

    const result = await uploadBrandImage(
      image(),
      "e1",
      "super-admin",
      "banner",
    );

    expect(result).toEqual({ ok: false, error: BRAND_UPLOAD_FAILED });
    expect(attachBrandAsset).not.toHaveBeenCalled();
  });

  it("does not report success when the push threw", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("network down");
    }) as never;

    const result = await uploadBrandImage(
      image(),
      "e1",
      "super-admin",
      "banner",
    );

    expect(result).toEqual({ ok: false, error: BRAND_UPLOAD_FAILED });
    expect(attachBrandAsset).not.toHaveBeenCalled();
  });

  it("does not push anything when the credential was refused", async () => {
    mintBrandUpload.mockResolvedValue({
      status: "error",
      message: "Image uploads are not configured.",
    });

    const result = await uploadBrandImage(
      image(),
      "e1",
      "super-admin",
      "banner",
    );

    expect(result).toEqual({
      ok: false,
      error: "Image uploads are not configured.",
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  /** A claim that failed is not a banner, whatever the store now holds. */
  it("reports failure when the claim was refused", async () => {
    attachBrandAsset.mockResolvedValue({
      status: "error",
      message: "That event no longer exists.",
    });

    const result = await uploadBrandImage(
      image(),
      "e1",
      "super-admin",
      "banner",
    );

    expect(result).toEqual({
      ok: false,
      error: "That event no longer exists.",
    });
  });

  /*
    FR-076 and FR-077, the pair that has to be read together: a banner is a
    photograph and a re-encode is invisible on it, while a logo is usually a
    transparent PNG — and JPEG has no transparency, so compressing one would put
    a white rectangle behind an organiser's mark everywhere it appears.
  */
  it("re-encodes a banner before minting", async () => {
    const chosen = image();

    await uploadBrandImage(chosen, "e1", "super-admin", "banner");

    expect(compressForUpload).toHaveBeenCalledWith(chosen);
    const body = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0][1].body as FormData;
    expect((body.get("file") as File).type).toBe("image/jpeg");
  });

  it("leaves a logo in the format it was chosen in", async () => {
    const chosen = image("logo.png");

    await uploadBrandImage(chosen, "e1", "super-admin", "logo");

    expect(compressForUpload).not.toHaveBeenCalled();
    expect(mintBrandUpload).toHaveBeenCalledWith(
      "e1",
      "super-admin",
      "logo",
      "image/png",
    );
    const body = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0][1].body as FormData;
    expect((body.get("file") as File).type).toBe("image/png");
    expect((body.get("file") as File).name).toBe("logo.png");
  });

  it("reports a banner whose re-encode failed as an upload that did not land", async () => {
    compressForUpload.mockRejectedValue(new Error("no canvas"));

    const result = await uploadBrandImage(
      image(),
      "e1",
      "super-admin",
      "banner",
    );

    expect(result).toEqual({ ok: false, error: BRAND_UPLOAD_FAILED });
    expect(mintBrandUpload).not.toHaveBeenCalled();
  });
});

globalThis.fetch = realFetch;
