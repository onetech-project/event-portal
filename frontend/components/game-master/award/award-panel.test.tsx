import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";
import type { BoothScan } from "@/types/points/booth";

const replace = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
const awardPoints = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh }),
}));

vi.mock("@/services/points/award-points", () => ({
  awardPoints: (...args: unknown[]) => awardPoints(...args),
}));

const { AwardPanel } = await import("./award-panel");

const SCAN: BoothScan = {
  status: "valid",
  ticket: {
    id: "6d1f0f0e-0000-4000-8000-000000000001",
    code: "ABC234DEFG",
    visitor_name: "Budi Santoso",
    visitor_email: "budi@example.com",
    email_is_placeholder: false,
  },
  booth: { name: "Ring Toss", award: "10" },
  limit: { max_per_ticket: 1, already_awarded: 0 },
  games_played: 2,
};

beforeEach(() => {
  // Sonner's queue is MODULE-GLOBAL and outlives `cleanup`, so a toast raised
  // by one scenario is still on screen for the next — which made an assertion
  // about THIS test's toast match its neighbour's.
  toast.dismiss();
  replace.mockReset();
  refresh.mockReset();
  awardPoints.mockReset().mockResolvedValue({
    status: "success",
    award: {
      entry_id: "e-1",
      visitor_name: "Budi Santoso",
      points_awarded: "10",
      balance_after: "40",
      already_awarded: 1,
      games_played: 3,
    },
  });
});

afterEach(cleanup);

