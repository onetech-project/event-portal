import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";

/**
 * The camera, stubbed at the library boundary.
 *
 * `decodeFromVideoDevice` is what asks the browser for a camera, and jsdom has
 * none. Replacing the reader keeps the component's own lifecycle under test —
 * that it stops on the first decode, that a rejection degrades to the field —
 * while the part that genuinely needs hardware is the acceptance suite's.
 */
const stop = vi.hoisted(() => vi.fn());
let decode: ((text: string) => void) | null = null;
let startFails = false;

vi.mock("@zxing/browser", () => ({
  BrowserQRCodeReader: class {
    decodeFromVideoDevice(
      _device: unknown,
      _video: unknown,
      onResult: (result: { getText: () => string } | null) => void,
    ) {
      if (startFails) return Promise.reject(new Error("no camera"));
      decode = (text: string) => onResult({ getText: () => text });
      return Promise.resolve({ stop });
    }
  },
}));

const { TicketScanner } = await import("./ticket-scanner");

/**
 * Hands the component a decoded frame the way the camera would.
 *
 * Wrapped in `act` because the callback runs outside React's own event
 * dispatch — it is a library calling back into a ref — and an unwrapped state
 * update there is both a console warning and a real race with the assertion
 * that follows.
 */
async function scan(text: string) {
  await waitFor(() => expect(decode).not.toBeNull());
  await act(async () => {
    decode?.(text);
  });
}

function renderScanner(props: Partial<{ onSubmit: ReturnType<typeof vi.fn> }>) {
  const onSubmit = props.onSubmit ?? vi.fn();
  render(
    <>
      <TicketScanner
        onSubmit={onSubmit}
        formLabel="Find ticket"
        submitLabel="Look up"
        scanLabel="SCAN TICKET NOW"
      />
      <Toaster />
    </>,
  );
  return onSubmit;
}

beforeEach(() => {
  stop.mockReset();
  decode = null;
  startFails = false;
  // Sonner's queue is module-global and outlives `cleanup`.
  toast.dismiss();
});

afterEach(cleanup);

describe("TicketScanner", () => {
  it("submits what was typed, trimmed", async () => {
    const user = userEvent.setup();
    const onSubmit = renderScanner({});

    await user.type(screen.getByRole("textbox"), "  ABC234DEFG  ");
    await user.click(screen.getByRole("button", { name: "Look up" }));

    expect(onSubmit).toHaveBeenCalledWith("ABC234DEFG");
  });

  it("will not submit an empty or blank code", async () => {
    const user = userEvent.setup();
    const onSubmit = renderScanner({});

    const submit = screen.getByRole("button", { name: "Look up" });
    expect(submit).toBeDisabled();

    await user.type(screen.getByRole("textbox"), "   ");
    expect(submit).toBeDisabled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  /**
   * FR-075's actual content.
   *
   * Not "the camera works" — that needs a camera. This asserts the property the
   * requirement is really about: that a scanned code and a typed one are the
   * SAME code taking the SAME path. The two calls are compared to each other
   * rather than to a literal, so a normalisation added to one path and not the
   * other fails here even if both are individually defensible.
   */
  it("puts a scan and a keystroke through one identical path", async () => {
    const user = userEvent.setup();

    const scanned = vi.fn();
    render(
      <TicketScanner
        onSubmit={scanned}
        formLabel="Find ticket"
        submitLabel="Look up"
        scanLabel="SCAN TICKET NOW"
      />,
    );
    await user.click(screen.getByRole("button", { name: "SCAN TICKET NOW" }));
    await scan("ABC234DEFG");
    expect(scanned).toHaveBeenCalled();
    cleanup();

    const typed = vi.fn();
    render(
      <TicketScanner
        onSubmit={typed}
        formLabel="Find ticket"
        submitLabel="Look up"
        scanLabel="SCAN TICKET NOW"
      />,
    );
    await user.type(screen.getByRole("textbox"), "ABC234DEFG");
    await user.click(screen.getByRole("button", { name: "Look up" }));

    expect(scanned.mock.calls).toEqual(typed.mock.calls);
  });

  // Without this the same badge decodes on every frame and fires a burst of
  // identical lookups at the API.
  it("stops the camera on the first decode", async () => {
    const user = userEvent.setup();
    renderScanner({});

    await user.click(screen.getByRole("button", { name: "SCAN TICKET NOW" }));
    await scan("ABC234DEFG");

    expect(stop).toHaveBeenCalled();
    // And the control offers to start again rather than to stop.
    expect(
      screen.getByRole("button", { name: "SCAN TICKET NOW" }),
    ).toBeInTheDocument();
  });

  // The operator can see and correct what the camera read, which is the whole
  // reason the decoded text lands in the field rather than going straight out.
  it("shows the scanned code in the field", async () => {
    const user = userEvent.setup();
    renderScanner({});

    await user.click(screen.getByRole("button", { name: "SCAN TICKET NOW" }));
    await scan("ABC234DEFG");

    expect(screen.getByRole("textbox")).toHaveValue("ABC234DEFG");
  });

  // A camera that fails to start toasts, rather than rendering a StatusAlert
  // (FR-016b, amended 2026-09-24).
  it("toasts and degrades to the keyboard when the camera will not start", async () => {
    const user = userEvent.setup();
    startFails = true;
    renderScanner({});

    await user.click(screen.getByRole("button", { name: "SCAN TICKET NOW" }));

    expect(
      await screen.findByText(/type the code instead/i),
    ).toBeInTheDocument();
    // The field is still there and still usable — a refused camera must not
    // take the till down with it.
    expect(screen.getByRole("textbox")).toBeEnabled();
  });

  it("refuses both paths while the caller is busy", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <TicketScanner
        onSubmit={onSubmit}
        formLabel="Find ticket"
        submitLabel="Look up"
        pendingLabel="Looking…"
        pending
        scanLabel="SCAN TICKET NOW"
      />,
    );

    expect(screen.getByRole("button", { name: "Looking…" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "SCAN TICKET NOW" }),
    ).toBeDisabled();

    await user.type(screen.getByRole("textbox"), "ABC234DEFG");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("shows the caller's objection against the field", () => {
    render(
      <TicketScanner
        onSubmit={vi.fn()}
        formLabel="Find ticket"
        submitLabel="Look up"
        scanLabel="SCAN TICKET NOW"
        error="Invalid Ticket"
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Invalid Ticket");
  });
});
