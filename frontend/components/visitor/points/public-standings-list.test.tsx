import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import type { PublicEntry } from "@/types/points/visitor";

import { PublicStandingsList } from "./public-standings-list";

afterEach(cleanup);

function board(count: number): PublicEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    entry_id: `entry-${index + 1}`,
    rank: index + 1,
    username: `Player_${String(index + 1).padStart(2, "0")}`,
    points: String((count - index) * 1000),
  }));
}

function bodyRows() {
  const table = screen.getByRole("table", { name: "Standings" });
  // The first row group is the header.
  return within(table).getAllByRole("row").slice(1);
}

describe("PublicStandingsList", () => {
  it("lists places 4 to 20 and leaves 1 to 3 to the podium", () => {
    render(<PublicStandingsList entries={board(20)} />);

    const rows = bodyRows();
    expect(rows).toHaveLength(17);
    expect(rows[0]).toHaveTextContent("Player_04");
    expect(rows[16]).toHaveTextContent("Player_20");
    expect(screen.queryByText("Player_03")).toBeNull();
  });

  // FR-007's second line: the API never sends a 21st entry, and if a frame
  // ever did, this still would not name it.
  it("never renders more than seventeen rows, whatever it is handed", () => {
    render(<PublicStandingsList entries={board(25)} />);

    expect(bodyRows()).toHaveLength(17);
    expect(screen.queryByText("Player_21")).toBeNull();
    expect(screen.queryByText("Player_25")).toBeNull();
  });

  it("prints points with thousands separators", () => {
    render(<PublicStandingsList entries={board(20)} />);

    // Rank 4 of 20 holds (20 - 3) * 1000.
    expect(within(bodyRows()[0]).getByText("17,000")).toBeInTheDocument();
  });

  // FR-008, clarified 2026-09-17: a visitor the gate admitted is on the board
  // before earning anything. Their row is a row like any other, on zero.
  it("lists a participant on zero points as 0", () => {
    const entries = board(5);
    entries[4] = { ...entries[4], points: "0" };
    render(<PublicStandingsList entries={entries} />);

    const last = bodyRows()[1];
    expect(last).toHaveTextContent("Player_05");
    expect(within(last).getByText("0")).toBeInTheDocument();
  });

  it("marks the visitor's own row, and only that one", () => {
    render(<PublicStandingsList entries={board(20)} ownEntryId="entry-7" />);

    const marked = bodyRows().filter((row) => within(row).queryByText("YOU"));
    expect(marked).toHaveLength(1);
    expect(marked[0]).toHaveTextContent("Player_07");
  });

  it("renders nothing when the podium holds everyone", () => {
    const { container } = render(<PublicStandingsList entries={board(3)} />);

    expect(container).toBeEmptyDOMElement();
  });

  // Keyed on the entry id, so a CLIMB is a move of the same row rather than one
  // row disappearing and another appearing.
  it("moves the SAME row when two places swap", () => {
    const before = board(6);
    const { rerender } = render(<PublicStandingsList entries={before} />);
    const climber = bodyRows()[1];

    const swapped = before.map((entry) =>
      entry.rank === 4
        ? { ...entry, rank: 5 }
        : entry.rank === 5
          ? { ...entry, rank: 4 }
          : entry,
    );
    swapped.sort((a, b) => a.rank - b.rank);
    rerender(<PublicStandingsList entries={swapped} />);

    const rows = bodyRows();
    expect(rows[0]).toHaveTextContent("Player_05");
    /*
      THE SAME ELEMENT, now first. That identity is what FLIP animates — the row
      is translated back to where it was and eased to where it is — and it is
      what a class-only animation could never express, because a row that fades
      in where it landed is indistinguishable from a different row appearing.

      The travel itself is asserted in `useRowFlip`'s own test and in the
      browser: happy-dom reports `offsetTop` as 0 for everything, so there are
      no distances here to measure.
    */
    expect(rows[0]).toBe(climber);
    expect(rows[0].getAttribute("data-move")).toBe("up");
    expect(rows[1].getAttribute("data-move")).toBe("down");
  });

  it("keeps a promoted row on screen while it leaves", () => {
    /*
      Promotion onto the podium removes a competitor from this list entirely, so
      the row used to blink out while everything below it jumped up. It is held
      at the rank it had — that is the only place an exit can read from — and
      carries the fade-out class while it goes.
    */
    const before = board(6);
    const { rerender } = render(<PublicStandingsList entries={before} />);

    // #4 is promoted: gone from the list, and everyone below moves up.
    const promoted = before
      .filter((entry) => entry.rank !== 4)
      .map((entry) =>
        entry.rank > 4 ? { ...entry, rank: entry.rank - 1 } : entry,
      );
    rerender(<PublicStandingsList entries={promoted} />);

    const leaving = bodyRows().find(
      (row) => row.getAttribute("data-move") === "left",
    );
    expect(
      leaving,
      "the promoted row vanished instead of leaving",
    ).toBeTruthy();
    expect(leaving?.className).toContain("animate-out");
    expect(leaving?.className).toContain("fade-out");
  });
});
