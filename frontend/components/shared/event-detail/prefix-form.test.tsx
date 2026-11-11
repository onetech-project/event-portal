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

// Typed at the action's own shape rather than inferred from the first mock: an
// inferred `{status:"success"}` cannot then return a refusal, and the refusal
// is the case worth testing.
type PrefixResult =
  | { status: "success" }
  | { status: "error"; fieldErrors?: Record<string, string>; message?: string };
const savePrefix = vi.hoisted(() =>
  vi.fn<() => Promise<PrefixResult>>(async () => ({
    status: "success",
  })),
);

// The address the form is rendered at: the surface it saves on is read from
// there now rather than handed to it.
// `const`, not `let`: no test here renders at a second address — `prefer-const`
// refuses the mutable form until one does.
const { pathname, params } = vi.hoisted(() => ({
  pathname: "/admin/event",
  params: {} as Record<string, string>,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
  usePathname: () => pathname,
  useParams: () => params,
}));
vi.mock("@/services/event/save-prefix", () => ({ savePrefix }));

const { PrefixForm } = await import("./prefix-form");

// Sonner's queue is module-global and outlives `cleanup`.
beforeEach(() => {
  toast.dismiss();
});

afterEach(cleanup);

// What the address above means: an Admin's surface carries no event id.
const surface = { workspace: "admin" } as const;

describe("PrefixForm", () => {
  it("shows what a handle will look like", () => {
    render(<PrefixForm prefix="manjo" />);
    expect(screen.getByText(/manjo_04817263/)).toBeInTheDocument();
  });

  /**
   * THE SCREEN MUST SAY WHAT A RENAME DOES, AND THIS SENTENCE REVERSED.
   *
   * It said the change affected new tickets only, because it did. Spec 029
   * FR-037 re-issues every DEFAULT handle instead — the old rule left one
   * leaderboard showing two shapes, which reads as a fault — and FR-039 makes
   * the screen say so BEFORE saving, including the half that surprises: a name
   * a visitor chose is theirs and does not move.
   */
  it("says every default name changes and chosen names do not", () => {
    render(<PrefixForm prefix="manjo" />);
    expect(
      screen.getByText(/renames every visitor still on a default name/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Names visitors chose themselves are not changed/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/affects new tickets only/i)).toBeNull();
  });

  /** Nothing to save is not a save. */
  it("disables saving until the value changes", () => {
    render(<PrefixForm prefix="manjo" />);
    const save = screen.getByRole("button", { name: /save prefix/i });
    expect(save).toBeDisabled();

    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "jazz" },
    });
    expect(save).not.toBeDisabled();
  });

  it("sends the new prefix on its own surface", async () => {
    savePrefix.mockClear();
    render(<PrefixForm prefix="manjo" />);

    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "jazz" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save prefix/i }));

    await waitFor(() =>
      expect(savePrefix).toHaveBeenCalledWith(surface, "jazz"),
    );
  });

  it("reports a refusal rather than claiming success", async () => {
    savePrefix.mockImplementationOnce(async () => ({
      status: "error" as const,
      fieldErrors: { username_prefix: "Use 1–20 letters." },
    }));
    render(<PrefixForm prefix="manjo" />);

    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "no good" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save prefix/i }));

    await waitFor(() =>
      expect(screen.getByText("Use 1–20 letters.")).toBeInTheDocument(),
    );
  });

  /**
   * FR-016b, amended 2026-09-24: a refusal under a name this form has no input
   * for is shown anyway, in a toast rather than dropped. No message on
   * purpose — a field map still arrives without one.
   */
  it("toasts a field error under a name it does not render", async () => {
    savePrefix.mockImplementationOnce(async () => ({
      status: "error" as const,
      fieldErrors: { event_id: "That event no longer exists." },
    }));
    render(
      <>
        <PrefixForm prefix="manjo" />
        <Toaster />
      </>,
    );

    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "jazz" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save prefix/i }));

    const sentence = await screen.findByText("That event no longer exists.");
    expect(sentence.closest("[data-sonner-toast]")).not.toBeNull();
  });
});
