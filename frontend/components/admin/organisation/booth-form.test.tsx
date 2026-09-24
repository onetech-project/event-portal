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
import type { BoothRow, LimitMode } from "@/types/points/admin";

/*
  MOCKED even though this dialog calls no router hook.

  A partial `next/navigation` mock surfaces as an UNHANDLED error in a
  NEIGHBOURING test file rather than as a failure here — "Export named
  'usePathname' not found" between tests, which no `(fail)` grep finds. The
  registry is shared across the run, so the safe shape is the complete one, in
  every file that touches it at all.
*/
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/admin/booths",
  useSearchParams: () => new URLSearchParams(),
}));

/*
  Typed with the action's real signature AND its real return union, so
  `mock.calls[0][0]` is a typed tuple rather than `[]` and an error
  implementation type-checks. Declared bare, every assertion on the arguments
  fails to compile — which `next build` catches even when `tsc --noEmit` does
  not.
*/
type SaveResult =
  | { status: "success" }
  | {
      status: "error";
      message: string;
      fieldErrors?: Record<string, string>;
    };

type Sent = {
  id?: string;
  name: string;
  isActive?: boolean;
  awardOverride?: string | null;
  limitMode?: LimitMode;
  awardLimit?: number | null;
  awardPeriod?: string | null;
};

const saveBooth = vi.fn(async (input: Sent): Promise<SaveResult> => {
  void input;
  return { status: "success" };
});
/*
  BOTH actions, for the same process-wide reason as the navigation mock above.

  `mock.module` replaces the module WHOLESALE and re-links everything that
  imported it, so a mock exporting only what this file's subject reaches hides
  `saveTenant` from whichever tenant spec runs after this one. It surfaces as
  "Export named 'saveTenant' not found" attributed to the NEIGHBOUR, between
  tests, where no `(fail)` grep finds it.
*/
vi.mock("@/services/admin/organisation", () => ({
  saveBooth,
  saveTenant: vi.fn(),
}));

const { BoothForm } = await import("./booth-form");

afterEach(cleanup);
beforeEach(() => {
  // CLEARED, not merely re-implemented: without this the calls accumulate
  // across tests and `mock.calls[0]` is the previous test's submission.
  saveBooth.mockClear();
  saveBooth.mockImplementation(async () => ({ status: "success" }));
  toast.dismiss(); // Sonner's queue is module-global and outlives cleanup
});

const noop = () => {};

/** A booth as the API serves one: every figure is the value IN FORCE. */
const booth = (over: Partial<BoothRow> = {}): BoothRow => ({
  id: "b1",
  name: "Ring Toss",
  code: "ringtoss",
  is_active: true,
  staff_count: 2,
  award: "10",
  award_override: null,
  award_limit: 3,
  award_limit_mode: "INHERIT",
  award_period: "DAY",
  ...over,
});

function open(existing: BoothRow | null = null) {
  return render(
    <>
      <BoothForm open booth={existing} onSaved={noop} onCancel={noop} />
      <Toaster />
    </>,
  );
}

/**
 * The controls, by ACCESSIBLE NAME rather than by label text.
 *
 * The Point field draws a decorative "pts" suffix inside its own `<label>`, so
 * the label's text content is "Pointpts" and a label query cannot match it. The
 * suffix is `aria-hidden`, so the accessible name is not affected — which is
 * the property that matters and the one worth asserting against.
 */
const nameBox = () => screen.getByRole("textbox", { name: /^booth name/i });
const pointBox = () => screen.getByRole("textbox", { name: /^point/i });
const limitBox = () =>
  screen.getByRole("textbox", { name: "Awards per ticket" });
const periodBox = () => screen.getByRole("combobox", { name: "Resets" });
const specialSwitch = () =>
  screen.getByRole("switch", { name: "Use Special Points" });
const limitSwitch = () =>
  screen.getByRole("switch", { name: "Visitor Limit & Reset Period" });

/** What reached the action on the one submission a test made. */
const sent = () =>
  saveBooth.mock.calls[0][0] as unknown as Record<string, unknown>;

async function submit(label: RegExp) {
  await userEvent.click(screen.getByRole("button", { name: label }));
  await waitFor(() => expect(saveBooth).toHaveBeenCalled());
}

