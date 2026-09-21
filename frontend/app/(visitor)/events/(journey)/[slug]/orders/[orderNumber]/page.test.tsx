import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { stubGlobal } from "@/lib/test/globals";

import OrderPage from "./page";
import {
  EXPIRED,
  jsonResponse,
  PAID,
  PENDING,
  renderOrder,
  unwrapped,
} from "@/lib/test/order/order-fixtures";

/**
 * What the order page does with an order it did not expect: one belonging to
 * another event, one already settled, one that does not exist.
 *
 * The registration step — the forms, the bundle fan-out, what reaches the
 * server on Continue — is `page.registration.test.tsx` beside this file. Split
 * at the 500-line ceiling (frontend-architecture-refactor FR-033b), and they divide cleanly:
 * everything here renders and asserts, nothing here types.
 */

const replace = vi.hoisted(() => vi.fn());
const notFoundRaised = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push }),
  // The real one signals by throwing, and the page relies on that: nothing
  // after a redirect runs. A mock that merely records the call would let the
  // page carry on and render what it was redirecting away from.
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT;replace;${to}`);
  },
  // Same shape, same reason. `notFound()` throws so the nearest `not-found.tsx`
  // renders instead of the page (frontend-architecture-refactor FR-026c) — a mock that returned would
  // let the screen carry on and render the order it just refused.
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

// FR-013: an order reached through the wrong event is a dead end, not a
// redirect. Forwarding to the owning event would make a wrong URL work.
//
// It is now *raised* rather than rendered inline (frontend-architecture-refactor FR-026c), so what
// this asserts is the raise and the silence that goes with it: the screen the
// visitor gets belongs to `not-found.tsx`, and this component renders nothing.
describe("order page — wrong event", () => {
  it("raises a dead end for an order that belongs to another event", () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(unwrapped(PENDING)));

    // The raise is the render's outcome: React surfaces the throw rather than
    // returning an element.
    expect(() => renderOrder("some-other-event")).toThrow(/NEXT_NOT_FOUND/);
    expect(notFoundRaised).toHaveBeenCalled();
  });

  it("shows none of the order's details", () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(unwrapped(PENDING)));

    expect(() => renderOrder("some-other-event")).toThrow(/NEXT_NOT_FOUND/);

    expect(screen.queryByText(PENDING.order_id)).not.toBeInTheDocument();
    expect(screen.queryByText("Regular")).not.toBeInTheDocument();
    expect(screen.queryByText("x2")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("img", { name: /QRIS code/i }),
    ).not.toBeInTheDocument();
    // Above all, not the owning event's name — that alone would leak which
    // event the order belongs to.
    expect(screen.queryByText("Jazz Night 2026")).not.toBeInTheDocument();
  });
});

// Spec 011 FR-021: this page is only ever the ticket-holder-forms screen.
// Anything further along belongs elsewhere — a settled order on the
// confirmation, an order already paying on the QR screen — and every hop is a
// replace so the back button cannot bounce between screens that forward to
// each other.
describe("order page — settled and started", () => {
  const DONE_PATH = `/events/${PENDING.event.slug}/orders/${PENDING.order_id}/success`;
  const CHECKOUT_PATH = `/events/${PENDING.event.slug}/orders/${PENDING.order_id}/checkout`;

  it("sends a paid order to the confirmation screen", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(unwrapped(PAID)));

    renderOrder(PENDING.event.slug, PAID);

    await waitFor(() => expect(replace).toHaveBeenCalledWith(DONE_PATH));
  });

  // FR-020 / FR-022: an expired order is a dead end shown HERE, not a
  // confirmation — forwarding to /success would congratulate a failed purchase.
  it("shows the Time's Up dialog for an expired order instead of forwarding", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(unwrapped(EXPIRED)));

    renderOrder(PENDING.event.slug, EXPIRED);

    expect(
      await screen.findByRole("heading", { name: /time's up/i }),
    ).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("img", { name: /QRIS code/i }),
    ).not.toBeInTheDocument();
  });

  // The assertion that actually distinguishes FR-022 from the full-page card it
  // replaced. Without it, this suite passes for either design: the old card
  // also showed a "Time's Up" heading — it just destroyed everything else on
  // the way. The guest keeps the screen they were on.
  it("keeps the order's own screen rendered behind the dialog", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(unwrapped(EXPIRED)));

    renderOrder(PENDING.event.slug, EXPIRED);
    await screen.findByRole("heading", { name: /time's up/i });

    expect(screen.getByText("Jazz Night 2026")).toBeInTheDocument();
    expect(screen.getByText("Regular")).toBeInTheDocument();
  });

  // FR-023/FR-024: one way out, and no way to dismiss it into a page the guest
  // can no longer submit. Spec 019 FR-003/FR-004 moved where that one way out
  // LEADS — the event's own page, not the site home — and the label with it: a
  // control still reading "home page" while going somewhere else is the defect
  // FR-004 exists to prevent. It is still exactly one action (FR-009).
  it("offers exactly one action and no way to dismiss itself", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(unwrapped(EXPIRED)));

    renderOrder(PENDING.event.slug, EXPIRED);
    const dialog = await screen.findByRole("dialog");

    const actions = within(dialog).getAllByRole("link");
    expect(actions).toHaveLength(1);
    expect(actions[0]).toHaveAccessibleName(/return to event page/i);
    expect(actions[0]).toHaveAttribute("href", "/events/jazz-night-2026");

    // The Repeat Order link is gone (FR-024) — and with it the copy that told
    // the guest to repeat an order nothing offers to repeat.
    expect(
      screen.queryByRole("link", { name: /repeat order/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/please repeat your order/i),
    ).not.toBeInTheDocument();
    // No close (X) control anywhere on it.
    expect(
      within(dialog).queryByRole("button", { name: /close/i }),
    ).not.toBeInTheDocument();
  });

  it("shows a cancelled order the same dialog, worded as cancelled", async () => {
    stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          unwrapped({ ...PENDING, status: "CANCELLED", payment: null }),
        ),
    );

    renderOrder(PENDING.event.slug, {
      ...PENDING,
      status: "CANCELLED",
      payment: null,
    });

    expect(
      await screen.findByRole("heading", { name: /order cancelled/i }),
    ).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    // Same single action, and the same destination, as the expiry variant: spec
    // 019 FR-006 makes the event page where BOTH endings lead, so a cancelled
    // order is not quietly sent somewhere else.
    expect(
      screen.getByRole("link", { name: /return to event page/i }),
    ).toHaveAttribute("href", "/events/jazz-night-2026");
    expect(
      screen.queryByRole("link", { name: /repeat order/i }),
    ).not.toBeInTheDocument();
  });

  it("replaces rather than pushes, so back does not bounce off this screen", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(unwrapped(PAID)));

    renderOrder(PENDING.event.slug, PAID);

    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(push).not.toHaveBeenCalled();
  });

  it("shows no payment instructions on the way out", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(unwrapped(PAID)));

    renderOrder(PENDING.event.slug, PAID);

    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(
      screen.queryByRole("img", { name: /QRIS code/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /check payment status/i }),
    ).not.toBeInTheDocument();
  });

  it("does not forward an order belonging to another event", () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(unwrapped(PAID)));

    expect(() => renderOrder("some-other-event", PAID)).toThrow(
      /NEXT_NOT_FOUND/,
    );
    // Forwarding here would confirm the order exists and hand over its event.
    expect(replace).not.toHaveBeenCalled();
  });

  it("sends an order whose payment already started to the QR screen", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(unwrapped(PENDING)));

    renderOrder();

    // The hop Continue to Payment takes, and the one a bookmark of this
    // address takes after the fact (spec 011 FR-021).
    await waitFor(() => expect(replace).toHaveBeenCalledWith(CHECKOUT_PATH));
    expect(push).not.toHaveBeenCalled();
    // No forms are rendered on the way out — they are no longer fillable.
    expect(
      screen.queryByPlaceholderText(/as written on id card/i),
    ).not.toBeInTheDocument();
  });

  // A settled page must place no further load on the API.
  it("stops polling once the status is final", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(unwrapped(PAID));
    stubGlobal("fetch", fetchSpy);

    renderOrder(PENDING.event.slug, PAID);
    await waitFor(() => expect(replace).toHaveBeenCalled());

    const afterLoad = fetchSpy.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(fetchSpy.mock.calls.length).toBe(afterLoad);
  });
});

/**
 * The subject moved with the read (frontend-architecture-refactor FR-005a, FR-034a).
 *
 * An order that cannot be fetched is now decided by the server component, before
 * anything renders — so these exercise the page itself rather than the view it
 * hands down. The page is an async function: awaiting it yields the element it
 * would have returned.
 */
describe("order page — unknown order", () => {
  /**
   * An order number that matches nothing is a **dead end**, raised rather than
   * rendered (frontend-architecture-refactor FR-026c).
   *
   * It used to be an inline panel inside a 200. Two things were wrong with that
   * and only one was visible: a shared confirmation link that had since gone
   * read to a crawler as a working page, and a visitor got a second screen for
   * an outcome the site already has one for. The wording now lives in
   * `not-found.tsx`, which is also what answers the 404.
   */
  it("raises a dead end rather than rendering one", async () => {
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

    await expect(
      OrderPage({
        params: Promise.resolve({
          slug: PENDING.event.slug,
          orderNumber: PENDING.order_id,
        }),
      }),
    ).rejects.toThrow(/NEXT_NOT_FOUND/);

    expect(notFoundRaised).toHaveBeenCalled();
  });

  /**
   * The other half, and the one a careless fix breaks: a read that FAILED is
   * not a subject that is MISSING. A 404 for an outage tells a crawler the page
   * is permanently gone and tells the guest to stop trying (FR-026).
   *
   * The failure is **rethrown** rather than rendered here (FR-026d): the
   * segment's `error.tsx` owns that screen, so what this asserts is that the
   * page lets it through without turning it into a dead end.
   */
  it("lets a failed read reach the error boundary, not the dead end", async () => {
    stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse({ code: 500000, message: "Upstream is down." }, 500),
        ),
    );

    await expect(
      OrderPage({
        params: Promise.resolve({
          slug: PENDING.event.slug,
          orderNumber: PENDING.order_id,
        }),
      }),
    ).rejects.toThrow(/failed with status 500/);

    expect(notFoundRaised).not.toHaveBeenCalled();
  });
});
