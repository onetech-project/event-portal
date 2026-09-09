"use client";

import { BrowserQRCodeReader, type IScannerControls } from "@zxing/browser";
import {
  ChecksumException,
  FormatException,
  NotFoundException,
} from "@zxing/library";
import { useCallback, useEffect, useRef, useState } from "react";

/** What the scanner is currently doing, for the surface to render. */
export type ScannerState = "starting" | "scanning" | "failed";

/**
 * WHY the camera is not working, because the fixes are different.
 *
 * This used to be a single `denied` state and one card telling the operator to
 * allow camera access. Five of the six ways a camera fails are not a refusal,
 * so for five of them that card was advice that could not possibly work — most
 * cruelly on an insecure origin, where no browser will ever offer the
 * permission the card asks the operator to grant.
 */
export type ScannerFault =
  /** The operator (or a policy) refused the permission prompt. */
  | "permission"
  /** Plain HTTP on a LAN address: `navigator.mediaDevices` does not exist. */
  | "insecure"
  /** No camera at all, or none matching the rear-facing constraint. */
  | "missing"
  /** A camera exists but another application is holding it. */
  | "busy"
  /** Opened, then died mid-scan — unplugged, backgrounded, device revoked. */
  | "interrupted"
  | "unknown";

/**
 * zxing reports EVERY frame that did not contain a readable code through the
 * same error channel as a fatal one. Those three are the ordinary "nothing in
 * this frame" signals and arrive continuously; anything else killed the loop.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * MATCHED BY IDENTITY, NEVER BY NAME. A NAME TEST HERE BREAKS IN PRODUCTION
 * ONLY.
 *
 * These exceptions take their `name` from `new.target.name` (ts-custom-error),
 * so it is the CLASS's function name — and a production build renames the
 * class: in `.next` the definition reads `e.kind="NotFoundException"`, making
 * the name `"e"`. They also carry NO message, so there is nothing else for a
 * string test to catch.
 *
 * The old `/NotFound|Checksum|Format/` test therefore read every empty frame
 * as fatal the moment the bundle was minified, and killed the scanner on the
 * first frame with the camera still running — "The camera stopped" over a live
 * picture. `bun dev` is unminified, so it passed there and only there.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `@zxing/library` is a peer dependency of `@zxing/browser` and resolves to a
 * single copy, so `instanceof` compares against the very classes the reader
 * throws. `kind` is a static string literal, which no minifier rewrites and
 * which holds even if a second copy of the library ever gets installed — the
 * one way `instanceof` could quietly regress into this same bug.
 */
function isHarmlessFrameError(error: unknown): boolean {
  if (
    error instanceof NotFoundException ||
    error instanceof ChecksumException ||
    error instanceof FormatException
  ) {
    return true;
  }
  const kind = (error as { constructor?: { kind?: unknown } })?.constructor
    ?.kind;
  return (
    kind === "NotFoundException" ||
    kind === "ChecksumException" ||
    kind === "FormatException"
  );
}

/** Maps a thrown value onto the thing an operator can actually do about it. */
export function classifyScannerFault(error: unknown): ScannerFault {
  // zxing's play timeout rejects with the bare literal `false`, not an Error.
  if (error === false) return "interrupted";

  const name =
    error instanceof Error ? `${error.name} ${error.message}` : String(error);

  if (/NotAllowed|Permission|SecurityError/i.test(name)) return "permission";
  if (/NotFound|Overconstrained|DevicesNotFound/i.test(name)) return "missing";
  if (/NotReadable|TrackStart|AbortError/i.test(name)) return "busy";
  // The insecure-origin failure arrives as a TypeError from dereferencing an
  // undefined `navigator.mediaDevices`. Checked up front too, but a browser
  // that fails differently still lands here rather than on "allow access".
  if (/mediaDevices|getUserMedia/i.test(name)) return "insecure";
  return "unknown";
}

/** `stop()` can reject; a camera that fails to CLOSE is not an operator's problem. */
function stopQuietly(controls: IScannerControls | null): Promise<void> {
  // Typed `() => void`, but zxing REPLACES it with an async torch-disabling
  // version on any rear camera with a flash (`BrowserCodeReader` ~L762). On
  // Chromium that rejects with `UnknownError: setPhotoOptions failed` while the
  // track is ending — the source of the `unhandledRejection` in the server log
  // and of an error overlay thrown over a page that is working fine.
  return Promise.resolve(controls?.stop() as unknown).then(
    () => {},
    () => {},
  );
}

