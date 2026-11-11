import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { MissionBanner } from "./mission-banner";

afterEach(cleanup);

describe("MissionBanner", () => {
  it("invites the visitor to the mission, naming the award", () => {
    render(
      <MissionBanner slug="manjo-2026" state="open" pointsPerUpload="100.00" />,
    );

    const link = screen.getByRole("link");
    expect(link).toHaveAttribute(
      "href",
      "/events/manjo-2026/leaderboard/mission",
    );
    expect(link).toHaveTextContent("UPLOAD YOUR EXCITING INSTAGRAM STORY!");
    expect(link).toHaveTextContent(
      "Share your thrilling moments & earn +100 Points",
    );
  });

  /*
    Research R25: the banner is hidden only for the two states nothing the
    visitor does can change. "Not admitted" still leads to the page, because
    that page is where they are told to get their ticket scanned.
  */
  it("stays out of the way when the mission does not run here, or has closed", () => {
    const { rerender, container } = render(
      <MissionBanner slug="manjo-2026" state="off" pointsPerUpload="100" />,
    );
    expect(container).toBeEmptyDOMElement();

    rerender(
      <MissionBanner slug="manjo-2026" state="ended" pointsPerUpload="100" />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("still leads to the mission for a visitor who has not been scanned in", () => {
    render(
      <MissionBanner
        slug="manjo-2026"
        state="not_admitted"
        pointsPerUpload="100"
      />,
    );

    expect(screen.getByRole("link")).toBeInTheDocument();
  });
});
