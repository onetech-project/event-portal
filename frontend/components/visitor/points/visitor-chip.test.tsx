import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { VisitorStanding } from "@/types/points/visitor";

import { VisitorChip } from "./visitor-chip";

afterEach(cleanup);

function standing(overrides: Partial<VisitorStanding> = {}): VisitorStanding {
  return {
    entry_id: "3f9c",
    username: "MANJO_star",
    username_is_default: false,
    points: "18120",
    gap: { kind: "first", points: "6060" },
    ends_at: "2026-09-21T15:00:00Z",
    mission: {
      state: "open",
      points_per_upload: "100",
      used_today: 0,
      daily_limit: 5,
      accounts: {
        follow_event: "manjo.expo",
        follow_platform: "manjoindonesia",
        platform_name: "Manjo",
      },
    },
    ...overrides,
  };
}

describe("VisitorChip", () => {
  it("names the visitor and their place when they hold one", () => {
    render(<VisitorChip standing={standing({ rank: 8 })} onEdit={vi.fn()} />);

    expect(screen.getByText("MANJO_star")).toBeInTheDocument();
    expect(screen.getByText("Rank 8")).toBeInTheDocument();
    expect(screen.getByText("MS")).toBeInTheDocument();
  });

  /*
    FR-026: outside the Top 20 there is no rank in the response, and the chip
    must not invent a stand-in — "Rank —" is still a statement about a position
    the product declines to give.
  */
  it("says nothing about a rank the visitor does not have", () => {
    render(<VisitorChip standing={standing()} onEdit={vi.fn()} />);

    expect(screen.getByText("MANJO_star")).toBeInTheDocument();
    expect(screen.queryByText(/rank/i)).toBeNull();
  });

  it("offers no edit control until something can handle it", () => {
    render(<VisitorChip standing={standing({ rank: 1 })} />);

    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers a way to change the name, named for what it changes", () => {
    const onEdit = vi.fn();
    render(<VisitorChip standing={standing({ rank: 1 })} onEdit={onEdit} />);

    fireEvent.click(screen.getByRole("button", { name: "Change username" }));

    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});
