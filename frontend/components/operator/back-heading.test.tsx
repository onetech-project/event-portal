import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { BackHeading } from "./back-heading";

afterEach(cleanup);

describe("BackHeading", () => {
  it("names the screen", () => {
    render(<BackHeading title="Complete Transaction" href="/tenant/scan" />);
    expect(screen.getByText("Complete Transaction")).toBeInTheDocument();
  });

  /**
   * Back means "scan someone else", not `history.back()` — which could return
   * an operator to a spent form, or out of the workspace entirely if they
   * opened the link cold.
   */
  it("goes to the scanner rather than into browser history", () => {
    render(
      <BackHeading title="Player Point Sector" href="/game-master/scan" />,
    );

    expect(
      screen.getByRole("link", { name: /scan another ticket/i }),
    ).toHaveAttribute("href", "/game-master/scan");
  });
});
