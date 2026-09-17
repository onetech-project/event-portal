/**
 * Image fixtures the suite uploads.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A FIXTURE HAS TO BE A REAL IMAGE NOW, AND IT DID NOT USED TO BE.
 *
 * Until spec 029 the browser forwarded whatever bytes it was handed, so a
 * hand-written 1x1 stub sufficed — the store only ever sniffed the first few
 * bytes. FR-076 makes the browser DECODE and re-encode every photo-type upload,
 * and Chromium refuses the old stub outright: "The source image could not be
 * decoded", which surfaces as an upload that failed rather than as a bad
 * fixture. Measured 2026-09-16, in the banner-on-create scenario.
 *
 * So the fixture below is a genuine PNG: 64x64, and TRANSPARENT in one corner,
 * because JPEG has no alpha and an image that arrives black rather than white
 * is exactly what the encoder's white fill exists to prevent.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const PNG_64 =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAaUlEQVR42u3QMREAMAgEsBeCpwqvqCKhM1yGGEhunXy8zSJAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgTM15PaU/C1qBC4AAAAAElFTkSuQmCC";

/** Those bytes, as a browser file picker takes them. */
export function pngFixture(name: string) {
  return { name, mimeType: "image/png", buffer: Buffer.from(PNG_64, "base64") };
}

/**
 * A real 64x64 JPEG — what a BROWSER sends after FR-076's re-encode.
 *
 * It exists so an API-arranged claim leaves the object store holding what a
 * claim made through the browser would leave there. Uploading PNG bytes under
 * a JPEG content type would arrange a state the product cannot produce, and the
 * staff scenario that reads a proof back would then be asserting against the
 * fixture rather than against the feature.
 */
export const JPEG_64 =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCABAAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAIH/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AnQENCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAf/9k=";
