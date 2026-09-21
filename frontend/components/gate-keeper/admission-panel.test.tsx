import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";
import type { GateTicket } from "@/types/gate/admission";

const replace = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, refresh, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const admitTicket = vi.fn();
vi.mock("@/services/gate/admit-ticket", () => ({
  admitTicket: (...args: unknown[]) => admitTicket(...args),
}));

const { AdmissionPanel } = await import("./admission-panel");

const ADMISSIBLE: GateTicket = {
  ticket_code: "ABC234DEFG",
  status: "ACTIVE",
  attendee_name: "Budi Santoso",
  event_name: "Jazz Night",
  ticket_type_name: "Regular",
  used_at: null,
  admissible: true,
  refusal: null,
  admits_from: "2026-09-15T00:00:00Z",
  admits_until: "2026-09-15T14:00:00Z",
};

function renderPanel(ticket: GateTicket = ADMISSIBLE) {
  return render(
    <>
      <AdmissionPanel ticket={ticket} />
      <Toaster />
    </>,
  );
}

async function pressAdmit() {
  await userEvent.click(screen.getByRole("button", { name: /admit visitor/i }));
}

async function confirm() {
  await userEvent.click(
    await screen.findByRole("button", { name: "Sure, let's go!" }),
  );
}

afterEach(cleanup);
beforeEach(() => {
  // Sonner's queue is module-global and outlives `cleanup`.
  toast.dismiss();
  replace.mockReset();
  refresh.mockReset();
  admitTicket.mockReset().mockResolvedValue({ status: "success" });
});

describe("AdmissionPanel", () => {
  /**
   * The whole reason the read and the write are separate. Rendering this panel
   * must not admit anybody — otherwise a refresh admits a holder nobody scanned.
   * Since spec 028 the press alone does not either: it asks first.
   */
  it("admits nobody until the press is confirmed", async () => {
    renderPanel();
    expect(admitTicket).not.toHaveBeenCalled();

    await pressAdmit();

    expect(admitTicket).not.toHaveBeenCalled();
    expect(
      screen.getByRole("dialog", { name: "Admit Visitor?" }),
    ).toBeInTheDocument();
  });

  it("names the visitor and the ticket in the confirmation", async () => {
    renderPanel();
    await pressAdmit();

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Budi Santoso");
    expect(dialog).toHaveTextContent("Regular");
    expect(dialog).toHaveTextContent(/can only be admitted once/i);
  });

  it("admits nobody when the gate keeper answers 'Not anymore'", async () => {
    renderPanel();
    await pressAdmit();

    await userEvent.click(screen.getByRole("button", { name: "Not anymore" }));

    expect(admitTicket).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("admits once on confirmation and says so", async () => {
    renderPanel();
    await pressAdmit();
    await confirm();

    expect(await screen.findByText("Success!")).toBeInTheDocument();
    expect(
      screen.getByText("The visitor has been admitted."),
    ).toBeInTheDocument();
    expect(admitTicket).toHaveBeenCalledTimes(1);
    expect(admitTicket).toHaveBeenCalledWith("ABC234DEFG");
  });

  /**
   * FR-151 and FR-146 (2026-09-14): the success dialog has no control and leaves
   * by itself for the workspace HOME — where the camera arrives closed.
   *
   * Real time, not fake timers. The dialog arms its timer the moment it opens,
   * which is inside the awaited admission, so fake timers switched on after that
   * never see it. The exact three seconds are `success-modal.test.tsx`'s to
   * pin; this pins WHERE the gate goes.
   */
  it("returns to the workspace on its own", async () => {
    renderPanel();
    await pressAdmit();
    await confirm();
    await screen.findByText("Success!");
    expect(replace).not.toHaveBeenCalled();

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/gate-keeper"), {
      timeout: 4_000,
    });
  });

  it("offers no way to scan the next ticket from here any more", () => {
    renderPanel();

    expect(
      screen.queryByRole("button", { name: /scan the next ticket/i }),
    ).toBeNull();
  });

  /**
   * Research Decision 30. A refusal at the write — used by another gate since
   * the scan, revoked, outside the window, gone — is RE-READ: the page's read
   * then redirects home with the notice that words it legibly. Toasting here as
   * well would say it twice.
   */
  it.each([[404001], [409011], [400001]])(
    "re-reads the page on a %i refusal, and says nothing itself",
    async (code) => {
      admitTicket.mockResolvedValue({
        status: "error",
        code,
        message: "This ticket has already been used, at 2026-09-15T01:30:00Z.",
      });
      renderPanel();
      await pressAdmit();
      await confirm();

      await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
      expect(screen.queryByText("Not admitted")).toBeNull();
      expect(screen.queryByText("Success!")).toBeNull();
    },
  );

  /**
   * The one case the re-read cannot explain: the write refused and the read
   * still finds the ticket admissible, so the page renders this panel again
   * instead of redirecting. Without the fallback the gate keeper sees nothing
   * at all (FR-152).
   */
  it("says the write's refusal once when the re-read still finds the ticket admissible", async () => {
    admitTicket.mockResolvedValue({
      status: "error",
      code: 409011,
      message: "This ticket has already been used.",
    });
    const view = renderPanel();
    await pressAdmit();
    await confirm();
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Not admitted")).toBeNull();

    // The refreshed page hands the panel a NEW ticket object, still admissible.
    view.rerender(
      <>
        <AdmissionPanel ticket={{ ...ADMISSIBLE }} />
        <Toaster />
      </>,
    );

    expect(await screen.findByText("Not admitted")).toBeInTheDocument();
    expect(
      screen.getAllByText("This ticket has already been used."),
    ).toHaveLength(1);

    // And only once, however often it renders after that.
    view.rerender(
      <>
        <AdmissionPanel ticket={{ ...ADMISSIBLE }} />
        <Toaster />
      </>,
    );
    expect(screen.getAllByText("Not admitted")).toHaveLength(1);
  });

  /*
    Spec 026 FR-016b. A 400001 still takes the window's branch — it is re-read —
    but what is held for the fallback is everything the refusal said. A field
    map arrives without a message, and reading the message alone replaced its
    sentence with "That ticket could not be admitted.".
  */
  it("holds a refusal's field errors, not the fallback line, for the re-read", async () => {
    admitTicket.mockResolvedValue({
      status: "error",
      code: 400001,
      fieldErrors: { admits_from: "This ticket admits from 16 September." },
    });
    const view = renderPanel();
    await pressAdmit();
    await confirm();
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));

    view.rerender(
      <>
        <AdmissionPanel ticket={{ ...ADMISSIBLE }} />
        <Toaster />
      </>,
    );

    expect(await screen.findByText("Not admitted")).toBeInTheDocument();
    expect(
      screen.getByText("This ticket admits from 16 September."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/could not be admitted/i)).toBeNull();
  });

  it("toasts a fault the re-read could not explain, and does not refresh", async () => {
    admitTicket.mockResolvedValue({
      status: "error",
      code: 500000,
      message: "Something went wrong. Please try again.",
    });
    renderPanel();
    await pressAdmit();
    await confirm();

    expect(await screen.findByText("Not admitted")).toBeInTheDocument();
    expect(screen.getByText(/something went wrong/i)).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.queryByText("Success!")).toBeNull();
  });
});
