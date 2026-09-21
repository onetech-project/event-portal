import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { stubGlobal } from "@/lib/test/globals";

import {
  CANCELLED,
  envelope,
  EXPIRED,
  notFoundRaised,
  PAID,
  renderDone,
  replace,
  resetSuccessPage,
} from "@/lib/test/order/success-page-fixtures";

beforeEach(resetSuccessPage);

describe("confirmation — an order still awaiting payment", () => {
  it("sends an order that is already paying back to the QR screen", async () => {
    stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(envelope({ ...PAID, status: "PENDING" })),
    );

    // The redirect is the response now (frontend-architecture-refactor FR-010d), so it throws rather
    // than being issued from an effect after the confirmation has painted.
    await expect(renderDone()).rejects.toThrow(/NEXT_REDIRECT/);
    expect(replace).toHaveBeenCalledWith(
      `/events/${PAID.event.slug}/orders/${PAID.order_id}/checkout`,
    );
  });

  it("sends an order whose payment never started back to the holder forms", async () => {
    stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        envelope({
          ...PAID,
          status: "PENDING",
          payment_started: false,
          payment: null,
        }),
      ),
    );

    await expect(renderDone()).rejects.toThrow(/NEXT_REDIRECT/);
    expect(replace).toHaveBeenCalledWith(
      `/events/${PAID.event.slug}/orders/${PAID.order_id}`,
    );
  });

  it("never calls a pending order cancelled on the way", async () => {
    stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(envelope({ ...PAID, status: "PENDING" })),
    );

    await expect(renderDone()).rejects.toThrow(/NEXT_REDIRECT/);
    expect(replace).toHaveBeenCalled();
    // Nothing rendered at all, which is stronger than the old assertion: the
    // page cannot mislabel an order it never produced a screen for.
    expect(
      screen.queryByRole("heading", { name: /order cancelled/i }),
    ).not.toBeInTheDocument();
  });

  it("does not forward a pending order reached through the wrong event", async () => {
    stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(envelope({ ...PAID, status: "PENDING" })),
    );

    // Raised, not rendered (FR-026c), and it outranks the step forward — which
    // would otherwise confirm the order exists and hand over its event.
    await expect(renderDone("some-other-event")).rejects.toThrow(
      /NEXT_NOT_FOUND/,
    );
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("confirmation — a paid order", () => {
  it("confirms the payment and names the event", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(PAID)));

    await renderDone();

    expect(
      await screen.findByRole("heading", { name: /payment successful/i }),
    ).toBeInTheDocument();
    expect(screen.getByText("Jazz Night 2026")).toBeInTheDocument();
  });

  it("shows the order number and the total paid", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(PAID)));

    await renderDone();

    expect(await screen.findByText(PAID.order_id)).toBeInTheDocument();
    expect(screen.getByText(/Rp\s?550[.,]000/)).toBeInTheDocument();
  });

  it("lists every purchased item with its quantity", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(PAID)));

    await renderDone();

    expect(await screen.findByText("Regular")).toBeInTheDocument();
    expect(screen.getByText(/Quantity: 2 tickets/i)).toBeInTheDocument();

    // A bundle is named by its package, not by a constituent ticket type.
    expect(screen.getByText("2-Day Bundle")).toBeInTheDocument();
    expect(screen.getByText(/Quantity: 1 ticket$/i)).toBeInTheDocument();
  });

  it("says a confirmation email was sent, and offers a way home", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(PAID)));

    await renderDone();

    expect(
      await screen.findByText(/email confirmation has been sent/i),
    ).toBeInTheDocument();

    // Button renders its anchor with role="button", as elsewhere in the app.
    // It leads to the event, not the site home, and its label says so — a
    // control naming a destination it does not have is what this pins.
    expect(
      screen.getByRole("button", { name: /back to the event/i }),
    ).toHaveAttribute("href", `/events/${PAID.event.slug}`);
    expect(
      screen.queryByRole("button", { name: /back to home/i }),
    ).not.toBeInTheDocument();
  });
});

describe("confirmation — an order that never got paid", () => {
  it("reports an expired order instead of congratulating the guest", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(EXPIRED)));

    await renderDone();

    expect(
      await screen.findByRole("heading", { name: /order expired/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /payment successful/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /back to the event/i }),
    ).toHaveAttribute("href", "/events/jazz-night-2026");
  });

  it("reports a cancelled order distinctly from an expired one", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(CANCELLED)));

    await renderDone();

    expect(
      await screen.findByRole("heading", { name: /order cancelled/i }),
    ).toBeInTheDocument();
  });

  it("offers no resend for an order with no tickets", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(EXPIRED)));

    await renderDone();
    await screen.findByRole("heading", { name: /order expired/i });

    expect(
      screen.queryByRole("button", { name: /resend email/i }),
    ).not.toBeInTheDocument();
  });
});

// FR-013: a confirmation discloses as much as the order itself.
describe("confirmation — wrong event", () => {
  it("raises a dead end for an order belonging to another event", async () => {
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(PAID)));

    await expect(renderDone("some-other-event")).rejects.toThrow(
      /NEXT_NOT_FOUND/,
    );

    expect(notFoundRaised).toHaveBeenCalled();
    // Nothing of the order reaches the page, the owning event's name least of
    // all: that alone would say which event the order belongs to.
    expect(screen.queryByText(PAID.order_id)).not.toBeInTheDocument();
    expect(screen.queryByText("Jazz Night 2026")).not.toBeInTheDocument();
    expect(screen.queryByText(/Rp\s?550[.,]000/)).not.toBeInTheDocument();
  });
});
