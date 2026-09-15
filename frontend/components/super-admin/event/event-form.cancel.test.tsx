import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

mock.module("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));
const createEvent = mock(
  async () => ({ status: "success", eventId: "new-1" }) as never,
);
const updateEvent = mock(async () => ({ status: "success" }) as never);
mock.module("@/services/event/save-event", () => ({
  createEvent,
  updateEvent,
}));
mock.module("@/lib/client/apply-invalidations", () => ({
  applyInvalidations: () => {},
}));
// Typed with a rest parameter so the module stub below can forward its
// arguments; the body ignores them, and the call ledger is what the tests read.
const uploadBrandImage = mock(async (...args: unknown[]) => {
  void args;
  return { ok: true } as never;
});
mock.module("@/lib/event/upload-brand-asset", () => ({
  uploadBrandImage: (...args: unknown[]) => uploadBrandImage(...args),
  BRAND_UPLOAD_FAILED: "The image did not upload.",
}));

const { EventForm } = await import("./event-form");

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * NEGATIVE DOM ASSERTIONS HERE COUNT MATCHES. THEY DO NOT USE `toBeNull()`.
 *
 * Measured in this file: `expect(screen.queryByText(/…/)).toBeNull()` did NOT
 * fail against the rename warning while that warning was rendered — the element
 * was present (`queryAllByText(...).length` was 1) and the assertion passed
 * anyway. Reproduced in a standalone file, so it is not an artifact of a
 * half-applied edit.
 *
 * It is NOT a general claim about the runner: the same assertion correctly fails
 * on a plain element, on the Name input in this very component, and on a
 * `StatusAlert` rendered on its own. Whatever the trigger, it is narrow, and
 * chasing it further is not what this file is for.
 *
 * `expect(screen.queryAllByX(...).length).toBe(0)` WAS proven to discriminate:
 * with the PUBLISHED condition removed from the component, the DRAFT test below
 * fails, and with it restored it passes. That is why every negative assertion
 * here counts.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

/**
 * The Slug cell does NOT use `Field`: its label sits on the toggle's row and is
 * associated by `htmlFor`, so that the label names only the input rather than
 * wrapping both controls. The anchored pattern is kept because it is true either
 * way and survives the hint moving again.
 */

afterEach(cleanup);

/*
  RESET THE CALL LEDGERS BETWEEN TESTS.

  `mock.restore()` in the preload undoes `spyOn`, not the history a `mock()`
  accumulates — so without this a `not.toHaveBeenCalled()` assertion reports on
  whatever an EARLIER test did. Measured: "does not upload anything when no
  image was chosen" passed alone and failed in the file.
*/
beforeEach(() => {
  createEvent.mockClear();
  updateEvent.mockClear();
  uploadBrandImage.mockClear().mockResolvedValue({ ok: true } as never);
});

const event = {
  id: "e1",
  name: "Jazz Fest",
  slug: "jazz-fest",
  description: "<p>Nightly</p>",
  venue: "Balai Sarbini",
  address: "Jakarta",
  start_date: "2026-09-20T09:00:00Z",
  end_date: "2026-09-30T17:00:00Z",
  banner_url: "https://cdn.example/banner.png",
  status: "DRAFT",
  scale: 30000,
  brand_primary_color: null,
  created_at: null,
  updated_at: null,
} as never;

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * ONE COMPONENT, TWO MODES, DECIDED BY THE RECORD (SC-032, FR-252).
 *
 * Both renders below come from the SAME import. A second component that happened
 * to look alike would satisfy a screenshot and fail this file, which is the
 * whole reason the criterion is written that way — and two components is exactly
 * what this replaced.
 * ═══════════════════════════════════════════════════════════════════════════════
 */
/**
 * Picks a start and an end day through the range control.
 *
 * The event's dates are required, and they are behind a popover rather than in
 * an input, so a create cannot be submitted without operating it.
 */
function pickEventDates() {
  // Named by the `Field` LABEL, not by its own placeholder text: `Field`
  // nests the control inside the `<label>`, and a button is a labelable
  // element, so the label supplies its accessible name.
  fireEvent.click(screen.getByRole("button", { name: /Event Start - End/ }));
  // Day buttons are named by their full date, not by the number they show.
  // The month is the current one; the suite pins TZ to Asia/Jakarta, so which
  // month that is does not drift with the machine.
  const day = (n: number) =>
    screen.getByRole("button", { name: new RegExp(`\\b${n}(st|nd|rd|th),`) });
  fireEvent.click(day(10));
  fireEvent.click(day(20));
}

describe("EventForm: cancel and layout", () => {
  /**
   * ═════════════════════════════════════════════════════════════════════════
   * CANCEL RESTORES EVERYTHING THE FORM OWNS, NOT ONLY ITS FIELDS (FR-252).
   *
   * `reset()` knows only about REGISTERED fields. The Custom Slug toggle, the
   * chosen banner and the alert banners are component state beside the form, so
   * a Cancel wired to `reset` alone visibly restores the text boxes and
   * silently leaves the rest.
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("returns the Custom Slug toggle to its starting state on Cancel", async () => {
    render(<EventForm workspace="super-admin" />);

    const slugInput = screen.getByLabelText(/^Slug/) as HTMLInputElement;
    expect(slugInput.disabled).toBe(true);

    fireEvent.click(screen.getByLabelText("Custom slug"));
    await waitFor(() => expect(slugInput.disabled).toBe(false));

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // Back OFF, because a create starts with the slug following the name.
    await waitFor(() => expect(slugInput.disabled).toBe(true));
  });

  it("leaves an EDIT form's toggle on after Cancel, because that is its start", async () => {
    render(<EventForm event={event} workspace="super-admin" />);

    const slugInput = screen.getByLabelText(/^Slug/) as HTMLInputElement;
    fireEvent.click(screen.getByLabelText("Custom slug"));
    await waitFor(() => expect(slugInput.disabled).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // An existing slug is a decision someone made: ON is where this form began.
    await waitFor(() => expect(slugInput.disabled).toBe(false));
  });

  it("drops a chosen banner on Cancel", async () => {
    render(<EventForm event={event} workspace="super-admin" />);

    fireEvent.change(screen.getByLabelText("Banner"), {
      target: { files: [new File(["x"], "b.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(screen.getByText("b.png")).toBeDefined());

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryAllByText("b.png").length).toBe(0));
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * THE ASSERTION WITH A CONSEQUENCE.
   *
   * The others are visible — an operator can see the toggle flip back. This one
   * is not: a banner left behind by Cancel is still uploaded and attached by the
   * NEXT Save, which is a change the operator was told was cancelled. Nothing on
   * screen would say so.
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("does not upload a banner that Cancel discarded", async () => {
    render(<EventForm event={event} workspace="super-admin" />);

    fireEvent.change(screen.getByLabelText("Banner"), {
      target: { files: [new File(["x"], "b.png", { type: "image/png" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(updateEvent).toHaveBeenCalled());
    expect(uploadBrandImage).not.toHaveBeenCalled();
  });

  /**
   * The same hole, on the create path: after a successful create `reset(EMPTY)`
   * runs, and a toggle left ON means the NEXT event made in that dialog session
   * starts with a slug that no longer follows the Name (trap 2).
   */
  it("returns the toggle to off after a successful create", async () => {
    render(<EventForm workspace="super-admin" />);

    // NAME FIRST, then the toggle. Turning it on before typing a name leaves the
    // slug empty and never derived, and the schema refuses the submit — correct
    // behaviour, and not what this test is about.
    const slugInput = screen.getByLabelText(/^Slug/) as HTMLInputElement;
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Jazz Night" },
    });
    await waitFor(() => expect(slugInput.value).toBe("jazz-night"));

    fireEvent.click(screen.getByLabelText("Custom slug"));
    await waitFor(() => expect(slugInput.disabled).toBe(false));

    fireEvent.change(screen.getByLabelText("Venue"), {
      target: { value: "Balai" },
    });
    fireEvent.change(screen.getByLabelText("Address"), {
      target: { value: "Jakarta" },
    });
    pickEventDates();
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));

    await waitFor(() => expect(createEvent).toHaveBeenCalled());
    await waitFor(() => expect(slugInput.disabled).toBe(true));
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * THE LAYOUT ANSWERS TO THE FORM'S WIDTH, NOT THE WINDOW'S (FR-252).
   *
   * Asserted on the CLASSES because that is what a unit test can observe — and
   * because the class IS the defect. `sm:` reads the viewport, and this form
   * renders inside a content column the side rail has already narrowed, so a
   * wide window applied two columns at ~250px each and clipped the Status
   * select. A container query reads the form.
   *
   * The assertion is that NO viewport grid or span class survives, rather than
   * that a container class exists: adding `@container` beside a leftover `sm:`
   * would satisfy the second and still be broken.
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("sizes its columns from its own width, with no viewport breakpoint left", () => {
    const { container } = render(
      <EventForm event={event} workspace="super-admin" />,
    );

    const viewportGrid = [
      ...container.querySelectorAll<HTMLElement>("*"),
    ].filter((el) =>
      /\b(sm|md|lg|xl):(grid-cols|col-span)-/.test(el.className || ""),
    );

    expect(viewportGrid.map((el) => el.className)).toEqual([]);
    expect(container.querySelector("form")?.className).toContain("@container");
  });

  /**
   * Status and Scale were wrapped in a nested `grid grid-cols-2` with NO gap and
   * NO breakpoint, so they split ONE outer column in two at every width — which
   * is what cut "PUBLISHED" down to "PUBLISHEI". A nested fixed column count
   * reintroduces the defect one row at a time.
   */
  it("has no nested fixed column count", () => {
    const { container } = render(
      <EventForm event={event} workspace="super-admin" />,
    );

    const fixed = [...container.querySelectorAll<HTMLElement>("*")].filter(
      (el) => /(^|\s)grid-cols-\d/.test(el.className || ""),
    );

    expect(fixed.map((el) => el.className)).toEqual([]);
  });
});
