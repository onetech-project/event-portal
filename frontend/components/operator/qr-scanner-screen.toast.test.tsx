import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";

mock.module("next/navigation", () => ({
  useRouter: () => ({ replace: mock(), push: mock() }),
  useSearchParams: () => search,
}));

mock.module("@/hooks/scan/useQrScanner", () => ({
  useQrScanner: () => ({
    videoRef: mock(),
    state: scanner.state,
    fault: scanner.fault,
    retry: mock(),
  }),
}));

let scanner: { state: string; fault: string | null } = {
  state: "scanning",
  fault: null,
};

let search = new URLSearchParams();
const { QrScannerScreen } = await import("./qr-scanner-screen");

const props = {
  title: "Scan Visitor QR",
  hint: "Scan the visitor's ticket QR code.",
  closeHref: "/tenant",
  destination: "/tenant",
};

afterEach(cleanup);
beforeEach(() => {
  search = new URLSearchParams();
  scanner = { state: "scanning", fault: null };
  // Sonner's queue is MODULE-GLOBAL and outlives `cleanup`, so a toast raised
  // by one scenario is still there for the next one — which made the
  // "says nothing" assertion fail against a leftover from its neighbour.
  toast.dismiss();
});

describe("QrScannerScreen — the bounce-back notice", () => {
  /**
   * The regression this pins.
   *
   * All three ticket screens redirect here with `?invalid=<code>` when a code
   * does not resolve. Nothing read that parameter, so the operator was returned
   * to a live camera with no explanation — which reads as a scanner that simply
   * did not work, and was reported as exactly that.
   */
  it("names the code that was not recognised", async () => {
    search = new URLSearchParams({ invalid: "ULCJN8FXHP" });

    render(
      <>
        <QrScannerScreen {...props} />
        <Toaster position="top-center" />
      </>,
    );

    expect(
      await screen.findByText("Ticket not recognised"),
    ).toBeInTheDocument();
    // The CODE itself. "Not recognised" alone leaves an operator unsure whether
    // they scanned the wrong thing or the scanner misread it.
    expect(await screen.findByText(/ULCJN8FXHP/)).toBeInTheDocument();
  });

  it("says nothing on an ordinary arrival", async () => {
    render(
      <>
        <QrScannerScreen {...props} />
        <Toaster position="top-center" />
      </>,
    );

    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText("Ticket not recognised")).toBeNull();
  });

  /**
   * The effect must fire ONCE per arrival. Re-toasting on every render would
   * stack duplicates while the camera warms up, which is several renders.
   */
  it("announces one code once, however often it re-renders", async () => {
    search = new URLSearchParams({ invalid: "ULCJN8FXHP" });

    const { rerender } = render(
      <>
        <QrScannerScreen {...props} />
        <Toaster position="top-center" />
      </>,
    );
    await screen.findByText("Ticket not recognised");

    rerender(
      <>
        <QrScannerScreen {...props} />
        <Toaster position="top-center" />
      </>,
    );

    expect(screen.getAllByText("Ticket not recognised")).toHaveLength(1);
  });

  /**
   * Spec 027, FR-170. A ticket that has not been through the gate is REAL, is
   * for this event, and still cannot earn anything.
   *
   * Told "not recognised", an operator sends a paying visitor away and the
   * evening's actual instruction — go and check in — never reaches them. So
   * this asserts on the words, not merely on some toast appearing: the two
   * refusals looking alike is the whole failure being prevented.
   */
  it("sends a visitor who has not been through the gate to the entrance", async () => {
    search = new URLSearchParams({ notAdmitted: "ULCJN8FXHP" });

    render(
      <>
        <QrScannerScreen {...props} />
        <Toaster position="top-center" />
      </>,
    );

    expect(await screen.findByText("Not checked in yet")).toBeInTheDocument();
    expect(await screen.findByText(/entrance/)).toBeInTheDocument();
    // And NOT the other refusal. One arrival raises one notice; both at once
    // would be two contradictory instructions on the same screen.
    expect(screen.queryByText("Ticket not recognised")).toBeNull();
  });
});

describe("QrScannerScreen — the camera's own failures", () => {
  /**
   * FR-152: to the TOP of the page, not only into the card.
   *
   * The card alone is not enough for the failure that arrives after a working
   * viewfinder — the stream dying mid-scan. The operator is looking at the
   * phone rather than reading it, and a card that quietly swaps in where the
   * picture was is exactly what gets missed. That failure is also the one that
   * used to show nothing at all.
   */
  it("raises a camera failure to the top of the page", async () => {
    scanner = { state: "failed", fault: "busy" };
    render(
      <>
        <QrScannerScreen {...props} />
        <Toaster />
      </>,
    );

    // Scoped to the toaster deliberately. The same words are also in the card
    // below the viewfinder, and asserting against the whole document would pass
    // on the card alone — proving nothing about the thing being tested.
    const toaster = await waitFor(() => {
      const region = document.querySelector("[data-sonner-toaster]");
      if (!region?.textContent?.includes("camera")) throw new Error("no toast");
      return region as HTMLElement;
    });

    expect(
      within(toaster).getByText(/being used by something else/i),
    ).toBeInTheDocument();
    expect(
      within(toaster).getByText(/another app is holding the camera/i),
    ).toBeInTheDocument();
  });

  it("says nothing while the camera is working", async () => {
    render(
      <>
        <QrScannerScreen {...props} />
        <Toaster />
      </>,
    );

    await Promise.resolve();
    expect(screen.queryByText(/camera/i)).toBeNull();
  });
});
