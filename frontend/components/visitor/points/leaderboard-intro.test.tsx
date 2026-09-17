import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { LeaderboardIntro } from "./leaderboard-intro";

afterEach(cleanup);

describe("LeaderboardIntro", () => {
  it("welcomes the visitor as one heading, whatever the line break", () => {
    render(<LeaderboardIntro />);

    expect(
      screen.getByRole("heading", { name: "Welcome to Millions Vault" }),
    ).toBeInTheDocument();
  });

  // The fade must yield to a reduced-motion preference: every animation class
  // is gated, so nothing moves for a reader who asked for stillness.
  it("gates every animation class behind motion-safe", () => {
    render(<LeaderboardIntro />);

    const classes = screen.getByRole("heading").className.split(/\s+/);
    const animated = classes.filter((name) =>
      /(^|:)(animate-|fade-|zoom-|duration-)/.test(name),
    );

    expect(animated.length).toBeGreaterThan(0);
    for (const name of animated) expect(name).toStartWith("motion-safe:");
  });
});
