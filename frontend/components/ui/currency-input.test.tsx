import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CurrencyInput } from "./currency-input";

afterEach(cleanup);

/** Renders a controlled box that keeps whatever the component reports. */
function Harness({ initial = "" }: { initial?: string }) {
  return <CurrencyInput value={initial} onChange={() => {}} id="price" />;
}

/**
 * The same box actually WIRED UP — it keeps what the component reports and
 * hands it back, the way a form field does.
 *
 * A harness that discards the value cannot see a field that refuses to change,
 * which is the whole shape of the bug below.
 */
function Controlled({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  return <CurrencyInput value={value} onChange={setValue} id="price" />;
}

/** One backspace on a box whose caret sits at the end. */
function backspace(box: HTMLInputElement) {
  fireEvent.change(box, { target: { value: box.value.slice(0, -1) } });
}

describe("CurrencyInput", () => {
  it("groups typed digits as whole rupiah", () => {
    const onChange = vi.fn((...args: unknown[]) => {
      void args;
    });
    render(<CurrencyInput value="" onChange={onChange} id="price" />);

    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "1000000" },
    });

    expect(onChange).toHaveBeenCalledWith("1.000.000");
  });

  /**
   * The reason this exists rather than reusing the till's field: a free ticket
   * is priced `0.00`, and the till's formatter renders that as an empty box.
   */
  it("shows an existing zero price as 0", () => {
    render(<Harness initial="0" />);

    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("0");
  });

  it("reports an explicit zero rather than clearing itself", () => {
    const onChange = vi.fn((...args: unknown[]) => {
      void args;
    });
    render(<CurrencyInput value="" onChange={onChange} id="price" />);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "0" } });

    expect(onChange).toHaveBeenCalledWith("0");
  });

  /** An empty box stays empty: "not filled in" and "free" are different. */
  it("can still be cleared", () => {
    const onChange = vi.fn((...args: unknown[]) => {
      void args;
    });
    render(<CurrencyInput value="50.000" onChange={onChange} id="price" />);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });

    expect(onChange).toHaveBeenCalledWith("");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * A BOX SHOWING ZERO CAN BE BACKSPACED EMPTY AGAIN.
   *
   * It could not while zero rendered `0,00`. One backspace left `0,0`, whose
   * digits are `00`, and the formatter padded that straight back to `0,00`: the
   * box was pinned to a price the moment it had shown zero once, so opening a
   * free ticket's dialog and trying to start over got nowhere.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("empties a box showing zero when it is backspaced", () => {
    render(<Controlled initial="0" />);
    const box = screen.getByRole("textbox") as HTMLInputElement;

    backspace(box);

    expect(box.value).toBe("");
  });

  /** And the same from a real price, one keystroke at a time. */
  it("empties a box showing a price when it is backspaced to nothing", () => {
    render(<Controlled initial="150.000" />);
    const box = screen.getByRole("textbox") as HTMLInputElement;

    for (let i = 0; i < 8 && box.value !== ""; i++) {
      backspace(box);
    }

    expect(box.value).toBe("");
  });

  /**
   * A `type="number"` box would strip the grouping this field inserts, and its
   * spinner is a hazard on a touch device.
   */
  it("is not a number input", () => {
    render(<Harness />);

    const box = screen.getByRole("textbox") as HTMLInputElement;
    expect(box.type).not.toBe("number");
    expect(box.getAttribute("inputmode")).toBe("decimal");
  });
});
