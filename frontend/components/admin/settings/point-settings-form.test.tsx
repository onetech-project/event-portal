import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

import type { PointSettings } from "@/types/points/admin";

const refresh = mock();
const savePointSettings = mock();

mock.module("next/navigation", () => ({
  // BOTH hooks, always. `mock.module` replaces the module for the whole test
  // PROCESS, and Bun shares one across files — so a mock exporting only what
  // its own file needs breaks every neighbour that imports the other hook.
  // The failure surfaces as "Export named 'useRouter' not found", far from the
  // file that caused it.
  useRouter: () => ({ refresh, push: mock(), replace: mock() }),
  usePathname: () => "/admin",
}));

mock.module("@/services/admin/point-settings", () => ({
  savePointSettings: (...args: unknown[]) => savePointSettings(...args),
}));

const { PointSettingsForm } = await import("./point-settings-form");

const SETTINGS: PointSettings = {
  step_amount: "10000",
  points_per_step: "10",
  min_transaction_amount: "10000",
  default_booth_award: "10",
  default_award_limit: 1,
  default_award_period: "LIFETIME",
  username_prefix: "user",
};

beforeEach(() => {
  refresh.mockReset();
  savePointSettings.mockReset().mockResolvedValue({ status: "success" });
});

afterEach(cleanup);

describe("PointSettingsForm", () => {
  it("submits the configuration as decimal strings", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(savePointSettings).toHaveBeenCalledWith({
        stepAmount: "10000",
        pointsPerStep: "10",
        minTransactionAmount: "10000",
        defaultBoothAward: "10",
        defaultAwardLimit: 1,
        defaultAwardPeriod: "LIFETIME",
        // Submitted with its neighbours: this screen sends the WHOLE
        // configuration, so a prefix nobody touched still travels rather than
        // being dropped and silently reset to the column's default.
        usernamePrefix: "user",
      }),
    );
  });

  /**
   * The prefix an organiser chooses reaches the API (spec 027).
   *
   * It decides what every visitor registered from now on is CALLED, so a value
   * typed here and lost on the way is the sort of failure nobody notices until
   * a leaderboard is full of `user_...`.
   */
  it("sends a chosen handle prefix", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    const prefix = screen.getByLabelText(/visitor handle prefix/i);
    await user.clear(prefix);
    await user.type(prefix, "jive");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(savePointSettings).toHaveBeenCalledWith(
        expect.objectContaining({ usernamePrefix: "jive" }),
      ),
    );
  });

  // Empty is valid and means the default — an organiser with no opinion about
  // handles must not be blocked by the field.
  it("allows the handle prefix to be cleared", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await user.clear(screen.getByLabelText(/visitor handle prefix/i));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(savePointSettings).toHaveBeenCalledWith(
        expect.objectContaining({ usernamePrefix: "" }),
      ),
    );
  });

  // A prefix the column would refuse is named beside the box, not sent.
  it("refuses a handle prefix the column would refuse", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await user.clear(screen.getByLabelText(/visitor handle prefix/i));
    await user.type(
      screen.getByLabelText(/visitor handle prefix/i),
      "jive fest",
    );

    expect(
      screen.getByText(/up to 20 letters, digits, hyphens or underscores/i),
    ).toBeInTheDocument();
  });

  // The ONE field that must be positive: PointsFor divides by it.
  it("refuses a zero step amount before submitting", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await user.clear(screen.getByLabelText(/Step amount/));
    await user.type(screen.getByLabelText(/Step amount/), "0");

    expect(screen.getByText(/greater than zero/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  /**
   * FR-073 is five rules, not one rule five times.
   *
   * A form demanding "greater than zero" everywhere would still pass the test
   * above while making three specification-permitted configurations
   * unsaveable. This is what catches it.
   */
  it("permits zero where the specification permits it", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    for (const label of [
      /Points per step/,
      /Minimum transaction/,
      /Booth award/,
    ]) {
      await user.clear(screen.getByLabelText(label));
      await user.type(screen.getByLabelText(label), "0");
    }

    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  // Unlimited is a real setting, so choosing it must not be blocked by whatever
  // number happens to be left in the box.
  it("hides the limit number when unlimited is chosen and sends null", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await user.click(screen.getByLabelText(/any number of times/));
    expect(screen.queryByLabelText(/Times per period/)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(savePointSettings.mock.calls[0][0]).toMatchObject({
        defaultAwardLimit: null,
      }),
    );
  });

  it("offers every reset period", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await user.selectOptions(screen.getByLabelText(/Resets/), "WEEK");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(savePointSettings.mock.calls[0][0]).toMatchObject({
        defaultAwardPeriod: "WEEK",
      }),
    );
  });

  // FR-072: an admin changing this needs to know the past does not move.
  it("says the change is forward-only after saving", async () => {
    const user = userEvent.setup();
    render(<PointSettingsForm settings={SETTINGS} />);

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(/awards already granted are unchanged/),
    ).toBeInTheDocument();
  });

  it("lets the API's objection outrank its own", async () => {
    const user = userEvent.setup();
    savePointSettings.mockResolvedValue({
      status: "error",
      fieldErrors: { step_amount: "must be greater than zero" },
    });
    render(<PointSettingsForm settings={SETTINGS} />);

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("must be greater than zero"),
    ).toBeInTheDocument();
  });
});
