import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { CurrencyInput } from "./currency-input";

afterEach(cleanup);

/** Renders a controlled box that keeps whatever the component reports. */
function Harness({ initial = "" }: { initial?: string }) {
  return <CurrencyInput value={initial} onChange={() => {}} id="price" />;
}

describe("CurrencyInput", () => {
  it("shifts digits in from the right as they are typed", () => {
    const onChange = mock((...args: unknown[]) => {
      void args;
    });
    render(<CurrencyInput value="" onChange={onChange} id="price" />);

    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "1000000" },
    });

    expect(onChange).toHaveBeenCalledWith("10.000,00");
  });

  /**
   * The reason this exists rather than reusing the till's field: a free ticket
   * is priced `0.00`, and the till's formatter renders that as an empty box.
   */
  it("shows an existing zero price as 0,00", () => {
    render(<Harness initial="0,00" />);

    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe(
      "0,00",
    );
  });

  it("reports an explicit zero rather than clearing itself", () => {
    const onChange = mock((...args: unknown[]) => {
      void args;
    });
    render(<CurrencyInput value="" onChange={onChange} id="price" />);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "0" } });

    expect(onChange).toHaveBeenCalledWith("0,00");
  });

  /** An empty box stays empty: "not filled in" and "free" are different. */
  it("can still be cleared", () => {
    const onChange = mock((...args: unknown[]) => {
      void args;
    });
    render(<CurrencyInput value="50.000,00" onChange={onChange} id="price" />);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });

    expect(onChange).toHaveBeenCalledWith("");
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