describe("BoothForm", () => {
  it("creates a booth from an empty form", async () => {
    const onSaved = vi.fn();
    render(<BoothForm open booth={null} onSaved={onSaved} onCancel={noop} />);

    await userEvent.type(nameBox(), "Ring Toss");
    await submit(/^create$/i);

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sent()).toMatchObject({ name: "Ring Toss" });
  });

  it("returns ALL THREE overrides together when the switch is off (FR-187)", async () => {
    /*
      The whole point of collapsing three inherit controls into one switch. OFF
      is a single instruction meaning "follow the event", and it has to reach
      the API as all three columns cleared — `award_override` null, the mode
      back to INHERIT, and no limit or period of its own.

      They are `null` rather than `undefined` on purpose: the action OMITS an
      undefined key and SENDS a null one, and omission means "leave it alone",
      which would leave a booth overriding after an admin switched the override
      off.
    */
    open();

    await userEvent.type(nameBox(), "Ring Toss");
    expect(specialSwitch()).toHaveAttribute("aria-checked", "false");
    await submit(/^create$/i);

    const body = sent();
    expect(body.awardOverride).toBeNull();
    expect(body.limitMode).toBe("INHERIT");
    expect(body.awardLimit).toBeNull();
    expect(body.awardPeriod).toBeNull();
  });

  /*
   * UNLIMITED IS A SWITCH, NOT AN EMPTY BOX (FR-071, revised 2026-09-10).
   *
   * This test asserted the opposite: that leaving the Limit box blank SENT
   * `UNLIMITED`. That encoding is what FR-071 forbids — *"'unlimited' and
   * 'follow the event' are different answers and must not share an encoding"* —
   * and blank also shares its encoding with "I have not typed anything yet", so
   * an admin clearing the box to retype a number was, for that moment, looking
   * at a form that said unlimited.
   *
   * `0` is still the failure worth pinning. `Number("")` yields 0, the API
   * refuses it (`booths_award_limit_matches_mode`), and the refusal would name a
   * value the admin never typed. A booth awardable zero times is not a setting
   * anyone can have meant: it would forbid the award the booth exists to grant.
   */
  it("sends UNLIMITED when the limit switch is OFF, and never 0 (FR-071)", async () => {
    open();

    await userEvent.type(nameBox(), "Ring Toss");
    await userEvent.click(specialSwitch());
    await userEvent.type(pointBox(), "25");

    // The limit switch stays OFF — that IS unlimited. Its controls are absent,
    // because a value not in force must not sit on screen looking as if it were.
    expect(limitSwitch()).toHaveAttribute("aria-checked", "false");
    expect(
      screen.queryByRole("textbox", { name: "Awards per ticket" }),
    ).toBeNull();
    await submit(/^create$/i);

    const body = sent();
    expect(body.limitMode).toBe("UNLIMITED");
    expect(body.awardLimit).toBeNull();
    expect(body.awardLimit).not.toBe(0);
    expect(body.awardOverride).toBe("25");
  });

  /*
   * A BLANK BOX IS AN UNFINISHED EDIT, NOT A CHOICE.
   *
   * With the limit switch ON and nothing typed, the form sends FIXED with no
   * number and lets the API refuse it — rather than silently reinterpreting the
   * blank as unlimited, which is the encoding FR-071 forbids.
   */
  it("does not read a blank limit as unlimited (FR-071)", async () => {
    open();

    await userEvent.type(nameBox(), "Ring Toss");
    await userEvent.click(specialSwitch());
    await userEvent.type(pointBox(), "25");
    await userEvent.click(limitSwitch());
    expect(limitBox()).toHaveValue("");
    await submit(/^create$/i);

    expect(sent().limitMode).toBe("FIXED");
    expect(sent().awardLimit).toBeNull();
  });

  it("sends FIXED and the number the admin typed (FR-187)", async () => {
    open();

    await userEvent.type(nameBox(), "Ring Toss");
    await userEvent.click(specialSwitch());
    await userEvent.type(pointBox(), "25");
    // BOTH switches on: a limit that applies, with a number.
    await userEvent.click(limitSwitch());
    await userEvent.type(limitBox(), "5");
    await submit(/^create$/i);

    const body = sent();
    expect(body.limitMode).toBe("FIXED");
    // A NUMBER, not the string the box holds: the API's field is an integer.
    expect(body.awardLimit).toBe(5);
    expect(body.awardPeriod).toBe("LIFETIME");
  });

  it("never asks for, and never sends, a booth code (FR-188)", async () => {
    /*
      The number is generated by the API from the name, exactly as a tenant's
      code is. The version this replaces had a required Code field; keeping one
      would be a second convention for one idea, and the two would disagree.
    */
    open();

    expect(screen.queryByLabelText(/code/i)).toBeNull();
    expect(screen.queryByLabelText(/number/i)).toBeNull();

    await userEvent.type(nameBox(), "Ring Toss");
    await submit(/^create$/i);

    expect(sent().code).toBeUndefined();
  });

  /*
   * INVERTED 2026-09-10, and FR-187 was revised with it.
   *
   * This asserted the controls were VISIBLE but disabled while inheriting, on
   * the reasoning that an admin should see what they would be setting. The
   * design collapses the dialog instead, and the better argument won: a greyed
   * number reads as "in force but locked", which is a worse misreading than not
   * seeing it. What an inheriting booth actually gets is the EVENT's value, and
   * this dialog never showed that either way.
   */
  it("HIDES the override controls while inheriting (FR-187, revised)", async () => {
    open();

    expect(screen.queryByRole("textbox", { name: /^point/i })).toBeNull();
    expect(
      screen.queryByRole("switch", { name: "Visitor Limit & Reset Period" }),
    ).toBeNull();

    await userEvent.click(specialSwitch());

    expect(pointBox()).toBeEnabled();
    expect(limitSwitch()).toBeInTheDocument();

    // The limit's own controls stay away until ITS switch is thrown — the third
    // state (UNLIMITED) is "special points, no limit".
    expect(
      screen.queryByRole("textbox", { name: "Awards per ticket" }),
    ).toBeNull();

    await userEvent.click(limitSwitch());
    expect(limitBox()).toBeEnabled();
    expect(periodBox()).toBeEnabled();
  });

  it("offers ALL FOUR reset periods and no fifth (FR-187)", async () => {
    // Reaching the dropdown now takes BOTH switches: special points, then the
    // limit itself.
    /*
      `LIFETIME` is the event-level default every booth inherits, so a dropdown
      without it could not return a booth to the setting it started with. The
      sketch's "Annually" is a slip and is deliberately absent: at event scale a
      limit that refills once a year and one that never refills are the same
      limit.
    */
    open();
    await userEvent.click(specialSwitch());
    await userEvent.click(limitSwitch());
    await userEvent.click(periodBox());

    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Unlimited (no reset)",
      "Daily",
      "Weekly",
      "Monthly",
    ]);
  });

  it("shows the period LABEL on the trigger, never the stored value", async () => {
    // Base UI renders the raw value unless `Select.Value` is handed a function.
    // Without one this trigger reads "DAY" where an admin expects "Daily".
    open(
      booth({
        award_override: "25",
        award_limit: 5,
        award_limit_mode: "FIXED",
        award_period: "DAY",
      }),
    );

    expect(periodBox()).toHaveTextContent("Daily");
    expect(periodBox()).not.toHaveTextContent("DAY");
  });

  it("opens an overriding booth on its own values, and carries its id", async () => {
    open(
      booth({
        award_override: "25",
        award_limit: 5,
        award_limit_mode: "FIXED",
        award_period: "WEEK",
      }),
    );

    expect(nameBox()).toHaveValue("Ring Toss");
    expect(specialSwitch()).toHaveAttribute("aria-checked", "true");
    expect(pointBox()).toHaveValue("25");
    expect(limitBox()).toHaveValue("5");
    expect(periodBox()).toHaveTextContent("Weekly");

    await submit(/save changes/i);
    expect(sent()).toMatchObject({
      id: "b1",
      awardOverride: "25",
      limitMode: "FIXED",
      awardLimit: 5,
      awardPeriod: "WEEK",
    });
  });

  it("opens an INHERITING booth with an empty limit box, not the event's number", async () => {
    /*
      `award_limit` is the value in force, so an inheriting booth arrives
      carrying the EVENT's 3. Seeding the box from it would copy the event's
      limit onto the booth the moment the switch was thrown — silently turning
      "follows the event" into "happens to match the event today".
    */
    open(booth({ award_limit: 3, award_limit_mode: "INHERIT" }));

    expect(specialSwitch()).toHaveAttribute("aria-checked", "false");

    // The controls are HIDDEN while inheriting (FR-187, revised), so the
    // assertion is that nothing carries the event's 3 rather than that a visible
    // box is empty.
    await userEvent.click(specialSwitch());
    expect(pointBox()).toHaveValue("");
    expect(limitSwitch()).toHaveAttribute("aria-checked", "false");
  });

  it("says booth everywhere — none of the design's tenant copy (FR-188)", async () => {
    /*
      Three pieces of the design are tenant-screen text left in a booth screen:
      a title bar reading "Tenant Management", a description ending "interacting
      with this tenant", and this dialog's name field labelled "Tenant Booth".
      None is built. The "Super Admin view" framing goes with them — this is the
      event Admin's workspace.

      The label text is asserted EXACTLY, because "Booth name" and "Tenant
      Booth" are both matched by a loose /booth/i.
    */
    open();
    await userEvent.click(specialSwitch());

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Booth name")).toBeInTheDocument();
    expect(within(dialog).getByText("Create booth")).toBeInTheDocument();
    expect(within(dialog).getByText("Use Special Points")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Override the event's points for this booth"),
    ).toBeInTheDocument();
    // Renamed to the drawing (2026-09-10): "Point" and "Limit" became "Points
    // per Visitor" and "Visitor Limit & Reset Period". Both still say what they
    // govern in booth words, which is what this test is actually about.
    expect(within(dialog).getByText("Points per Visitor")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Visitor Limit & Reset Period"),
    ).toBeInTheDocument();

    expect(dialog.textContent).not.toMatch(/tenant/i);
    expect(dialog.textContent).not.toMatch(/super admin/i);
    expect(dialog.textContent).not.toMatch(/management/i);
  });

  it("shows NO awarded-point total on the dialog (FR-124)", () => {
    /*
      No booth surface renders one. The fixture's award is "10" and its resolved
      limit is 3, and neither belongs to the booth — both are the event's, in
      force. What the dialog may show is what the booth itself SETS, which for
      an inheriting booth is nothing.
    */
    open(booth());

    const form = screen.getByRole("form", { name: "Edit booth" });
    expect(form.textContent).not.toMatch(/awarded/i);
    expect(form.textContent).not.toMatch(/total/i);

    // Nothing on the dialog carries the event's figures. With the controls
    // hidden while inheriting, that is true before the switch is even thrown.
    expect(form.textContent).not.toMatch(/\b10\b/);
  });

  /*
    A REFUSAL STAYS ON SCREEN, NEVER SILENT (FR-016b, amended 2026-09-24). It
    used to go to the caller through `onFailed`, which rendered it on the page
    behind the backdrop. The message and a field no input carries — `code` is
    not in `rendered` — are now TOASTED; a field the dialog does render (`name`
    is in `rendered`) keeps its own inline slot.
  */
  it("toasts the message and an unrendered field, and places the field it renders", async () => {
    saveBooth.mockImplementation(async () => ({
      status: "error",
      message: "A booth here already carries that name.",
      fieldErrors: { name: "Already taken.", code: "That number is in use." },
    }));

    open();
    await userEvent.type(nameBox(), "Ring Toss");
    await submit(/^create$/i);

    expect(
      await screen.findByText("A booth here already carries that name."),
    ).toBeInTheDocument();
    expect(screen.getByText("That number is in use.")).toBeInTheDocument();
    const dialog = screen.getByRole("dialog");
    const label = within(dialog).getByText("Booth name").closest("label");
    expect(within(label!).getByRole("alert")).toHaveTextContent(
      "Already taken.",
    );
  });

  it("toasts a limit refusal while its control is hidden", async () => {
    // The limit row exists only while both switches are on. With "Use Special
    // Points" off there is no input to carry it, so `award_limit` is not in
    // `rendered` and the sentence is toasted rather than vanishing.
    saveBooth.mockImplementation(async () => ({
      status: "error",
      message: "",
      fieldErrors: { award_limit: "Set a limit of at least 1." },
    }));

    open();
    await userEvent.type(nameBox(), "Ring Toss");
    await submit(/^create$/i);

    expect(
      await screen.findByText("Set a limit of at least 1."),
    ).toBeInTheDocument();
  });
});
