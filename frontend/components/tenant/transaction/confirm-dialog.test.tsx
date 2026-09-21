import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfirmSaleDialog } from "./confirm-dialog";

afterEach(cleanup);

/**
 * FR-083 and FR-084, string by string.
 *
 * Every literal below is quoted from the requirement rather than paraphrased,
 * because these are the words an operator is trained on. A copy edit that makes
 * one of them read better is a specification change, and this file is where it
 * has to be argued for.
 */
describe("ConfirmSaleDialog", () => {
  const open = async () => {
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "SEND & GIVE POINTS" }),
    );
    return user;
  };

  it("offers the sale behind a control reading SEND & GIVE POINTS", () => {
    render(
      <ConfirmSaleDialog
        amount="50000"
        visitorName="Budi Santoso"
        onConfirm={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "SEND & GIVE POINTS" }),
    ).toBeInTheDocument();
    // Nothing is confirmed until it is pressed.
    expect(screen.queryByText(/Confirm sale of/)).toBeNull();
  });

  it("asks the question in the requirement's own words", async () => {
    render(
      <ConfirmSaleDialog
        amount="50000"
        visitorName="Budi Santoso"
        onConfirm={vi.fn()}
      />,
    );
    await open();

    /*
      Matched on the description's TEXT CONTENT, not with `findByText`.
      The design sets the amount in bold inside the sentence, so the line is
      split across elements and no single node holds the whole string — the
      exact-string query silently stops matching, which reads as the sentence
      having changed when only its markup did. What must not change is what the
      operator READS.
    */
    const description = await screen.findByText(/Confirm sale of/);
    expect(description.textContent).toBe(
      "Confirm sale of Rp50.000 and award points to Budi Santoso?",
    );
  });

  // The two mistakes a cashier actually makes at a counter are a mistyped
  // figure and the wrong person's ticket. Both are on screen.
  it("states the amount and the name, not just 'are you sure'", async () => {
    render(
      <ConfirmSaleDialog
        amount="1250000"
        visitorName="Rina Wijaya"
        onConfirm={vi.fn()}
      />,
    );
    await open();

    const question = await screen.findByText(/Confirm sale of/);
    expect(question).toHaveTextContent("Rp1.250.000");
    expect(question).toHaveTextContent("Rina Wijaya");
  });

  it("offers both answers, worded as specified", async () => {
    render(
      <ConfirmSaleDialog
        amount="50000"
        visitorName="Budi Santoso"
        onConfirm={vi.fn()}
      />,
    );
    await open();

    expect(
      await screen.findByRole("button", { name: "Not anymore" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sure, let's go!" }),
    ).toBeInTheDocument();
  });

  it("records nothing when the answer is Not anymore (FR-084)", async () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmSaleDialog
        amount="50000"
        visitorName="Budi Santoso"
        onConfirm={onConfirm}
      />,
    );
    const user = await open();

    await user.click(
      await screen.findByRole("button", { name: "Not anymore" }),
    );

    expect(onConfirm).not.toHaveBeenCalled();
    // And the way back in is still there, with the entry untouched behind it.
    expect(
      screen.getByRole("button", { name: "SEND & GIVE POINTS" }),
    ).toBeInTheDocument();
  });

  it("commits on Sure, let's go!", async () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmSaleDialog
        amount="50000"
        visitorName="Budi Santoso"
        onConfirm={onConfirm}
      />,
    );
    const user = await open();

    await user.click(
      await screen.findByRole("button", { name: "Sure, let's go!" }),
    );

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("cannot be opened while the entry is incomplete", () => {
    render(
      <ConfirmSaleDialog
        amount="0"
        visitorName="Budi Santoso"
        disabled
        onConfirm={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "SEND & GIVE POINTS" }),
    ).toBeDisabled();
  });

  // A second press while the first is in flight is a second sale.
  it("cannot be pressed twice while a sale is in flight", () => {
    render(
      <ConfirmSaleDialog
        amount="50000"
        visitorName="Budi Santoso"
        pending
        onConfirm={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled();
  });

  /**
   * The heading is "Confirm Sales Details?" — no "Title:" prefix.
   *
   * The design file carries the word as a LABEL for the slot, not as copy, and
   * it was transcribed into the product once already. That is the specific
   * mistake this pins: a design annotation shipped as a sentence the operator
   * reads.
   */
  it("heads the dialog without the design file's own label", async () => {
    render(
      <ConfirmSaleDialog
        amount="50000"
        visitorName="Budi Santoso"
        onConfirm={vi.fn()}
      />,
    );
    await open();

    const heading = await screen.findByText(/Confirm Sales Details\?/);
    expect(heading.textContent).toBe("Confirm Sales Details?");
    expect(document.body.textContent).not.toMatch(/Title:/);
  });
});
