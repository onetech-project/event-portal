import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { LimitNotice } from "./limit-notice";

afterEach(cleanup);

/**
 * FR-100, which is a wording requirement as much as a logic one.
 *
 * The failure this guards is not a crash. It is an operator reading "Invalid
 * Ticket" for a valid ticket and sending a real visitor away — a bug with no
 * stack trace, visible only in what the screen says.
 */
describe("LimitNotice", () => {
  it("says the ticket is valid, because it is", () => {
    render(
      <LimitNotice boothName="Ring Toss" maxPerTicket={1} alreadyAwarded={1} />,
    );

    expect(screen.getByText(/This ticket is valid/)).toBeInTheDocument();
  });

  it("never says the ticket is invalid", () => {
    render(
      <LimitNotice boothName="Ring Toss" maxPerTicket={1} alreadyAwarded={1} />,
    );

    expect(document.body.textContent).not.toMatch(/invalid/i);
  });

  // The API's message names the booth and the limit; it is what the operator
  // repeats to the visitor, so it is shown verbatim rather than paraphrased.
  it("prefers the API's own words when it has them", () => {
    render(
      <LimitNotice
        message="Ring Toss has already awarded this ticket. Each ticket may be awarded once here."
        boothName="Ring Toss"
        maxPerTicket={1}
        alreadyAwarded={1}
      />,
    );

    expect(
      screen.getByText(/Each ticket may be awarded once here/),
    ).toBeInTheDocument();
  });

  /**
   * A refusal arriving as a bare status must still produce a sentence an
   * operator can repeat. Degrading to "refused" is the failure.
   */
  it("still names the booth and the number without a message", () => {
    render(
      <LimitNotice boothName="Ring Toss" maxPerTicket={3} alreadyAwarded={3} />,
    );

    const text = document.body.textContent ?? "";
    expect(text).toContain("Ring Toss");
    expect(text).toContain("3");
  });

  it("uses the singular wording for a limit of one", () => {
    render(
      <LimitNotice boothName="Ring Toss" maxPerTicket={1} alreadyAwarded={1} />,
    );

    expect(screen.getByText(/awarded once here/)).toBeInTheDocument();
  });
});
