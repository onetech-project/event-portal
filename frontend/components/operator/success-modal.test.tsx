import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, jest, mock } from "bun:test";

import { OperatorSuccessModal } from "./success-modal";

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

const COPY = {
  title: "Success!",
  description:
    "The transaction has been saved and the points have been credited to the visitor's account.",
};

describe("OperatorSuccessModal", () => {
  it("stays out of the way until a sale has been recorded", () => {
    render(<OperatorSuccessModal open={false} {...COPY} onDone={mock()} />);

    expect(screen.queryByText(/has been saved/)).toBeNull();
  });

  // The words are the CALLER's: the till confirms a sale, the booth an award.
  it("says what the workspace gave it, verbatim", async () => {
    render(
      <OperatorSuccessModal
        open
        title="Points awarded!"
        description="The points have been credited to the visitor's account."
        onDone={mock()}
      />,
    );

    expect(await screen.findByText("Points awarded!")).toBeInTheDocument();
    expect(
      screen.getByText(
        "The points have been credited to the visitor's account.",
      ),
    ).toBeInTheDocument();
  });

  /**
   * FR-090's last mile.
   *
   * The API returns no amount, so this modal is the final place a well-meant
   * "Rp50.000 recorded" could appear — written from a value the browser still
   * had in hand.
   *
   * Since Constitution v7.0.0 the database DOES hold the figure, which makes
   * this test matter more rather than less: the browser's copy is no longer the
   * only one in existence, so "it cannot be shown because it does not exist" has
   * stopped being true and only the surfaces refuse it.
   */
  it("renders nothing beyond the words it was given", async () => {
    render(<OperatorSuccessModal open {...COPY} onDone={mock()} />);
    await screen.findByText(/has been saved/);

    // No figure of its own — the amount was discarded before the response was
    // built (FR-090), and this is where a well-meant "Rp50.000 recorded" would
    // otherwise appear.
    expect(document.body.textContent).not.toMatch(/\bRp/);
    expect(document.body.textContent).not.toMatch(/\d/);
  });

  /**
   * The design (node 1777-2410) draws no control, so the timer is the ONLY way
   * out. Without it this modal is a hard lock: `disablePointerDismissal` is set
   * and there is no close button, so nothing an operator can do reaches the
   * till underneath.
   */
  it("returns to the workspace on its own, with nothing to press", async () => {
    jest.useFakeTimers();
    const onDone = mock();
    render(<OperatorSuccessModal open {...COPY} onDone={onDone} />);

    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(onDone).not.toHaveBeenCalled();

    act(() => {
      jest.advanceTimersByTime(2999);
    });
    expect(onDone).not.toHaveBeenCalled();

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  /**
   * A closed modal must not be counting. Without the cleanup, a sale that
   * finished, closed and was followed by another would leave the first timer
   * running — and the second confirmation would be cut short by a timer
   * belonging to a sale that is already over.
   */
  it("does not fire a timer belonging to a sale that already ended", () => {
    jest.useFakeTimers();
    const onDone = mock();
    const { rerender } = render(
      <OperatorSuccessModal open {...COPY} onDone={onDone} />,
    );

    rerender(<OperatorSuccessModal open={false} {...COPY} onDone={onDone} />);
    act(() => {
      jest.advanceTimersByTime(5000);
    });

    expect(onDone).not.toHaveBeenCalled();
  });
});
