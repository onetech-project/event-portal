import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SaveCard } from "./save-card";

afterEach(cleanup);

describe("SaveCard", () => {
  it("says what it is and what it will do", () => {
    render(<SaveCard visible onDiscard={vi.fn()} pending={false} ready />);

    expect(screen.getByText("Save Changes")).toBeInTheDocument();
    expect(
      screen.getByText(/Save your changes to keep your data up to date/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Apply Changes" }),
    ).toBeInTheDocument();
  });

  /*
   * ─────────────────────────────────────────────────────────────────────────
   * WHILE AWAY IT IS UNREACHABLE, WHICH IS FR-217'S "inert while leaving".
   *
   * The card never unmounts — that is what gives the exit something to animate —
   * so "gone" has to mean gone from the accessibility tree rather than gone from
   * the DOM. `aria-hidden` is what does it, and `getByRole` honours that, which
   * is why the form's own "offers nothing to save until an edit is made" still
   * means what it meant when the card really was unmounted.
   *
   * The disabled buttons are the other half: a click landing during the fade
   * must not save a form that is already clean.
   * ─────────────────────────────────────────────────────────────────────────
   */
  it("is unreachable while it is away", () => {
    render(
      <SaveCard visible={false} onDiscard={vi.fn()} pending={false} ready />,
    );

    expect(screen.queryByRole("button", { name: "Apply Changes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
  });

  it("cannot be clicked on its way out", async () => {
    const user = userEvent.setup();
    const onDiscard = vi.fn();
    const onSubmit = vi.fn((event: { preventDefault: () => void }) =>
      event.preventDefault(),
    );

    const { container } = render(
      <form onSubmit={onSubmit}>
        <SaveCard visible={false} onDiscard={onDiscard} pending={false} ready />
      </form>,
    );

    // Reached past the accessibility tree deliberately: the point is that even a
    // click that FINDS the button does nothing, because it is disabled.
    for (const button of container.querySelectorAll("button")) {
      expect(button).toBeDisabled();
      await user.click(button);
    }

    expect(onDiscard).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  /*
   * THE STATE THAT CANNOT DRIFT.
   *
   * `visible` is the form's `dirty`, passed straight through — there is no
   * `leaving` flag to fall out of step with it, and a re-dirty mid-exit reverses
   * the transition rather than queueing a second card, because a CSS transition
   * interpolates from wherever it currently is.
   *
   * What this asserts is the structural consequence: ONE card in the DOM, in
   * every state, however many times `visible` flips.
   */
  it("is one card, whatever visible does", () => {
    const { container, rerender } = render(
      <SaveCard visible onDiscard={vi.fn()} pending={false} ready />,
    );

    const count = () => container.querySelectorAll("[aria-hidden]").length;
    const cards = () =>
      container.querySelectorAll("p.text-sm.font-medium").length;

    expect(cards()).toBe(1);

    rerender(
      <SaveCard visible={false} onDiscard={vi.fn()} pending={false} ready />,
    );
    expect(cards()).toBe(1);

    // Dirty again before the exit could have finished.
    rerender(<SaveCard visible onDiscard={vi.fn()} pending={false} ready />);
    expect(cards()).toBe(1);
    expect(count()).toBeGreaterThan(0);
    expect(
      screen.getByRole("button", { name: "Apply Changes" }),
    ).toBeInTheDocument();
  });

  /*
   * DISCARD IS `type="button"`, AND APPLY IS `type="submit"`.
   *
   * The card lives INSIDE the form, so a Discard that inherited the default
   * `type="submit"` would save the very changes it is offering to throw away —
   * a failure that looks like a working button right up until someone uses it.
   */
  it("does not submit when Discard is pressed", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((event: { preventDefault: () => void }) =>
      event.preventDefault(),
    );
    const onDiscard = vi.fn();

    render(
      <form onSubmit={onSubmit}>
        <SaveCard visible onDiscard={onDiscard} pending={false} ready />
      </form>,
    );

    await user.click(screen.getByRole("button", { name: "Discard" }));

    expect(onDiscard).toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("submits the form it sits in when Apply is pressed", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((event: { preventDefault: () => void }) =>
      event.preventDefault(),
    );

    render(
      <form onSubmit={onSubmit}>
        <SaveCard visible onDiscard={vi.fn()} pending={false} ready />
      </form>,
    );

    await user.click(screen.getByRole("button", { name: "Apply Changes" }));

    expect(onSubmit).toHaveBeenCalled();
  });

  // A form with a local objection must not be sendable. Discard stays live —
  // backing out of an invalid edit is exactly when it is most needed.
  it("refuses to apply an invalid form but still lets it be discarded", () => {
    render(
      <SaveCard visible onDiscard={vi.fn()} pending={false} ready={false} />,
    );

    expect(
      screen.getByRole("button", { name: "Apply Changes" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Discard" })).toBeEnabled();
  });

  it("says it is working, and blocks both controls, while saving", () => {
    render(<SaveCard visible onDiscard={vi.fn()} pending ready />);

    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Discard" })).toBeDisabled();
  });

  /*
    A REFUSED APPLY IS EXPLAINED WHERE APPLY WAS PRESSED (FR-016b, 2026-09-17).
    The form's alert sits at the top of a long page, off screen from this card.
  */
  it("shows a refusal inside the card, and nothing when there is none", () => {
    const { rerender } = render(
      <SaveCard visible onDiscard={vi.fn()} pending={false} ready />,
    );
    expect(screen.queryByRole("alert")).toBeNull();

    rerender(
      <SaveCard
        visible
        onDiscard={vi.fn()}
        pending={false}
        ready
        errors={["The request body could not be parsed."]}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The request body could not be parsed.",
    );
  });
});
