import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";

// Typed at the action's own shape, not inferred from the first mock: a mock
// inferred as `{status:"success"}` cannot then return a refusal, and the
// refusal is the case worth testing.
type DeleteResult =
  | { status: "success" }
  | {
      status: "error";
      message?: string;
      fieldErrors?: Record<string, string>;
    };
const deleteEvent = vi.hoisted(() =>
  vi.fn<() => Promise<DeleteResult>>(async () => ({
    status: "success",
  })),
);
const push = vi.hoisted(() => vi.fn(() => {}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh: () => {} }),
}));
vi.mock("@/services/event/delete-event", () => ({ deleteEvent }));
vi.mock("@/lib/client/apply-invalidations", () => ({
  applyInvalidations: () => {},
}));

const { DeleteEventButton } = await import("./delete-event-button");

// Sonner's queue is module-global and outlives `cleanup`.
beforeEach(() => {
  toast.dismiss();
});
afterEach(cleanup);

function button(count = 3) {
  return (
    <>
      <DeleteEventButton
        eventId="e-1"
        eventName="Jazz Fest"
        ticketTypeCount={count}
      />
      <Toaster />
    </>
  );
}

describe("DeleteEventButton", () => {
  /** Destructive and irreversible: it asks, naming what goes. */
  it("names the event and its ticket types before deleting", () => {
    render(button());
    fireEvent.click(screen.getByRole("button", { name: /delete event/i }));

    expect(screen.getByText("Jazz Fest")).toBeInTheDocument();
    expect(screen.getByText(/3 ticket types/)).toBeInTheDocument();
  });

  it("says ticket type in the singular when there is one", () => {
    render(button(1));
    fireEvent.click(screen.getByRole("button", { name: /delete event/i }));
    expect(screen.getByText(/1 ticket type\b/)).toBeInTheDocument();
  });

  it("deletes nothing until the dialog is confirmed", () => {
    deleteEvent.mockClear();
    render(button());
    fireEvent.click(screen.getByRole("button", { name: /delete event/i }));
    expect(deleteEvent).not.toHaveBeenCalled();
  });

  /**
   * THE REFUSAL MATTERS MORE THAN THE SUCCESS. `ticket_types.event_id` is
   * ON DELETE RESTRICT, so an event with ticket types is refused by the
   * database and the API explains why. That message is shown UNCHANGED
   * (FR-019) — it is the difference between an admin understanding they are
   * being protected and concluding the button is broken. Toasted rather than
   * rendered into the page since FR-016b was amended 2026-09-24.
   */
  it("shows the API's own refusal verbatim in a toast", async () => {
    deleteEvent.mockImplementationOnce(async () => ({
      status: "error" as const,
      message: "This event has orders against it and cannot be deleted.",
    }));
    render(button());

    fireEvent.click(screen.getByRole("button", { name: /delete event/i }));
    fireEvent.click(screen.getByRole("button", { name: /yes, delete it/i }));

    expect(
      await screen.findByText(
        "This event has orders against it and cannot be deleted.",
      ),
    ).toBeInTheDocument();
  });

  /**
   * FR-016b: a refusal that arrives as field errors is still shown. A delete
   * renders no field, so every sentence belongs in the toast — reading
   * `message` alone showed the generic line and dropped the reason.
   */
  it("shows a refusal's field errors in a toast, which it has no field to put them on", async () => {
    deleteEvent.mockImplementationOnce(async () => ({
      status: "error" as const,
      fieldErrors: { event_id: "That event has already been deleted." },
    }));
    render(button());

    fireEvent.click(screen.getByRole("button", { name: /delete event/i }));
    fireEvent.click(screen.getByRole("button", { name: /yes, delete it/i }));

    const sentence = await screen.findByText(
      "That event has already been deleted.",
    );
    expect(sentence.closest("[data-sonner-toast]")).not.toBeNull();
  });

  it("returns to the event list on success", async () => {
    deleteEvent.mockImplementationOnce(async () => ({
      status: "success" as const,
    }));
    push.mockClear();
    render(button());

    fireEvent.click(screen.getByRole("button", { name: /delete event/i }));
    fireEvent.click(screen.getByRole("button", { name: /yes, delete it/i }));

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/super-admin/events"),
    );
  });
});
