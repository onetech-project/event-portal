import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { LeaderboardPodium, type PodiumEntry } from "./leaderboard-podium";

afterEach(cleanup);

const entry = (rank: number, over: Partial<PodiumEntry> = {}): PodiumEntry => ({
  key: `k${rank}`,
  username: `Player_0${rank}`,
  points: `${(4 - rank) * 100}`,
  rank,
  ...over,
});

/**
 * ONE podium for the venue screen and the console (spec 029 FR-004).
 *
 * It was drawn twice until 2026-09-16, and the copies had already diverged.
 * These assertions are the ones that made sharing safe: it takes a key it never
 * renders, and the console's pencil arrives as a prop the board simply does not
 * pass.
 */
describe("LeaderboardPodium", () => {
  it("orders the places 1-2-3 in the DOM whatever the screen shows", () => {
    // `order-*` puts the winner in the middle visually; a screen reader and the
    // tab sequence still get the actual ranking.
    render(<LeaderboardPodium entries={[entry(1), entry(2), entry(3)]} />);

    const places = within(
      screen.getByRole("list", { name: /top three/i }),
    ).getAllByRole("listitem");
    expect(places[0]).toHaveTextContent("Player_01");
    expect(places[1]).toHaveTextContent("Player_02");
    expect(places[2]).toHaveTextContent("Player_03");
  });

  it("draws the places nobody holds yet", () => {
    // The opening minutes of every event. A podium with one column reads as a
    // broken page, and with the table starting at #4 the leader would appear
    // nowhere at all.
    const { container } = render(<LeaderboardPodium entries={[entry(1)]} />);

    expect(screen.getByText("Player_01")).toBeInTheDocument();
    expect(container.querySelectorAll("[data-empty-place]")).toHaveLength(2);
  });

  it("never renders the key it is given", () => {
    /*
      THE ASSERTION THAT MADE SHARING SAFE. The public board's note used to
      argue that a shared podium would need a prop saying "leave the email out"
      — which somebody would one day forget to pass. There is no such prop: the
      key identifies a plinth and is never drawn, so the console passing an
      email cannot put one on a screen.
    */
    render(
      <LeaderboardPodium
        entries={[entry(1, { key: "ada@example.com" })]}
        ownKey="ada@example.com"
      />,
    );

    expect(screen.queryByText(/ada@example.com/)).toBeNull();
    expect(document.body.innerHTML).not.toContain("ada@example.com");
  });

  it("marks the reader's own place, and only theirs", () => {
    render(<LeaderboardPodium entries={[entry(1), entry(2)]} ownKey="k2" />);

    expect(screen.getAllByText("YOU")).toHaveLength(1);
  });

  it("offers nothing to press unless an action is given", () => {
    // What keeps the public board a board rather than a console.
    render(<LeaderboardPodium entries={[entry(1), entry(2), entry(3)]} />);

    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("renders the console's action against each place", () => {
    const action = mock((row: PodiumEntry) => (
      <button type="button">Adjust {row.username}</button>
    ));
    render(
      <LeaderboardPodium entries={[entry(1), entry(2)]} action={action} />,
    );

    expect(
      screen.getByRole("button", { name: "Adjust Player_01" }),
    ).toBeInTheDocument();
    // Not against the empty place: there is nobody there to adjust.
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("flashes a name that CHANGED, and nothing on first paint", () => {
    /*
      The podium's only movement (clarified 2026-09-16). Rank changes are
      deliberately still — three plinths sliding past each other is the busiest
      thing on a venue screen — but a competitor renaming themselves mid-event
      changes a name the room has been watching.
    */
    const { rerender } = render(
      <LeaderboardPodium entries={[entry(1), entry(2)]} />,
    );
    expect(document.querySelector("[data-renamed]")).toBeNull();

    rerender(
      <LeaderboardPodium
        entries={[entry(1, { username: "Arjuna" }), entry(2)]}
      />,
    );

    const flashed = document.querySelector("[data-renamed]");
    expect(flashed?.textContent).toBe("Arjuna");
    expect(flashed?.className).toContain("scale-110");
  });

  it("does not flash a name that merely arrived", () => {
    // A new plinth is a new competitor, not an edit. Flashing it would announce
    // a rename nobody made.
    const { rerender } = render(<LeaderboardPodium entries={[entry(1)]} />);

    rerender(<LeaderboardPodium entries={[entry(1), entry(2)]} />);

    expect(document.querySelector("[data-renamed]")).toBeNull();
  });
});
