import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";

const resetVisitorUsername = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());

// Which console is reading comes from the ADDRESS now (spec 030).
let pathname = "/super-admin/attendees";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  usePathname: () => pathname,
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/services/points/reset-username", () => ({
  resetVisitorUsername: (...args: unknown[]) => resetVisitorUsername(...args),
}));

const { AttendeeRowActions } = await import("./attendee-row-actions");

afterEach(cleanup);
beforeEach(() => {
  // Sonner's queue is module-global and outlives `cleanup`.
  toast.dismiss();
  resetVisitorUsername.mockReset().mockResolvedValue({ status: "success" });
  refresh.mockReset();
});

async function openMenu(name = "Actions for Ada Lovelace") {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name }));
  return user;
}

describe("AttendeeRowActions", () => {
  it("asks before it resets, and names whose handle goes", async () => {
    const user = await open();

    await user.click(screen.getByRole("menuitem", { name: /Reset username/ }));

    const dialog = await screen.findByRole("dialog");
    // A confirmation reading only "are you sure?" asks the reader to trust that
    // the row they meant is the row the menu was opened on.
    expect(dialog.textContent).toContain("Ada Lovelace");
    expect(dialog.textContent).toContain("automatic handle");
    expect(resetVisitorUsername).not.toHaveBeenCalled();
  });

  it("resets through the ADMIN route when the admin's own list is reading", async () => {
    const user = await open({ scope: "admin" });

    await user.click(screen.getByRole("menuitem", { name: /Reset username/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Yes, reset it" }),
    );

    // The Admin's event comes from their credential, so the surface names none.
    expect(resetVisitorUsername).toHaveBeenCalledWith(
      { workspace: "admin" },
      "ada@example.com",
    );
    expect(refresh).toHaveBeenCalled();
  });

  it("names the filtered event on the super admin's route", async () => {
    const user = await open({ scope: "super-admin", eventId: "e-1" });

    await user.click(screen.getByRole("menuitem", { name: /Reset username/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Yes, reset it" }),
    );

    expect(resetVisitorUsername).toHaveBeenCalledWith(
      { workspace: "super-admin", eventId: "e-1" },
      "ada@example.com",
    );
  });

  it("offers nothing to press across the UNFILTERED super-admin list", async () => {
    /*
      THE ASSERTION THIS FILE EXISTS FOR.

      The rows carry no event of their own and one address may be a visitor at
      several events, so an unfiltered list cannot say which one a reset means.
      Enabled, it would reset SOME event's handle — whichever the API guessed —
      and nothing on screen would report which.
    */
    render(
      <>
        <AttendeeRowActions name="Ada Lovelace" email="ada@example.com" />
        <Toaster />
      </>,
    );
    const user = await openMenu();

    const item = screen.getByRole("menuitem", { name: /Reset username/ });
    expect(item.textContent).toContain("filter to one event first");
    await user.click(item);

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(resetVisitorUsername).not.toHaveBeenCalled();
  });

  it("abandons the reset when the dialog is cancelled", async () => {
    const user = await open();

    await user.click(screen.getByRole("menuitem", { name: /Reset username/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(resetVisitorUsername).not.toHaveBeenCalled();
  });

  it("reports the API's own refusal and refetches nothing", async () => {
    resetVisitorUsername.mockResolvedValue({
      status: "error",
      message: "Email address not registered.",
    });
    const user = await open();

    await user.click(screen.getByRole("menuitem", { name: /Reset username/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Yes, reset it" }),
    );

    expect(
      await screen.findByText("Email address not registered."),
    ).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("toasts a refusal that carries only a field error (FR-016b)", async () => {
    // No message, and a name nothing here renders. This read the message or an
    // empty string, which drew an alert with no words in it — it is now toasted
    // regardless, since the menu item renders no field slot of its own.
    resetVisitorUsername.mockResolvedValue({
      status: "error",
      fieldErrors: { event_id: "That event has no visitor at this address." },
    });
    const user = await open();

    await user.click(screen.getByRole("menuitem", { name: /Reset username/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Yes, reset it" }),
    );

    expect(
      await screen.findByText("That event has no visitor at this address."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Username reset to/)).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("names the attendee in the trigger, so a page of them is not one label", async () => {
    render(<AttendeeRowActions name="Ada Lovelace" email="ada@example.com" />);

    expect(
      screen.getByRole("button", { name: "Actions for Ada Lovelace" }),
    ).toBeTruthy();
  });

  it("falls back to the address when the attendee has no name", async () => {
    pathname = "/admin/attendees";
    render(<AttendeeRowActions name="" email="ada@example.com" />);

    expect(
      screen.getByRole("button", { name: "Actions for ada@example.com" }),
    ).toBeTruthy();
  });
});

/**
 * Renders one row's menu, already open, for a Super Admin who HAS filtered to
 * an event — the case every scenario but the unfiltered one is about.
 */
async function open(
  props: { scope?: "super-admin" | "admin"; eventId?: string } = {},
) {
  const scope = props.scope ?? "super-admin";
  // The console is the ADDRESS now (spec 030 FR-029); only the event filter is
  // still a prop, because this list is addressed by no event.
  pathname = scope === "admin" ? "/admin/attendees" : "/super-admin/attendees";
  render(
    <>
      <AttendeeRowActions
        name="Ada Lovelace"
        email="ada@example.com"
        eventId={scope === "admin" ? undefined : (props.eventId ?? "e-1")}
      />
      <Toaster />
    </>,
  );
  return openMenu();
}
