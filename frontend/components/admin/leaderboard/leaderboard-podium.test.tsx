import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Standing } from "@/types/points/admin";

/*
  The podium mounts the adjust dialog now (FR-223), which reaches `useRouter`.

  All three exports, not just the one used: `mock.module` replaces a module for
  the whole test PROCESS, so a partial mock surfaces as "Export named
  'usePathname' not found" in whichever neighbouring file imports it next — a
  failure that never names this one.
*/
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/admin/leaderboard",
  // The route's own parameters, which the dialog reads for its event through
  // the staff workspace hooks.
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/services/points/adjust-visitor-points", () => ({
  adjustVisitorPoints: vi.fn(async () => ({ status: "success" })),
}));

const { LeaderboardPodium } = await import("./leaderboard-podium");

afterEach(cleanup);

function standing(rank: number, handle: string, points: string): Standing {
  return {
    rank,
    username: handle,
    username_is_default: true,
    email: `${handle}@example.com`,
    points,
    // The ALL-TIME total, which the adjust dialog caps deductions against
    // (FR-110, FR-223). Defaulted to the window figure here: the two agree
    // until a window is set, and no test in this file sets one.
    balance: points,
    last_at: "2026-09-03T10:00:00Z",
  };
}

const THREE = [
  standing(1, "dot_mod", "24180"),
  standing(2, "ox_va", "19820"),
  standing(3, "geek_vape", "18400"),
];

describe("LeaderboardPodium", () => {
  it("shows the top three with their scores", () => {
    render(<LeaderboardPodium standings={THREE} />);

    expect(screen.getByText("dot_mod")).toBeInTheDocument();
    expect(screen.getByText("ox_va")).toBeInTheDocument();
    expect(screen.getByText("geek_vape")).toBeInTheDocument();
    // Grouped, so a screen reader is told these three belong together.
    expect(screen.getByText("24,180")).toBeInTheDocument();
  });

  /**
   * The DOM order is the RANKING, whatever the layout does.
   *
   * The winner sits in the middle visually — `order-2` — because the centre
   * plinth is tallest and reads first. A screen reader and the tab sequence
   * must still get 1, 2, 3, so the list is written in rank order and only the
   * CSS moves it.
   */
  it("lists them in rank order even though the winner renders in the middle", () => {
    render(<LeaderboardPodium standings={THREE} />);

    const items = within(
      screen.getByRole("list", { name: /top three/i }),
    ).getAllByRole("listitem");

    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("dot_mod");
    expect(items[1]).toHaveTextContent("ox_va");
    expect(items[2]).toHaveTextContent("geek_vape");
  });

  /**
   * Only FIRST wears the event's colour.
   *
   * Second and third are a fixed cyan on purpose: if all three took `--primary`
   * the podium would carry no ordering of its own, and an organiser choosing a
   * pale brand would flatten it entirely.
   */
  it("gives the event's colour to the winner alone", () => {
    const { container } = render(<LeaderboardPodium standings={THREE} />);
    const items = container.querySelectorAll("li");

    expect(items[0].innerHTML).toContain("text-primary");
    expect(items[1].innerHTML).toContain("text-highlight");
    expect(items[1].innerHTML).not.toContain("text-primary");
  });

  /**
   * Fewer than three shows what it HAS (changed 2026-09-03).
   *
   * It used to hide below three, on the reasoning that an empty plinth is more
   * furniture than result. That was wrong for the case it matters in: early in
   * an event there are one or two scorers and the podium is the whole screen.
   * It is doubly wrong now the table starts at #4 — hiding the podium would
   * leave the leader appearing NOWHERE.
   */
  it("stands up whoever it has, without inventing the rest", () => {
    render(<LeaderboardPodium standings={THREE.slice(0, 2)} />);

    const items = within(
      screen.getByRole("list", { name: /top three/i }),
    ).getAllByRole("listitem");

    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("dot_mod");
    expect(items[1]).toHaveTextContent("ox_va");
  });

  it("shows a single leader alone", () => {
    render(<LeaderboardPodium standings={THREE.slice(0, 1)} />);

    expect(
      within(screen.getByRole("list", { name: /top three/i })).getAllByRole(
        "listitem",
      ),
    ).toHaveLength(1);
  });

  // Never more than three: the fourth onwards belong to the table below.
  it("never stands up more than three", () => {
    render(
      <LeaderboardPodium
        standings={[...THREE, standing(4, "smok@example.com", "100")]}
      />,
    );

    expect(
      within(screen.getByRole("list", { name: /top three/i })).getAllByRole(
        "listitem",
      ),
    ).toHaveLength(3);
  });

  it("renders nothing at all for an empty ranking", () => {
    const { container } = render(<LeaderboardPodium standings={[]} />);

    expect(container).toBeEmptyDOMElement();
  });
});
