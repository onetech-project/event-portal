import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { stubGlobal } from "@/lib/test/globals";

import {
  envelope,
  EXPIRED,
  jsonResponse,
  PAID,
  PENDING,
  renderCheckout,
} from "@/lib/test/payment/checkout-view-fixtures";
import type { TicketOrderDetail } from "@/types/order/order";

/**
 * What the QRIS screen does when the window closes: the dialog a guest cannot
 * dismiss, the countdown reaching zero, and an order that does not exist.
 *
 * Beside `checkout-view.test.tsx`, which covers the screen while payment is
 * still live. Split at the 500-line ceiling (frontend-architecture-refactor FR-033b).
 */

const replace = vi.hoisted(() => vi.fn());
const notFoundRaised = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push }),
  // The real one throws so the route's `not-found.tsx` renders instead of this
  // screen (frontend-architecture-refactor FR-026c). A mock that returned would let the payment view
  // carry on and render the order it just refused.
  notFound: () => {
    notFoundRaised();
    throw new Error("NEXT_NOT_FOUND");
  },
}));

beforeEach(() => {
  vi.restoreAllMocks();
  notFoundRaised.mockClear();
  replace.mockClear();
  push.mockClear();
});

describe("checkout page — the dialog cannot be dismissed", () => {
  async function openedDialog() {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(EXPIRED)));
    renderCheckout();
    return screen.findByRole("dialog");
  }

  it("stays open when Escape is pressed", async () => {
    const dialog = await openedDialog();

    await userEvent.keyboard("{Escape}");

    expect(dialog).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /time's up/i }),
    ).toBeInTheDocument();
  });

  it("stays open when the backdrop is clicked", async () => {
    await openedDialog();

    const backdrop = document.querySelector('[data-slot="dialog-overlay"]');
    expect(backdrop).not.toBeNull();
    await userEvent.click(backdrop as Element);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /time's up/i }),
    ).toBeInTheDocument();
  });

  it("offers no close control at all", async () => {
    const dialog = await openedDialog();

    expect(
      within(dialog).queryByRole("button", { name: /close/i }),
    ).not.toBeInTheDocument();
    // Exactly one way out, and it leaves the flow rather than dismissing.
    //
    // It leads to the EVENT, not to the site root (spec 019 FR-008): a guest
    // whose hold expired was dropped at the site root with no way back to what
    // they were buying, and no sign the seats they lost were back on sale.
    const actions = within(dialog).getAllByRole("link");
    expect(actions).toHaveLength(1);
    // BOTH halves, because they are two separate requirements and either can
    // regress alone: FR-004 makes the label name where the control goes, FR-003
    // makes it go there. A control reading "Back to home" that lands on the
    // event is exactly the mismatch FR-004 forbids.
    expect(actions[0]).toHaveAccessibleName(/return to event page/i);
    expect(actions[0]).toHaveAttribute("href", `/events/${PENDING.event.slug}`);
  });
});