/**
 * Opens the camera and reports the first QR code it decodes.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT STARTS ON MOUNT. THERE IS NO TOGGLE.
 *
 * FR-146: an operator arrives at a live viewfinder rather than a button. The
 * press that used to sit here now lives one screen earlier — "SCAN TICKET NOW"
 * on the workspace home — so the camera opens as the result of an intent the
 * operator has already expressed.
 *
 * Failure is a FIRST-CLASS state. Since FR-147 removed manual entry, a camera
 * that will not open leaves the operator with no way to work at all, and the
 * surface has to say so — accurately — rather than showing an empty rectangle.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ## Three failures this shape exists to prevent, all of which happened
 *
 * **A CALLBACK REF, not `useRef`.** `decodeFromVideoDevice` falls back to a
 * video element it creates ITSELF when the one it is handed is falsy — 200×200
 * and never appended to the document (`BrowserCodeReader.createVideoElement`).
 * The camera then opens, frames decode, navigation works, and the operator sees
 * nothing at all, because the element being painted is not in the page. An
 * effect reading `ref.current` cannot distinguish "not attached yet" from
 * "attached", so the element is tracked as STATE and the effect simply does not
 * run until a real node exists.
 *
 * **The two StrictMode mounts must be SERIALISED, not merely awaited.** React
 * StrictMode mounts, runs effects, cleans up, and mounts again — and the ref
 * survives, so both runs share ONE video element. zxing's `controls.stop()`
 * ends in `cleanVideoSource`, which sets `video.srcObject = null`. So the first
 * run's stop, resolving late, nulls the stream the SECOND run has already
 * attached: a video with no source, painting nothing, while the promise
 * resolved so no failure card appears either. That is the blank viewfinder.
 * Each run therefore chains onto the previous one's TEARDOWN through a ref that
 * outlives the remount.
 *
 * **A dead scan loop must not look like a live one.** zxing reports a fatal
 * decode-loop error — the track ending mid-scan, a 0×0 capture — through the
 * SECOND parameter of the result callback, then disposes the stream. The start
 * promise resolved long ago, so the `.catch` below cannot fire. Reading only
 * the first parameter, as this hook did, meant the state stayed `scanning`
 * over a black rectangle and a caption still saying "Scan the visitor's ticket
 * QR code" — the operator waves badges at a camera that is gone, indefinitely,
 * with nothing on screen ever indicating a problem.
 *
 * ## Verify this in `next dev`, never in the acceptance build
 *
 * `bun run test:e2e` serves a PRODUCTION build, where StrictMode does not
 * double-invoke effects — so the remount bug is invisible to it by
 * construction. `E2E_DEV_SERVER=true` is what exercises it.
 */
export function useQrScanner(onDecode: (text: string) => void): {
  videoRef: (node: HTMLVideoElement | null) => void;
  state: ScannerState;
  fault: ScannerFault | null;
  /** Re-opens the camera. Failure used to be terminal; see `retry` below. */
  retry: () => void;
} {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [state, setState] = useState<ScannerState>("starting");
  const [fault, setFault] = useState<ScannerFault | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Stable identity, so attaching does not re-run on every render.
  const videoRef = useCallback((node: HTMLVideoElement | null) => {
    setVideo(node);
  }, []);

  /*
   * Failure was TERMINAL before this existed. The effect's only dependency was
   * the element, whose identity never changes, so nothing could ever re-run it:
   * an operator who dismissed the permission prompt by reflex, or whose camera
   * was held for a moment by another app, was stuck on a dead-end card whose
   * only escape was to leave the screen and press "SCAN TICKET NOW" again —
   * which the card did not mention.
   */
  const retry = useCallback(() => {
    setState("starting");
    setFault(null);
    setAttempt((n) => n + 1);
  }, []);

  // The effect must call the CURRENT callback, not the one captured when the
  // camera started. Written in an effect rather than during render —
  // `react-hooks/refs` refuses the latter, and rightly: a ref mutated while
  // rendering is invisible to React's scheduling.
  const handler = useRef(onDecode);
  useEffect(() => {
    handler.current = onDecode;
  });

  // The queue that outlives a StrictMode remount. Each run waits for the
  // previous run's teardown, so no discarded scanner can null the srcObject of
  // the one that replaced it.
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    if (!video) return;

    let cancelled = false;
    let controls: IScannerControls | null = null;

    const fail = (cause: ScannerFault) => {
      if (cancelled) return;
      setFault(cause);
      setState("failed");
    };

    const run = queue.current
      // A previous failure must not poison the chain — every later mount would
      // skip its own start and the camera would never open again.
      .catch(() => {})
      .then(async () => {
        if (cancelled) return;

        /*
         * Checked BEFORE zxing touches it. On an insecure origin — a booth
         * tablet pointed at `http://192.168.x.x` — `navigator.mediaDevices` is
         * undefined and the library throws a TypeError about reading
         * `getUserMedia`, which classifies fine but only after a confusing
         * detour. Naming it here is also the only way the surface can say the
         * one useful thing: no permission prompt is coming, use the HTTPS
         * address.
         */
        if (!navigator.mediaDevices?.getUserMedia) {
          fail("insecure");
          return;
        }

        const reader = new BrowserQRCodeReader();
        controls = await reader.decodeFromVideoDevice(
          undefined,
          video,
          (result, error) => {
            if (result) {
              // Stop on the FIRST decode. Without this the same badge decodes
              // on every frame and fires a burst of identical lookups at the
              // API.
              void stopQuietly(controls);
              handler.current(result.getText());
              return;
            }
            // Every frame without a code arrives here too; only a fatal one
            // means the loop is over and the stream already disposed.
            if (error && !isHarmlessFrameError(error)) {
              fail("interrupted");
            }
          },
        );

        if (cancelled) {
          await stopQuietly(controls);
          controls = null;
          return;
        }
        setState("scanning");
      })
      .catch((error: unknown) => {
        // An abort we caused by tearing down is not a refusal. Reporting it as
        // one is what put "the camera could not be opened" on screen during a
        // remount whose second attempt then succeeded.
        fail(classifyScannerFault(error));
      });

    queue.current = run;

    return () => {
      cancelled = true;
      // The NEXT run waits on this, not on the start. That ordering is the
      // whole fix: `stop()` nulls the shared element's srcObject, so it must
      // finish before anything else attaches a stream to it.
      queue.current = run
        .then(() => stopQuietly(controls))
        .then(() => {
          controls = null;
        });
    };
  }, [video, attempt]);

  return { videoRef, state, fault, retry };
}
