import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import QRCode from "qrcode";

import { clientAddressHeaders, config, type CLIENT_SUBNETS } from "./env";

/**
 * A Y4M video file showing one QR code, for Chromium's fake camera.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE SUITE HAS TO GENERATE VIDEO AT ALL.
 *
 * Spec 027 FR-147 removed manual code entry from every operator scan surface.
 * Until then these scenarios typed a code into a box; there is no box now, and
 * a suite that could no longer reach the flow would have quietly stopped
 * proving the most important thing the product does.
 *
 * Chromium's `--use-file-for-fake-video-capture` replaces the camera with a Y4M
 * file, so the browser really opens a "camera", the real zxing decoder really
 * decodes it, and the real navigation really happens. Nothing about the
 * application is mocked — only the lens it looks through.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * It has no unit test, deliberately: `__test__/` belongs to Playwright and the
 * unit runner does not look here. Its correctness is proved by the scenarios
 * that decode it — if the header geometry, the colour space or the quiet zone
 * were wrong, the scan would find nothing and those specs would fail. A fixture
 * that only a real run can validate is better left validated by a real run than
 * given a test that cannot execute.
 *
 * Y4M is the format for this because it is UNCOMPRESSED: a header, then raw
 * planar frames. No encoder, no ffmpeg, no binary dependency in a suite whose
 * whole toolchain is Bun.
 */
export async function writeQrVideo(code: string, path: string): Promise<string> {
  const size = 480;
  const frame = await qrLuma(code, size);

  mkdirSync(dirname(path), { recursive: true });

  // I420: a full-resolution luma plane, then two quarter-resolution chroma
  // planes. QR codes are black and white, so chroma is a constant 128 —
  // neutral, no colour cast — and only the luma plane carries the image.
  const chroma = Buffer.alloc((size / 2) * (size / 2), 128);

  // Several identical frames rather than one. A single-frame file can be
  // consumed before the page has finished attaching its decoder, which reads as
  // a camera that opened and saw nothing.
  const frames: Buffer[] = [];
  for (let i = 0; i < 60; i++) {
    frames.push(Buffer.from("FRAME\n"), frame, chroma, chroma);
  }

  writeFileSync(
    path,
    Buffer.concat([
      Buffer.from(`YUV4MPEG2 W${size} H${size} F25:1 Ip A1:1 C420\n`),
      ...frames,
    ]),
  );
  return path;
}

/**
 * The QR code as a luma plane: 0 for a dark module, 255 for a light one.
 *
 * Drawn from the module matrix rather than from a rendered PNG, so there is no
 * image decoding step and no second dependency. The quiet zone is not optional
 * — a QR touching the frame edge is unreadable, and the failure looks like a
 * broken camera rather than a missing margin.
 */
async function qrLuma(code: string, size: number): Promise<Buffer> {
  const qr = QRCode.create(code, { errorCorrectionLevel: "M" });
  const modules = qr.modules;
  const count = modules.size;

  const quiet = 4;
  const scale = Math.floor(size / (count + quiet * 2));
  const drawn = scale * (count + quiet * 2);
  const offset = Math.floor((size - drawn) / 2);

  // White everywhere, then the dark modules painted in.
  const luma = Buffer.alloc(size * size, 255);

  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (!modules.get(row, col)) continue;

      const top = offset + (row + quiet) * scale;
      const left = offset + (col + quiet) * scale;
      for (let y = top; y < top + scale; y++) {
        luma.fill(0, y * size + left, y * size + left + scale);
      }
    }
  }
  return luma;
}

/** Where a spec's generated videos live, kept out of the repo. */
export function qrVideoPath(name: string): string {
  return join(process.cwd(), "__test__", ".qr-video", `${name}.y4m`);
}

/**
 * A browser whose camera "sees" one ticket code.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT LAUNCHES ITS OWN BROWSER, AND IT HAS TO.
 *
 * The video path is a LAUNCH argument. `browser.newContext()` cannot change it
 * — the browser is already running by then — and `test.use({ launchOptions })`
 * is resolved before a scenario knows which ticket the server issued. Since the
 * code is baked into the picture, the browser has to be started after the code
 * exists.
 *
 * The caller closes it, with `closeBrowser` below. Returned as a pair rather
 * than a fixture so the ownership is visible at the call site.
 *
 * The video is deleted once the browser has gone. It is 20 MB of raw frames per
 * scenario, and before this nothing removed it: measured 2026-09-15, 2.7 GB had
 * accumulated in `.qr-video/`.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function browserSeeing(
  code: string,
  /**
   * The spec file this browser belongs to, so it presents an address from that
   * file's own range.
   *
   * REQUIRED, and not defaulted: a launched context is invisible to
   * `clientIdentity`, so without this it sends no `X-Forwarded-For` at all and
   * pools with every other launched context behind the runner's loopback
   * address — which the staff-login limit and the account lockout both count
   * against. See `clientAddressHeaders`.
   */
  spec: keyof typeof CLIENT_SUBNETS,
): Promise<{
  browser: Browser;
  page: Page;
}> {
  const path = qrVideoPath(code.replace(/[^A-Za-z0-9_-]/g, "_"));
  await writeQrVideo(code, path);

  const browser = await chromium.launch({
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-video-capture=${path}`,
    ],
  });
  browser.on("disconnected", () => rmSync(path, { force: true }));

  const context = await browser.newContext({
    baseURL: config.frontendURL,
    permissions: ["camera"],
    extraHTTPHeaders: clientAddressHeaders(spec),
  });
  return { browser, page: await context.newPage() };
}

/**
 * Closes a browser a scenario launched itself, keeping its trace.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `browser.close()` ALONE THROWS THE EVIDENCE AWAY.
 *
 * Playwright records a trace for every context created during a scenario, this
 * one included, and collects it in a hook that runs when the CONTEXT closes.
 * Closing the browser tears its contexts down without running that hook, so
 * `trace: "retain-on-failure"` retained nothing: the page snapshots, console and
 * network of the one browser that failed never reached the report.
 *
 * Measured 2026-09-15: a gate scan timed out in a full run, and its trace held
 * only the runner's own steps — no DOM, no console, no screenshot. The failure
 * could not be reproduced in 22 isolated runs or a second full run, so that
 * missing trace was the only record it would ever have had.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function closeBrowser(browser: Browser): Promise<void> {
  for (const context of browser.contexts()) await context.close();
  await browser.close();
}
