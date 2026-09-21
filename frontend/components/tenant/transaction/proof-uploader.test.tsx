import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PROOF_MAX_BYTES } from "@/schema/points/transaction";

const mintProofUpload = vi.hoisted(() => vi.fn());
vi.mock("@/services/points/mint-upload", () => ({
  mintProofUpload: (...args: unknown[]) => mintProofUpload(...args),
}));

const { ProofUploader } = await import("./proof-uploader");

/** A File of a stated size without allocating the bytes. */
function fileOf(name: string, type: string, size: number): File {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

afterEach(cleanup);

/**
 * Drops a file on the zone.
 *
 * `userEvent.upload` honours the input's `accept`, so it silently DISCARDS a
 * file the picker would not offer — which means it cannot exercise the
 * rejection at all. Drag-and-drop ignores `accept`, so this is both the way to
 * test the refusal and the way such a file really arrives.
 *
 * This mattered: the assertions below used to match a static "JPG, JPEG or PNG.
 * 5 MB maximum." hint that was on screen unconditionally, so they passed
 * whether or not the rejection ever rendered.
 */
function drop(file: File) {
  const zone = screen.getByLabelText("Select Document").previousElementSibling;
  fireEvent.drop(zone as Element, { dataTransfer: { files: [file] } });
}

describe("ProofUploader", () => {
  /**
   * The property this component now exists to have (changed 2026-09-03).
   *
   * Picking a file used to mint a credential and push the bytes to the store
   * immediately, so every till session an operator started and walked away from
   * left an `uploads` intent row and an object behind — the orphan the sweeper
   * exists to clean up, manufactured on purpose. The upload happens at submit
   * now, so choosing a file must talk to NOTHING.
   */
  it("chooses a file without minting or sending anything", () => {
    const onChange = vi.fn();
    const sent = vi.fn();
    globalThis.fetch = sent as unknown as typeof fetch;
    render(<ProofUploader onChange={onChange} />);

    const file = fileOf("receipt.jpg", "image/jpeg", 1024);
    drop(file);

    expect(onChange).toHaveBeenCalledWith(file);
    expect(mintProofUpload).not.toHaveBeenCalled();
    expect(sent).not.toHaveBeenCalled();
    expect(screen.getByText("receipt.jpg")).toBeInTheDocument();
  });

  /**
   * FR-082: the reason arrives before any submission is attempted, and the
   * form is told there is nothing usable — otherwise the submit button would
   * come alive over a file the API is going to refuse.
   */
  it("refuses the wrong kind of file and hands the form nothing", () => {
    const onChange = vi.fn();
    render(<ProofUploader onChange={onChange} />);

    drop(fileOf("contract.pdf", "application/pdf", 1024));

    expect(screen.getByText(/JPG, JPEG or PNG/i)).toBeInTheDocument();
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("refuses a file over 5 MB, naming what it weighs", () => {
    const onChange = vi.fn();
    render(<ProofUploader onChange={onChange} />);

    drop(fileOf("huge.jpg", "image/jpeg", PROOF_MAX_BYTES + 1));

    expect(screen.getByText(/5\.0 MB/)).toBeInTheDocument();
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("refuses an SVG", () => {
    const onChange = vi.fn();
    render(<ProofUploader onChange={onChange} />);

    drop(fileOf("logo.svg", "image/svg+xml", 1024));

    expect(onChange).toHaveBeenCalledWith(null);
  });

  /**
   * The upload now fails during the SALE, not during the pick, so its message
   * arrives from the till. It still has to appear on this panel: that is the
   * control the operator has to act on.
   */
  it("shows a failure the sale reports back", () => {
    render(
      <ProofUploader
        onChange={vi.fn()}
        error="The document did not upload. Check the connection and attach it again."
      />,
    );

    expect(screen.getByText(/did not upload/i)).toBeInTheDocument();
  });

  /**
   * A refusal of the file just picked describes the CURRENT choice; the sale's
   * error describes the attempt before it. Showing the stale one over the fresh
   * one tells the operator to check their connection when the real problem is
   * that they picked a PDF.
   */
  it("lets a fresh refusal win over the sale's older complaint", () => {
    render(
      <ProofUploader onChange={vi.fn()} error="The document did not upload." />,
    );

    drop(fileOf("contract.pdf", "application/pdf", 1024));

    expect(screen.getByText(/JPG, JPEG or PNG/i)).toBeInTheDocument();
    expect(screen.queryByText(/did not upload/i)).toBeNull();
  });

  /**
   * FR-081, decided 2026-09-03: `capture` asks for the camera, because
   * photographing the visitor's phone screen is the job. Asserted here as well
   * as on the drop zone because THIS is the component the till renders, and a
   * prop dropped in between would leave the zone's own test passing.
   */
  it("opens the camera for the photo the operator is there to take", () => {
    render(<ProofUploader onChange={vi.fn()} />);

    const input = screen.getByLabelText("Select Document");
    expect(input).toHaveAttribute("capture", "environment");
    expect(input).toHaveAttribute("accept", "image/*");
  });

  /**
   * FR-158. The operator is photographing someone else's phone screen at arm's
   * length in a crowd, and `IMG_20260903_103114.jpg` tells them nothing about
   * whether they caught the screen or their own thumb. Since the upload now
   * happens at submit, this preview is the only check available before the sale
   * is committed.
   *
   * Rendered from the local file, never fetched back from the store — there is
   * nothing in the store yet.
   */
  it("shows the operator the image they just attached", () => {
    render(<ProofUploader onChange={vi.fn()} />);

    drop(fileOf("receipt.jpg", "image/jpeg", 1024));

    const preview = screen.getByRole("presentation");
    expect(preview.getAttribute("src")).toMatch(/^blob:/);
  });

  /**
   * A good file FIRST, then a refused one — because that is the only ordering
   * in which the bug exists. Dropping a PDF onto an empty panel shows no
   * preview whether or not the code clears it, so a test that starts there
   * passes against the defect: an operator who attaches a photo and then picks
   * the wrong file is left looking at the previous photo while the panel tells
   * them the file was refused.
   */
  it("clears the preview when the next file is refused", () => {
    render(<ProofUploader onChange={vi.fn()} />);

    drop(fileOf("receipt.jpg", "image/jpeg", 1024));
    expect(screen.getByRole("presentation")).toBeInTheDocument();

    drop(fileOf("contract.pdf", "application/pdf", 1024));

    expect(screen.queryByRole("presentation")).toBeNull();
    expect(screen.getByText(/JPG, JPEG or PNG/i)).toBeInTheDocument();
  });
});
