"use client";

import { BrowserQRCodeReader, type IScannerControls } from "@zxing/browser";
import {
  ChecksumException,
  FormatException,
  NotFoundException,
} from "@zxing/library";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * What the scanner is currently doing, for the surface to render.
 *
 * `idle` is the state this hook used to have no way of being in. It means the
 * camera is CLOSED and nothing has been asked of the browser yet — the surface
 * shows its prompt and its button, and the press is what leaves this state.
 */
export type ScannerState = "idle" | "starting" | "scanning" | "failed";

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
 * IT DOES NOT START ON MOUNT ANY MORE, AND THE REASON IS CHROME'S MEMORY.
 *
 * This hook used to open the camera the moment a video element appeared, on a
 * screen the operator reached by following a link. The press was one screen
 * earlier, so the browser was asked for the camera during a page the operator
 * had not yet looked at.
 *
 * **Chrome persists a camera refusal per origin, permanently.** Safari and
 * Firefox forget after the tab closes; Chrome does not. So one reflex dismissal
 * on an Android handset — or three, which is where Chrome's own auto-embargo
 * lands — puts the origin on the block list for good, and every later
 * `getUserMedia` rejects with `NotAllowedError` and NO PROMPT AT ALL. Measured
 * 2026-09-11: the same build prompted normally on iOS and was silently refused
 * on Android Chrome, on a device that had dismissed the prompt once.
 *
 * A prompt that arrives unasked is exactly the one people dismiss. So the ask
 * is now anchored to the press: `start()` is called from the operator's own tap
 * on "SCAN TICKET NOW", within the transient-activation window, on a screen
 * whose whole content is that one button.
 *
 * **`start()` MUST be reached from a user gesture.** Not because Chrome refuses
 * otherwise — it does not require one for the camera — but because a browser
 * that DOES require one (iOS WebViews, in-app browsers) is the case this shape
 * exists to keep working, and because a prompt the operator asked for is the
 * one they grant.
 *
 * THE ONE EXCEPTION IS DELIBERATE, AND IT IS OPT-IN. `resumeWhenGranted` opens
 * the camera without a press when `navigator.permissions` already reports
 * `granted`. That cannot produce a prompt — there is nothing left to ask — so
 * it cannot train a dismissal.
 *
 * Its one caller today is a BOUNCE-BACK: a refused scan returns the operator to
 * the workspace home mid-scan, so the intent to scan is not stale. No workspace
 * resumes on a clean arrival any more (spec 028 FR-146, 2026-09-14): the till,
 * the booth and now the gate all end a successful action in a confirmation that
 * dismisses itself, and landing that on a live viewfinder drops the operator
 * somewhere they did not ask to be. The caller knows which kind of arrival it
 * is; this hook does not.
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
export function useQrScanner(
  onDecode: (text: string) => void,
  options?: {
    /**
     * Open the camera on mount when the permission is ALREADY granted, with no
     * press. Off by default — see the note above on why the till and the booth
     * want the button and the gate does not.
     */
    resumeWhenGranted?: boolean;
    /**
     * Whether a decoded code should be ACTED ON (spec 028 FR-274).
     *
     * Consulted for every decoded frame BEFORE the camera stops. A code it
     * rejects is dropped and scanning simply continues, so a surface can ignore
     * the QR it has just refused — still held up in front of the lens — without
     * ending up with a stopped camera behind a live-looking viewfinder. Omitted,
     * every code is accepted, which is the behaviour this hook always had.
     *
     * Read through a ref, like `onDecode`: a fresh predicate on every render
     * must not restart the camera.
     */
    accept?: (text: string) => boolean;
  },
): {
  videoRef: (node: HTMLVideoElement | null) => void;
  state: ScannerState;
  fault: ScannerFault | null;
  /**
   * Opens the camera. CALL THIS FROM A USER GESTURE — it is both the first
   * start and the retry, because a failed attempt and a first attempt need
   * exactly the same thing and two entry points would drift.
   */
  start: () => void;
  /** Closes the camera and returns to `idle`, releasing the device. */
  stop: () => void;
} {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [state, setState] = useState<ScannerState>("idle");
  const [fault, setFault] = useState<ScannerFault | null>(null);
  /*
   * ZERO MEANS "NOT ASKED FOR", not "first attempt".
   *
   * The effect below returns early on 0, which is the whole of the idle state:
   * no constraint is built, no permission is queried, and `navigator` is not
   * touched. Every start — the first press, a retry, a resume after `stop()` —
   * is a bump, so the effect re-runs and the previous run tears down first.
   */
  const [attempt, setAttempt] = useState(0);
  // Read into a primitive, because the options object is a fresh literal on
  // every render and would re-run the effect below forever as a dependency.
  const resumeWhenGranted = options?.resumeWhenGranted ?? false;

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
  const start = useCallback(() => {
    setState("starting");
    setFault(null);
    setAttempt((n) => n + 1);
  }, []);

  /*
   * Closing is a STATE CHANGE now, not a navigation, so the camera has to be
   * released explicitly. It used to be released by unmounting: the close
   * control was a link to the workspace home, and the effect's cleanup ran
   * because the whole screen went away. Inline, nothing unmounts — and a
   * viewfinder the operator dismissed while the camera light stays on is both a
   * surprise and a device another app cannot open.
   *
   * Setting `attempt` back to 0 is what does it: the dependency changes, the
   * effect tears the previous run down, and the run that replaces it returns
   * early.
   */
  const stop = useCallback(() => {
    setState("idle");
    setFault(null);
    setAttempt(0);
  }, []);

  /*
   * The one start that is not a press (spec 027 FR-146, revised 2026-09-11).
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `granted` IS THE ONLY STATE THIS MAY ACT ON.
   *
   * An operator whose scan was just refused is mid-scan; making them press
   * again to reopen the camera costs a tap per refusal. When the permission is
   * ALREADY granted there is no prompt left to show, so opening the camera here
   * cannot produce the unbidden dialog this whole change exists to stop. (It
   * used to serve the gate's arrival as well, until spec 028 FR-146.)
   *
   * `prompt`, `denied` and "the query failed" all fall through to the button.
   * `denied` especially: that is the Chrome-persisted block, and asking again
   * without a press just fails silently — the surface must explain it instead.
   *
   * Safari does not support `{ name: "camera" }` and throws a TypeError from
   * `query` SYNCHRONOUSLY, which is why the call is wrapped rather than merely
   * having a `.catch`. iOS therefore always shows the button, which is the
   * conservative answer and the one that browser wants anyway.
   * ───────────────────────────────────────────────────────────────────────────
   */
  useEffect(() => {
    if (!resumeWhenGranted) return;

    let cancelled = false;
    try {
      void navigator.permissions
        ?.query({ name: "camera" as PermissionName })
        .then((status) => {
          // Not a synchronous setState in an effect body — this resolves in a
          // later task, so it does not cascade a render.
          if (!cancelled && status.state === "granted") start();
        })
        .catch(() => {});
    } catch {
      // No Permissions API, or a name it does not know. The button stands.
    }
    return () => {
      cancelled = true;
    };
  }, [resumeWhenGranted, start]);

  // The effect must call the CURRENT callback, not the one captured when the
  // camera started. Written in an effect rather than during render —
  // `react-hooks/refs` refuses the latter, and rightly: a ref mutated while
  // rendering is invisible to React's scheduling.
  const handler = useRef(onDecode);
  const accept = useRef(options?.accept);
  useEffect(() => {
    handler.current = onDecode;
    accept.current = options?.accept;
  });

  // The queue that outlives a StrictMode remount. Each run waits for the
  // previous run's teardown, so no discarded scanner can null the srcObject of
  // the one that replaced it.
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    /*
     * `attempt === 0` IS the idle state, and it is a SEPARATE condition from
     * the element being absent.
     *
     * Both are false at rest, so one test would look like it covered the other.
     * They come apart on the way back: `stop()` zeroes `attempt` and the
     * surface then unmounts the video, so for one commit the element is still
     * attached with nothing asked for. Reading only `video` would reopen the
     * camera the operator just closed.
     *
     * The press does not have to conjure the element in time. `start()` leaves
     * `idle`, the surface renders the video, the callback ref reports it, and
     * this effect runs on the render after that — two commits, single-digit
     * milliseconds, comfortably inside the transient-activation window a
     * gesture-gated browser measures.
     */
    if (!video || attempt === 0) return;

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
          (result, error, loop) => {
            if (result) {
              const text = result.getText();
              // A code the surface does not want is DROPPED, not acted on, and
              // the camera keeps running (FR-274). Checked BEFORE the stop below:
              // after it, ignoring the code would leave a dead camera behind a
              // viewfinder that still looks live.
              if (accept.current && !accept.current(text)) return;
              // Stop on the FIRST decode. Without this the same badge decodes
              // on every frame and fires a burst of identical lookups at the
              // API.
              //
              // Through the LOOP's controls, not the awaited ones: zxing runs
              // its first frame before `decodeFromVideoDevice` resolves, so a
              // QR already in frame arrives here while `controls` is still null.
              void stopQuietly(loop ?? controls);
              handler.current(text);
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

  return { videoRef, state, fault, start, stop };
}
