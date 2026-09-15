import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { OperatorConfirmDialog } from "./confirm-dialog";

afterEach(cleanup);

function renderDialog(
  overrides: Partial<Parameters<typeof OperatorConfirmDialog>[0]> = {},
) {
  const props = {
    open: true,
    title: "Admit Visitor?",
    description: "Admit Budi Santoso with Regular?",
    onConfirm: mock(),
    onCancel: mock(),
    ...overrides,
  };
  render(<OperatorConfirmDialog {...props} />);
  return props;
}

describe("OperatorConfirmDialog", () => {
  it("says what the caller gave it, verbatim", () => {
    renderDialog();

    expect(
      screen.getByRole("dialog", { name: "Admit Visitor?" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Admit Budi Santoso with Regular?"),
    ).toBeInTheDocument();
  });

  /**
   * The two answers are FIXED — the design's own words (FR-083). A caller that
   * could rename them would be how the till and the gate end up asking the same
   * question two ways.
   */
  it("offers the design's two answers, whoever is asking", () => {
    renderDialog({ title: "Confirm Sales Details?" });

    expect(
      screen.getByRole("button", { name: "Not anymore" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sure, let's go!" }),
    ).toBeInTheDocument();
  });

  it("confirms only on the confirming answer", async () => {
    const props = renderDialog();

    await userEvent.click(
      screen.getByRole("button", { name: "Sure, let's go!" }),
    );

    expect(props.onConfirm).toHaveBeenCalledTimes(1);
    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it("does nothing but close on 'Not anymore'", async () => {
    const props = renderDialog();

    await userEvent.click(screen.getByRole("button", { name: "Not anymore" }));

    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onConfirm).not.toHaveBeenCalled();
  });

  it("renders nothing while closed", () => {
    renderDialog({ open: false });

    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
