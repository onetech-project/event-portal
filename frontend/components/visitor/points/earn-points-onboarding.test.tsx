import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { EarnPointsOnboarding } from "./earn-points-onboarding";

afterEach(cleanup);

describe("EarnPointsOnboarding", () => {
  it("titles the screen", () => {
    render(<EarnPointsOnboarding onContinue={mock()} />);

    expect(
      screen.getByRole("heading", { name: "How to Earn Points" }),
    ).toBeInTheDocument();
  });

  it("lists the three ways to earn, in the design's order", () => {
    render(<EarnPointsOnboarding onContinue={mock()} />);

    const ways = within(screen.getByRole("list")).getAllByRole("listitem");

    expect(ways).toHaveLength(3);
    expect(ways[0]).toHaveTextContent(
      /^Treat Yourself: Snag some awesome merch!/,
    );
    expect(ways[1]).toHaveTextContent(
      /^Do it for the Story: Having a blast\? Prove it!/,
    );
    expect(ways[2]).toHaveTextContent(/^Game On: Step up to the Game Booths/);
  });

  it("hands the visitor on to the board when asked", () => {
    const onContinue = mock();
    render(<EarnPointsOnboarding onContinue={onContinue} />);

    fireEvent.click(
      screen.getByRole("button", { name: "View the Leaderboard" }),
    );

    expect(onContinue).toHaveBeenCalledTimes(1);
  });
});
