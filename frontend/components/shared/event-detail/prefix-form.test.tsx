import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

// Typed at the action's own shape rather than inferred from the first mock: an
// inferred `{status:"success"}` cannot then return a refusal, and the refusal
// is the case worth testing.
type PrefixResult =
  | { status: "success" }
  | { status: "error"; fieldErrors?: Record<string, string>; message?: string };
const savePrefix = mock<() => Promise<PrefixResult>>(async () => ({
  status: "success",
}));

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
}));
mock.module("@/services/event/save-prefix", () => ({ savePrefix }));

const { PrefixForm } = await import("./prefix-form");

afterEach(cleanup);

const surface = { workspace: "admin" } as const;

describe("PrefixForm", () => {
  it("shows what a handle will look like", () => {
    render(<PrefixForm surface={surface} prefix="jive" />);
    expect(screen.getByText(/jive_04817263/)).toBeInTheDocument();
  });

  /**
   * THE SCREEN MUST SAY THAT OLD HANDLES DO NOT CHANGE.
   *
   * They cannot: a handle is stamped when the ticket's slot is created, and
   * every list reads that stored value. An organiser who renames mid-event sees
   * two shapes side by side — and without this sentence they read it as a bug
   * and go looking for the backfill the product must not have.
   */
  it("says the change affects new tickets only", () => {
    render(<PrefixForm surface={surface} prefix="jive" />);
    expect(screen.getByText(/affects new tickets only/i)).toBeInTheDocument();
    expect(
      screen.getByText(/should not change under them/i),
    ).toBeInTheDocument();
  });

  /** Nothing to save is not a save. */
  it("disables saving until the value changes", () => {
    render(<PrefixForm surface={surface} prefix="jive" />);
    const save = screen.getByRole("button", { name: /save prefix/i });
    expect(save).toBeDisabled();

    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "jazz" },
    });
    expect(save).not.toBeDisabled();
  });

  it("sends the new prefix on its own surface", async () => {
    savePrefix.mockClear();
    render(<PrefixForm surface={surface} prefix="jive" />);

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
    render(<PrefixForm surface={surface} prefix="jive" />);

    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "no good" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save prefix/i }));

    await waitFor(() =>
      expect(screen.getByText("Use 1–20 letters.")).toBeInTheDocument(),
    );
  });
});
