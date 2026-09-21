import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { NotFoundException } from "@zxing/library";

const decodeFromVideoDevice = vi.hoisted(() => vi.fn());
const stop = vi.hoisted(() => vi.fn());

vi.mock("@zxing/browser", () => ({
  BrowserQRCodeReader: class {
    decodeFromVideoDevice = (...args: unknown[]) =>
      decodeFromVideoDevice(...args);
  },
}));

const { useQrScanner, classifyScannerFault } = await import("./useQrScanner");

/**
 * A camera the browser is willing to offer. The hook now refuses to even call
 * zxing when `navigator.mediaDevices` is absent, because that absence means an
 * insecure origin — and there the old code told the operator to grant a
 * permission the browser will never offer.
 */
function withCamera() {
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia: vi.fn() },
    configurable: true,
  });
}

/**
 * What `navigator.permissions` will say about the camera.
 *
 * `prompt` by default, which is the state that requires a press — so every
 * scenario below opens the camera explicitly and none of them depend on the
 * auto-resume path firing or not firing by accident.
 */
let permission: PermissionState = "prompt";
function withPermission(state: PermissionState) {
  permission = state;
  Object.defineProperty(navigator, "permissions", {
    value: { query: vi.fn(() => Promise.resolve({ state: permission })) },
    configurable: true,
  });
}

beforeEach(() => {
  stop.mockReset();
  decodeFromVideoDevice.mockReset();
  withCamera();
  withPermission("prompt");
});
afterEach(() => vi.restoreAllMocks());

/**
 * Attaches a real <video>, the way React does when the element mounts.
 *
 * The hook takes a CALLBACK ref rather than a `useRef` object, because zxing
 * silently falls back to a detached 200×200 element of its own when handed a
 * falsy one — the camera opens, frames decode, and the operator sees nothing.
 */
function attach(videoRef: (node: HTMLVideoElement | null) => void) {
  act(() => videoRef(document.createElement("video")));
}

/**
 * What the surface does when the operator presses "SCAN TICKET NOW".
 *
 * The order is the real one: `start()` leaves `idle`, and the video element is
 * mounted by the render that follows. Attaching first would test a sequence the
 * component cannot produce — the element only exists once the surface has left
 * the idle view.
 */
function press(result: {
  current: {
    start: () => void;
    videoRef: (node: HTMLVideoElement | null) => void;
  };
}) {
  act(() => result.current.start());
  attach(result.current.videoRef);
}

