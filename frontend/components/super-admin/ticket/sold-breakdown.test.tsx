import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "bun:test";

import { SoldBreakdown } from "@/components/super-admin/ticket/sold-breakdown";
import type { SoldBucket } from "@/types/ticket/ticket-type";

// The four seeded statuses, in master-list id order — the order the server sends.
function buckets(
  overrides: Partial<Record<string, number>> = {},
): SoldBucket[] {
  return [
    { status: "PENDING", units: overrides.PENDING ?? 0, holds_inventory: true },
    { status: "PAID", units: overrides.PAID ?? 0, holds_inventory: true },
    {
      status: "CANCELLED",
      units: overrides.CANCELLED ?? 0,
      holds_inventory: false,
    },
    {
      status: "EXPIRED",
      units: overrides.EXPIRED ?? 0,
      holds_inventory: false,
    },
  ];
}

describe("SoldBreakdown", () => {
  it("reports each status separately rather than as one merged figure", () => {
    render(
      <SoldBreakdown
        buckets={buckets({ PAID: 2, PENDING: 3, EXPIRED: 5, CANCELLED: 7 })}
      />,
    );

    // The defect this replaced would have shown a single "17 sold" here.
    expect(screen.queryByText(/17/)).not.toBeInTheDocument();
    for (const units of ["2", "3", "5", "7"]) {
      expect(screen.getByText(units)).toBeInTheDocument();
    }
  });

  // FR-009: "no expired orders" and "the expired bucket is missing" must not
  // render the same way.
  it("renders a zero bucket rather than omitting it", () => {
    render(<SoldBreakdown buckets={buckets({ PAID: 4 })} />);

    for (const label of [
      /Menunggu \/ Pending/i,
      /Kedaluwarsa \/ Expired/i,
      /Dibatalkan \/ Cancelled/i,
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getAllByText("0")).toHaveLength(3);
  });

  // FR-008: only the settled bucket may carry the unqualified word.
  it("labels only the settled bucket as sold", () => {
    render(<SoldBreakdown buckets={buckets({ PAID: 1, PENDING: 1 })} />);

    expect(screen.getByText(/Terjual \/ Sold/i)).toBeInTheDocument();
    expect(screen.getByText(/Menunggu \/ Pending/i)).toBeInTheDocument();
  });

  // FR-007: the split that stops a reader subtracting released units from the
  // remaining quota a second time.
  it("separates buckets that hold quota from those that returned it", () => {
    render(<SoldBreakdown buckets={buckets({ PAID: 2, EXPIRED: 5 })} />);

    const holding = screen.getByText(
      /Memakai kuota \/ Holds quota:/i,
    ).parentElement;
    const released = screen.getByText(
      /Kuota dikembalikan \/ Quota returned:/i,
    ).parentElement;

    expect(
      within(holding as HTMLElement).getByText(/Terjual \/ Sold/i),
    ).toBeInTheDocument();
    expect(
      within(released as HTMLElement).getByText(/Kedaluwarsa \/ Expired/i),
    ).toBeInTheDocument();
    expect(
      within(holding as HTMLElement).queryByText(/Kedaluwarsa \/ Expired/i),
    ).not.toBeInTheDocument();
  });

  // FR-010: the bucket set is data. A status the frontend has never heard of must
  // still appear with its units, or the figures stop adding up.
  it("renders an unrecognised status by name instead of dropping it", () => {
    render(
      <SoldBreakdown
        buckets={[
          ...buckets({ PAID: 1 }),
          { status: "REFUNDED", units: 9, holds_inventory: false },
        ]}
      />,
    );

    expect(screen.getByText(/REFUNDED/)).toBeInTheDocument();
    expect(screen.getByText("9")).toBeInTheDocument();
  });

  it("groups an unclassified status with the ones that returned their quota", () => {
    render(
      <SoldBreakdown
        buckets={[
          ...buckets({ PAID: 1 }),
          { status: "REFUNDED", units: 9, holds_inventory: false },
        ]}
      />,
    );

    const released = screen.getByText(
      /Kuota dikembalikan \/ Quota returned:/i,
    ).parentElement;
    expect(
      within(released as HTMLElement).getByText(/REFUNDED/),
    ).toBeInTheDocument();
  });

  // A package or ticket type read without the order domain wired in has no
  // breakdown to show; an empty frame would read as "zero of everything".
  it("renders nothing when there are no buckets at all", () => {
    const { container } = render(<SoldBreakdown buckets={[]} />);

    expect(container).toBeEmptyDOMElement();
  });
});
