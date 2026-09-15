import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { EventListCards } from "./event-list-cards";

afterEach(cleanup);

/**
 * The event list's summary cards (spec 027 FR-233).
 *
 * Every count comes from the STORED `events.status`. "Ended" means COMPLETED —
 * an event whose end date has passed while its status still reads PUBLISHED is
 * not ended, because nobody has marked it so. A date-derived count would
 * disagree with the Status column beside it.
 */
describe("EventListCards", () => {
  it("counts each stored status under a label that names it", () => {
    render(<EventListCards total={9} published={4} draft={3} completed={2} />);

    for (const [label, value] of [
      ["All events", "9"],
      ["Published", "4"],
      ["Draft", "3"],
      ["Ended", "2"],
    ] as const) {
      const card = screen.getByText(label).closest("div")!;
      expect(card.textContent).toContain(value);
    }
  });

  it("renders zeroes rather than hiding a card", () => {
    render(<EventListCards total={0} published={0} draft={0} completed={0} />);
    expect(screen.getByText("All events")).toBeInTheDocument();
    expect(screen.getByText("Ended")).toBeInTheDocument();
  });
});