describe("useQrScanner", () => {
  /**
   * It opens on a press, and hands zxing OUR element.
   *
   * The callback ref exists because `decodeFromVideoDevice` silently falls back
   * to a detached 200×200 element of its own when handed a falsy one — the
   * camera opens, frames decode, navigation works, and the operator sees
   * nothing at all. `useQrScanner.gesture.test.ts` covers WHEN it may open.
   */
  it("opens the camera on the operator's press", async () => {
    decodeFromVideoDevice.mockResolvedValue({ stop });

    const { result } = renderHook(() => useQrScanner(vi.fn()));
    press(result);

    await waitFor(() => expect(result.current.state).toBe("scanning"));
    expect(decodeFromVideoDevice).toHaveBeenCalledTimes(1);
    // Our element, never a fallback.
    expect(decodeFromVideoDevice.mock.calls[0][1]).toBeInstanceOf(
      HTMLVideoElement,
    );
  });

  /**
   * The state FR-147 made load-bearing. With manual entry removed, a camera
   * that will not open leaves the operator unable to work at all — so the
   * surface has to be able to SAY that, which means the hook has to report it.
   */
  it("reports a refused camera as its own state", async () => {
    decodeFromVideoDevice.mockRejectedValue(new Error("NotAllowedError"));

    const { result } = renderHook(() => useQrScanner(vi.fn()));
    press(result);

    await waitFor(() => expect(result.current.state).toBe("failed"));
    expect(result.current.fault).toBe("permission");
  });

  /**
   * Six ways to fail, one message. Every one of them used to render "allow
   * camera access for this site", which is right for exactly one — and on an
   * insecure origin is advice that CANNOT be followed, because no browser
   * offers that permission over plain http.
   */
  it.each([
    [new DOMException("denied", "NotAllowedError"), "permission"],
    [new DOMException("no device", "NotFoundError"), "missing"],
    [new DOMException("no match", "OverconstrainedError"), "missing"],
    [new DOMException("in use", "NotReadableError"), "busy"],
    [
      new TypeError(
        "Cannot read properties of undefined (reading 'getUserMedia')",
      ),
      "insecure",
    ],
    // zxing's play timeout rejects with the bare literal `false`, not an Error.
    [false, "interrupted"],
    [new Error("something else"), "unknown"],
  ] as const)("tells apart %o", (thrown, expected) => {
    expect(classifyScannerFault(thrown)).toBe(expected);
  });

  /**
   * The insecure-origin case, which is the one a booth tablet on a LAN address
   * actually hits. Reported WITHOUT asking zxing, because there is no prompt
   * coming and the surface has to be able to say so.
   */
  it("names an insecure origin instead of blaming the permission", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: undefined,
      configurable: true,
    });

    const { result } = renderHook(() => useQrScanner(vi.fn()));
    press(result);

    await waitFor(() => expect(result.current.fault).toBe("insecure"));
    expect(decodeFromVideoDevice).not.toHaveBeenCalled();
  });

  /**
   * THE SILENT ONE. zxing reports a fatal decode-loop error — the track ending
   * mid-scan, the phone backgrounded, another app seizing the device — through
   * the SECOND callback parameter, then disposes the stream. The start promise
   * resolved long ago, so no `.catch` can fire. Reading only the first
   * parameter left `state` at "scanning" over a black rectangle, under a
   * caption still inviting the operator to scan. Nothing on screen ever changed.
   */
  it("notices the scan loop dying under a viewfinder that still looks live", async () => {
    let emit: ((r: unknown, e?: unknown) => void) | undefined;
    decodeFromVideoDevice.mockImplementation(
      (_d: unknown, _v: unknown, cb: (r: unknown, e?: unknown) => void) => {
        emit = cb;
        return Promise.resolve({ stop });
      },
    );

    const { result } = renderHook(() => useQrScanner(vi.fn()));
    press(result);
    await waitFor(() => expect(result.current.state).toBe("scanning"));

    act(() =>
      emit?.(undefined, new DOMException("track ended", "InvalidStateError")),
    );

    await waitFor(() => expect(result.current.state).toBe("failed"));
    expect(result.current.fault).toBe("interrupted");
  });

  /**
   * The other half of that: zxing pushes an error for EVERY frame that held no
   * code. Treating those as fatal would kill the scanner the instant it was
   * pointed at anything that is not a QR code — which is most of the time.
   */
  it("keeps scanning through frames that simply held no code", async () => {
    let emit: ((r: unknown, e?: unknown) => void) | undefined;
    decodeFromVideoDevice.mockImplementation(
      (_d: unknown, _v: unknown, cb: (r: unknown, e?: unknown) => void) => {
        emit = cb;
        return Promise.resolve({ stop });
      },
    );

    const { result } = renderHook(() => useQrScanner(vi.fn()));
    press(result);
    await waitFor(() => expect(result.current.state).toBe("scanning"));

    act(() => {
      // A REAL exception, which is what zxing hands the callback. This used to
      // be a plain Error with `name` assigned by hand — the one property a
      // production build does not preserve, so the fake could never fail the
      // way the shipped code did.
      const notFound = NotFoundException.getNotFoundInstance();
      emit?.(undefined, notFound);
      emit?.(undefined, notFound);
    });

    expect(result.current.state).toBe("scanning");
    expect(result.current.fault).toBeNull();
  });

  /**
   * The same frame, as a PRODUCTION build delivers it.
   *
   * zxing's exceptions get their `name` from `new.target.name` (ts-custom-error),
   * so the name is the CLASS's function name — and the minifier renames the
   * class. In `.next` the definition reads `e.kind="NotFoundException"`, so the
   * name is `"e"`. Matching on `name` therefore classifies every empty frame as
   * fatal in a production build and in a production build ONLY: `bun dev` is
   * unminified and passes.
   *
   * The test above cannot catch this, because it BUILDS its error by hand and
   * assigns the very property the minifier destroys.
   */
  it("keeps scanning when the build has minified zxing's class names", async () => {
    let emit: ((r: unknown, e?: unknown) => void) | undefined;
    decodeFromVideoDevice.mockImplementation(
      (_d: unknown, _v: unknown, cb: (r: unknown, e?: unknown) => void) => {
        emit = cb;
        return Promise.resolve({ stop });
      },
    );

    const { result } = renderHook(() => useQrScanner(vi.fn()));
    press(result);
    await waitFor(() => expect(result.current.state).toBe("scanning"));

    act(() => {
      // The real thing: zxing constructs it with NO message, so `name` is the
      // only identifying text there is — and it is the part that gets renamed.
      const notFound = NotFoundException.getNotFoundInstance();
      Object.defineProperty(notFound, "name", {
        value: "e",
        configurable: true,
      });
      emit?.(undefined, notFound);
      emit?.(undefined, notFound);
    });

    expect(result.current.state).toBe("scanning");
    expect(result.current.fault).toBeNull();
  });

  /**
   * Failure was TERMINAL. The effect's only dependency was the video element,
   * whose identity never changes, so nothing could re-run it — an operator who
   * hit "Block" by reflex was stranded until they left the screen entirely.
   */
  it("can open the camera again after a failure", async () => {
    decodeFromVideoDevice.mockRejectedValueOnce(new Error("NotAllowedError"));

    const { result } = renderHook(() => useQrScanner(vi.fn()));
    press(result);
    await waitFor(() => expect(result.current.state).toBe("failed"));

    decodeFromVideoDevice.mockResolvedValue({ stop });
    act(() => result.current.start());

    await waitFor(() => expect(result.current.state).toBe("scanning"));
    expect(result.current.fault).toBeNull();
    expect(decodeFromVideoDevice).toHaveBeenCalledTimes(2);
  });

  /**
   * `stop()` is typed `() => void`, but zxing REPLACES it with an async
   * torch-disabling version on any rear camera with a flash. On Chromium that
   * rejects with `UnknownError: setPhotoOptions failed` as the track ends —
   * the `unhandledRejection` in the server log, and an error overlay thrown
   * over a page that is working perfectly. The scan itself succeeded.
   */
  it("survives a stop() that rejects, as every Android rear camera's does", async () => {
    const rejectingStop = vi.fn(() =>
      Promise.reject(
        new DOMException("setPhotoOptions failed", "UnknownError"),
      ),
    );
    let emit: ((r: unknown, e?: unknown) => void) | undefined;
    decodeFromVideoDevice.mockImplementation(
      (_d: unknown, _v: unknown, cb: (r: unknown, e?: unknown) => void) => {
        emit = cb;
        return Promise.resolve({ stop: rejectingStop });
      },
    );

    const onDecode = vi.fn();
    const { result, unmount } = renderHook(() => useQrScanner(onDecode));
    press(result);
    await waitFor(() => expect(result.current.state).toBe("scanning"));

    act(() => emit?.({ getText: () => "TIX-ABC" }));
    expect(onDecode).toHaveBeenCalledWith("TIX-ABC");

    unmount();
    // Give the teardown chain a turn to settle; an unswallowed rejection here
    // is what reached the console.
    await act(async () => {
      await Promise.resolve();
    });
    expect(rejectingStop).toHaveBeenCalled();
  });

  /**
   * Without stopping on the first decode the same badge decodes on every
   * frame, firing a burst of identical lookups at the API.
   */
  it("stops on the first decode rather than firing on every frame", async () => {
    const onDecode = vi.fn();
    let emit: ((r: { getText: () => string }) => void) | undefined;
    decodeFromVideoDevice.mockImplementation(
      (_device: unknown, _video: unknown, cb: (r: unknown) => void) => {
        emit = cb as typeof emit;
        return Promise.resolve({ stop });
      },
    );

    const { result } = renderHook(() => useQrScanner(onDecode));
    press(result);
    await waitFor(() => expect(emit).toBeDefined());

    emit?.({ getText: () => "TIX-ABC" });
    emit?.({ getText: () => "TIX-ABC" });

    expect(stop).toHaveBeenCalled();
    expect(onDecode).toHaveBeenCalledWith("TIX-ABC");
  });

  /**
   * zxing decodes its FIRST frame before it hands back any controls.
   *
   * `BrowserCodeReader.scan()` runs its loop once, synchronously, and only then
   * returns — so a QR already in frame when the camera opens reaches the
   * callback while `decodeFromVideoDevice` is still pending. Stopping through
   * the awaited controls stopped nothing there, and the camera kept decoding
   * the same badge behind a navigation that had already left. The loop passes
   * its own controls as the callback's third argument for exactly this.
   */
  it("stops on a first decode that arrives before zxing returns its controls", async () => {
    const onDecode = vi.fn();
    decodeFromVideoDevice.mockImplementation(
      (
        _device: unknown,
        _video: unknown,
        cb: (r: unknown, e: unknown, controls: { stop: () => void }) => void,
      ) => {
        cb({ getText: () => "TIX-ABC" }, undefined, { stop });
        return Promise.resolve({ stop });
      },
    );

    const { result } = renderHook(() => useQrScanner(onDecode));
    press(result);
    await waitFor(() => expect(onDecode).toHaveBeenCalledWith("TIX-ABC"));

    expect(stop).toHaveBeenCalled();
  });

  /**
   * Spec 028 FR-274. The surface may decline a code — the one it just refused,
   * still held up to the lens — and the camera must KEEP RUNNING. Declining after
   * the stop would leave a dead camera behind a live-looking frame.
   */
  it("keeps scanning through a code the surface declines", async () => {
    const onDecode = vi.fn();
    let emit: ((r: { getText: () => string }) => void) | undefined;
    decodeFromVideoDevice.mockImplementation(
      (_device: unknown, _video: unknown, cb: (r: unknown) => void) => {
        emit = cb as typeof emit;
        return Promise.resolve({ stop });
      },
    );

    const { result } = renderHook(() =>
      useQrScanner(onDecode, { accept: (text) => text !== "REFUSED" }),
    );
    press(result);
    await waitFor(() => expect(emit).toBeDefined());

    emit?.({ getText: () => "REFUSED" });
    emit?.({ getText: () => "REFUSED" });

    expect(stop).not.toHaveBeenCalled();
    expect(onDecode).not.toHaveBeenCalled();
    expect(result.current.state).toBe("scanning");

    // A different code is read at once, and stops the camera exactly as before.
    emit?.({ getText: () => "TIX-NEXT" });
    expect(stop).toHaveBeenCalled();
    expect(onDecode).toHaveBeenCalledTimes(1);
    expect(onDecode).toHaveBeenCalledWith("TIX-NEXT");
  });

  it("reads the CURRENT predicate, not the one it started with", async () => {
    // The predicate changes when the surface's refusal changes; restarting the
    // camera for that would be a flicker of its own.
    const onDecode = vi.fn();
    let emit: ((r: { getText: () => string }) => void) | undefined;
    decodeFromVideoDevice.mockImplementation(
      (_device: unknown, _video: unknown, cb: (r: unknown) => void) => {
        emit = cb as typeof emit;
        return Promise.resolve({ stop });
      },
    );

    let declined = "TIX-ONE";
    const { result, rerender } = renderHook(() =>
      useQrScanner(onDecode, { accept: (text) => text !== declined }),
    );
    press(result);
    await waitFor(() => expect(emit).toBeDefined());

    declined = "SOMETHING-ELSE";
    rerender();
    emit?.({ getText: () => "TIX-ONE" });

    expect(onDecode).toHaveBeenCalledWith("TIX-ONE");
    expect(decodeFromVideoDevice).toHaveBeenCalledTimes(1);
  });

  it("ignores a frame that decoded nothing", async () => {
    const onDecode = vi.fn();
    let emit: ((r: unknown) => void) | undefined;
    decodeFromVideoDevice.mockImplementation(
      (_d: unknown, _v: unknown, cb: (r: unknown) => void) => {
        emit = cb;
        return Promise.resolve({ stop });
      },
    );

    const { result } = renderHook(() => useQrScanner(onDecode));
    press(result);
    await waitFor(() => expect(emit).toBeDefined());

    emit?.(undefined);

    expect(onDecode).not.toHaveBeenCalled();
  });
});
