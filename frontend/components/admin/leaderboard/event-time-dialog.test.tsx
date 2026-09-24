import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";

const refresh = vi.hoisted(() => vi.fn());
const setLeaderboardWindow = vi.hoisted(() => vi.fn());
// Where the dialog is mounted. The Admin's board by default; the Super Admin
// test moves it to one event's board, which is how the dialog learns its event.
const at = vi.hoisted(() => ({
  pathname: "/admin/leaderboard",
  params: {} as Record<string, string>,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  // The full surface, not just `useRouter`. `mock.module` replaces a module for
  // the whole test PROCESS, so a partial mock here surfaces as
  // "Export named 'usePathname' not found" in a NEIGHBOURING file — a failure
  // that never names this one. The adjust dialog (FR-223) pulled `useRouter`
  // into this tree, which is what made it matter here.
  usePathname: () => at.pathname,
  // The route's own parameters: the dialog takes its event from `[id]`.
  useParams: () => at.params,
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/services/admin/leaderboard", () => ({
  setLeaderboardWindow: (...args: unknown[]) => setLeaderboardWindow(...args),
}));

const { EventTimeDialog } = await import("./event-time-dialog");

beforeEach(() => {
  refresh.mockReset();
  setLeaderboardWindow.mockReset().mockResolvedValue({ status: "success" });
  at.pathname = "/admin/leaderboard";
  at.params = {};
  toast.dismiss(); // Sonner's queue is module-global and outlives cleanup
});
afterEach(cleanup);

/** Opens the dialog, which is what the header button is for. */
async function open(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /set event time/i }));
  return screen.findByRole("form", { name: /leaderboard duration/i });
}

/**
 * Opens one of the two calendars inside the dialog.
 *
 * They are told apart by their VALUE, which is what the trigger prints — the
 * fields are labelled "Start Time" and "End Time", but the label sits beside the
 * control rather than naming the button.
 */
async function openCalendar(
  user: ReturnType<typeof userEvent.setup>,
  which: 0 | 1,
) {
  const triggers = screen
    .getAllByRole("button")
    .filter((el) => el.querySelector("svg.lucide-calendar"));
  await user.click(triggers[which]!);
}

/** Whether a day cell of a named month is refused. */
function blocked(number: string, month = "September"): boolean {
  const cell = screen.getAllByRole("gridcell").find((el) => {
    if (el.textContent?.trim() !== number) return false;
    const label = el.querySelector("button")?.getAttribute("aria-label") ?? "";
    return label.includes(month);
  });
  if (!cell) throw new Error(`no ${month} day cell showing ${number}`);
  const target = cell.querySelector("button") ?? cell;
  return (
    target.hasAttribute("disabled") ||
    target.getAttribute("aria-disabled") === "true"
  );
}

/** An event running 10–20 September 2026, as the API sends its dates. */
const EVENT = {
  eventStart: "2026-09-10T00:00:00+07:00",
  eventEnd: "2026-09-20T23:59:00+07:00",
};

