import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { StandingCard } from "./standing-card";

afterEach(cleanup);

/**
 * The pill's sentence, reached through the part the design sets in BOLD (node
 * 933-3173).
 *
 * `getByText` cannot match the whole sentence any more: it joins only an
 * element's own text nodes, and the figure lives in a `<strong>` of its own. So
 * these assertions do both jobs at once — the emphasis is on the right words,
 * and the words around it still read as one sentence.
 */
function pill(bold: string) {
  const figure = screen.getByText(bold);
  expect(figure.tagName, `"${bold}" is not the bold part`).toBe("STRONG");
  return figure.closest("p")?.textContent;
}

describe("StandingCard", () => {
  it("shows the in-window total with thousands separators", () => {
    render(<StandingCard points="18120.00" gap={{ kind: "defend" }} />);

    expect(screen.getByText("YOUR TOTAL POINTS")).toBeInTheDocument();
    expect(screen.getByText("18,120")).toBeInTheDocument();
    expect(screen.getByText("POINTS")).toBeInTheDocument();
  });

  // Node 1524-30067's words since 2026-09-17 (FR-024).
  it("tells the leader to keep it up rather than to chase", () => {
    render(<StandingCard points="24180" gap={{ kind: "defend" }} />);

    expect(
      screen.getByText("🏆 You're in 1st place! Keep it up!"),
    ).toBeInTheDocument();
  });

  /*
    ───────────────────────────────────────────────────────────────────────────
    BOTH SENTENCES COUNT POINTS (node 933-3173, reversed back 2026-09-21).

    This asserted a count of PARTICIPANTS between 2026-09-16 and today. Node
    933-3173 draws the points gap — "Need 9,360 Points more to claim 1st
    Place!" — and FR-025 now says it too: a number the visitor can earn beats a
    number of people they can only outrank.
    ───────────────────────────────────────────────────────────────────────────
  */
  it("counts the POINTS to first place", () => {
    render(
      <StandingCard points="18120" gap={{ kind: "first", points: "6060" }} />,
    );

    expect(pill("6,060 points")).toBe(
      "Need 6,060 points more to claim 1st place!",
    );
  });

  it("says one point, singular, one point short of first", () => {
    /*
      FR-027, and the two ways to arrive at it: tied with the leader but placed
      second by the tie-break, and an EMPTY board where one point is exactly
      what first place costs. Both floor at 1, and both read "point".
    */
    render(
      <StandingCard points="24000" gap={{ kind: "first", points: "1" }} />,
    );

    expect(pill("1 point")).toBe("Need 1 point more to claim 1st place!");
  });

  it("counts points to the Top 20 for somebody outside it", () => {
    render(
      <StandingCard points="15250" gap={{ kind: "top20", points: "3250" }} />,
    );

    expect(pill("3,250 points")).toBe(
      "Need 3,250 points more to reach Top 20!",
    );
  });

  // One point short is exactly when the sentence is read most carefully.
  it("says one point, singular, on the way to the Top 20", () => {
    render(<StandingCard points="100" gap={{ kind: "top20", points: "1" }} />);

    expect(pill("1 point")).toBe("Need 1 point more to reach Top 20!");
  });

  it("sets the figure apart, and nothing else", () => {
    /*
      Node 933-3173 bolds "9,360 Points" and leaves the words around it in the
      pill's cyan. The figure is the only part that MOVES — the rest of the
      sentence is the same on every board — so the emphasis is what lets a
      visitor read the number without reading the sentence again.
    */
    render(
      <StandingCard points="18120" gap={{ kind: "first", points: "6060" }} />,
    );

    const figure = screen.getByText("6,060 points");
    expect(figure.tagName).toBe("STRONG");
    // "Need" and "more to claim 1st place!" are NOT in it.
    expect(figure.textContent).toBe("6,060 points");
  });

  it("renders the countdown it is given", () => {
    render(
      <StandingCard
        points="100"
        gap={{ kind: "defend" }}
        countdown={<p>EVENT ENDS IN</p>}
      />,
    );

    expect(screen.getByText("EVENT ENDS IN")).toBeInTheDocument();
  });
});
