import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { useState } from "react";

import { EventSlugField } from "./event-slug-field";

afterEach(cleanup);

/** `register` as react-hook-form supplies it, reduced to what an input needs. */
const register = ((name: string) => ({
  name,
  onChange: async () => {},
  onBlur: async () => {},
  ref: () => {},
})) as never;

function renderField(props: Record<string, unknown> = {}) {
  return render(
    <EventSlugField
      register={register}
      enabled={false}
      onEnabledChange={() => {}}
      {...props}
    />,
  );
}

describe("EventSlugField", () => {
  /**
   * The misreading this rules out: hiding the field until the toggle is on
   * would mean turning it on to edit a value never seen.
   */
  it("renders the input even when it cannot be typed in", () => {
    renderField();

    const input = screen.getByLabelText("Slug") as HTMLInputElement;
    expect(input).toBeDefined();
    expect(input.disabled).toBe(true);
  });

  it("enables that same input when the toggle is on", () => {
    renderField({ enabled: true });

    expect((screen.getByLabelText("Slug") as HTMLInputElement).disabled).toBe(
      false,
    );
  });

  /**
   * THE HARNESS IS STATEFUL, AND IT HAS TO BE. `Switch` is CONTROLLED: given a
   * handler that does not move `checked`, it re-renders against a value that
   * never catches up and the test hangs rather than failing. Measured — this
   * test spun until the runner was killed before the wrapper below existed.
   */
  it("reports the toggle being turned on", () => {
    const seen: boolean[] = [];

    function Stateful() {
      const [enabled, setEnabled] = useState(false);
      return (
        <EventSlugField
          register={register}
          enabled={enabled}
          onEnabledChange={(next) => {
            seen.push(next);
            setEnabled(next);
          }}
        />
      );
    }

    render(<Stateful />);
    fireEvent.click(screen.getByLabelText("Custom slug"));

    expect(seen).toEqual([true]);
    expect((screen.getByLabelText("Slug") as HTMLInputElement).disabled).toBe(
      false,
    );
  });

  /**
   * The label names ONLY the input. It shares its row with the toggle, so a
   * label wrapping its control — which is how the shared `Field` works — would
   * name two controls and therefore name neither.
   */
  it("names only the input, not the toggle", () => {
    renderField();

    const input = screen.getByLabelText("Slug");
    expect((input as HTMLInputElement).tagName).toBe("INPUT");
    // The toggle has a name of its own, and it is not "Slug".
    expect(screen.getByLabelText("Custom slug")).not.toBe(input);
  });

  it("shows a validation message when given one", () => {
    renderField({ error: "Use lowercase letters." });

    expect(screen.getByRole("alert").textContent).toContain(
      "Use lowercase letters.",
    );
  });
});
