import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import type { BoothRow } from "@/types/points/admin";

const refresh = vi.hoisted(() => vi.fn());
type SaveResult =
  | { status: "success" }
  | {
      status: "error";
      message?: string;
      fieldErrors?: Record<string, string>;
    };
const saveBooth = vi.hoisted(() =>
  vi.fn(
    async (input: {
      id?: string;
      name: string;
      isActive?: boolean;
      awardOverride?: string | null;
      limitMode?: string;
      awardLimit?: number | null;
      awardPeriod?: string | null;
    }): Promise<SaveResult> => {
      void input;
      return { status: "success" };
    },
  ),
);

/*
  All THREE navigation exports, not just the one this header calls.

  `mock.module` replaces the module for the whole test process, so a header that
  only needs `useRouter` still has to supply the other two: a neighbouring file
  importing `usePathname` from the replacement gets "Export named 'usePathname'
  not found", reported as an unhandled error in THAT file rather than as a
  failure here — which is why it does not show up in a `(fail)` grep.
*/
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/admin/booths/b1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/services/admin/organisation", () => ({ saveBooth }));

/*
  The editor is a STUB, and deliberately not the real dialog.

  What this header owns is the WIRING — that the editor is mounted, that it is
  told which booth and whether it is open, and that pressing Edit opens it.
  Asserting on the editor's own fields from here would mean a change to its
  labels or its validation broke a test of the header, and `booth-form.test.tsx`
  is where those belong. The stub renders only when open, so "is it open" is
  answerable from the screen rather than from the props alone.
*/
const BoothForm = vi.fn(
  ({ open, booth }: Readonly<{ open: boolean; booth: BoothRow | null }>) =>
    open ? <p>Editing {booth?.name}</p> : null,
);
vi.mock("@/components/admin/organisation/booth-form", () => ({
  BoothForm,
}));

const { BoothDetailHeader } = await import("./booth-detail-header");

/**
 * A booth that FOLLOWS the event, which is the uninteresting default.
 *
 * It still carries an award, a limit and a period, because those are the values
 * IN FORCE and the API always sends them resolved. Their presence in the
 * fixture is what makes their absence from the screen a decision rather than a
 * gap — the figures are here to be rendered, and nothing renders them.
 */
const booth = (over: Partial<BoothRow> = {}): BoothRow => ({
  id: "b1",
  name: "Arcade Alley",
  code: "arcade-9903",
  is_active: true,
  staff_count: 3,
  award: "1250",
  award_override: null,
  award_limit: 42,
  award_limit_mode: "INHERIT",
  award_period: "DAY",
  ...over,
});

afterEach(cleanup);
beforeEach(() => {
  refresh.mockClear();
  saveBooth.mockClear();
  BoothForm.mockClear();
  saveBooth.mockImplementation(async () => ({ status: "success" }));
  toast.dismiss(); // Sonner's queue is module-global and outlives cleanup
});

