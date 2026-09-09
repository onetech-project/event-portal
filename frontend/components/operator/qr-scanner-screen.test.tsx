import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

const replace = mock();
const push = mock();
mock.module("next/navigation", () => ({
  useRouter: () => ({ replace, push }),
  useSearchParams: () => new URLSearchParams(),
}));

let state: "starting" | "scanning" | "failed" = "scanning";
let fault: string | null = null;
const retry = mock();
let decoded: ((code: string) => void) | undefined;
mock.module("@/hooks/scan/useQrScanner", () => ({
  useQrScanner: (onDecode: (code: string) => void) => {
    decoded = onDecode;
    return { videoRef: { current: null }, state, fault, retry };
  },
}));

const { QrScannerScreen } = await import("./qr-scanner-screen");

const props = {
  title: "Scan Visitor QR",
  hint: "Scan the visitor's ticket QR code.",
  closeHref: "/tenant",
  destination: "/tenant",
};

beforeEach(() => {
  replace.mockReset();
  push.mockReset();
  retry.mockReset();
  state = "scanning";
  fault = null;
});
afterEach(cleanup);

describe("QrScannerScreen", () => {
  it("sends a decoded code to the workspace's ticket route", async () => {
    render(<QrScannerScreen {...props} />);

    decoded?.("TIX-ABC123");

    expect(replace).toHaveBeenCalledWith("/tenant/TIX-ABC123");
  });

  it("escapes a code that would otherwise become URL syntax", () => {
    render(<QrScannerScreen {...props} />);

    decoded?.("AB/C?D#E");

    expect(replace).toHaveBeenCalledWith("/tenant/AB%2FC%3FD%23E");
  });

  it("navigates once even if the camera decodes twice", () => {
    render(<QrScannerScreen {...props} />);

    decoded?.("TIX-ABC123");
    decoded?.("TIX-ABC123");

    expect(replace).toHaveBeenCalledTimes(1);
  });

  /**
   * FR-147's accepted cost, made as survivable as it can be. With no manual
   * entry, this message is EVERYTHING the operator gets — so it has to name
   * the cause and the only two things that actually fix it, not render an
   * empty frame.
   */
  it("explains a refused camera instead of showing an empty frame", () => {
    state = "failed";
    fault = "permission";
    render(<QrScannerScreen {...props} />);

    expect(screen.getByText(/camera access was blocked/i)).toBeInTheDocument();
    expect(screen.getByText(/allow camera access/i)).toBeInTheDocument();
    // The hint about scanning is pointless when scanning is impossible.
    expect(screen.queryByText(props.hint)).toBeNull();
  });

  /**
   * The message has to match the CAUSE. Every one of these used to read "allow
   * camera access for this site", which is correct for the first and, on an
   * insecure origin, is an instruction that cannot be carried out: no browser
   * offers that permission over plain http, so the operator follows the advice,
   * nothing happens, and the product looks broken.
   */
  it.each([
    ["permission", /allow camera access/i],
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
      render(<QrScannerScreen {...props} />);

      expect(screen.getByRole("alert")).toHaveTextContent(expected);
    },
  );

  /**
   * Failure used to be a dead end — no button, and a hook effect that could
   * never re-run. Dismissing the permission prompt by reflex stranded the
   * operator on a card whose only escape was to leave the screen entirely,
   * which the card did not say.
   */
  it("offers a retry rather than stranding the operator", async () => {
    state = "failed";
    fault = "busy";
    render(<QrScannerScreen {...props} />);

    await userEvent.click(screen.getByRole("button", { name: /try again/i }));

    expect(retry).toHaveBeenCalled();
  });

  /**
   * FR-152. The scan frame's glow was written as `rgba(203,28,79,.45)` — the
   * crimson FALLBACK, frozen into the markup — so an event whose primary colour
   * is anything else got a correctly-coloured border sitting inside a crimson
   * halo. It has to derive from the same token the border does.
   */
  it("draws the scan frame's glow from the event's colour, not a fixed one", () => {
    const { container } = render(<QrScannerScreen {...props} />);
    const frame = container.querySelector("[aria-hidden].size-56");

    expect(frame?.className).toContain("var(--primary)");
    expect(frame?.className).not.toContain("203,28,79");
  });

  it("offers a way back to the workspace", async () => {
    render(<QrScannerScreen {...props} />);
    await userEvent.click(
      screen.getByRole("button", { name: /close the scanner/i }),
    );

    expect(push).toHaveBeenCalledWith("/tenant");
  });
});
