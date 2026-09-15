import { beforeEach, describe, expect, it, mock } from "bun:test";

const mintBrandUpload = mock();
const attachBrandAsset = mock();
mock.module("@/services/event/brand-upload", () => ({
  mintBrandUpload: (...args: unknown[]) => mintBrandUpload(...args),
  attachBrandAsset: (...args: unknown[]) => attachBrandAsset(...args),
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

function image(): File {
  return new File(["x"], "banner.png", { type: "image/png" });
}

const realFetch = globalThis.fetch;
beforeEach(() => {
  mintBrandUpload
    .mockReset()
    .mockResolvedValue({ status: "success", credential: CREDENTIAL });
  attachBrandAsset.mockReset().mockResolvedValue({ status: "success" });
  globalThis.fetch = mock(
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
      "image/png",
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

    const [, init] = (globalThis.fetch as unknown as ReturnType<typeof mock>)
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
    globalThis.fetch = mock(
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
    globalThis.fetch = mock(async () => {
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
});

globalThis.fetch = realFetch;
