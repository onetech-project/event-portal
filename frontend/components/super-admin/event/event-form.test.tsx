import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";

// Which workspace saves comes from the ADDRESS now (spec 030), so the pathname
// is what a test sets to choose one.
let pathname = "/super-admin/events/e1";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => pathname,
  useParams: () => ({ id: "e1" }),
  useSearchParams: () => new URLSearchParams(),
}));
const createEvent = vi.fn(
  async () => ({ status: "success", eventId: "new-1" }) as never,
);
const updateEvent = vi.fn(async () => ({ status: "success" }) as never);
vi.mock("@/services/event/save-event", () => ({
  createEvent,
  updateEvent,
}));
vi.mock("@/lib/client/apply-invalidations", () => ({
  applyInvalidations: () => {},
}));
// Typed with a rest parameter so the module stub below can forward its
// arguments; the body ignores them, and the call ledger is what the tests read.
const uploadBrandImage = vi.fn(async (...args: unknown[]) => {
  void args;
  return { ok: true } as never;
});
vi.mock("@/lib/event/upload-brand-asset", () => ({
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

  `vi.restoreAllMocks()` in the preload undoes `spyOn`, not the history a `vi.fn()`
  accumulates — so without this a `not.toHaveBeenCalled()` assertion reports on
  whatever an EARLIER test did. Measured: "does not upload anything when no
  image was chosen" passed alone and failed in the file.
*/
beforeEach(() => {
  // Sonner's queue is module-global and outlives `cleanup`.
  toast.dismiss();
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

describe("EventForm", () => {
  it("creates when given no record", () => {
    render(<EventForm />);

    expect(screen.getByRole("form", { name: "New event" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Create event" })).toBeDefined();
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("");
  });

  it("edits when given one, and the same fields are filled from it", () => {
    render(<EventForm event={event} />);

    expect(screen.getByRole("form", { name: "Edit event" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDefined();
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe(
      "Jazz Fest",
    );
    expect((screen.getByLabelText("Venue") as HTMLInputElement).value).toBe(
      "Balai Sarbini",
    );
  });

  /**
   * The drawing of this form does not show Scale, and it is kept anyway: it is
   * the only place the public event page's "30.000+ Visitors" figure can be
   * set. Losing it would be invisible — the form would simply stop offering a
   * number nothing else writes (trap 3).
   */
  it("keeps the expected-visitor figure the drawing omits", () => {
    render(<EventForm event={event} />);

    expect((screen.getByLabelText(/Scale/) as HTMLInputElement).value).toBe(
      "30000",
    );
  });

  /**
   * FR-247: one control, not two `datetime-local` inputs. Asserting the ABSENCE
   * of the old inputs is what makes this fail if the picker is ever quietly
   * reverted — a present-tense assertion about the picker would still pass
   * beside a leftover pair.
   */
  it("asks for the event's dates as ONE range control", () => {
    const { container } = render(<EventForm event={event} />);

    expect(screen.getByText("Event Start - End")).toBeDefined();
    expect(screen.queryAllByLabelText("Starts").length).toBe(0);
    expect(screen.queryAllByLabelText("Ends").length).toBe(0);
    expect(
      container.querySelectorAll('input[type="datetime-local"]').length,
    ).toBe(0);
  });

  /**
   * Create used to write a plain textarea's text while only edit had the
   * WYSIWYG, so an event's description depended on which screen made it.
   */
  it("offers the rich description editor when CREATING too", () => {
    render(<EventForm />);

    expect(screen.getByLabelText("Event description editor")).toBeDefined();
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * CUSTOM SLUG: THE INPUT IS ALWAYS THERE. THE TOGGLE DECIDES IF IT CAN BE
   * TYPED IN (FR-252).
   *
   * The first test below is the one that rules out the misreading: if the field
   * were HIDDEN while the toggle is off, `getByLabelText("Slug")` would throw —
   * and an organiser turning the toggle on would be editing a value they had
   * never seen.
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("shows the derived slug in a DISABLED input while the toggle is off", async () => {
    render(<EventForm />);

    const slug = screen.getByLabelText(/^Slug/) as HTMLInputElement;
    expect(slug.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Jazz Night 2026" },
    });

    await waitFor(() => expect(slug.value).toBe("jazz-night-2026"));
    expect(slug.disabled).toBe(true);
  });

  it("enables that SAME input when the toggle goes on, and stops deriving", async () => {
    render(<EventForm />);

    const slug = screen.getByLabelText(/^Slug/) as HTMLInputElement;
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Jazz Night" },
    });
    await waitFor(() => expect(slug.value).toBe("jazz-night"));

    fireEvent.click(screen.getByLabelText("Custom slug"));
    await waitFor(() => expect(slug.disabled).toBe(false));
    // The SAME node: enabling must not have swapped in a second input.
    expect(screen.getByLabelText(/^Slug/)).toBe(slug);

    fireEvent.change(slug, { target: { value: "my-own-address" } });
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Jazz Night Renamed" },
    });

    // A further keystroke in Name must NOT clobber what was typed.
    await waitFor(() =>
      expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe(
        "Jazz Night Renamed",
      ),
    );
    expect(slug.value).toBe("my-own-address");
  });

  /**
   * An existing event's slug is already a decision someone made, so editing
   * starts with the toggle ON. Deriving over it would silently re-address a
   * live event on the first keystroke in Name.
   */
  it("starts with the toggle ON when editing", () => {
    render(<EventForm event={event} />);

    const slug = screen.getByLabelText(/^Slug/) as HTMLInputElement;
    expect(slug.value).toBe("jazz-fest");
    expect(slug.disabled).toBe(false);
  });

  /**
   * Renaming a PUBLISHED event breaks every link already handed out. A DRAFT
   * has no shared address yet, so warning about one would be noise.
   */
  it("warns only when a PUBLISHED event's slug changes, and still submits", async () => {
    const published = { ...(event as object), status: "PUBLISHED" } as never;
    render(<EventForm event={published} />);

    expect(
      screen.queryAllByText(/stops the existing link working/).length,
    ).toBe(0);

    fireEvent.change(screen.getByLabelText(/^Slug/), {
      target: { value: "renamed-fest" },
    });
    await waitFor(() =>
      expect(screen.getByText(/stops the existing link working/)).toBeDefined(),
    );

    // NOT refused: the button stays live and the save goes through (trap 5).
    const save = screen.getByRole("button", { name: "Save changes" });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(updateEvent).toHaveBeenCalled());
  });

  it("does not warn when a DRAFT event's slug changes", async () => {
    render(<EventForm event={event} />);

    fireEvent.change(screen.getByLabelText(/^Slug/), {
      target: { value: "renamed-fest" },
    });
    await waitFor(() =>
      expect((screen.getByLabelText(/^Slug/) as HTMLInputElement).value).toBe(
        "renamed-fest",
      ),
    );
    expect(
      screen.queryAllByText(/stops the existing link working/).length,
    ).toBe(0);
  });

  /**
   * The chrome belongs to the surface. If the form ever brought its own card
   * back, the create dialog would nest one inside a dialog.
   */
  /**
   * ═════════════════════════════════════════════════════════════════════════
   * THE BANNER IS CLAIMED AFTER THE SAVE (trap 2).
   *
   * On create the event does not exist while its banner is being chosen, so
   * there is no id to mint against. The id `createEvent` returns is the only
   * thing that makes the claim possible, and asserting it here is what stops a
   * future change quietly dropping it.
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("uploads the banner against the id a CREATE returned", async () => {
    render(<EventForm />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Jazz Night" },
    });
    fireEvent.change(screen.getByLabelText("Venue"), {
      target: { value: "Balai" },
    });
    fireEvent.change(screen.getByLabelText("Address"), {
      target: { value: "Jakarta" },
    });
    // The dates are REQUIRED by the schema, so without them the submit never
    // reaches the upload and this test would pass for the wrong reason — it
    // would assert "no upload happened" while believing it asserted the id.
    pickEventDates();
    fireEvent.change(screen.getByLabelText("Banner"), {
      target: { files: [new File(["x"], "b.png", { type: "image/png" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));

    await waitFor(() => expect(uploadBrandImage).toHaveBeenCalled());
    const [, id, workspace, kind] = uploadBrandImage.mock.calls[0] as unknown[];
    expect(id).toBe("new-1");
    expect(workspace).toBe("super-admin");
    expect(kind).toBe("banner");
  });

  /**
   * A failed upload does NOT undo the save. Rolling the event back because its
   * picture failed would throw away everything else the operator typed, to fix
   * the least important field on the form.
   */
  it("keeps the saved event and toasts the failure when the upload fails", async () => {
    uploadBrandImage.mockResolvedValueOnce({
      ok: false,
      error: "The image did not upload.",
    } as never);
    render(
      <>
        <EventForm event={event} />
        <Toaster />
      </>,
    );
    fireEvent.change(screen.getByLabelText("Banner"), {
      target: { files: [new File(["x"], "b.png", { type: "image/png" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(screen.getByText("The image did not upload.")).toBeDefined(),
    );
    // The event itself WAS saved.
    expect(updateEvent).toHaveBeenCalled();
  });

  /**
   * FR-016b, amended 2026-09-24: a refusal under a name this form has no slot
   * for is TOASTED anyway, rather than lost. No message on purpose — a field
   * map still arrives without one, and the sentence has to stand on its own.
   */
  it("toasts a field error under a name it does not render", async () => {
    updateEvent.mockResolvedValueOnce({
      status: "error",
      fieldErrors: {
        ticket_types: "Two ticket types admit outside those dates.",
      },
    } as never);
    render(
      <>
        <EventForm event={event} />
        <Toaster />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(
        screen.getByText("Two ticket types admit outside those dates."),
      ).toBeDefined(),
    );
    expect(screen.queryAllByText("Changes saved.").length).toBe(0);
  });

  it("does not upload anything when no image was chosen", async () => {
    render(<EventForm event={event} />);

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(updateEvent).toHaveBeenCalled());
    expect(uploadBrandImage).not.toHaveBeenCalled();
  });

  /**
   * FR-245: the workspace picks the route, and `auth.Authorize` fails CLOSED,
   * so a save sent to the wrong one is refused outright rather than mis-scoped.
   */
  it("routes an Admin's save through the Admin workspace", async () => {
    pathname = "/admin/event";
    render(<EventForm event={event} />);

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(updateEvent).toHaveBeenCalledWith(
        "e1",
        "admin",
        expect.anything(),
      ),
    );
  });

  /**
   * The FIELD is gone; `events.banner_url` and the guest pages that read it are
   * not (trap 6). What was removed is the text input asking an organiser to
   * paste a URL for an image they had no way to host.
   */
  it("asks for a banner as a file, not as a URL", () => {
    render(<EventForm />);

    expect(screen.queryAllByLabelText(/Banner URL/).length).toBe(0);
    expect((screen.getByLabelText("Banner") as HTMLInputElement).type).toBe(
      "file",
    );
  });

  /**
   * The chrome belongs to the surface. If the form ever brought its own card
   * back, the create dialog would nest one inside a dialog.
   */
  it("renders no card of its own", () => {
    const { container } = render(<EventForm />);

    expect(container.querySelectorAll("[data-slot='card']").length).toBe(0);
  });
});
