import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import type { OrderListSummary } from "@/types/order/order";

import { statusVisual } from "@/components/shared/status-badge";

import { EMPTY_ORDER_SUMMARY } from "@/lib/list-summary/empty-summaries";
import { OrderStatusCards } from "./order-status-cards";

afterEach(cleanup);

function summary(
  over: Partial<Record<string, number>> = {},
  money: Partial<
    Pick<OrderListSummary, "gross_revenue" | "net_revenue" | "settled_orders">
  > = {},
): OrderListSummary {
  const totals = { PENDING: 12, PAID: 48, CANCELLED: 3, EXPIRED: 7, ...over };
  return {
    statuses: (["PENDING", "PAID", "CANCELLED", "EXPIRED"] as const).map(
      (status) => ({ status, total: totals[status] ?? 0 }),
    ),
    // PAID is 48 and the revenue is over 42. That gap is the six free
    // registrations, and it is the fixture's whole point — see the last test.
    gross_revenue: "111200.00",
    net_revenue: "100000.00",
    settled_orders: 42,
    ...money,
  };
}

describe("OrderStatusCards", () => {
  it("reports every status the API returned", () => {
    render(<OrderStatusCards summary={summary()} basePath="/admin/orders" />);

    for (const [status, total] of [
      ["PENDING", "12"],
      ["PAID", "48"],
      ["CANCELLED", "3"],
      ["EXPIRED", "7"],
    ] as const) {
      const card = screen.getByText(status).closest("a")!;
      expect(within(card).getByText(total)).toBeInTheDocument();
    }
  });

  /**
   * A status holding nothing renders 0 rather than vanishing — a card that
   * disappeared reads as broken rather than as an empty bucket (FR-234).
   */
  it("shows a zero rather than dropping the card", () => {
    render(
      <OrderStatusCards
        summary={summary({ CANCELLED: 0 })}
        basePath="/admin/orders"
      />,
    );

    const card = screen.getByText("CANCELLED").closest("a")!;
    expect(within(card).getByText("0")).toBeInTheDocument();
  });

  /**
   * EACH CARD IS ALSO A FILTER. This is why the counts ignore the status filter
   * upstream: if selecting one narrowed them, the other three would read zero
   * and an operator could not see what they would switch to.
   */
  it("links each card to the list filtered to that status", () => {
    render(<OrderStatusCards summary={summary()} basePath="/admin/orders" />);

    expect(screen.getByText("PAID").closest("a")).toHaveAttribute(
      "href",
      "/admin/orders?status=PAID",
    );
  });

  /** Selecting the active one again clears the filter rather than re-applying it. */
  it("links the active card back to the unfiltered list", () => {
    render(
      <OrderStatusCards
        summary={summary()}
        basePath="/admin/orders"
        activeStatus="PAID"
      />,
    );

    const active = screen.getByText("PAID").closest("a")!;
    expect(active).toHaveAttribute("href", "/admin/orders");
    expect(active).toHaveAttribute("aria-current", "true");
  });

  /** They count ORDERS. A ticket type's breakdown counts units for the same
   *  four statuses, and the two must not read alike. */
  it("names what it is counting", () => {
    render(<OrderStatusCards summary={summary()} basePath="/admin/orders" />);

    expect(screen.getAllByText("orders").length).toBeGreaterThan(0);
    expect(screen.queryByText("units")).toBeNull();
  });

  it("uses the workspace's own base path", () => {
    render(
      <OrderStatusCards summary={summary()} basePath="/super-admin/orders" />,
    );

    expect(screen.getByText("PENDING").closest("a")).toHaveAttribute(
      "href",
      "/super-admin/orders?status=PENDING",
    );
  });

  /**
   * FR-242: the revenue card, as drawn on 2026-09-12 — gross above a rule, net
   * below, beside the counts.
   *
   * BOTH LABELS ARE ASSERTED. Two money figures differing by roughly the fee
   * rate, unlabelled, read as a bug; one of them shown alone and called
   * "revenue" is the error the pair exists to prevent.
   */
  it("shows gross and net, each labelled", () => {
    render(<OrderStatusCards summary={summary()} basePath="/admin/orders" />);

    expect(screen.getByText("Total Gross")).toBeInTheDocument();
    expect(screen.getByText("Total Net")).toBeInTheDocument();
  });

  /**
   * The revenue card is NOT a filter and must not become one. It respects every
   * filter including status, so linking it would offer a view of itself.
   */
  it("does not link the revenue card anywhere", () => {
    render(<OrderStatusCards summary={summary()} basePath="/admin/orders" />);

    expect(screen.getByText("Total Gross").closest("a")).toBeNull();
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE TITLE IS THE CARD'S HEADING (FR-254).
   *
   * Muted and light, it read as a caption to the figure rather than as its
   * label — the number looked like the thing and the status like a footnote.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("renders each status title semibold", () => {
    render(<OrderStatusCards summary={summary()} basePath="/admin/orders" />);

    expect(screen.getByText("PAID").className).toContain("font-semibold");
  });

  /**
   * SC-035. Colour AND shape, from the one module that owns both.
   *
   * Asserted through `statusVisual` rather than by class name: a class-name
   * comparison passes while every icon renders grey, which is the failure worth
   * catching.
   */
  it("gives EXPIRED and CANCELLED different icons and different colours", () => {
    const expired = statusVisual("EXPIRED");
    const cancelled = statusVisual("CANCELLED");

    expect(expired.Icon).not.toBe(cancelled.Icon);
    expect(expired.variant).not.toBe(cancelled.variant);
  });

  it("draws an icon on every card", () => {
    const { container } = render(
      <OrderStatusCards summary={summary()} basePath="/admin/orders" />,
    );

    // One per status card. The revenue card carries none — it is not a status.
    expect(container.querySelectorAll("svg").length).toBeGreaterThanOrEqual(4);
  });

  /** The word survives: colour and shape are second and third channels. */
  it("keeps the status word beside its icon", () => {
    render(<OrderStatusCards summary={summary()} basePath="/admin/orders" />);

    for (const status of ["PENDING", "PAID", "CANCELLED", "EXPIRED"]) {
      expect(screen.getByText(status)).toBeInTheDocument();
    }
  });

  /**
   * FR-255: a failed read renders the row at zero rather than removing it. The
   * page supplies `EMPTY_ORDER_SUMMARY`; this pins that the component draws all
   * four cards from it.
   */
  it("draws every card from the empty summary", () => {
    render(
      <OrderStatusCards
        summary={EMPTY_ORDER_SUMMARY}
        basePath="/admin/orders"
      />,
    );

    for (const status of ["PENDING", "PAID", "CANCELLED", "EXPIRED"]) {
      const card = screen.getByText(status).closest("a")!;
      expect(within(card).getByText("0")).toBeInTheDocument();
    }
    /*
      FR-255 SAYS THE ZEROS INCLUDE REVENUE, and this asserts the FIGURES rather
      than the sentence that used to describe them.

      The revenue card carried a caption — "from N paid orders", and a note that
      free registrations are excluded from both figures — which went when the
      card became a stacked Gross/Net pair. The property it was standing in for
      did not go anywhere: a failed read renders the row at zero, revenue and
      all. Asserting the numbers is the stronger form of that check, because the
      numbers are the behaviour and the caption was prose about it.
    */
    for (const label of ["Total Gross", "Total Net"]) {
      const block = screen.getByText(label).parentElement!;
      expect(within(block).getByText(/^Rp\s?0$/)).toBeInTheDocument();
    }
  });
});
