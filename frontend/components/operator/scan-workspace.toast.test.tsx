import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";

/*
 * THE TOASTER IS RENDERED BEFORE THE WORKSPACE IN EVERY SCENARIO BELOW, exactly
 * as `StaffTheme` mounts it.
 *
 * Sonner's Toaster subscribes to the toast queue in an effect and replays
 * nothing, and React runs effects child-first — so with the Toaster second, a
 * toast raised from the workspace's OWN mount effect is published before anyone
 * is listening and is lost. Both of this component's toasts are raised that way:
 * the bounce-back notice (`?refused=`) and the camera fault.
 *
 * That was a real defect in `StaffTheme`, not a testing artefact: a HARD load
 * onto a refusal URL said nothing, while a soft navigation within an
 * already-mounted layout worked, which is what made it read as intermittent.
 * Both are fixed; this ordering keeps the harness honest about the shipped tree.
 */

// Where a scanned code lands comes from the ADDRESS now (spec 030 FR-035).
const pathname = "/tenant";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useParams: () => ({}),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => search,
}));

vi.mock("@/hooks/scan/useQrScanner", () => ({
  useQrScanner: () => ({
    videoRef: vi.fn(),
    state: scanner.state,
    fault: scanner.fault,
    start: vi.fn(),
    stop: vi.fn(),
  }),
}));

let scanner: { state: string; fault: string | null } = {
  state: "scanning",
  fault: null,
};

let search = new URLSearchParams();
const { ScanWorkspace } = await import("./scan-workspace");

/** The bounce-back address a ticket screen redirects with (Decision 28). */
function refusal(
  reason: string,
  extra: Record<string, string> = {},
): URLSearchParams {
  return new URLSearchParams({
    refused: reason,
    code: "ULCJN8FXHP",
    t: "1",
    ...extra,
  });
}

const props = {
  title: "QRIS Manjo Required",
  instruction: "Please ensure the visitor completes their payment first.",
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

describe("ScanWorkspace — the bounce-back notice", () => {
  /**
   * The regression this pins.
   *
   * All three ticket screens redirect here when a code does not resolve — with
   * `?refused=not_found&code=<code>&t=<ms>` since spec 028, `?invalid=<code>`
   * before. Nothing read that parameter at first, so the operator was returned
   * to a live camera with no explanation — which reads as a scanner that simply
   * did not work, and was reported as exactly that.
   */
  it("names the code that was not recognised", async () => {
    search = refusal("not_found");

    render(
      <>
        <Toaster position="top-center" />
        <ScanWorkspace {...props} />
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
        <Toaster position="top-center" />
        <ScanWorkspace {...props} />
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
    search = refusal("not_found");

    const { rerender } = render(
      <>
        <Toaster position="top-center" />
        <ScanWorkspace {...props} />
      </>,
    );
    await screen.findByText("Ticket not recognised");

    rerender(
      <>
        <Toaster position="top-center" />
        <ScanWorkspace {...props} />
      </>,
    );

    expect(screen.getAllByText("Ticket not recognised")).toHaveLength(1);
  });

  /**
   * The bounce-back lands on the workspace HOME now, and that home may be
   * IDLE — the `/scan` routes are gone, and an operator whose camera is not
   * already granted arrives at the prompt rather than at a viewfinder.
   *
   * The notice must survive that. It is raised by an effect above the early
   * return for the idle view, so it fires either way; a version that rendered
   * the toast inside the viewfinder branch would swallow the one explanation
   * the operator gets, on precisely the devices this change exists for.
   */
  it("names the code even when the camera is closed", async () => {
    scanner = { state: "idle", fault: null };
    search = refusal("not_found");

    render(
      <>
        <Toaster position="top-center" />
        <ScanWorkspace {...props} />
      </>,
    );

    expect(
      await screen.findByText("Ticket not recognised"),
    ).toBeInTheDocument();
    expect(await screen.findByText(/ULCJN8FXHP/)).toBeInTheDocument();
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
    search = refusal("not_admitted");

    render(
      <>
        <Toaster position="top-center" />
        <ScanWorkspace {...props} />
      </>,
    );

    expect(await screen.findByText("Not checked in yet")).toBeInTheDocument();
    expect(await screen.findByText(/entrance/)).toBeInTheDocument();
    // And NOT the other refusal. One arrival raises one notice; both at once
    // would be two contradictory instructions on the same screen.
    expect(screen.queryByText("Ticket not recognised")).toBeNull();
  });

  /**
   * FR-274. The Toaster lives in the persistent staff layout and outlives this
   * screen, so a ref that dies with the screen cannot stop a repeat stacking —
   * that is how a held-up QR put 49 toasts on screen. A repeat of the same
   * refusal of the same code must REPLACE its notice.
   */
  it("replaces the notice when the same refusal arrives again on a fresh screen", async () => {
    search = refusal("not_found", { t: "1" });
    const first = render(
      <>
        <Toaster position="top-center" />
        <ScanWorkspace {...props} />
      </>,
    );
    await screen.findByText("Ticket not recognised");
    first.unmount();

    search = refusal("not_found", { t: "2" });
    render(
      <>
        <Toaster position="top-center" />
        <ScanWorkspace {...props} />
      </>,
    );

    await waitFor(() =>
      expect(screen.getAllByText("Ticket not recognised")).toHaveLength(1),
    );
  });
});

/**
 * The reasons the gate and the leaderboard window add (spec 028 FR-151, FR-275).
 * Each names the fact the operator acts on — WHEN a ticket was used, or WHICH
 * window applies — so each is asserted on its words, not merely on a toast.
 */
describe("ScanWorkspace — what each refusal says", () => {
  function renderWithToaster() {
    render(
      <>
        <Toaster position="top-center" />
        <ScanWorkspace {...props} />
      </>,
    );
  }

  it("says when an already-used ticket was used", async () => {
    search = refusal("used", { at: "2026-09-15T01:30:00Z" });
    renderWithToaster();

    expect(await screen.findByText("Already checked in")).toBeInTheDocument();
    expect(
      await screen.findByText(/ULCJN8FXHP was used at .*2026/),
    ).toBeInTheDocument();
  });

  it("names both ends of the admission window for a ticket that is not valid yet", async () => {
    search = refusal("not_yet_valid", {
      from: "2026-10-15T02:00:00Z",
      until: "2026-10-15T14:00:00Z",
    });
    renderWithToaster();

    expect(await screen.findByText("Ticket not valid yet")).toBeInTheDocument();
    expect(
      await screen.findByText(
        /ULCJN8FXHP is valid from .*15 Oct.* to .*15 Oct/,
      ),
    ).toBeInTheDocument();
  });

  it("names both ends of a closed leaderboard window", async () => {
    search = refusal("leaderboard_closed", {
      from: "2026-09-15T00:00:00Z",
      until: "2026-09-15T09:00:00Z",
    });
    renderWithToaster();

    expect(await screen.findByText("Points have closed")).toBeInTheDocument();
    expect(
      await screen.findByText(/Points could be earned from .+ to .+/),
    ).toBeInTheDocument();
  });
});

describe("ScanWorkspace — the camera's own failures", () => {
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
        <Toaster />
        <ScanWorkspace {...props} />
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
        <Toaster />
        <ScanWorkspace {...props} />
      </>,
    );

    await Promise.resolve();
    expect(screen.queryByText(/camera/i)).toBeNull();
  });
});
