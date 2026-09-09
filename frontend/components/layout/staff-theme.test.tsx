import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { toast } from "sonner";

import { StaffTheme } from "./staff-theme";

afterEach(cleanup);

describe("StaffTheme", () => {
  /**
   * The class IS the contract. `globals.css` declares the operator tokens on
   * `body:has(.staff-theme)`, so renaming this class silently returns every
   * staff workspace to the light palette — and nothing else would notice.
   */
  it("carries the marker class the stylesheet selects on", () => {
    const { container } = render(
      <StaffTheme>
        <p>inside</p>
      </StaffTheme>,
    );

    expect(container.querySelector(".staff-theme")).toBeInTheDocument();
  });

  /**
   * Toasts are mounted here rather than in the root layout, so the guest
   * journey gains nothing it did not ask for — and `top-center` because an
   * operator holds a phone one-handed with a visitor watching, where the
   * bottom corner is under the thumb and behind the submit button.
   *
   * A toast is FIRED rather than the container asserted empty: sonner renders
   * its list lazily, so an assertion on the mounted element alone would pass
   * against a Toaster that could never show anything.
   */
  it("shows a toast at the top of the page", async () => {
    render(
      <StaffTheme>
        <p>inside</p>
      </StaffTheme>,
    );

    act(() => {
      toast.error("That ticket was not recognised.");
    });

    expect(
      await screen.findByText("That ticket was not recognised."),
    ).toBeInTheDocument();
    expect(document.querySelector("[data-sonner-toaster]")).toHaveAttribute(
      "data-y-position",
      "top",
    );
  });

  it("renders what it wraps", () => {
    const { getByText } = render(
      <StaffTheme>
        <p>inside</p>
      </StaffTheme>,
    );
    expect(getByText("inside")).toBeInTheDocument();
  });
});