// FR-022: one expiry produces one message. The client countdown is the trigger,
// not the server's status — waiting for the sweep would leave a scannable QR on
// screen for up to a poll interval after the code died.
describe("checkout page — the countdown reaching zero", () => {
  // Same PENDING order the server still considers live, seen from a moment
  // after its payment deadline: the countdown computes zero on mount.
  const COUNTDOWN_DONE: TicketOrderDetail = {
    ...PENDING,
    server_time: "2026-08-01T10:20:00Z",
  };

  it("opens the dialog while the server still reports the order PENDING", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(COUNTDOWN_DONE)));

    renderCheckout();

    // A wider budget than the 1s default, and the reason is the path's length
    // rather than a timer: the dialog needs the order fetch to resolve, then the
    // countdown effect to measure zero, then the expiry effect to fire. That is
    // comfortable when the machine is idle and was not when a container build
    // was saturating it — this assertion failed exactly once, under that load,
    // in roughly a dozen full runs.
    //
    // Widening cannot hide a regression: the dialog either appears or it does
    // not, and the assertion is unchanged. NOTE: the failure has not been
    // reproduced deliberately, so this is a budget correction on observed
    // evidence, not a diagnosis of something slow.
    expect(
      await screen.findByRole(
        "heading",
        { name: /time's up/i },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    // Not forwarded — the order is still PENDING as far as the server knows.
    expect(replace).not.toHaveBeenCalled();
  });

  it("takes the QR code away rather than leaving something scannable behind it", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(COUNTDOWN_DONE)));

    renderCheckout();
    await screen.findByRole("heading", { name: /time's up/i });

    expect(
      screen.queryByRole("img", { name: /QRIS code/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /check payment status/i }),
    ).not.toBeInTheDocument();
  });

  // The inline StatusAlert that used to occupy this branch is deleted: it was
  // the second message for a single expiry, which is what FR-022 removes.
  it("shows no inline expired notice alongside the dialog", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(COUNTDOWN_DONE)));

    renderCheckout();
    await screen.findByRole("heading", { name: /time's up/i });

    expect(
      screen.queryByText(/this payment code has expired/i),
    ).not.toBeInTheDocument();
  });

  // The server's EXPIRED lands moments later. It must change nothing on screen.
  it("looks identical once the server's own EXPIRED arrives", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(EXPIRED)));

    renderCheckout();
    await screen.findByRole("heading", { name: /time's up/i });

    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(
      screen.queryByRole("img", { name: /QRIS code/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/this payment code has expired/i),
    ).not.toBeInTheDocument();
  });
});

// The remaining forward rules, resumed after the two dialog describes above.
describe("checkout page — isolation and polling", () => {
  // Wrong-event isolation outranks every forward: forwarding would confirm the
  // order exists and hand over the event that owns it (spec 007 FR-013).
  it("refuses an order belonging to another event without forwarding", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(PAID)));

    renderCheckout("some-other-event");

    // Raised rather than rendered (FR-026c): the dead-end screen belongs to
    // `not-found.tsx`, not to a panel shaped like the payment page.
    await waitFor(() => expect(notFoundRaised).toHaveBeenCalled());
    expect(replace).not.toHaveBeenCalled();
    expect(screen.queryByText("Jazz Night 2026")).not.toBeInTheDocument();
  });

  // A settled page must place no further load on the API.
  it("stops polling once the status is final", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(envelope(PAID));
    stubGlobal("fetch", fetchSpy);

    renderCheckout();
    await waitFor(() => expect(replace).toHaveBeenCalled());

    const afterLoad = fetchSpy.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(fetchSpy.mock.calls.length).toBe(afterLoad);
  });
});

describe("checkout page — unknown order", () => {
  it("raises a dead end for an order number that matches nothing", async () => {
    stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(
            { error_code: "ORDER_NOT_FOUND", message: "Order not found." },
            404,
          ),
        ),
    );

    renderCheckout();

    await waitFor(() => expect(notFoundRaised).toHaveBeenCalled());
    expect(
      screen.queryByRole("img", { name: /QRIS code/i }),
    ).not.toBeInTheDocument();
  });

  /**
   * The other half (FR-026): a read that FAILED is not a subject that is
   * MISSING. Answering 404 for an outage tells a crawler the page is gone for
   * good and tells the guest to stop trying.
   */
  it("does not raise a dead end for a read that merely failed", async () => {
    stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse({ code: 500000, message: "Upstream is down." }, 500),
        ),
    );

    renderCheckout();

    // The hook retries a 500 (and only a 404 stops it), so what is asserted
    // here is the fast half of FR-026c: an outage never becomes a 404. That the
    // failure then renders an error state is asserted where it settles without
    // a retry budget — the order page's own test.
    await waitFor(() => expect(screen.queryByRole("img")).toBeNull());
    expect(notFoundRaised).not.toHaveBeenCalled();
  });
});
