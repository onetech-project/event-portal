import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GeneratedPasswordControl } from "./generated-password-control";

afterEach(cleanup);

/*
 * The shared half of FR-196's mechanism: a readonly credential with a reroll
 * and a copy, under FR-210's warning.
 *
 * `generated-password-field.test.tsx` covers the create wizard's LABELLED
 * version and is not duplicated here. What this file holds is what BOTH callers
 * depend on — the wizard and the profile's change-password collapsible
 * (FR-225) — because a second copy of this row is how the two would drift on
 * the one sentence that must not.
 */
describe("GeneratedPasswordControl", () => {
  it("shows the value without offering a way to type one", () => {
    render(
      <GeneratedPasswordControl
        password="Abc23Xyz9Kmn"
        onReroll={vi.fn()}
        onTaken={vi.fn()}
      />,
    );

    expect(screen.getByText("Abc23Xyz9Kmn")).toBeInTheDocument();
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
  });

  it("asks the caller for a different password", async () => {
    const user = userEvent.setup();
    const onReroll = vi.fn();
    render(
      <GeneratedPasswordControl
        password="Abc23Xyz9Kmn"
        onReroll={onReroll}
        onTaken={vi.fn()}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Generate a different password" }),
    );

    expect(onReroll).toHaveBeenCalled();
  });

  /**
   * FR-210, and on the profile this sentence is LOAD-BEARING rather than
   * decoration: a user who does not copy the value has lost the account —
   * FR-020 leaves no self-service recovery — and because their session survives
   * the change (FR-050) they will not find out now, but whenever it expires.
   *
   * It is asserted here, once, for both callers.
   */
  it("warns that the password will not be shown again", () => {
    render(
      <GeneratedPasswordControl
        password="Abc23Xyz9Kmn"
        onReroll={vi.fn()}
        onTaken={vi.fn()}
      />,
    );

    expect(
      screen.getByText(
        /Ensure you copy this password\. It will not be shown again\./,
      ),
    ).toBeInTheDocument();
  });
});
