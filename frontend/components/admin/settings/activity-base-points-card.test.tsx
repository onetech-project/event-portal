import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AwardPeriod } from "@/types/points/admin";

import { ActivityBasePointsCard } from "./activity-base-points-card";

afterEach(cleanup);

const limited = {
  defaultBoothAward: "10",
  defaultAwardLimit: "5",
  unlimited: false,
  defaultAwardPeriod: "LIFETIME" as AwardPeriod,
};

const LIMIT_SWITCH = { name: "Limit scans per visitor" } as const;

describe("ActivityBasePointsCard", () => {
  it("shows the event's booth award with its unit", () => {
    render(
      <ActivityBasePointsCard
        form={limited}
        patch={vi.fn()}
        problem={() => undefined}
      />,
    );

    expect(screen.getByLabelText("Standard check-in points")).toHaveValue("10");
    expect(screen.getAllByText("PTS").length).toBeGreaterThan(0);
  });

  /*
   * ─────────────────────────────────────────────────────────────────────────
   * THE SWITCH READS "A LIMIT APPLIES", AND THE MAPPING IS WHAT MATTERS.
   *
   * Inverted on 2026-09-10 against design nodes 2350-2095 (on) and 2187-7107
   * (off). ON ⇔ a NUMBER is stored; OFF ⇔ `null`, which is unlimited.
   *
   * Wired the old way round the card still renders plausibly — a switch, a
   * number, a period — while every non-overriding booth at the event silently
   * gets the opposite allowance. So these assert the CALLBACK, not the pixels.
   * ─────────────────────────────────────────────────────────────────────────
   */
  it("is ON when a limit is stored, and OFF when it is not", () => {
    const { rerender } = render(
      <ActivityBasePointsCard
        form={limited}
        patch={vi.fn()}
        problem={() => undefined}
      />,
    );
    expect(screen.getByRole("switch", LIMIT_SWITCH)).toHaveAttribute(
      "aria-checked",
      "true",
    );

    rerender(
      <ActivityBasePointsCard
        form={{ ...limited, unlimited: true }}
        patch={vi.fn()}
        problem={() => undefined}
      />,
    );
    expect(screen.getByRole("switch", LIMIT_SWITCH)).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });

  it("turning it OFF asks for unlimited", async () => {
    const user = userEvent.setup();
    const patch = vi.fn();
    render(
      <ActivityBasePointsCard
        form={limited}
        patch={patch}
        problem={() => undefined}
      />,
    );

    await user.click(screen.getByRole("switch", LIMIT_SWITCH));

    expect(patch).toHaveBeenCalledWith({ unlimited: true });
  });

  it("turning it ON asks for a limit", async () => {
    const user = userEvent.setup();
    const patch = vi.fn();
    render(
      <ActivityBasePointsCard
        form={{ ...limited, unlimited: true }}
        patch={patch}
        problem={() => undefined}
      />,
    );

    await user.click(screen.getByRole("switch", LIMIT_SWITCH));

    expect(patch).toHaveBeenCalledWith({ unlimited: false });
  });

  // HIDDEN, not disabled: a greyed number reads as "in force but locked", which
  // is a worse misreading than not seeing it (FR-187, revised).
  it("hides the number and the period while unlimited", () => {
    render(
      <ActivityBasePointsCard
        form={{ ...limited, unlimited: true }}
        patch={vi.fn()}
        problem={() => undefined}
      />,
    );

    expect(screen.queryByLabelText("Visit limit")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Resets" })).toBeNull();
  });

  it("offers the design's reset options and keeps the stored value", async () => {
    const user = userEvent.setup();
    const patch = vi.fn();
    render(
      <ActivityBasePointsCard
        form={limited}
        patch={patch}
        problem={() => undefined}
      />,
    );

    const resets = screen.getByRole("combobox", { name: "Resets" });
    expect(resets).toHaveTextContent("Unlimited (no reset)");

    await user.click(resets);
    expect(
      (await screen.findAllByRole("option")).map((o) => o.textContent),
    ).toEqual(["Unlimited (no reset)", "Daily", "Weekly", "Monthly"]);

    // The option READS "Weekly" and the value that travels is `WEEK`.
    await user.click(screen.getByRole("option", { name: "Weekly" }));
    expect(patch).toHaveBeenCalledWith({ defaultAwardPeriod: "WEEK" });
  });

  it("puts a refusal against the row that caused it", () => {
    render(
      <ActivityBasePointsCard
        form={limited}
        patch={vi.fn()}
        problem={(field) =>
          field === "default_award_limit" ? "Enter the award limit." : undefined
        }
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter the award limit.",
    );
  });
});
