import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  COMPRESSED_TYPE,
  COMPRESSION_QUALITY,
  ImageEncodeError,
  compressForUpload,
} from "./compress-image";

/*
  happy-dom has neither `createImageBitmap` nor a canvas, so the two platform
  calls are injected. What is worth pinning here is not pixels — it is the
  ARGUMENTS: the quality, the type, the orientation option and the white fill
  are each a one-character change away from being wrong in a way no screenshot
  would show. The real encoder is proven by the acceptance suite, which reads
  JPEG magic bytes back out of the object store after a PNG was chosen.
*/

function pngFile(name = "receipt.png"): File {
  return new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], name, {
    type: "image/png",
  });
}

/** A bitmap stand-in that records whether it was released. */
function fakeBitmap() {
  const close = vi.fn();
  return {
    bitmap: { width: 800, height: 600, close } as unknown as ImageBitmap,
    close,
  };
}

describe("compressForUpload", () => {
  it("re-encodes to JPEG at quality 0.7, renaming the file", async () => {
    const { bitmap } = fakeBitmap();
    const encode = vi.fn(
      async () => new Blob(["jpeg"], { type: COMPRESSED_TYPE }),
    );

    const out = await compressForUpload(pngFile(), {
      decode: async () => bitmap,
      encode,
    });

    expect(COMPRESSION_QUALITY).toBe(0.7);
    expect(COMPRESSED_TYPE).toBe("image/jpeg");
    expect(out.type).toBe("image/jpeg");
    expect(out.name).toBe("receipt.jpg");
    expect(encode).toHaveBeenCalledWith(bitmap);
  });

  it("names a file that had no extension", async () => {
    const { bitmap } = fakeBitmap();

    const out = await compressForUpload(pngFile("scan"), {
      decode: async () => bitmap,
      encode: async () => new Blob([], { type: COMPRESSED_TYPE }),
    });

    expect(out.name).toBe("scan.jpg");
  });

  it("releases the decoded bitmap, which is several times the file's size", async () => {
    const { bitmap, close } = fakeBitmap();

    await compressForUpload(pngFile(), {
      decode: async () => bitmap,
      encode: async () => new Blob([], { type: COMPRESSED_TYPE }),
    });

    expect(close).toHaveBeenCalled();
  });

  // A failure at either step is the same event to the person uploading, and
  // each flow words it with its own existing message.
  it("reports a decode failure as an ImageEncodeError", async () => {
    const attempt = compressForUpload(pngFile(), {
      decode: async () => {
        throw new Error("unsupported image");
      },
      encode: async () => new Blob([]),
    });

    await expect(attempt).rejects.toBeInstanceOf(ImageEncodeError);
  });

  it("reports an encoder failure as an ImageEncodeError, and still releases the bitmap", async () => {
    const { bitmap, close } = fakeBitmap();

    const attempt = compressForUpload(pngFile(), {
      decode: async () => bitmap,
      encode: async () => {
        throw new Error("no canvas");
      },
    });

    await expect(attempt).rejects.toBeInstanceOf(ImageEncodeError);
    expect(close).toHaveBeenCalled();
  });
});

describe("the platform encoder", () => {
  /*
    The real `decode` and `encode` cannot run here, so what this checks is the
    SHAPE of the calls the module makes — read from its source. Crude, and it
    catches exactly the regressions that matter: dropping the orientation
    option turns every sideways phone photograph on its side permanently, and
    dropping the white fill turns a transparent PNG into a black rectangle.
  */
  it("applies the image's own orientation and fills white before drawing", async () => {
    const source = await readFile(
      join(import.meta.dirname, "compress-image.ts"),
      "utf-8",
    );

    expect(source).toContain('imageOrientation: "from-image"');
    expect(source).toContain('context.fillStyle = "#ffffff"');
    expect(source.indexOf("fillRect")).toBeLessThan(
      source.indexOf("drawImage"),
    );
  });
});
