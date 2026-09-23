import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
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
  // Sonner's toast queue is a module-level singleton, untouched by unmounting
  // a Toaster — earlier tests' saves queue toasts even with no Toaster
  // mounted to show them, and they otherwise pile up ahead of this test's.
  toast.dismiss();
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

describe("PointSettingsForm", () => {
  it("renders the design's three cards, in order", () => {
    render(<PointSettingsForm settings={SETTINGS} />);

    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);

    expect(headings).toEqual([
      "Activity Base Points",
      "Social Media Validation",
      "Tenant Spending Tiers",
    ]);
  });

  /*
   * THE SAVE BAR IS ABSENT UNTIL SOMETHING CHANGES, and its absence is
   * information: it says what is on screen is what is in force (FR-217).
   */
  it("offers nothing to save until an edit is made", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    expect(screen.queryByRole("button", APPLY)).toBeNull();

    await retype(user, /Multiply points/, "20");

    expect(screen.getByRole("button", APPLY)).toBeInTheDocument();
  });

  it("submits the whole configuration as decimal strings", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await retype(user, /Multiply points/, "20");
    await user.click(screen.getByRole("button", APPLY));

    await waitFor(() =>
      expect(savePointSettings).toHaveBeenCalledWith({
        tenantRule: {
          mode: "MULTIPLY",
          multiply: { amount: "10000", point: "20" },
          conditions: [],
        },
        defaultBoothAward: "10",
        defaultAwardLimit: 1,
        defaultAwardPeriod: "LIFETIME",
        socialPointsPerUpload: "10",
        socialUploadLimit: 1,
      }),
    );
  });

  /*
   * DISCARD RESTORES, AND SENDS NOTHING.
   *
   * The half that matters is the second: an explicit-commit form whose Discard
   * still fired a request would be a per-field save wearing a bar.
   */
  it("restores the saved values on Discard without saving", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await retype(user, /Multiply points/, "99");
    await user.click(screen.getByRole("button", { name: "Discard" }));

    expect(screen.getByLabelText(/Multiply points/)).toHaveValue("10");
    expect(screen.queryByRole("button", APPLY)).toBeNull();
    expect(savePointSettings).not.toHaveBeenCalled();
  });

  // ── Validation, and the asymmetry that is easy to get wrong ────────────

  // The ONE value that must be positive: the award divides by it.
  it("refuses a zero multiply amount before submitting", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await retype(user, /Multiply amount/, "0");

    expect(screen.getByText(/greater than zero/)).toBeInTheDocument();
    expect(screen.getByRole("button", APPLY)).toBeDisabled();
  });

  /**
   * FR-073 and FR-214 are several rules, not one rule several times.
   *
   * A form demanding "greater than zero" everywhere would still pass the test
   * above while making specification-permitted configurations unsaveable.
   */
  it("permits zero where the specification permits it", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    for (const label of [
      /Multiply points/,
      /Standard check-in points/,
      /Points per upload/,
      // Zero here switches submissions off — a setting, not an error, and the
      // only way to turn the source off at all.
      /Daily upload limit/,
    ]) {
      await retype(user, label, "0");
    }

    expect(screen.getByRole("button", APPLY)).toBeEnabled();
  });

  // Unlimited is a real setting, so choosing it must not be blocked by whatever
  // number happens to be left in the box.
  it("hides the limit number when unlimited is chosen and sends null", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    /*
      THE SWITCH READS "a limit applies", NOT "no limit" (FR-071, inverted
      2026-09-10 against design nodes 2350-2095 and 2187-7107).

      It starts ON here because the fixture carries a limit of 1. Turning it OFF
      is what means unlimited, and the number goes with it.

      The MAPPING is the half worth asserting: a switch wired the old way round
      still renders plausibly and silently gives every non-overriding booth at
      the event the wrong allowance.
    */
    const limitSwitch = screen.getByRole("switch", {
      name: "Limit scans per visitor",
    });
    expect(limitSwitch).toHaveAttribute("aria-checked", "true");

    await user.click(limitSwitch);
    expect(screen.queryByLabelText(/Visit limit/)).toBeNull();

    await user.click(screen.getByRole("button", APPLY));
    await waitFor(() =>
      expect(savePointSettings.mock.calls[0][0]).toMatchObject({
        defaultAwardLimit: null,
      }),
    );
  });

  /*
   * The reset period reads in the DESIGN's words and sends the STORED value
   * (FR-217, node 2082-4517).
   *
   * Both halves matter, and the second is the one a rename could break silently:
   * the option says "Weekly" and what travels is `WEEK`. Base UI renders the raw
   * value in the trigger unless given a render child, so a screen that looked
   * right could still have been showing `LIFETIME` to an admin.
   */
  it("offers the design's reset options and sends the stored value", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    const resets = screen.getByRole("combobox", { name: "Resets" });
    expect(resets).toHaveTextContent("Unlimited (no reset)");

    await user.click(resets);
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Unlimited (no reset)",
      "Daily",
      "Weekly",
      "Monthly",
    ]);

    await user.click(screen.getByRole("option", { name: "Weekly" }));
    await user.click(screen.getByRole("button", APPLY));

    await waitFor(() =>
      expect(savePointSettings.mock.calls[0][0]).toMatchObject({
        defaultAwardPeriod: "WEEK",
      }),
    );
  });

  /*
   * The two fields that LEFT this screen (FR-217).
   *
   * The minimum transaction went with its rule (FR-068) and the handle prefix
   * went with its column to `events` (FR-219). Neither may reappear: one would
   * be a withdrawn rule with a control, the other an editor for a value this
   * API no longer accepts.
   */
  it("carries neither a minimum nor a handle prefix", () => {
    render(<PointSettingsForm settings={SETTINGS} />);

    expect(screen.queryByLabelText(/minimum/i)).toBeNull();
    expect(screen.queryByLabelText(/prefix/i)).toBeNull();
  });

  // FR-072: an admin changing this needs to know the past does not move.
  it("says the change is forward-only after saving", async () => {
    const user = userEvent.setup();
    render(
      <>
        <PointSettingsForm settings={SETTINGS} />
        <Toaster />
      </>,
    );

    await retype(user, /Multiply points/, "20");
    await user.click(screen.getByRole("button", APPLY));

    expect(
      await screen.findByText(/awards already granted are unchanged/),
    ).toBeInTheDocument();
  });

  it("lets the API's objection outrank its own", async () => {
    const user = userEvent.setup();
    savePointSettings.mockResolvedValue({
      status: "error",
      fieldErrors: {
        "tenant_rule.multiply.amount": "must be greater than zero",
      },
    });
    render(<PointSettingsForm settings={SETTINGS} />);

    await retype(user, /Multiply points/, "20");
    await user.click(screen.getByRole("button", APPLY));

    expect(
      await screen.findByText("must be greater than zero"),
    ).toBeInTheDocument();
  });

  /*
    A REFUSAL NO EDITOR ASKS FOR IS SHOWN ANYWAY — at the top AND beside Apply.

    The form read field errors by name alone, so a path no editor looks up
    rendered nowhere; and the message sat only at the top of a long form, off
    screen from the Apply button that was pressed (FR-016b, 2026-09-17). The
    multiply paths are not rendered either while CONDITIONS is the mode.
  */
  it("shows an unrendered path's sentence at the top and beside Apply", async () => {
    const user = userEvent.setup();
    savePointSettings.mockResolvedValue({
      status: "error",
      fieldErrors: { "tenant_rule.mode": "Choose a pricing mode." },
    });
    render(<PointSettingsForm settings={SETTINGS} />);

    await retype(user, /Multiply points/, "20");
    await user.click(screen.getByRole("button", APPLY));

    // WAITED FOR as a whole, not read once. The first alert appearing is not
    // the screen settling: the Apply button is labelled "Saving…" until the
    // transition ends, so looking it up by name the instant an alert exists can
    // miss it. Seen failing once in the commit hook's parallel run (2026-09-17)
    // while passing every isolated run.
    //
    // THE EXPLICIT TIMEOUT IS THE REST OF THAT FIX (2026-09-23). Wrapping this
    // in `waitFor` was necessary and not sufficient: `waitFor` retries on throw,
    // so the "Saving…" window is handled — but only for its DEFAULT 1s. Under a
    // full parallel run the transition can outlast that, and the timeout then
    // reports the last error it saw, which is the Apply lookup rather than the
    // alerts this test is about. Observed again on 2026-09-23, in a full
    // `test:unit` run, passing in isolation immediately afterwards; the message
    // named a button and the cause was a clock.
    await waitFor(
      () => {
        expect(
          screen
            .getAllByRole("alert")
            .filter((alert) => alert.textContent === "Choose a pricing mode."),
        ).toHaveLength(2);
        // One of the two is inside the card holding the Apply button.
        const card = screen.getByRole("button", APPLY).closest(".rounded-xl");
        expect(card?.textContent).toContain("Choose a pricing mode.");
      },
      { timeout: 5_000 },
    );
  });

  // T466's client half: a count refuses a decimal before anything is sent.
  it("refuses a decimal daily upload limit under that limit", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await retype(user, /Daily upload limit/, "2.5");

    expect(
      screen.getByText("Enter the daily upload limit as a whole number."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", APPLY)).toBeDisabled();
  });
});
