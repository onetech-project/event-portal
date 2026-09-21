import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PointSettings } from "@/types/points/admin";

const refresh = vi.hoisted(() => vi.fn());
const savePointSettings = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  // BOTH hooks, always. `mock.module` replaces the module for the whole test
  // PROCESS, and Bun shares one across files — so a mock exporting only what
  // its own file needs breaks every neighbour that imports the other hook.
  // The failure surfaces as "Export named 'useRouter' not found", far from the
  // file that caused it.
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/admin",
}));

vi.mock("@/services/admin/point-settings", () => ({
  savePointSettings: (...args: unknown[]) => savePointSettings(...args),
}));

const { PointSettingsForm } = await import("./point-settings-form");

const SETTINGS: PointSettings = {
  tenant_rule: {
    mode: "MULTIPLY",
    multiply: { amount: "10000", point: "10" },
    conditions: [],
  },
  default_booth_award: "10",
  default_award_limit: 1,
  default_award_period: "LIFETIME",
  social_points_per_upload: "10",
  social_upload_limit: 1,
};

const APPLY = { name: "Apply Changes" } as const;

beforeEach(() => {
  refresh.mockReset();
  savePointSettings
    .mockReset()
    .mockResolvedValue({ status: "success", settings: SETTINGS });
});

afterEach(cleanup);

/** Types a value into a field, replacing whatever was there. */
async function retype(
  user: ReturnType<typeof userEvent.setup>,
  label: RegExp | string,
  value: string,
) {
  const field = screen.getByLabelText(label);
  await user.clear(field);
  if (value !== "") await user.type(field, value);
}

/**
 * `PointSettingsForm`, the TENANT RULE half (FR-211 to FR-214, FR-220).
 *
 * Split from `point-settings-form.test.tsx` when that file crossed the 500-line
 * rule. The seam is by SUBJECT, not by size: this file owns the mode selector
 * and the rule table — which editor is shown, what survives a mode switch, and
 * what the two confusable representations (`≥` and a thousands separator) must
 * NOT be allowed to send. The other file owns the form itself: rendering, save
 * and discard, validation, the award limit and the reset period.
 *
 * The scaffolding below is DUPLICATED rather than shared, deliberately. Hoisting
 * it into a fixture module would put a `mock.module` call in a file with no test
 * of its own — and `mock.module` replaces a module for the whole test PROCESS,
 * so a shared mock's failures surface in whichever neighbour imports it next,
 * far from the file that caused them. Sixty lines of setup is the cheaper cost.
 */

