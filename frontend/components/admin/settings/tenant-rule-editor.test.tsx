import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TenantRule } from "@/types/points/admin";

import { TenantRuleEditor } from "./tenant-rule-editor";

afterEach(cleanup);

const MULTIPLY: TenantRule = {
  mode: "MULTIPLY",
  multiply: { amount: "10000", point: "10" },
  conditions: [],
};

const CONDITIONS: TenantRule = {
  mode: "CONDITIONS",
  multiply: { amount: "10000", point: "10" },
  conditions: [
    { operator: ">", amount: "20000", point: "20" },
    { operator: ">=", amount: "30000", point: "30" },
  ],
};

const noProblem = () => undefined;

describe("TenantRuleEditor", () => {
  it("draws only the active mode's editor", () => {
    render(
      <TenantRuleEditor
        rule={MULTIPLY}
        problem={noProblem}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByLabelText(/Multiply amount/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add Rule/ })).toBeNull();

    cleanup();
    render(
      <TenantRuleEditor
        rule={CONDITIONS}
        problem={noProblem}
        onChange={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText(/Multiply amount/)).toBeNull();
    expect(
      screen.getByRole("button", { name: /Add Rule/ }),
    ).toBeInTheDocument();
  });

  // The design draws MULTIPLY as ONE inline row — `Rp [amount] → + [points] PTS`
  // (FR-212, node 2157-3818) — rather than two stacked labelled fields. The unit
  // chips are what name the halves visually; the `aria-label`s are what name them
  // to a screen reader, because a chip reading "PTS" cannot.
  it("draws the money prefix and the points unit", () => {
    render(
      <TenantRuleEditor
        rule={MULTIPLY}
        problem={noProblem}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText("Rp")).toBeInTheDocument();
    expect(screen.getByText("PTS")).toBeInTheDocument();
  });

  /*
   * THE ROUNDING SENTENCE IS DELIBERATELY ABSENT (2026-09-10).
   *
   * A test asserted it was shown, on the reasoning that rounding down is the
   * most surprising thing about this mode. The DESIGN does not carry it, and the
   * design is the authority here — so the sentence went and this assertion went
   * with it, rather than the screen being held to a requirement the drawing
   * never made.
   *
   * The behaviour it described is unchanged and still covered where it belongs:
   * `PointsFor`'s Go table test pins 15000/19999/20000, and the acceptance suite
   * drives the same trio through a real sale. What is gone is the on-screen
   * explanation, not the rule.
   */

  it("edits the multiply values through the callback", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <TenantRuleEditor
        rule={MULTIPLY}
        problem={noProblem}
        onChange={onChange}
      />,
    );

    await user.type(screen.getByLabelText(/Multiply amount/), "5");

    // The WHOLE branch comes back, not just the field that changed — the rule is
    // replaced as one value, so a partial patch would drop the other half.
    expect(onChange.mock.calls[0][0]).toEqual({
      multiply: { amount: "100005", point: "10" },
    });
  });

  // ── The rule table ─────────────────────────────────────────────────────

  /*
   * THE HEADER STANDS EVEN WITH NO RULES (FR-220).
   *
   * The empty message used to REPLACE the header, which read as a table that
   * had failed to load. Both are asserted together because the requirement is
   * the relationship between them — header above, message beneath — and either
   * one alone passes on the arrangement that was wrong.
   *
   * THE MESSAGE STATES THE FACT, NOT THE CONSEQUENCE (2026-09-10). It read
   * "No rules. Every sale earns nothing until you add one." and was shortened
   * by hand to "No rules available". What went with it is the explanation that
   * an empty list is a VALID configuration pricing every sale at zero (FR-214)
   * rather than a screen waiting to be filled in — a distinction an admin can
   * now only get from the requirement. Recorded because the shortening was a
   * deliberate choice, not drift: the assertion follows the screen.
   */
  it("keeps the column header above an empty rule list and says it is empty", () => {
    render(
      <TenantRuleEditor
        rule={{ ...CONDITIONS, conditions: [] }}
        problem={noProblem}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText(/No rules available/)).toBeInTheDocument();
    expect(screen.getByText("Operator")).toBeInTheDocument();
    expect(screen.getByText("Transaction value (Rp)")).toBeInTheDocument();
    expect(screen.getByText("Reward points")).toBeInTheDocument();
  });

  /*
   * THE RESOLUTION SENTENCE IS DELIBERATELY ABSENT (2026-09-10).
   *
   * A paragraph above the table read: "A sale earns the highest reward among
   * the rules it matches — never their total, and the order of the rows makes
   * no difference." A test asserted it, on the reasoning that an admin who
   * believes the rows are evaluated top-down will order them with care that
   * changes nothing.
   *
   * Node `2157-3121` does not carry it, and on this screen the design is the
   * authority — the same call already recorded for `MULTIPLY`'s rounding
   * sentence. So the paragraph went and this assertion went with it, rather
   * than the screen being held to a requirement no drawing makes. Nothing in
   * the spec required it: FR-213's four references all describe the RULE.
   *
   * THE RULE IS UNTOUCHED AND STILL COVERED. `conditionsAward`'s Go tests pin
   * the max-with-no-early-exit loop, and the acceptance suite drives both
   * halves through real sales — "prices a sale by the highest matching rule"
   * and "prices the same however the rules are ordered" in
   * `event-admin.spec.ts`. What is gone is an on-screen explanation.
   */

  it("names each row so the controls are usable without the header", () => {
    render(
      <TenantRuleEditor
        rule={CONDITIONS}
        problem={noProblem}
        onChange={vi.fn()}
      />,
    );

    for (const row of [1, 2]) {
      expect(screen.getByLabelText(`Rule ${row} operator`)).toBeInTheDocument();
      expect(
        screen.getByLabelText(`Rule ${row} transaction value`),
      ).toBeInTheDocument();
      expect(
        screen.getByLabelText(`Rule ${row} reward points`),
      ).toBeInTheDocument();
    }
  });

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE OPTION READS AS A GLYPH; THE VALUE IS ASCII.
   *
   * The design draws `≥` and `≤`. Those are presentation: a confusable
   * character reaching the stored operator matches nothing on the server and is
   * invisible in a diff, so the two forms are kept apart deliberately.
   *
   * THIS ASSERTION SURVIVED A CHANGE OF CONTROL, AND THAT IS THE POINT.
   *
   * It read `querySelectorAll("option")` while the operator was a native
   * `<select>`. FR-220 replaced that with the design system's `Select`, which
   * renders its list in a portal on open — so the REACH changed and the
   * property did not. Deleting it would have dropped the one guard standing
   * between a confusable glyph and the database.
   * ───────────────────────────────────────────────────────────────────────────
   */
  it("offers the closed operator set with ASCII values", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <TenantRuleEditor
        rule={CONDITIONS}
        problem={noProblem}
        onChange={onChange}
      />,
    );

    await user.click(screen.getByLabelText("Rule 1 operator"));
    const options = screen.getAllByRole("option");

    /*
      ASSERTED THROUGH THE CALLBACK, NOT THROUGH AN ATTRIBUTE.

      The native `<select>` this replaced carried the value on the `<option>`,
      so the old test could read it off the DOM. Base UI keeps the value
      INTERNAL — a rendered option carries `role`, `aria-selected` and nothing
      else — so an attribute check is not merely brittle here, it is impossible.

      Choosing one and reading what comes back is the stronger assertion anyway:
      it exercises the path the stored document actually travels, rather than a
      marker that happened to sit beside it.
    */
    expect(
      options.map((o) => o.textContent?.replace(/[^A-Za-z ]/g, "").trim()),
    ).toEqual([
      "Greater Than",
      "Less Than",
      "Greater or Equal",
      "Less or Equal",
      "Equal To",
    ]);

    // The glyph is in the LABEL and nowhere else...
    expect(options[2]?.textContent).toContain("≥");

    // ...and choosing that option reports the ASCII form. This is the whole
    // guard: a confusable character inside a stored operator matches nothing on
    // the server and is invisible in a diff.
    await user.click(options[2]!);
    expect(onChange.mock.calls[0][0].conditions[0].operator).toBe(">=");
  });

  // FR-220: the trigger names the comparison in words. Base UI renders the raw
  // VALUE unless handed a render child, so without one this reads `>=` — the
  // defect that put a UUID on screen for two specs elsewhere in this console.
  it("names the chosen comparison on the trigger rather than showing its symbol", () => {
    render(
      <TenantRuleEditor
        rule={CONDITIONS}
        problem={noProblem}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Rule 2 operator")).toHaveTextContent(
      "Greater or Equal",
    );
  });

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * GROUPED IN THE BROWSER, PLAIN DIGITS OUT (FR-220).
   *
   * A threshold is displayed and TYPED as `20.000` and reported as `20000`.
   * The second half is what this is really guarding: the stored string is
   * unmarshalled into a Go `decimal.Decimal`, where a dot is a DECIMAL POINT,
   * so a document holding `"20.000"` prices as twenty rupiah — matching almost
   * every sale and awarding 1000× low, with nothing raising an error.
   * ───────────────────────────────────────────────────────────────────────────
   */
  it("shows a threshold grouped", () => {
    render(
      <TenantRuleEditor
        rule={CONDITIONS}
        problem={noProblem}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Rule 1 transaction value")).toHaveValue(
      "20.000",
    );
  });

  it("reports a typed threshold back as plain digits", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <TenantRuleEditor
        rule={{
          ...CONDITIONS,
          conditions: [{ operator: ">", amount: "", point: "5" }],
        }}
        problem={noProblem}
        onChange={onChange}
      />,
    );

    await user.type(
      screen.getByLabelText("Rule 1 transaction value"),
      "20.000",
    );

    // The LAST call carries the whole entry. Typing is character by character,
    // and what matters is that no dot survives into the reported value.
    const reported = onChange.mock.calls.at(-1)?.[0];
    expect(reported.conditions[0].amount).not.toContain(".");
  });

  // The reward field is tinted with the EVENT'S BRAND (FR-148), never with the
  // error colour — the row renders a real refusal as text directly beneath it,
  // and a permanently red field would be indistinguishable from that.
  it("tints the reward field with the brand and not with the error colour", () => {
    render(
      <TenantRuleEditor
        rule={CONDITIONS}
        problem={noProblem}
        onChange={vi.fn()}
      />,
    );

    const wrapper =
      screen.getByLabelText("Rule 1 reward points").parentElement?.className ??
      "";
    expect(wrapper).toContain("border-primary/");
    expect(wrapper).not.toContain("destructive");
  });

  it("adds a rule with a usable starting value", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <TenantRuleEditor
        rule={{ ...CONDITIONS, conditions: [] }}
        problem={noProblem}
        onChange={onChange}
      />,
    );

    await user.click(screen.getByRole("button", { name: /Add Rule/ }));

    expect(onChange.mock.calls[0][0]).toEqual({
      conditions: [{ operator: ">", amount: "0", point: "0" }],
    });
  });

  it("removes the row that was pressed, not the last one", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <TenantRuleEditor
        rule={CONDITIONS}
        problem={noProblem}
        onChange={onChange}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Remove rule 1" }));

    // The SECOND rule survives. A splice that dropped the wrong row would still
    // leave one rule behind and look correct at a glance.
    expect(onChange.mock.calls[0][0]).toEqual({
      conditions: [{ operator: ">=", amount: "30000", point: "30" }],
    });
  });

  // FR-214: a refusal an admin cannot map to a row is one they have to bisect.
  it("puts a refusal on the row that caused it", () => {
    render(
      <TenantRuleEditor
        rule={CONDITIONS}
        problem={(field) =>
          field === "tenant_rule.conditions[1].point"
            ? "Enter the reward points."
            : undefined
        }
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Rule 2: Enter the reward points.",
    );
  });
});