describe("EventTimeDialog", () => {
  it("stays shut until the header button is pressed", () => {
    render(<EventTimeDialog from={null} to={null} />);

    expect(screen.queryByRole("form", { name: /duration/i })).toBeNull();
  });

  it("sets the duration", async () => {
    const user = userEvent.setup();
    render(<EventTimeDialog from="2026-09-01T09:00:00Z" to={null} />);
    await open(user);

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    expect(setLeaderboardWindow).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalled();
  });

  /**
   * An empty bound is a real SETTING — the all-time ranking — not a field left
   * blank, so it is sent as null rather than being rejected or omitted.
   */
  it("sends null for a bound left empty", async () => {
    const user = userEvent.setup();
    render(<EventTimeDialog from={null} to={null} />);
    await open(user);

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    expect(setLeaderboardWindow).toHaveBeenCalledWith(
      { workspace: "admin" },
      { from: null, to: null },
    );
  });

  /**
   * A Super Admin's board is one event's, named by the `[id]` it is at. The
   * duration must be saved against THAT event: sent as the Admin's, it would go
   * to a route that reads the event from a credential carrying none.
   */
  it("saves the duration for the event the Super Admin's board is at", async () => {
    at.pathname = "/super-admin/leaderboard/e-7";
    at.params = { id: "e-7" };
    const user = userEvent.setup();
    render(<EventTimeDialog from={null} to={null} />);
    await open(user);

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    expect(setLeaderboardWindow).toHaveBeenCalledWith(
      { workspace: "super-admin", eventId: "e-7" },
      { from: null, to: null },
    );
  });

  /**
   * Refused BEFORE submitting. A window whose end precedes its start counts
   * nothing, and the API's rejection would arrive after the dialog closed.
   */
  it("refuses a backwards duration without asking the server", async () => {
    const user = userEvent.setup();
    render(
      <EventTimeDialog from="2026-09-10T09:00:00Z" to="2026-09-01T09:00:00Z" />,
    );
    await open(user);

    expect(
      screen.getByText(/end must come after the start/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /save changes/i }),
    ).toBeDisabled();
    expect(setLeaderboardWindow).not.toHaveBeenCalled();
  });

  /**
   * What the duration is FOR, said where the admin is about to set it: the
   * countdown the visitor page shows. The dialog used to say instead that the
   * window "moves no points and changes no history"; that sentence was replaced
   * on 2026-09-15.
   */
  it("says the duration drives the visitor page's countdown", async () => {
    const user = userEvent.setup();
    render(<EventTimeDialog from={null} to={null} />);
    await open(user);

    expect(
      screen.getByText(
        /controls the countdown timer shown on the visitor page/i,
      ),
    ).toBeInTheDocument();
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE DURATION CANNOT LEAVE THE EVENT (clarified 2026-09-16).
   *
   * An organiser set "1–30 September" on an event running in August and asked
   * why the board disagreed with them. The duration decides which ledger
   * entries are COUNTED, so one set outside the event counts a span during
   * which the event was not running.
   *
   * The API refuses it too — this is the half that stops it being typed, and
   * the two are day-granular for the same reason: a rule tighter than the
   * control refuses what the reader was invited to choose.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("disables every day outside the event, at both ends", async () => {
    const user = userEvent.setup();
    render(<EventTimeDialog from={null} to={null} {...EVENT} />);
    await open(user);
    await openCalendar(user, 0);

    expect(blocked("5")).toBe(true);
    expect(blocked("25")).toBe(true);
    // The event's own first and last days are inside it.
    expect(blocked("10")).toBe(false);
    expect(blocked("20")).toBe(false);
  });

  it("closes the END calendar before the chosen start's day", async () => {
    const user = userEvent.setup();
    render(
      <EventTimeDialog from="2026-09-15T09:00:00+07:00" to={null} {...EVENT} />,
    );
    await open(user);
    await openCalendar(user, 1);

    // Inside the event, but before the start — an end there counts nothing.
    expect(blocked("12")).toBe(true);
    // The start's OWN day stays open: a duration that opens at 09:00 and closes
    // at 18:00 the same day is legal, and the calendar cannot see times.
    expect(blocked("15")).toBe(false);
    expect(blocked("18")).toBe(false);
  });

  it("does NOT bound the start by the chosen end", async () => {
    /*
      Deliberately asymmetric. Bounding both ways traps an admin moving the
      whole duration later: every start they reach for would be disabled until
      they first cleared an end they were about to replace. `backwards` below
      still refuses the result, with a sentence saying why.
    */
    const user = userEvent.setup();
    render(
      <EventTimeDialog from={null} to="2026-09-14T09:00:00+07:00" {...EVENT} />,
    );
    await open(user);
    await openCalendar(user, 0);

    expect(blocked("18")).toBe(false);
  });

  it("leaves both calendars open when the event could not be read", async () => {
    // The event is a second read beside the ranking. A duration an admin came
    // here to fix must not become unreachable because it failed — and the API
    // still refuses an out-of-range duration.
    const user = userEvent.setup();
    render(
      <EventTimeDialog
        from="2026-09-15T09:00:00+07:00"
        to={null}
        eventStart={null}
        eventEnd={null}
      />,
    );
    await open(user);
    await openCalendar(user, 0);

    expect(blocked("5")).toBe(false);
    expect(blocked("25")).toBe(false);
  });

  // A refusal keeps the dialog OPEN with what was typed still in it: closing
  // over an error would lose the entry and hide the reason. The message itself
  // is now toasted rather than shown inside the form (FR-016b, amended
  // 2026-09-24).
  it("keeps the dialog open and toasts a refusal", async () => {
    setLeaderboardWindow.mockResolvedValue({
      status: "error",
      message: "The duration was not saved.",
    });
    const user = userEvent.setup();
    render(
      <>
        <EventTimeDialog from={null} to={null} />
        <Toaster />
      </>,
    );
    await open(user);

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    expect(await screen.findByText(/was not saved/i)).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
    expect(
      screen.getByRole("form", { name: /leaderboard duration/i }),
    ).toBeInTheDocument();
  });

  /*
    THE END THE API REFUSED CARRIES THE REASON (FR-016b, 2026-09-17).

    The refusal for a start outside the event is filed under `from`. This dialog
    read `to` alone, so the sentence vanished and the admin read a generic line.
    No message rides along — `actionFailure` drops it beside a field map — which
    is the shape that went silent.
  */
  it("puts a refused start under Start Time", async () => {
    setLeaderboardWindow.mockResolvedValue({
      status: "error",
      fieldErrors: {
        from: "The leaderboard must start inside the event's own dates.",
      },
    });
    const user = userEvent.setup();
    render(<EventTimeDialog from={null} to={null} />);
    const form = await open(user);

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    const start = within(form).getByText("Start Time").closest("label");
    expect(await within(start!).findByRole("alert")).toHaveTextContent(
      "The leaderboard must start inside the event's own dates.",
    );
  });

  it("toasts a refusal no picker carries", async () => {
    setLeaderboardWindow.mockResolvedValue({
      status: "error",
      fieldErrors: { event_id: "That event no longer exists." },
    });
    const user = userEvent.setup();
    render(
      <>
        <EventTimeDialog from={null} to={null} />
        <Toaster />
      </>,
    );
    await open(user);

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    expect(
      await screen.findByText("That event no longer exists."),
    ).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });
});
