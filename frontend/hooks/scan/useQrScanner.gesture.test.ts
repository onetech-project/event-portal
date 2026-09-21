/**
 * WHEN the camera opens — the other half lives in `useQrScanner.test.ts`.
 *
 * Split out on 2026-09-11 when that file crossed the 500-line rule. The seam is
 * real rather than arbitrary: everything here is about what it takes to GET a
 * camera (the press, the permission, the release), and everything there is
 * about what the reader does once one is running (decoding, frame errors,
 * teardown). They change for different reasons.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const decodeFromVideoDevice = vi.hoisted(() => vi.fn());
const stop = vi.hoisted(() => vi.fn());

vi.mock("@zxing/browser", () => ({
  BrowserQRCodeReader: class {
    decodeFromVideoDevice = (...args: unknown[]) =>
      decodeFromVideoDevice(...args);
  },
}));

const { useQrScanner } = await import("./useQrScanner");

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

describe("useQrScanner — opening and releasing the camera", () => {
  /**
   * ───────────────────────────────────────────────────────────────────────────
   * THE REGRESSION OF 2026-09-11, AND THE REASON THIS HOOK NO LONGER SELF-STARTS.
   *
   * It used to open the camera the moment a video element appeared, on a screen
   * the operator reached by following a link — so the browser was asked for the
   * device on a page nobody had looked at yet.
   *
   * Chrome remembers a camera refusal per origin PERMANENTLY (Safari and
   * Firefox forget). One reflex dismissal on an Android handset therefore
   * disabled scanning for good, with no prompt ever shown again and
   * `getUserMedia` rejecting instantly. The same build still prompted on iOS,
   * which is what made it read as an Android-only fault in the product.
   *
   * `idle` is the fix: nothing is asked of the browser until the press.
   * ───────────────────────────────────────────────────────────────────────────
   */
  it("asks the browser for nothing until the operator presses the button", async () => {
    decodeFromVideoDevice.mockResolvedValue({ stop });

    const { result } = renderHook(() => useQrScanner(vi.fn()));
    expect(result.current.state).toBe("idle");

    // Mounting the element is NOT consent. This is the exact sequence the old
    // hook treated as a go-ahead.
    attach(result.current.videoRef);
    await act(async () => {
      await Promise.resolve();
    });
    expect(decodeFromVideoDevice).not.toHaveBeenCalled();
    expect(result.current.state).toBe("idle");

    act(() => result.current.start());

    await waitFor(() => expect(result.current.state).toBe("scanning"));
    expect(decodeFromVideoDevice).toHaveBeenCalledTimes(1);
    // And with OUR element, never a fallback.
    expect(decodeFromVideoDevice.mock.calls[0][1]).toBeInstanceOf(
      HTMLVideoElement,
    );
  });

  /**
   * The ONE start that is not a press, and the boundary that keeps it safe.
   *
   * A gate keeper admits a visitor and scans the next one all evening. Making
   * them confirm the camera every time costs a tap per visitor on the busiest
   * surface in the product. When the permission is ALREADY granted there is no
   * prompt left to show, so opening the camera cannot produce the unbidden
   * dialog this whole change exists to prevent.
   */
  it("resumes without a press once the permission is already granted", async () => {
    decodeFromVideoDevice.mockResolvedValue({ stop });
    withPermission("granted");

    const { result } = renderHook(() =>
      useQrScanner(vi.fn(), { resumeWhenGranted: true }),
    );
    attach(result.current.videoRef);

    await waitFor(() => expect(result.current.state).toBe("scanning"));
  });

  /**
   * And it is OPT-IN, which is what keeps 2026-09-03 alive.
   *
   * The till and the booth end a sale with a confirmation that dismisses itself
   * after three seconds. That used to land on `/tenant/scan` and open a live
   * camera; it was changed to the workspace home precisely so it would not.
   * Home is the scanner now, so if this hook resumed whenever it could, the
   * merge would quietly restore the behaviour that was removed — on the two
   * workspaces that asked for it to be removed.
   */
  it("stays closed when the caller did not ask to resume, permission or not", async () => {
    decodeFromVideoDevice.mockResolvedValue({ stop });
    withPermission("granted");

    const { result } = renderHook(() => useQrScanner(vi.fn()));
    attach(result.current.videoRef);
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.state).toBe("idle");
    expect(decodeFromVideoDevice).not.toHaveBeenCalled();
  });

  /**
   * `denied` is the Chrome-persisted block — the actual bug. Resuming into it
   * would call `getUserMedia`, be refused instantly with no prompt, and drop
   * the operator on a failure card they did not ask for. The surface has to
   * offer the button instead, so the retry is a real gesture and the copy can
   * explain where the setting lives.
   */
  it.each([["denied"], ["prompt"]] as const)(
    "waits for the press when the permission is %s",
    async (state) => {
      decodeFromVideoDevice.mockResolvedValue({ stop });
      withPermission(state);

      // Opted IN, so what refuses here is the permission state and nothing
      // else. Without the flag this scenario would pass for the wrong reason.
      const { result } = renderHook(() =>
        useQrScanner(vi.fn(), { resumeWhenGranted: true }),
      );
      attach(result.current.videoRef);
      await act(async () => {
        await Promise.resolve();
      });

      expect(result.current.state).toBe("idle");
      expect(decodeFromVideoDevice).not.toHaveBeenCalled();
    },
  );

  /**
   * Safari does not know `{ name: "camera" }` and throws from `query`
   * SYNCHRONOUSLY, which a bare `.catch` would not contain — the hook would
   * throw during its own mount effect and take the workspace down with it.
   * iOS therefore always shows the button, which is the conservative answer
   * and the one that browser wants anyway.
   */
  it("shows the button rather than throwing where the Permissions API has no camera", async () => {
    decodeFromVideoDevice.mockResolvedValue({ stop });
    Object.defineProperty(navigator, "permissions", {
      value: {
        query: vi.fn(() => {
          throw new TypeError("camera is not a valid enum value");
        }),
      },
      configurable: true,
    });

    const { result } = renderHook(() =>
      useQrScanner(vi.fn(), { resumeWhenGranted: true }),
    );
    attach(result.current.videoRef);
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.state).toBe("idle");

    // And the press still works from there.
    act(() => result.current.start());
    await waitFor(() => expect(result.current.state).toBe("scanning"));
  });

  /**
   * Closing is a STATE CHANGE now, not a navigation.
   *
   * The close control used to be a link to the workspace home, so the camera
   * was released by the screen unmounting. Inline there is nothing to unmount:
   * without an explicit release the operator dismisses the viewfinder and the
   * camera light stays on, holding the device against every other app.
   */
  it("releases the camera when the viewfinder is closed", async () => {
    decodeFromVideoDevice.mockResolvedValue({ stop });

    const { result } = renderHook(() => useQrScanner(vi.fn()));
    press(result);
    await waitFor(() => expect(result.current.state).toBe("scanning"));

    await act(async () => {
      result.current.stop();
      await Promise.resolve();
    });

    expect(result.current.state).toBe("idle");
    expect(stop).toHaveBeenCalled();
  });
});
