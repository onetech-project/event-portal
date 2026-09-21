import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const replace = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());
let search = new URLSearchParams();
// Where a scanned code lands comes from the ADDRESS now (spec 030 FR-035).
let pathname = "/tenant";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useParams: () => ({}),
  useRouter: () => ({ replace, push }),
  useSearchParams: () => search,
}));

let state: "idle" | "starting" | "scanning" | "failed" = "scanning";
let fault: string | null = null;
const start = vi.fn();
const stop = vi.fn();
type ScannerOptions = {
  resumeWhenGranted?: boolean;
  accept?: (text: string) => boolean;
};
let decoded: ((code: string) => void) | undefined;
let options: ScannerOptions | undefined;
vi.mock("@/hooks/scan/useQrScanner", () => ({
  useQrScanner: (onDecode: (code: string) => void, opts?: ScannerOptions) => {
    decoded = onDecode;
    options = opts;
    return { videoRef: { current: null }, state, fault, start, stop };
  },
}));

const { ScanWorkspace } = await import("./scan-workspace");

const props = {
  title: "QRIS Manjo Required",
  instruction: "Please ensure the visitor completes their payment first.",
  destination: "/tenant",
};

const HINT = "Scan the visitor's ticket QR code.";

beforeEach(() => {
  replace.mockReset();
  push.mockReset();
  start.mockReset();
  stop.mockReset();
  state = "scanning";
  fault = null;
  search = new URLSearchParams();
  options = undefined;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/**
 * The whole reason this component exists rather than a `/scan` route.
 *
 * Chrome remembers a camera refusal per origin permanently, so the ask has to
 * be attached to the operator's own press. A link to another page cannot do
 * that: the camera is opened by the arriving screen, and the prompt lands on a
 * page nobody has looked at yet.
 */
describe("ScanWorkspace — the camera opens on a press, not on arrival", () => {
  it("shows the precondition and the button before anything is asked of the browser", () => {
    state = "idle";
    render(<ScanWorkspace {...props} />);

    expect(screen.getByText("QRIS Manjo Required")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /scan ticket now/i }),
    ).toBeInTheDocument();
    // No viewfinder yet. The element must not merely be hidden: zxing is handed
    // it by a callback ref and opens the camera as soon as one is reported, so
    // a mounted-but-invisible video is a live camera behind a closed door.
    expect(screen.queryByLabelText("Camera viewfinder")).toBeNull();
  });

  it("opens the camera from the press itself", async () => {
    state = "idle";
    render(<ScanWorkspace {...props} />);

    await userEvent.click(
      screen.getByRole("button", { name: /scan ticket now/i }),
    );

    expect(start).toHaveBeenCalled();
  });

  it("shows the viewfinder once the camera is running", () => {
    render(<ScanWorkspace {...props} />);

    expect(screen.getByLabelText("Camera viewfinder")).toBeInTheDocument();
    expect(screen.getByText(HINT)).toBeInTheDocument();
  });

  /**
   * Closing is a STATE CHANGE now, not a navigation. It used to be a link to
   * the workspace home, so the camera was released by the screen unmounting.
   * Inline there is nothing to unmount — a close that only hid the viewfinder
   * would leave the camera light on and the device locked against other apps.
   */
  it("releases the camera when the operator closes the viewfinder", async () => {
    render(<ScanWorkspace {...props} />);

    await userEvent.click(
      screen.getByRole("button", { name: /close the scanner/i }),
    );

    expect(stop).toHaveBeenCalled();
    // And it does NOT leave the page. The workspace home is this same route.
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("ScanWorkspace — a decoded code", () => {
  it("sends a decoded code to the workspace's ticket route", () => {
    render(<ScanWorkspace {...props} />);

    decoded?.("TIX-ABC123");

    expect(replace).toHaveBeenCalledWith("/tenant/TIX-ABC123");
  });

  it("escapes a code that would otherwise become URL syntax", () => {
    render(<ScanWorkspace {...props} />);

    decoded?.("AB/C?D#E");

    expect(replace).toHaveBeenCalledWith("/tenant/AB%2FC%3FD%23E");
  });

  it("navigates once even if the camera decodes twice", () => {
    render(<ScanWorkspace {...props} />);

    decoded?.("TIX-ABC123");
    decoded?.("TIX-ABC123");

    expect(replace).toHaveBeenCalledTimes(1);
  });
});

describe("ScanWorkspace — when the camera will not open", () => {
  /**
   * FR-147's accepted cost, made as survivable as it can be. With no manual
   * entry, this message is EVERYTHING the operator gets — so it has to name
   * the cause and the only two things that actually fix it, not render an
   * empty frame.
   */
  it("explains a refused camera instead of showing an empty frame", () => {
    state = "failed";
    fault = "permission";
    render(<ScanWorkspace {...props} />);

    expect(
      screen.getByText(/camera access is blocked for this site/i),
    ).toBeInTheDocument();
    // The hint about scanning is pointless when scanning is impossible.
    expect(screen.queryByText(HINT)).toBeNull();
  });

  /**
   * The regression of 2026-09-11, pinned to the words.
   *
   * The refusal copy used to read "Allow camera access for this site in your
   * browser, then try again", which assumes a prompt is waiting to be answered.
   * On Android Chrome — the handset this is used on — a refusal is remembered
   * for good and NO prompt is ever offered again, so that instruction sends the
   * operator looking for a dialog that will not appear. The same build still
   * prompts on iOS, which is what made it read as "the Android one is broken".
   *
   * So the detail must route the operator to the SETTING. Asserting on the
   * navigation words rather than on "some alert appeared" is the point: an
   * accurate-sounding message that names nothing is the exact failure here.
   */
  it("routes a blocked operator to the browser setting, not to a prompt that will not appear", () => {
    state = "failed";
    fault = "permission";
    render(<ScanWorkspace {...props} />);

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/left of the web address/i);
    expect(alert).toHaveTextContent(/permissions/i);
    expect(alert).toHaveTextContent(/camera to allow/i);
  });

  /**
   * The message has to match the CAUSE. Every one of these used to read "allow
   * camera access for this site", which is correct for the first and, on an
   * insecure origin, is an instruction that cannot be carried out: no browser
   * offers that permission over plain http, so the operator follows the advice,
   * nothing happens, and the product looks broken.
   */
  it.each([
    ["permission", /remembers a refusal/i],
    ["insecure", /https/i],
    ["missing", /no camera/i],
    ["busy", /another app is holding/i],
    ["interrupted", /connection to the camera was lost/i],
    ["unknown", /another device/i],
  ])(
    "says what went wrong when the camera fails with %s",
    (cause, expected) => {
      state = "failed";
      fault = cause;
      render(<ScanWorkspace {...props} />);

      expect(screen.getByRole("alert")).toHaveTextContent(expected);
    },
  );

  /**
   * Failure used to be a dead end — no button, and a hook effect that could
   * never re-run. Dismissing the permission prompt by reflex stranded the
   * operator on a card whose only escape was to leave the screen entirely,
   * which the card did not say.
   *
   * The retry goes through the SAME entry point as the first press, so on a
   * browser that gates the camera on a user gesture it carries the same
   * standing rather than being a second, weaker path.
   */
  it("offers a retry rather than stranding the operator", async () => {
    state = "failed";
    fault = "busy";
    render(<ScanWorkspace {...props} />);

    await userEvent.click(screen.getByRole("button", { name: /try again/i }));

    expect(start).toHaveBeenCalled();
  });

  /**
   * FR-152. The scan frame's glow was written as `rgba(203,28,79,.45)` — the
   * crimson FALLBACK, frozen into the markup — so an event whose primary colour
   * is anything else got a correctly-coloured border sitting inside a crimson
   * halo. It has to derive from the same token the border does.
   */
  it("draws the scan frame's glow from the event's colour, not a fixed one", () => {
    const { container } = render(<ScanWorkspace {...props} />);
    const frame = container.querySelector("[aria-hidden].size-56");

    expect(frame?.className).toContain("var(--primary)");
    expect(frame?.className).not.toContain("203,28,79");
  });
});

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DECISION THIS MERGE COULD HAVE SILENTLY REVERSED.
 *
 * On 2026-09-03 the till and the booth stopped sending a finished sale to
 * `/tenant/scan`, because their confirmation dialog has no control and
 * dismisses itself after three seconds — so it landed the operator in a live
 * viewfinder they had not asked for. Home was chosen precisely because the
 * camera was closed there.
 *
 * Home IS the scanner now, and since 2026-09-14 the gate ends the same way
 * (spec 028 FR-146) — so NO workspace reopens on arrival, and the prop that let
 * the gate do so is gone. Without this assertion, folding the two screens
 * together would restore the behaviour that was removed, and no other test
 * would notice.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe("ScanWorkspace — which arrivals reopen the camera by themselves", () => {
  it("leaves every workspace closed on a clean arrival", () => {
    for (const workspace of ["/tenant", "/game-master", "/gate-keeper"]) {
      state = "idle";
      pathname = workspace;
      render(<ScanWorkspace {...props} />);

      expect(options?.resumeWhenGranted).toBe(false);
      cleanup();
    }
  });

  /**
   * A bounce-back is a scan already under way: the operator pointed the camera
   * at something a second ago and the ticket did not resolve. Sending them to a
   * button there would add a press to every mis-scan, and it is not what
   * happened before — refusals used to land on the scanner route.
   *
   * One address for every reason since 2026-09-14 (spec 028 research Decision
   * 28), so every reason reopens — including one this build does not know,
   * which still reads as a refusal rather than as a clean arrival.
   */
  it.each([
    ["not_found"],
    ["not_admitted"],
    ["used"],
    ["not_yet_valid"],
    ["leaderboard_closed"],
    ["something-newer"],
  ])("reopens everywhere after a %s refusal", (reason) => {
    state = "idle";
    search = new URLSearchParams({
      refused: reason,
      code: "ULCJN8FXHP",
      t: "1",
    });
    render(<ScanWorkspace {...props} />);

    expect(options?.resumeWhenGranted).toBe(true);
  });
});

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * A REFUSED CODE IS IGNORED FOR THREE SECONDS (spec 028 FR-274).
 *
 * The QR just refused is usually still in front of the lens. Before this, the
 * reopened camera read it straight back — measured 2026-09-15, 54 lookups and
 * 49 stacked toasts in 4.5 seconds. The predicate is the hook's `accept`, which
 * the hook consults BEFORE it stops the camera, so a declined code leaves the
 * scanner running.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe("ScanWorkspace — the code it just refused", () => {
  const T0 = new Date("2026-09-15T10:00:00.000Z");

  it("ignores the refused code for three seconds, then reads it again", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    search = new URLSearchParams({
      refused: "not_found",
      code: "GHOST",
      t: "1",
    });
    render(<ScanWorkspace {...props} />);

    expect(options?.accept?.("GHOST")).toBe(false);

    vi.setSystemTime(new Date(T0.getTime() + 2_999));
    expect(options?.accept?.("GHOST")).toBe(false);

    vi.setSystemTime(new Date(T0.getTime() + 3_000));
    expect(options?.accept?.("GHOST")).toBe(true);
  });

  it("reads a different code at once", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    search = new URLSearchParams({
      refused: "not_found",
      code: "GHOST",
      t: "1",
    });
    render(<ScanWorkspace {...props} />);

    expect(options?.accept?.("TIX-NEXT-VISITOR")).toBe(true);
  });

  it("ignores nothing on a clean arrival", () => {
    render(<ScanWorkspace {...props} />);

    expect(options?.accept?.("GHOST")).toBe(true);
  });

  /**
   * The no-remount path. A second refusal of the SAME code changes only `t`,
   * and the screen must re-arm on it: restart the interval, and release the
   * `leaving` guard — which would otherwise stay set and block every decode
   * after the first.
   */
  it("re-arms when the same code is refused again, without being remounted", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    search = new URLSearchParams({
      refused: "not_found",
      code: "GHOST",
      t: "1",
    });
    const { rerender } = render(<ScanWorkspace {...props} />);

    decoded?.("TIX-A");
    expect(replace).toHaveBeenCalledTimes(1);

    // The interval has run out, and the same code comes back refused again.
    vi.setSystemTime(new Date(T0.getTime() + 5_000));
    expect(options?.accept?.("GHOST")).toBe(true);
    search = new URLSearchParams({
      refused: "not_found",
      code: "GHOST",
      t: "2",
    });
    rerender(<ScanWorkspace {...props} />);

    expect(options?.accept?.("GHOST")).toBe(false);
    decoded?.("TIX-B");
    expect(replace).toHaveBeenCalledTimes(2);
  });
});
