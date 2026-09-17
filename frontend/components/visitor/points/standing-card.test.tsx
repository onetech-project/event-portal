import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { StandingCard } from "./standing-card";

afterEach(cleanup);

/**
 * The pill's sentence, reached through the part the design sets in BOLD (node
 * 1680-9964).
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
    ─────────────────────────────────────────────────────────────────────────
    THE RACE COUNTS PARTICIPANTS (node 1680-9964, reversed 2026-09-16).

    This asserted the OPPOSITE until today — "never participants" — because
    FR-025 had resolved it in favour of points. The resolution changed: for
    somebody already on the board, the people between them and the top are what
    they are racing, and that is what the design says.
    ─────────────────────────────────────────────────────────────────────────
  */
  it("counts the PEOPLE ahead on the way to first place", () => {
    render(
      <StandingCard
        points="18120"
        gap={{ kind: "first", points: "6060" }}
        ahead={7}
      />,
    );

    expect(pill("7 more participants")).toBe(
      "Need 7 more participants to claim 1st place!",
    );
    // The points gap is no longer the sentence, even though the payload still
    // carries it.
    expect(screen.queryByText(/6,060/)).toBeNull();
  });

  it("says one participant, singular, for the runner-up", () => {
    // Rank 2 is one place short, which is when the sentence is read hardest.
    render(
      <StandingCard
        points="24000"
        gap={{ kind: "first", points: "180" }}
        ahead={1}
      />,
    );

    expect(pill("1 more participant")).toBe(
      "Need 1 more participant to claim 1st place!",
    );
  });

  it("falls back to points when there is no count to give", () => {
    // Rendering "Need NaN more participants" on somebody's screen is not an
    // acceptable way to find out a count went missing.
    render(
      <StandingCard points="18120" gap={{ kind: "first", points: "6060" }} />,
    );

    expect(pill("6,060 more points")).toBe(
      "Need 6,060 more points to claim 1st place!",
    );
  });

  it("names the one point to first on a board nobody is on yet", () => {
    // FR-027: nobody to count, so "Need 0 more participants" would be a lie —
    // and one point is exactly what first place costs.
    render(
      <StandingCard
        points="0"
        gap={{ kind: "first", points: "1" }}
        ahead={0}
      />,
    );

    expect(pill("1 more point")).toBe("Need 1 more point to claim 1st place!");
  });

  it("counts points to the Top 20 for somebody outside it", () => {
    render(
      <StandingCard points="15250" gap={{ kind: "top20", points: "3250" }} />,
    );

    expect(pill("3,250 more points")).toBe(
      "3,250 more points to reach Top 20!",
    );
  });

  // One point short is exactly when the sentence is read most carefully. The
  // Top-20 sentence still counts POINTS and must: below a FULL board the number
  // of people ahead is the rank FR-026 withholds, so there is none to count.
  it("says one point, singular, on the way to the Top 20", () => {
    render(<StandingCard points="100" gap={{ kind: "top20", points: "1" }} />);

    expect(pill("1 more point")).toBe("1 more point to reach Top 20!");
  });

  it("sets the figure apart, and nothing else", () => {
    /*
      Node 1680-9964 bolds "19 More Participants" and leaves the words around it
      in the pill's cyan. The figure is the only part that MOVES — the rest of
      the sentence is the same on every board — so the emphasis is what lets a
      visitor read the number without reading the sentence again.
    */
    render(
      <StandingCard
        points="18120"
        gap={{ kind: "first", points: "6060" }}
        ahead={7}
      />,
    );

    const figure = screen.getByText("7 more participants");
    expect(figure.tagName).toBe("STRONG");
    // "Need" and "to claim 1st place!" are NOT in it.
    expect(figure.textContent).toBe("7 more participants");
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
