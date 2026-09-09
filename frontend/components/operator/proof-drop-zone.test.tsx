import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { ProofDropZone } from "./proof-drop-zone";

afterEach(cleanup);

const base = {
  fileName: null,
  attachedName: null,
  error: null,
  disabled: false,
  onFile: mock(),
};

describe("ProofDropZone", () => {
  /**
   * FR-081, decided 2026-09-03. `capture` asks for the camera, which is what
   * the job is — photographing the visitor's phone screen. The cost is real and
   * accepted: on most Android builds `capture` opens the camera DIRECTLY rather
   * than a picker offering the gallery beside it, so an operator who already
   * has the photo has to back out to reach it.
   */
  it("opens the camera for the photo the operator is there to take", () => {
    render(<ProofDropZone {...base} />);

    const input = screen.getByLabelText("Select Document");
    expect(input).toHaveAttribute("accept", "image/*");
    expect(input).toHaveAttribute("capture", "environment");
  });

  it("names the attached file instead of the prompt", () => {
    render(<ProofDropZone {...base} fileName="receipt.png" />);

    expect(screen.getByText("receipt.png")).toBeInTheDocument();
    expect(screen.queryByText("Select Document")).toBeNull();
  });

  /**
   * The design shows only the name, which is silent to a screen reader — the
   * prompt is simply replaced, and nothing says the upload succeeded.
   */
  it("announces an upload that has actually landed", () => {
    const { rerender } = render(
      <ProofDropZone {...base} fileName="Attaching receipt.png…" />,
    );
    // In flight: the panel shows progress and nothing is announced yet.
    expect(screen.queryByText(/^Attached:/)).toBeNull();

    rerender(
      <ProofDropZone
        {...base}
        fileName="receipt.png"
        attachedName="receipt.png"
      />,
    );
    expect(screen.getByText("Attached: receipt.png")).toBeInTheDocument();
  });

  it("announces a rejection to a screen reader, not just visually", () => {
    render(
      <ProofDropZone
        {...base}
        error="That image is 8.2 MB. The limit is 5 MB."
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("8.2 MB");
  });

  it("hands over a file chosen from the picker", async () => {
    const onFile = mock();
    render(<ProofDropZone {...base} onFile={onFile} />);

    await userEvent.upload(
      screen.getByLabelText("Select Document"),
      new File(["x"], "proof.png", { type: "image/png" }),
    );

    expect(onFile).toHaveBeenCalledTimes(1);
  });

  it("cannot be used while a sale is in flight", () => {
    render(<ProofDropZone {...base} disabled />);
    expect(screen.getByLabelText("Select Document")).toBeDisabled();
  });
});
