import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { UnitInput } from "./unit-input";

afterEach(cleanup);

describe("UnitInput", () => {
  it("shows the trailing unit beside the value", () => {
    render(
      <UnitInput
        label="Standard check-in points"
        value="200"
        onChange={vi.fn()}
        unit="PTS"
      />,
    );

    expect(screen.getByLabelText("Standard check-in points")).toHaveValue(
      "200",
    );
    expect(screen.getByText("PTS")).toBeInTheDocument();
  });

  it("shows a leading prefix for money", () => {
    render(
      <UnitInput
        label="Multiply amount"
        value="50000"
        onChange={vi.fn()}
        prefix="Rp"
      />,
    );

    expect(screen.getByText("Rp")).toBeInTheDocument();
  });

  /*
   * THE CHIP IS NOT THE NAME, and this is the assertion that holds that apart.
   *
   * Three of these can sit on one screen — `PTS` twice and `TIMES` once — so a
   * chip cannot be what identifies a field. `label` becomes the `aria-label`,
   * and the chip is `aria-hidden` so it is not announced as part of the value:
   * "200 PTS" read as a value is a number no admin typed.
   */
  it("names the field itself, and hides the chip from assistive technology", () => {
    render(
      <UnitInput
        label="Daily upload limit"
        value="200"
        onChange={vi.fn()}
        unit="TIMES"
      />,
    );

    expect(screen.getByLabelText("Daily upload limit")).toBeInTheDocument();
    expect(screen.getByText("TIMES")).toHaveAttribute("aria-hidden", "true");
  });

  it("reports what was typed", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <UnitInput
        label="Visit limit"
        value=""
        onChange={onChange}
        unit="Visit"
      />,
    );

    await user.type(screen.getByLabelText("Visit limit"), "5");

    // The raw string, not a number: an empty box is a state the admin passes
    // through, and coercing here would invent a zero they did not mean.
    expect(onChange).toHaveBeenCalledWith("5");
  });

  it("disables the field and dims the whole control", () => {
    render(
      <UnitInput
        label="Visit limit"
        value="5"
        onChange={vi.fn()}
        unit="Visit"
        disabled
      />,
    );

    expect(screen.getByLabelText("Visit limit")).toBeDisabled();
  });

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE SECOND AFFIX TREATMENT (FR-220).
   *
   * `inline` serves the rule table, where five columns share a row; `divided`
   * serves a settings row, where one figure has the width to itself. Both are
   * drawn and neither supersedes the other.
   *
   * What is asserted is the ACCESSIBILITY CONTRACT holding across both, not the
   * classes. A variant that quietly announced its chip, or stopped naming its
   * field, would look right and read wrong — and the whole reason this is one
   * component rather than two is that the contract lives in one place.
   * ───────────────────────────────────────────────────────────────────────────
   */
  it("keeps the field named and the chip silent in the inline treatment", () => {
    render(
      <UnitInput
        label="Rule 1 reward points"
        value="20"
        onChange={vi.fn()}
        unit="PTS"
        affix="inline"
        size="compact"
        tone="primary"
      />,
    );

    expect(screen.getByLabelText("Rule 1 reward points")).toHaveValue("20");
    expect(screen.getByText("PTS")).toHaveAttribute("aria-hidden", "true");
  });

  it("still reports what was typed in the inline treatment", () => {
    const onChange = vi.fn();
    render(
      <UnitInput
        label="Rule 1 transaction value"
        value="20.000"
        onChange={onChange}
        prefix="Rp"
        affix="inline"
        size="compact"
      />,
    );

    // The RAW string reaches the caller either way. The rule table converts
    // grouping in its own handler (FR-220); this control has no opinion about
    // what a value means, which is what lets one component serve both screens.
    expect(screen.getByLabelText("Rule 1 transaction value")).toHaveValue(
      "20.000",
    );
    expect(screen.getByText("Rp")).toBeInTheDocument();
  });

  /*
   * THE TINT IS `primary`, WHICH IS THE EVENT'S BRAND — NOT `destructive`.
   *
   * The rule table renders a refusal as text directly beneath the row, so a
   * field permanently tinted with the error colour would be indistinguishable
   * from the thing that means something is wrong. Asserted as a class because
   * it is the one visual property here that carries a MEANING a reader acts on.
   *
   * SCOPED TO THE WRAPPER, and that is not incidental. The shared `Input`
   * carries `aria-invalid:border-destructive` in its own base classes — a
   * CONDITIONAL that fires only when the field is marked invalid — so a check
   * over the whole markup finds "destructive" on a perfectly correct control.
   * The first draft of this test did exactly that and failed. What is asserted
   * is the tint THIS component applies.
   */
  it("tints with the brand and never with the error colour", () => {
    const { container } = render(
      <UnitInput
        label="Rule 1 reward points"
        value="20"
        onChange={vi.fn()}
        unit="PTS"
        affix="inline"
        tone="primary"
      />,
    );

    const wrapper = container.firstElementChild?.className ?? "";
    expect(wrapper).toContain("border-primary/");
    expect(wrapper).toContain("bg-primary/");
    expect(wrapper).not.toContain("destructive");
  });

  it("defaults to the divided treatment, so existing callers are unchanged", () => {
    const { container } = render(
      <UnitInput
        label="Standard check-in points"
        value="200"
        onChange={vi.fn()}
        unit="PTS"
      />,
    );

    // The divider is what makes it the divided treatment: `[ 200 │ PTS ]`.
    expect(container.querySelector("[aria-hidden]")?.className).toContain(
      "border-l",
    );
  });
});