describe("BoothDetailHeader", () => {
  it("names the booth and offers a way back", () => {
    render(<BoothDetailHeader booth={booth()} />);

    expect(
      screen.getByRole("heading", { name: "Arcade Alley" }),
    ).toBeInTheDocument();
    expect(screen.getByText("arcade-9903")).toBeInTheDocument();
    // BOOTH management, never "Tenant Management" (FR-188). The design carries
    // the tenant's words onto this screen and they are not built.
    expect(
      screen.getByRole("link", { name: /back to booth management/i }),
    ).toHaveAttribute("href", "/admin/booths");
  });

  it("flags a booth that sets its OWN award (FR-124)", () => {
    render(
      <BoothDetailHeader
        booth={booth({ award: "25", award_override: "25" })}
      />,
    );

    expect(screen.getByText("Custom points")).toBeInTheDocument();
  });

  it("flags a booth that overrides only the LIMIT (FR-124)", () => {
    /*
      The second way in, and the reason the flag is not `award_override !== null`
      spelled out here. A booth may take the event's award and still cap it — 10
      points, but five plays a day — and a header reading one column would show
      such a booth as following the event when it does not.
    */
    render(
      <BoothDetailHeader
        booth={booth({ award_limit_mode: "FIXED", award_limit: 5 })}
      />,
    );

    expect(screen.getByText("Custom points")).toBeInTheDocument();
  });

  it("shows NO flag when the booth follows the event", () => {
    render(<BoothDetailHeader booth={booth()} />);

    expect(screen.queryByText("Custom points")).not.toBeInTheDocument();
  });

  it("states the FACT of an override and never a figure (FR-124)", () => {
    /*
      The whole point of the flag. "10, inherited" and "10, set here" have to be
      distinguishable, and a marker distinguishes them without restating a
      setting this screen cannot edit — which would also be stale the moment the
      event's default moved, since nothing here re-reads it.

      The awarded-point TOTAL is not merely absent from this assertion: it is
      absent from `BoothRow` altogether, so no future edit can leak one here by
      reaching for a field that happens to exist.
    */
    const { container } = render(
      <BoothDetailHeader
        booth={booth({
          award: "1250",
          award_override: "1250",
          award_limit: 42,
          award_limit_mode: "FIXED",
          award_period: "DAY",
        })}
      />,
    );

    expect(screen.getByText("Custom points")).toBeInTheDocument();
    expect(container.textContent).not.toContain("1250");
    expect(container.textContent).not.toContain("42");
    // Neither the period's own label nor the words that would introduce a
    // figure. An admin who wants the numbers opens Edit (FR-187).
    expect(container.textContent).not.toMatch(/daily|weekly|monthly/i);
    expect(container.textContent).not.toMatch(/award|limit/i);
  });

  it("carries NO status badge — the verb on the button is the status", () => {
    /*
      The tenant header's decision of 2026-09-04, applying unchanged. A detail
      page is read with the control right there, and a button reading
      "Reactivate" has already said the booth is off; a badge beside it is a
      second thing saying the same thing, which is a second thing to keep in
      step.
    */
    render(<BoothDetailHeader booth={booth({ is_active: false })} />);

    expect(screen.queryByText(/^(active|inactive)$/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /reactivate/i }),
    ).toBeInTheDocument();
  });

  it("ASKS BEFORE deactivating, and sends no award keys", async () => {
    /*
      Two things, and the second is sharper here than on the tenant screen.

      Pressing the control alone must change NOTHING — that is the entire value
      of a confirmation, and asserting it is the only way to know the guard is
      real rather than decorative.

      And the payload carries the status and the name and nothing else.
      `saveBooth` omits an `undefined` key and SENDS a `null` one, because that
      is what separates "leave it alone" from "clear it" (FR-187). So a status
      flip that helpfully passed the award along would write an inherited value
      as an override, and one that passed null would return the booth to the
      event's points because somebody pressed Deactivate.
    */
    render(<BoothDetailHeader booth={booth()} />);

    await userEvent.click(screen.getByRole("button", { name: /deactivate/i }));
    expect(saveBooth).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: /yes, deactivate/i }),
    );

    await waitFor(() => expect(saveBooth).toHaveBeenCalled());
    const sent = saveBooth.mock.calls[0][0] as Record<string, unknown>;
    expect(sent).toMatchObject({
      id: "b1",
      name: "Arcade Alley",
      isActive: false,
    });
    expect(Object.keys(sent).sort()).toEqual(["id", "isActive", "name"]);
  });

  it("says DEACTIVATE, never delete — nothing is removed", async () => {
    /*
      A booth with awards keeps them: the Activity tab still lists every one,
      and the booth is still in the list afterwards. Words promising an erasure
      would leave an admin reasonably concluding the action had failed.
    */
    render(<BoothDetailHeader booth={booth()} />);
    await userEvent.click(screen.getByRole("button", { name: /deactivate/i }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/deactivate booth\?/i)).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/delete/i);
    // The booth is NAMED. It is what a reader checks before pressing the button.
    expect(dialog.textContent).toMatch(/Arcade Alley/);
  });

  it("abandons the deactivation when the dialog is cancelled", async () => {
    render(<BoothDetailHeader booth={booth()} />);
    await userEvent.click(screen.getByRole("button", { name: /deactivate/i }));

    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: /cancel/i }),
    );

    expect(saveBooth).not.toHaveBeenCalled();
  });

  it("ASKS BEFORE reactivating too, and REVERSES the decision", async () => {
    /*
      Not the harmless direction. Reactivating GRANTS award access to every game
      master at this booth, mid-event, and a booth put back online can hand out
      points again immediately. What makes a confirmation pointless is an action
      that undoes itself by doing nothing, and this is not one.
    */
    render(<BoothDetailHeader booth={booth({ is_active: false })} />);

    await userEvent.click(screen.getByRole("button", { name: /reactivate/i }));
    expect(saveBooth).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: /yes, reactivate/i }),
    );

    await waitFor(() => expect(saveBooth).toHaveBeenCalled());
    expect(saveBooth.mock.calls[0][0]).toMatchObject({ isActive: true });
  });

  it("asks about REACTIVATING in its own words, not the deactivation's", async () => {
    /*
      One dialog component, two vocabularies. Reusing the deactivation's copy
      would tell an admin they were about to stop the awarding they are in fact
      restoring — worse than no dialog, because it would be read and believed.
    */
    render(<BoothDetailHeader booth={booth({ is_active: false })} />);
    await userEvent.click(screen.getByRole("button", { name: /reactivate/i }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/reactivate booth\?/i)).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/deactivate booth\?/i);
    expect(dialog.textContent).not.toMatch(/stops everyone/i);
    expect(dialog.textContent).toMatch(/Arcade Alley/);
  });

  it("abandons the reactivation when the dialog is cancelled", async () => {
    render(<BoothDetailHeader booth={booth({ is_active: false })} />);
    await userEvent.click(screen.getByRole("button", { name: /reactivate/i }));

    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: /cancel/i }),
    );

    expect(saveBooth).not.toHaveBeenCalled();
  });

  it("does NOT colour the Deactivate control as destructive", () => {
    /*
      The warning moved into the dialog, where it is read at the moment it
      matters and beside the name of the booth it applies to. A permanently
      tinted button colours the page's resting state around an action nobody has
      taken.
    */
    render(<BoothDetailHeader booth={booth()} />);

    const control = screen.getByRole("button", { name: /deactivate/i });
    expect(control.className).not.toContain("bg-destructive/10");
    expect(control.className).not.toContain("text-destructive");
    expect(control.className).toContain("bg-primary");
  });

  it("mounts the editor closed and opens it in place", async () => {
    /*
      Mounted from the first render rather than created on demand: the dialog
      owns its own open and close transition, and a form that only exists while
      open has nothing to animate out of. So the assertion is that it is there
      and SHUT, then that Edit opens it on this screen rather than navigating
      somewhere else.
    */
    render(<BoothDetailHeader booth={booth()} />);

    expect(BoothForm.mock.calls[0][0]).toMatchObject({
      open: false,
      booth: { id: "b1" },
    });
    expect(screen.queryByText(/editing arcade alley/i)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /^edit$/i }));

    expect(
      await screen.findByText(/editing arcade alley/i),
    ).toBeInTheDocument();
  });

  it("toasts a refusal instead of silently doing nothing", async () => {
    // Nothing here is an input, so `rendered: []` sends every sentence to the
    // toast rather than the dialog's own alert (FR-016b, revised 2026-09-24).
    saveBooth.mockImplementation(async () => ({
      status: "error",
      message: "That booth has awarded points.",
    }));

    render(
      <>
        <BoothDetailHeader booth={booth()} />
        <Toaster />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: /deactivate/i }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: /yes, deactivate/i }),
    );

    expect(await screen.findByText(/awarded points/i)).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("toasts a field error the confirmation has no input for", async () => {
    // No message beside a field map — `actionFailure` drops it — so reading
    // `message` alone showed nothing at all.
    saveBooth.mockImplementation(async () => ({
      status: "error",
      fieldErrors: { is_active: "Staff are still signed in here." },
    }));

    render(
      <>
        <BoothDetailHeader booth={booth()} />
        <Toaster />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: /deactivate/i }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: /yes, deactivate/i }),
    );

    expect(
      await screen.findByText("Staff are still signed in here."),
    ).toBeInTheDocument();
  });
});