describe("PointSettingsForm — the tenant rule", () => {
  // ── The two modes ──────────────────────────────────────────────────────

  /*
   * ─────────────────────────────────────────────────────────────────────────
   * THE MODE SELECTOR IS TABS, AND THAT IS AN ACCESSIBILITY CONTRACT.
   *
   * It was two `<button aria-pressed>` elements in a `role="group"`, which gave
   * a keyboard user no relationship between them at all — tab in, tab out, and
   * nothing said the pair was one choice. `tablist` announces the set, marks
   * exactly one selected, and gives arrow-key movement between them.
   *
   * Asserted here rather than trusted to the primitive because the CONTROLLED
   * wiring is ours: the mode is saved configuration, so tabs holding their own
   * selection could show one editor while a different mode is saved.
   * ─────────────────────────────────────────────────────────────────────────
   */
  it("offers the two modes as a labelled tablist", () => {
    render(<PointSettingsForm settings={SETTINGS} />);

    const list = screen.getByRole("tablist", { name: "Pricing mode" });
    expect(
      within(list)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Conditions", "Multiply"]);
  });

  it("marks exactly one tab selected, and it follows the stored mode", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    const selected = () =>
      screen
        .getAllByRole("tab")
        .filter((tab) => tab.getAttribute("aria-selected") === "true")
        .map((tab) => tab.textContent);

    // The fixture is MULTIPLY, so that is the tab that starts selected — the
    // selection is read from the configuration, not from a default.
    expect(selected()).toEqual(["Multiply"]);

    await user.click(screen.getByRole("tab", { name: "Conditions" }));
    expect(selected()).toEqual(["Conditions"]);
  });

  it("shows one mode's editor at a time", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    expect(screen.getByLabelText(/Multiply amount/)).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Conditions" }));

    expect(screen.queryByLabelText(/Multiply amount/)).toBeNull();
    expect(
      screen.getByRole("button", { name: /Add Rule/ }),
    ).toBeInTheDocument();
  });

  /*
   * THE ASSERTION NOTHING ELSE MAKES (FR-211).
   *
   * Switching mode must not lose the other branch. Before both modes shared one
   * document this was a discipline — every save had to remember to send fields
   * it was not using — and its failure appeared one switch later as a step
   * amount silently back at its default, which reads as a form bug.
   */
  it("keeps the other mode's values across a switch", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await retype(user, /Multiply amount/, "25000");
    await user.click(screen.getByRole("tab", { name: "Conditions" }));
    await user.click(screen.getByRole("button", { name: /Add Rule/ }));
    await user.click(screen.getByRole("tab", { name: "Multiply" }));

    expect(screen.getByLabelText(/Multiply amount/)).toHaveValue("25000");

    // And the rule survives switching away from it, in the same way.
    await user.click(screen.getByRole("tab", { name: "Conditions" }));
    expect(
      screen.getByLabelText(/Rule 1 transaction value/),
    ).toBeInTheDocument();
  });

  it("sends the branch the mode is not using", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await user.click(screen.getByRole("tab", { name: "Conditions" }));
    await user.click(screen.getByRole("button", APPLY));

    await waitFor(() =>
      expect(savePointSettings.mock.calls[0][0].tenantRule).toMatchObject({
        mode: "CONDITIONS",
        multiply: { amount: "10000", point: "10" },
      }),
    );
  });

  // ── The rule table ─────────────────────────────────────────────────────

  it("adds and removes a rule", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await user.click(screen.getByRole("tab", { name: "Conditions" }));
    expect(screen.getByText(/No rules/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Add Rule/ }));
    await retype(user, /Rule 1 transaction value/, "20000");
    await retype(user, /Rule 1 reward points/, "20");

    await user.click(screen.getByRole("button", APPLY));

    await waitFor(() =>
      expect(savePointSettings.mock.calls[0][0].tenantRule.conditions).toEqual([
        { operator: ">", amount: "20000", point: "20" },
      ]),
    );

    cleanup();
    render(<PointSettingsForm settings={SETTINGS} />);
    await user.click(screen.getByRole("tab", { name: "Conditions" }));
    await user.click(screen.getByRole("button", { name: /Add Rule/ }));
    await user.click(screen.getByRole("button", { name: /Remove rule 1/ }));

    expect(screen.getByText(/No rules/)).toBeInTheDocument();
  });

  /*
   * THE STORED VALUE IS THE ASCII SYMBOL, never the glyph beside it.
   *
   * The option READS "≥ Greater or Equal" because that is what the design
   * draws; what travels is `>=`. A confusable character reaching the wire
   * matches nothing on the server and is invisible in a diff.
   */
  it("sends the ASCII operator, not the glyph it renders", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await user.click(screen.getByRole("tab", { name: "Conditions" }));
    await user.click(screen.getByRole("button", { name: /Add Rule/ }));

    // OPENED AND CHOSEN, not `selectOptions`. The operator was a native
    // `<select>` until FR-220 and is now the design system's `Select`, whose
    // list is rendered on open and whose value never appears in the DOM. This
    // is a change of REACH; the property asserted below is untouched.
    await user.click(screen.getByLabelText(/Rule 1 operator/));
    await user.click(screen.getByRole("option", { name: /Greater or Equal/ }));
    await user.click(screen.getByRole("button", APPLY));

    await waitFor(() =>
      expect(
        savePointSettings.mock.calls[0][0].tenantRule.conditions[0].operator,
      ).toBe(">="),
    );
  });

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE THOUSANDS SEPARATOR DOES NOT REACH THE PAYLOAD (FR-220).
   *
   * The threshold is typed and read as `20.000`; what travels is `20000`. This
   * is the same class of defect as the glyph above, and the more expensive one:
   * the stored string is unmarshalled into a Go `decimal.Decimal`, where a dot
   * is a DECIMAL POINT — so a saved `"20.000"` prices as TWENTY RUPIAH, matches
   * almost every sale, and awards 1000× low without erroring anywhere.
   *
   * Asserted at the FORM rather than at the field, because the field is only
   * where the conversion happens; this is the boundary it has to hold at.
   * ───────────────────────────────────────────────────────────────────────────
   */
  it("sends a grouped threshold as plain digits", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await user.click(screen.getByRole("tab", { name: "Conditions" }));
    await user.click(screen.getByRole("button", { name: /Add Rule/ }));
    await retype(user, /Rule 1 transaction value/, "20.000");
    await retype(user, /Rule 1 reward points/, "20");

    // What the admin READS is grouped...
    expect(screen.getByLabelText(/Rule 1 transaction value/)).toHaveValue(
      "20.000",
    );

    await user.click(screen.getByRole("button", APPLY));

    // ...and what is SENT is not.
    await waitFor(() =>
      expect(
        savePointSettings.mock.calls[0][0].tenantRule.conditions[0].amount,
      ).toBe("20000"),
    );
  });

  // FR-214 requires the refusal to name WHICH rule, and the key must match the
  // API's so a server objection and a local one land on the same row.
  it("names an offending rule by its number", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await user.click(screen.getByRole("tab", { name: "Conditions" }));
    await user.click(screen.getByRole("button", { name: /Add Rule/ }));
    await retype(user, /Rule 1 reward points/, "");

    expect(screen.getByText(/Rule 1:/)).toBeInTheDocument();
    expect(screen.getByRole("button", APPLY)).toBeDisabled();
  });
});
