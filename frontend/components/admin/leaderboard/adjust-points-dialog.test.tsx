import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";

const adjustVisitorPoints = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
// Where the dialog is mounted. The Admin's board by default; the Super Admin
// test moves it to one event's board, which is how the dialog learns its event.
const at = vi.hoisted(() => ({
  pathname: "/admin/leaderboard",
  params: {} as Record<string, string>,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  usePathname: () => at.pathname,
  // The route's own parameters: the dialog takes its event from `[id]`. An
  // omitted export is a module that will not load, not a value that is
  // undefined.
  useParams: () => at.params,
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/services/points/adjust-visitor-points", () => ({
  adjustVisitorPoints: (...args: unknown[]) => adjustVisitorPoints(...args),
}));

const { AdjustPointsDialog, exceedsBalance } =
  await import("./adjust-points-dialog");

afterEach(cleanup);
beforeEach(() => {
  adjustVisitorPoints.mockReset().mockResolvedValue({ status: "success" });
  refresh.mockReset();
  at.pathname = "/admin/leaderboard";
  at.params = {};
  toast.dismiss(); // Sonner's queue is module-global and outlives cleanup
});

const target = {
  email: "ada@example.com",
  username: "manjo_04812345",
  points: "1500",
};

/*
  THE AMOUNT IS SET WITH `fireEvent`, NOT `user.type`, AND THAT IS A JSDOM
  LIMITATION RATHER THAN A PROPERTY OF THE COMPONENT.

  In this environment the Select's listbox options are present in the DOM and
  `document.activeElement` settles on one of them, so `user.click` never reaches
  the value box beside it and nothing types. The Reason field, which has no
  Select for a neighbour, accepts `user.type` normally — it is used below.

  `fireEvent.change` drives the same controlled `onChange`, so everything this
  file asserts — the sign composed from the selector, the digits-only filter,
  the Save gating — is exercised exactly as it would be. What it does NOT prove
  is that a real person can click the box and type in it; `event-admin.spec.ts`
  does that in a real browser, which is the tier that can.
*/
const setAmount = (value: string) =>
  fireEvent.change(screen.getByRole("textbox", { name: "Points" }), {
    target: { value },
  });

