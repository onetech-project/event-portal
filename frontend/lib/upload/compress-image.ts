/**
 * Every image this application uploads, re-encoded in the browser (spec 029
 * FR-076, research R18).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT RUNS HERE BECAUSE THE BYTES ARE ONLY EVER HERE.
 *
 * Uploads go straight from the browser to the object store under a credential
 * minted for one object (Principle X, FR-092) — the API never holds the file,
 * so there is no server-side moment at which it could be re-encoded. That is
 * not a limitation to work around: routing images through the server is exactly
 * what the transfer exception exists to avoid.
 *
 * QUALITY, NOT SIZE. This is a re-encode at quality 0.7 and nothing else: the
 * pixel dimensions are untouched, so a proof stays as readable as the camera
 * made it (A-14). The 5 MB ceiling is checked at PICK time, on the original,
 * and is not moved by whatever this produces.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The platform does the work — `createImageBitmap` and a canvas — rather than a
 * library. JPEG at a quality number is precisely what canvas encodes, and the
 * alternative is a runtime dependency for a dozen lines.
 */

/** The re-encode's quality, fixed by FR-076. Not a setting: one number, stated once. */
export const COMPRESSION_QUALITY = 0.7;

/** Everything compressed becomes a JPEG, whatever was picked. */
export const COMPRESSED_TYPE = "image/jpeg";

/**
 * A re-encode that could not happen — a decode failure, a canvas the browser
 * would not give, an encoder that returned nothing.
 *
 * Its own type so each caller can turn it into ITS existing upload-failed
 * message rather than inventing a second vocabulary for the same event.
 */
export class ImageEncodeError extends Error {
  constructor(message = "The image could not be prepared for upload.") {
    super(message);
    this.name = "ImageEncodeError";
  }
}

/**
 * The two platform calls, injectable.
 *
 * happy-dom has no canvas and no `createImageBitmap`, so a unit test cannot
 * exercise the real ones — and the things worth pinning (the quality, the type,
 * the white fill, the orientation option) are all arguments rather than pixels.
 * The acceptance suite proves the real path by reading JPEG magic bytes back
 * out of the store after a PNG was chosen.
 */
export type EncoderDeps = {
  decode: (file: File) => Promise<ImageBitmap>;
  encode: (bitmap: ImageBitmap) => Promise<Blob>;
};

export async function compressForUpload(
  file: File,
  deps: EncoderDeps = platformEncoder,
): Promise<File> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await deps.decode(file);
  } catch (error) {
    throw new ImageEncodeError(
      error instanceof Error ? error.message : undefined,
    );
  }

  try {
    const blob = await deps.encode(bitmap);
    return new File([blob], jpegName(file.name), { type: COMPRESSED_TYPE });
  } catch (error) {
    throw new ImageEncodeError(
      error instanceof Error ? error.message : undefined,
    );
  } finally {
    // A bitmap holds decoded pixels — several times the file's size for a phone
    // photograph — until it is released or collected.
    bitmap.close?.();
  }
}

/** `receipt.png` → `receipt.jpg`; a name with no extension simply gains one. */
function jpegName(name: string): string {
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return `${stem}.jpg`;
}

const platformEncoder: EncoderDeps = {
  /*
    `imageOrientation: "from-image"` APPLIES the EXIF rotation, which is what
    keeps a sideways phone photograph the right way up. Without it the decoded
    bitmap is the sensor's orientation and the JPEG this writes has no EXIF to
    correct it — so a receipt photographed in portrait arrives on a member of
    staff's screen lying on its side, permanently.
  */
  decode: (file) => createImageBitmap(file, { imageOrientation: "from-image" }),

  encode: async (bitmap) => {
    const { width, height } = bitmap;
    const canvas = newCanvas(width, height);
    const context = canvas.getContext("2d") as
      OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (context === null) throw new ImageEncodeError();

    // WHITE FIRST. JPEG has no transparency, and an untouched canvas is
    // transparent black — so a PNG proof with a transparent background would
    // arrive as a black rectangle with the signature invisible on it.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0);

    if (canvas instanceof HTMLCanvasElement) {
      return await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new ImageEncodeError())),
          COMPRESSED_TYPE,
          COMPRESSION_QUALITY,
        );
      });
    }
    return await canvas.convertToBlob({
      type: COMPRESSED_TYPE,
      quality: COMPRESSION_QUALITY,
    });
  },
};

/**
 * An `OffscreenCanvas` where there is one — it encodes without touching the
 * document — and a detached `<canvas>` everywhere else. Safari only gained
 * `OffscreenCanvas` recently enough that a venue full of older phones would
 * otherwise fail to upload at all.
 */
function newCanvas(
  width: number,
  height: number,
): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas === "function") {
    return new OffscreenCanvas(width, height);
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}
