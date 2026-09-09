import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { WizardStepBar } from "./wizard-step-bar";

afterEach(cleanup);

const STEPS = [
  { key: "info", label: "Basic Info" },
  { key: "role", label: "Role & Access" },
  { key: "password", label: "Account Settings" },
  { key: "confirm", label: "Confirm" },
];

describe("WizardStepBar", () => {
  it("names every step in order", () => {
    render(<WizardStepBar steps={STEPS} at={0} />);

    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(
      ["Basic Info", "Role & Access", "Account Settings", "Confirm"],
    );
  });

  /**
   * The RULE sits above its label (node 1432-8572). Drawn the other way round
   * each bar reads as an underline for the text above it, so the last reached
   * segment looks like the active one — the reader is told they are a step
   * further along than they are.
   */
  it("draws each rule above its label", () => {
    const { container } = render(<WizardStepBar steps={STEPS} at={1} />);
    const first = container.querySelector("li");

    expect(first?.firstElementChild?.tagName).toBe("SPAN");
    expect(first?.lastElementChild?.tagName).toBe("P");
  });

  /** Reached steps take the brand colour; upcoming ones stay muted. */
  it("marks the reached steps and no others", () => {
    const { container } = render(<WizardStepBar steps={STEPS} at={1} />);
    const reached = [...container.querySelectorAll("li")].map((li) =>
      (li.querySelector("span")?.className ?? "").includes("bg-primary"),
    );

    expect(reached).toEqual([true, true, false, false]);
  });

  /**
   * Not pressable: going back is the Back button's job, and a bar that jumped
   * forward would skip the completeness check each step guards.
   */
  it("offers nothing to press", () => {
    render(<WizardStepBar steps={STEPS} at={0} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });
});
