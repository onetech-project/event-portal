import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { WizardField } from "./wizard-field";

afterEach(cleanup);

describe("WizardField", () => {
  /**
   * A real `<label>` wrapping its control is what associates the two. The first
   * draft used a `<p>`: it looked identical and left every field nameless to a
   * screen reader, which is exactly what this asserts against.
   */
  it("names its control", () => {
    render(
      <WizardField label="Full name">
        <input />
      </WizardField>,
    );

    expect(screen.getByLabelText("Full name")).toBeTruthy();
  });

  /**
   * `group` opts out for a block holding BUTTONS: a label wrapping a button both
   * mislabels it and turns the whole row into a click target for it.
   */
  it("does not wrap a group in a label", () => {
    const { container } = render(
      <WizardField label="System generated password" group>
        <button type="button">Reroll</button>
      </WizardField>,
    );

    expect(container.querySelector("label")).toBeNull();
    expect(screen.getByText("System generated password")).toBeTruthy();
  });

  it("marks a required field and leaves an optional one unmarked", () => {
    const { container, unmount } = render(
      <WizardField label="Username" required>
        <input />
      </WizardField>,
    );
    expect(container.textContent).toContain("*");
    unmount();

    const optional = render(
      <WizardField label="Phone number">
        <input />
      </WizardField>,
    );
    expect(optional.container.textContent).not.toContain("*");
  });

  it("shows the field's own error when it has one", () => {
    render(
      <WizardField label="Username" error="That username is taken.">
        <input />
      </WizardField>,
    );

    expect(screen.getByText("That username is taken.")).toBeTruthy();
  });
});
