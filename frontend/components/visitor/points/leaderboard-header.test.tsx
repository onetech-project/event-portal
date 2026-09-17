import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { LeaderboardHeader } from "./leaderboard-header";

afterEach(cleanup);

describe("LeaderboardHeader", () => {
  it("shows the event's logo, named for the event", () => {
    render(
      <LeaderboardHeader
        event={{
          name: "JIVE 2026",
          logo_url: "https://store.example/brand/logo.png",
        }}
      />,
    );

    const logo = screen.getByRole("img", { name: "JIVE 2026" });
    expect(logo).toHaveAttribute("src", "https://store.example/brand/logo.png");
  });

  // An event with no logo still says whose board this is.
  it("falls back to the event's name when there is no logo", () => {
    render(<LeaderboardHeader event={{ name: "JIVE 2026", logo_url: "" }} />);

    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("JIVE 2026")).toBeInTheDocument();
  });

  it("renders what it is given on the right", () => {
    render(
      <LeaderboardHeader
        event={{ name: "JIVE 2026", logo_url: "" }}
        right={<button type="button">COME JOIN US!</button>}
      />,
    );

    expect(
      screen.getByRole("button", { name: "COME JOIN US!" }),
    ).toBeInTheDocument();
  });
});
