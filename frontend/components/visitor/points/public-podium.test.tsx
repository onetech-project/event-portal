import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import type { PublicEntry } from "@/types/points/visitor";

import { PublicPodium } from "./public-podium";

afterEach(cleanup);

function entry(rank: number, username: string, points: string): PublicEntry {
  return { entry_id: `entry-${rank}`, rank, username, points };
}

const THREE = [
  entry(1, "Dotmod", "24180.00"),
  entry(2, "OXVA", "19820.00"),
  entry(3, "GEEK_vape", "18400.00"),
];

function places() {
  return within(screen.getByRole("list", { name: /top three/i })).getAllByRole(
    "listitem",
  );
}

describe("PublicPodium", () => {
  it("lists the top three in rank order, whatever order they sit on screen", () => {
    render(<PublicPodium entries={THREE} />);

    const items = places();
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Dotmod");
    expect(items[1]).toHaveTextContent("OXVA");
    expect(items[2]).toHaveTextContent("GEEK_vape");
    // The winner is moved to the centre by CSS alone.
    expect(items[0]).toHaveClass("order-2");
    expect(items[1]).toHaveClass("order-1");
    expect(items[2]).toHaveClass("order-3");
  });

  it("prints points with thousands separators", () => {
    render(<PublicPodium entries={THREE} />);

    expect(screen.getByText("24,180")).toBeInTheDocument();
    expect(screen.getByText("19,820")).toBeInTheDocument();
  });

  it("draws initials from the display name", () => {
    render(<PublicPodium entries={THREE} />);

    expect(screen.getByText("DO")).toBeInTheDocument();
    expect(screen.getByText("GV")).toBeInTheDocument();
  });

  // The opening minutes of an event: one scorer, and two places nobody holds.
  it("keeps the podium's shape with fewer than three, announcing only who is there", () => {
    const { container } = render(
      <PublicPodium entries={[entry(1, "Dotmod", "10")]} />,
    );

    expect(places()).toHaveLength(1);
    expect(container.querySelectorAll("[data-empty-place]")).toHaveLength(2);
  });

  it("marks the visitor's own place, and nobody else's", () => {
    render(<PublicPodium entries={THREE} ownEntryId="entry-2" />);

    const items = places();
    expect(within(items[1]).getByText("YOU")).toBeInTheDocument();
    expect(within(items[0]).queryByText("YOU")).toBeNull();
    expect(within(items[2]).queryByText("YOU")).toBeNull();
  });

  it("marks nobody for an anonymous viewer", () => {
    render(<PublicPodium entries={THREE} />);

    expect(screen.queryByText("YOU")).toBeNull();
  });
});
