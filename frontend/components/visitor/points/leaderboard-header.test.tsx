import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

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

  /*
    An event with no logo still says whose board this is — and since spec 031
    FR-007 it says so with a MARK beside the name, not with bare text.

    This assertion used to stop at "no image, name present". That passed for the
    wrong reason: bare text is also what a broken stylesheet looks like, and it
    disagreed with every other event-scoped surface. The icon is `aria-hidden`
    (the name carries the meaning), so `queryByRole("img")` still finds nothing
    — what changed is that something is now drawn.
  */
  it("falls back to the icon mark and the event's name when there is no logo", () => {
    const { container } = render(
      <LeaderboardHeader event={{ name: "JIVE 2026", logo_url: "" }} />,
    );

    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("JIVE 2026")).toBeInTheDocument();
    expect(container.querySelector("svg")).not.toBeNull();
  });

  // `null` as well as `""`. `EventDetail.logo_url` is nullable and the board's
  // payload is not, so one component has to take either.
  it("treats a null logo as no logo", () => {
    render(<LeaderboardHeader event={{ name: "JIVE 2026", logo_url: null }} />);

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