describe("AdjustPointsDialog", () => {
  it("names the visitor whose points are about to move", async () => {
    // Three identical dialogs announce themselves identically to a screen
    // reader otherwise, and whose points move is the one thing a reader must be
    // sure of before pressing Save.
    render(<AdjustPointsDialog target={target} onClose={vi.fn()} />);

    expect(await screen.findByText("manjo_04812345")).toBeTruthy();
  });

  it("starts on ADD, which is a recorded decision and not an accident", async () => {
    // Clarification 2026-09-10, against the recommendation: an admin who means
    // to deduct and does not touch the selector ADDS instead, doubling the
    // error. Pinned here so a change to it is deliberate.
    render(<AdjustPointsDialog target={target} onClose={vi.fn()} />);

    const direction = await screen.findByRole("combobox", {
      name: "Direction",
    });
    expect(direction.textContent).toContain("+");
  });

  it("sends the typed amount with the chosen direction", async () => {
    const user = userEvent.setup();
    render(<AdjustPointsDialog target={target} onClose={vi.fn()} />);

    await screen.findByRole("textbox", { name: "Points" });
    setAmount("500");
    await user.type(
      screen.getByRole("textbox", { name: "Reason" }),
      "Mis-scan",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(adjustVisitorPoints).toHaveBeenCalledWith(
        { workspace: "admin" },
        expect.objectContaining({
          email: "ada@example.com",
          amount: "500",
          sign: "add",
          reason: "Mis-scan",
        }),
      ),
    );
  });

  /**
   * On a Super Admin's board the visitor belongs to the event in the address.
   * Sent as the Admin's, the adjustment would go to a route that reads the
   * event from a credential carrying none, and answer "holds no ticket".
   */
  it("adjusts at the event the Super Admin's board is at", async () => {
    at.pathname = "/super-admin/leaderboard/e-7";
    at.params = { id: "e-7" };
    const user = userEvent.setup();
    render(<AdjustPointsDialog target={target} onClose={vi.fn()} />);

    await screen.findByRole("textbox", { name: "Points" });
    setAmount("500");
    await user.type(
      screen.getByRole("textbox", { name: "Reason" }),
      "Mis-scan",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(adjustVisitorPoints).toHaveBeenCalledWith(
        { workspace: "super-admin", eventId: "e-7" },
        expect.objectContaining({ email: "ada@example.com", amount: "500" }),
      ),
    );
  });

  it("refuses a minus sign in the value box", async () => {
    /*
      The direction comes from the SELECTOR and nowhere else. Allowing `-5` here
      would give "deduct 5" two encodings, and `−` with `-5` no defensible
      reading at all. The character is dropped as it is typed rather than
      refused on Save — a field that accepts a keystroke and then rejects it
      fights the person using it.
    */
    render(<AdjustPointsDialog target={target} onClose={vi.fn()} />);

    const amount = await screen.findByRole("textbox", { name: "Points" });
    setAmount("-500");

    expect((amount as HTMLInputElement).value).toBe("500");
  });

  it("keeps Save disabled until there is a reason", async () => {
    // FR-111 as amended: an adjustment is the one movement built from nothing
    // but an admin's judgement, and the reason is all that explains it.
    const user = userEvent.setup();
    render(<AdjustPointsDialog target={target} onClose={vi.fn()} />);

    await screen.findByRole("textbox", { name: "Points" });
    setAmount("500");
    expect(
      (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    await user.type(
      screen.getByRole("textbox", { name: "Reason" }),
      "Mis-scan",
    );
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
  });

  it("keeps Save disabled with a reason but no amount", async () => {
    const user = userEvent.setup();
    render(<AdjustPointsDialog target={target} onClose={vi.fn()} />);

    await user.type(
      await screen.findByRole("textbox", { name: "Reason" }),
      "Mis-scan",
    );
    expect(
      (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("toasts a refusal on a field the dialog has no box for", async () => {
    adjustVisitorPoints.mockResolvedValue({
      status: "error",
      fieldErrors: { email: "That address holds no ticket at this event." },
    });
    const user = userEvent.setup();
    render(
      <>
        <AdjustPointsDialog target={target} onClose={vi.fn()} />
        <Toaster />
      </>,
    );

    await screen.findByRole("textbox", { name: "Points" });
    setAmount("500");
    await user.type(
      screen.getByRole("textbox", { name: "Reason" }),
      "Mis-scan",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    // No input here carries `email` — only `amount` and `reason` are declared
    // rendered, so the sentence is toasted rather than dropped or shown behind
    // the dialog (FR-016b, amended 2026-09-24).
    expect(await screen.findByText(/holds no ticket/i)).toBeTruthy();
  });

  it("puts a refused amount under the Amount box and keeps the dialog open", async () => {
    /*
      The balance moved while the dialog was open, so the local cap passed and
      the API refused. It arrives as a field error with no message beside it —
      `actionFailure` drops the message for a field map — which is the shape
      that used to read "The adjustment was not saved. Please try again."
    */
    const sentence =
      "The number of points deducted must not exceed the current total points.";
    adjustVisitorPoints.mockResolvedValue({
      status: "error",
      fieldErrors: { amount: sentence },
    });
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<AdjustPointsDialog target={target} onClose={onClose} />);

    await screen.findByRole("textbox", { name: "Points" });
    setAmount("1");
    await user.type(
      screen.getByRole("textbox", { name: "Reason" }),
      "Mis-scan",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    const amount = screen.getByText("Amount").closest("label");
    expect(await within(amount!).findByRole("alert")).toHaveTextContent(
      sentence,
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it("renders nothing with no target", () => {
    render(<AdjustPointsDialog target={null} onClose={vi.fn()} />);

    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("shows the figure from the row it was opened from", async () => {
    /*
      RESEARCH DECISION 18. The line is the IN-WINDOW leaderboard total, handed
      in from the row behind the dialog — not the all-time balance, and not
      fetched.

      This tier can only prove it renders what it was given; that it is given the
      RIGHT number is `event-admin.spec.ts`, on an event whose window has been
      narrowed. On a default event the two totals are identical, so nothing here
      could tell them apart.
    */
    render(<AdjustPointsDialog target={target} onClose={vi.fn()} />);

    expect(await screen.findByText(/current points/i)).toBeTruthy();
    expect(screen.getByText("1,500")).toBeTruthy();
  });

  it("reads the direction in words, not glyphs alone", async () => {
    render(<AdjustPointsDialog target={target} onClose={vi.fn()} />);

    const direction = await screen.findByRole("combobox", {
      name: "Direction",
    });
    expect(direction.textContent).toContain("Plus (+)");
  });

  it("labels the reason and marks it required", async () => {
    // `Field`'s `required` prop draws the marker AND announces it. A literal
    // asterisk would do only the first, which is the half you cannot see.
    render(<AdjustPointsDialog target={target} onClose={vi.fn()} />);

    expect(await screen.findByText(/reason for adjustment/i)).toBeTruthy();
    // Still reachable, and still the box the reason goes in — a Textarea keeps
    // the textbox role, but a locator matching the WRONG box is how the amount
    // ends up in the reason.
    const reason = screen.getByRole("textbox", { name: "Reason" });
    expect(reason.tagName).toBe("TEXTAREA");
  });

  it("does not cap a CREDIT — magnitude upward is unrestricted", async () => {
    // FR-110 keeps its "no cap" for credits. Only the negative direction gained
    // a floor, and a guard that refused large credits would assert the opposite
    // of the requirement.
    const user = userEvent.setup();
    render(<AdjustPointsDialog target={target} onClose={vi.fn()} />);

    await screen.findByRole("textbox", { name: "Points" });
    setAmount("999999");
    await user.type(
      screen.getByRole("textbox", { name: "Reason" }),
      "Prize pool",
    );

    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
  });
});

describe("exceedsBalance", () => {
  /*
    THE DEDUCTION FLOOR, TESTED DIRECTLY (FR-110, amended 2026-09-11).

    Not through the rendered dialog: the direction is chosen with a Base UI
    `Select`, and inside this dialog that popup does not open under
    `user.click` in jsdom — so a rendered test can never reach the deduct
    branch at all. `event-admin.spec.ts` drives the warning in a real browser,
    which is the tier that can; this pins the arithmetic, which is the part an
    off-by-one ruins.
  */
  it("ALLOWS deducting exactly the balance — the rule is must not EXCEED", () => {
    // The boundary, and the correction an organiser makes most often: taking a
    // visitor back to nothing. `>` and not `>=` is the whole rule.
    expect(exceedsBalance("deduct", "150", "150")).toBe(false);
  });

  it("refuses one more than the balance", () => {
    expect(exceedsBalance("deduct", "151", "150")).toBe(true);
  });

  it("allows anything below the balance", () => {
    expect(exceedsBalance("deduct", "1", "150")).toBe(false);
    expect(exceedsBalance("deduct", "149", "150")).toBe(false);
  });

  it("never caps a CREDIT, however large", () => {
    // FR-110 keeps "no cap" for credits — only the negative direction gained a
    // floor. A guard that refused large credits would assert the opposite of
    // the requirement.
    expect(exceedsBalance("add", "999999999", "0")).toBe(false);
  });

  it("treats a zero balance as allowing nothing to be deducted", () => {
    expect(exceedsBalance("deduct", "1", "0")).toBe(true);
    expect(exceedsBalance("deduct", "0", "0")).toBe(false);
  });

  it("refuses to judge a value it cannot read, leaving the endpoint to decide", () => {
    // An unparseable amount is not "within the balance" — it is not a number at
    // all. Reporting `false` here lets the other validations (and the endpoint)
    // produce the message, rather than this one claiming the deduction is fine.
    expect(exceedsBalance("deduct", "abc", "150")).toBe(false);
    expect(exceedsBalance("deduct", "10", "not-a-number")).toBe(false);
  });

  it("handles a NEGATIVE balance, which other paths can still produce", () => {
    // Void (FR-184) and booth-award removal (FR-186) still write negatives, so
    // a visitor can sit below zero when this dialog opens. Any deduction from
    // there exceeds the balance.
    expect(exceedsBalance("deduct", "1", "-50")).toBe(true);
  });
});
