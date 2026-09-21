import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { IssuedCredential } from "./issued-credential";

afterEach(cleanup);

describe("IssuedCredential", () => {
  it("shows the username and password to hand over", () => {
    render(
      <IssuedCredential
        username="budi"
        password="K7MPQR3XTVWY"
        onDismiss={vi.fn()}
      />,
    );

    expect(screen.getByText("budi")).toBeInTheDocument();
    expect(screen.getByText("K7MPQR3XTVWY")).toBeInTheDocument();
  });

  /**
   * FR-045, and the part that is a WORDING requirement.
   *
   * Without it an admin reasonably assumes the password can be looked up later.
   * The first time they discover otherwise is with a new employee in front of
   * them and only a reset available — which signs that user out everywhere.
   */
  it("says the credential is shown once and cannot be looked up", () => {
    render(
      <IssuedCredential
        username="budi"
        password="K7MPQR3XTVWY"
        onDismiss={vi.fn()}
      />,
    );

    const text = document.body.textContent ?? "";
    expect(text).toMatch(/shown once/i);
    expect(text).toMatch(/cannot be looked up/i);
  });

  // The cheapest possible guard against the one irreversible mistake this
  // screen allows: dismissing before the password has been written down.
  it("cannot be dismissed until the admin confirms they wrote it down", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    render(
      <IssuedCredential
        username="budi"
        password="K7MPQR3XTVWY"
        onDismiss={onDismiss}
      />,
    );

    const done = screen.getByRole("button", { name: "Done" });
    expect(done).toBeDisabled();

    await user.click(screen.getByLabelText(/written these down/));
    expect(done).toBeEnabled();

    await user.click(done);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("names whose credential it is when it knows", () => {
    render(
      <IssuedCredential
        username="budi"
        password="K7MPQR3XTVWY"
        displayName="Budi Santoso"
        onDismiss={vi.fn()}
      />,
    );

    expect(
      screen.getByText(/Budi Santoso's sign-in details/),
    ).toBeInTheDocument();
  });
});