describe("AwardPanel", () => {
  it("shows the visitor, ticket and award (FR-097)", () => {
    render(<AwardPanel scan={SCAN} />);

    // TWICE on purpose: once identifying the visitor on the card, once in the
    // sentence that says they completed the game. An operator confirming a
    // stranger's name against the person in front of them benefits from both.
    expect(screen.getAllByText("Budi Santoso").length).toBeGreaterThanOrEqual(
      2,
    );
    expect(screen.getByText("ABC234DEFG")).toBeInTheDocument();
    expect(screen.getByText(/REWARD: \+10 POINTS/)).toBeInTheDocument();
  });

  /*
   * "Games played" was REMOVED from this panel on 2026-09-03, and FR-097 was
   * narrowed to match. It is asserted absent rather than simply unmentioned,
   * because the field is still on the scan response and still summed on read —
   * so nothing but this stops it being put back by someone reading the DTO and
   * assuming the omission was an oversight.
   */
  it("does not show the running games-played count", () => {
    render(<AwardPanel scan={SCAN} />);

    expect(screen.queryByText(/Games played/i)).toBeNull();
  });

  /*
   * FR-097 also requires the BOOTH NAME, and it is no longer in this component.
   *
   * It moved to `OperatorHeader`, which names the organisation an operator acts
   * as — "Booth Vape Saber" — on every screen of the workspace rather than only
   * on this one. Repeating it inside the card would be the same fact twice, and
   * the design does not.
   *
   * Covered by `components/operator/operator-header.test.tsx`. Recorded here so
   * the requirement is not read as unmet just because this file stopped
   * asserting it.
   */

  /**
   * FR-097 as an absence.
   *
   * No amount box, no override, no file. The operator's only choice is whether
   * to press the button — which is what stops a booth deciding what a visitor
   * is worth. An added input would pass every other test in this file.
   */
  it("offers no way to choose what the visitor is worth", () => {
    render(<AwardPanel scan={SCAN} />);

    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });

  it("awards the booth's value against the scanned ticket id", async () => {
    const user = userEvent.setup();
    render(<AwardPanel scan={SCAN} />);

    await user.click(
      screen.getByRole("button", { name: "GIVE POINTS & FINISH" }),
    );

    await waitFor(() =>
      // By ID, not by code: the scan already returned one, and re-sending the
      // code would let the two steps disagree about which ticket is credited.
      expect(awardPoints).toHaveBeenCalledWith(SCAN.ticket.id),
    );
    expect(
      await screen.findByText(/points have been credited/i),
    ).toBeInTheDocument();
  });

  /**
   * A grant ends the same way the till's sale does (2026-09-03): a confirmation
   * that dismisses itself and returns to the workspace HOME.
   *
   * Home rather than `/game-master/scan`, which is where this used to go and
   * which no longer exists. Home is the scanner now, so what holds the decision
   * is that no workspace reopens the camera on a clean arrival (the
   * `resumeOnArrival` prop was removed on 2026-09-14): a dialog that closes by
   * itself must not drop the operator into a viewfinder they never asked for.
   */
  it("confirms the award in a dialog and returns home by itself", async () => {
    const user = userEvent.setup();
    render(<AwardPanel scan={SCAN} />);

    await user.click(
      screen.getByRole("button", { name: "GIVE POINTS & FINISH" }),
    );

    expect(await screen.findByText("Success!")).toBeInTheDocument();
    /*
      Nothing to press: the timer is the only way out.

      `hidden: true` is load-bearing. The dialog marks everything behind it
      `aria-hidden`, so a plain `queryByRole` cannot see the panel's own button
      whether or not it rendered — the assertion passed against a version that
      still rendered one, proving only that the dialog covers the page.
    */
    expect(
      screen.queryAllByRole("button", { name: /Scan the next/, hidden: true }),
    ).toHaveLength(0);

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/game-master"), {
      timeout: 5000,
    });
  });

  /**
   * The spent allowance TOASTS now (changed 2026-09-03).
   *
   * It used to hold an inline `LimitNotice` and swap the button for a "scan the
   * next ticket" one; both were removed as off-design. The message is the
   * API's, which names the booth and the count — this asserts it reaches the
   * operator INTACT, because the reason a toast was resisted here is that it
   * shows that detail briefly rather than holding it on screen.
   */
  it("toasts a spent allowance, and does not confirm it as a success", async () => {
    const user = userEvent.setup();
    awardPoints.mockResolvedValue({
      status: "error",
      code: 409010,
      message: "Ring Toss allows 1 award per ticket; this one has had 1.",
    });
    render(
      <>
        <AwardPanel scan={SCAN} />
        <Toaster />
      </>,
    );

    await user.click(
      screen.getByRole("button", { name: "GIVE POINTS & FINISH" }),
    );

    expect(
      await screen.findByText(/Ring Toss allows 1 award per ticket/),
    ).toBeInTheDocument();
    expect(screen.queryByText("Success!")).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  /**
   * FR-100. The refusal is a rule, not a fault, and the difference is what the
   * operator says next — so the two are told apart by their TITLE, not only by
   * whether something appeared.
   */
  it("calls a spent allowance unavailable, and a fault a failure", async () => {
    const user = userEvent.setup();
    awardPoints.mockResolvedValue({
      status: "error",
      code: 409010,
      message: "Ring Toss has already awarded this ticket.",
    });
    render(
      <>
        <AwardPanel scan={SCAN} />
        <Toaster />
      </>,
    );

    await user.click(
      screen.getByRole("button", { name: "GIVE POINTS & FINISH" }),
    );

    expect(await screen.findByText("Award not available")).toBeInTheDocument();
    expect(screen.queryByText("Award not recorded")).toBeNull();
  });

  /**
   * The button STAYS. It used to disappear behind the refusal so the same one
   * could not be pressed repeatedly; with the notice gone there is nothing else
   * on the screen, and hiding the only control would leave a dead page.
   */
  it("leaves the button pressable after a refusal", async () => {
    const user = userEvent.setup();
    awardPoints.mockResolvedValue({
      status: "error",
      code: 409010,
      message: "Ring Toss has already awarded this ticket.",
    });
    render(<AwardPanel scan={SCAN} />);

    await user.click(
      screen.getByRole("button", { name: "GIVE POINTS & FINISH" }),
    );

    await waitFor(() => expect(awardPoints).toHaveBeenCalledTimes(1));
    // WAITED FOR, not read once. The action resolving is not the transition
    // settling: under the parallel unit run the button was still "Awarding…" at
    // the instant this was read, and the assertion failed about one run in two
    // (2026-09-17). What is asserted is where the button ENDS.
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "GIVE POINTS & FINISH" }),
      ).toBeEnabled(),
    );
  });

  // A fault dressed as a rule tells an operator to stop trying when they should
  // retry. Only 409010 is the allowance.
  /**
   * Spec 028 FR-275. The window closed since the scan: re-read the page, which
   * refuses at the scan and returns home with the notice. Neither the allowance
   * warning nor a failure toast belongs here.
   */
  it("re-reads the page when the leaderboard window has closed since the scan", async () => {
    const user = userEvent.setup();
    awardPoints.mockResolvedValue({
      status: "error",
      code: 409016,
      message: "Points can no longer be earned at this event.",
    });
    render(
      <>
        <AwardPanel scan={SCAN} />
        <Toaster />
      </>,
    );

    await user.click(
      screen.getByRole("button", { name: "GIVE POINTS & FINISH" }),
    );

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/no longer be earned/)).toBeNull();
    expect(screen.queryByText("Award not available")).toBeNull();
    expect(screen.queryByText("Award not recorded")).toBeNull();
  });

  it("reports a genuine failure as a failure, not as a limit", async () => {
    const user = userEvent.setup();
    awardPoints.mockResolvedValue({
      status: "error",
      code: 500000,
      message: "Something went wrong. Please try again.",
    });
    render(
      <>
        <AwardPanel scan={SCAN} />
        <Toaster />
      </>,
    );

    await user.click(
      screen.getByRole("button", { name: "GIVE POINTS & FINISH" }),
    );

    expect(await screen.findByText(/Something went wrong/)).toBeInTheDocument();
    expect(screen.queryByText(/This ticket is valid/)).toBeNull();
  });

  /*
    FR-016b. No message, and a name the panel renders nothing for. This read the
    message, else a fallback, so the operator was told only that the award was
    not recorded — and would retry into the same unstated refusal. The panel has
    no inputs of its own, so the whole sentence is the toast (no inline alert
    any more).
  */
  it("toasts a refusal that carries only a field error", async () => {
    const user = userEvent.setup();
    awardPoints.mockResolvedValue({
      status: "error",
      fieldErrors: { ticket_id: "That ticket belongs to another event." },
    });
    render(
      <>
        <AwardPanel scan={SCAN} />
        <Toaster />
      </>,
    );

    await user.click(
      screen.getByRole("button", { name: "GIVE POINTS & FINISH" }),
    );

    expect(await screen.findByText("Award not recorded")).toBeInTheDocument();
    expect(
      screen.getByText("That ticket belongs to another event."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/was not recorded\. Try again/)).toBeNull();
  });

  /**
   * The scan's own counts no longer pre-empt the press (changed 2026-09-03).
   *
   * A `spent` flag derived from the scan used to hide the button before the
   * operator could reach it. That was always the less truthful order: the API
   * decides, and two operators scanning one wristband at the same instant would
   * both have passed a check made here. With the notice gone there is also
   * nothing left to explain a button that is missing on arrival.
   */
  it("offers the award even when the scan already looks spent", () => {
    render(
      <AwardPanel
        scan={{ ...SCAN, limit: { max_per_ticket: 1, already_awarded: 1 } }}
      />,
    );

    expect(
      screen.getByRole("button", { name: "GIVE POINTS & FINISH" }),
    ).toBeEnabled();
  });

  // null is unlimited. A `>=` against null would be false, but a careless
  // `Number(null)` is 0 — which would read as "no awards allowed" and hide the
  // button on every unlimited booth.
  it("treats a null limit as unlimited", () => {
    render(
      <AwardPanel
        scan={{
          ...SCAN,
          limit: { max_per_ticket: null, already_awarded: 12 },
        }}
      />,
    );

    expect(
      screen.getByRole("button", { name: "GIVE POINTS & FINISH" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/This ticket is valid/)).toBeNull();
  });
});
