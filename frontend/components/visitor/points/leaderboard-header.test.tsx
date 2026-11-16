import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { LeaderboardHeader } from "./leaderboard-header";

afterEach(cleanup);

describe("LeaderboardHeader", () => {
  it("shows the event's logo, named for the event", () => {
    render(
      <LeaderboardHeader
        event={{
          name: "MANJO 2026",
          logo_url: "https://store.example/brand/logo.png",
        }}
      />,
    );

    const logo = screen.getByRole("img", { name: "MANJO 2026" });
    expect(logo).toHaveAttribute("src", "https://store.example/brand/logo.png");
  });

  /*
    An event with no logo wears the platform's Manjo mark, ALONE (spec 033
    FR-006).

    It was a ticket glyph beside the event's name (spec 031 FR-007), and before
    that the name as bare text. The 2026-11-11 clarification withdrew the name,
    so an unbranded venue screen no longer names its event in the header — an
    accepted cost, recorded in spec 033's edge cases. The name's absence and the
    glyph's absence are both asserted, because either one coming back would be
    the old rule returning.
  */
  it("falls back to the Manjo mark alone when there is no logo", () => {
    const { container } = render(
      <LeaderboardHeader event={{ name: "MANJO 2026", logo_url: "" }} />,
    );

    expect(screen.getByRole("img", { name: "Manjo" })).toHaveAttribute(
      "src",
      "/brand/manjo.png",
    );
    expect(screen.queryByText("MANJO 2026")).toBeNull();
    expect(container.querySelector("svg")).toBeNull();
  });

  // `null` as well as `""`. `EventDetail.logo_url` is nullable and the board's
  // payload is not, so one component has to take either.
  it("treats a null logo as no logo", () => {
    render(
      <LeaderboardHeader event={{ name: "MANJO 2026", logo_url: null }} />,
    );

    expect(screen.getByRole("img", { name: "Manjo" })).toBeInTheDocument();
    expect(screen.queryByText("MANJO 2026")).toBeNull();
  });

  it("renders what it is given on the right", () => {
    render(
      <LeaderboardHeader
        event={{ name: "MANJO 2026", logo_url: "" }}
        right={<button type="button">COME JOIN US!</button>}
      />,
    );

    expect(
      screen.getByRole("button", { name: "COME JOIN US!" }),
    ).toBeInTheDocument();
  });
});
