import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";
import { PROOF_MAX_BYTES } from "@/schema/points/transaction";

import { ProofSlot } from "./proof-slot";

beforeEach(() => {
  // Sonner's queue is module-global and outlives `cleanup`.
  toast.dismiss();
});

afterEach(cleanup);

function fileOf(name: string, type: string, size = 1024): File {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

function pick(file: File) {
  const input = document.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  fireEvent.change(input);
}

describe("ProofSlot", () => {
  it("is pending until something is attached, then names the file", () => {
    const { rerender } = render(
      <ProofSlot
        label="1. Proof of Following @manjo.expo"
        file={null}
        onPick={vi.fn()}
      />,
    );

    expect(screen.getByText("[ PENDING ]")).toBeInTheDocument();

    rerender(
      <ProofSlot
        label="1. Proof of Following @manjo.expo"
        file={fileOf("follow.png", "image/png")}
        onPick={vi.fn()}
      />,
    );

    expect(screen.getByText("[ UPLOADED ]")).toBeInTheDocument();
    expect(screen.getByText("follow.png")).toBeInTheDocument();
  });

  /*
    Two of the three proofs are SCREENSHOTS, which live in the gallery. A
    `capture` attribute opens the camera and nothing else, which would make the
    mission impossible to complete on the phone it is designed for.
  */
  it("offers the gallery as well as the camera", () => {
    render(<ProofSlot label="Proof" file={null} onPick={vi.fn()} />);

    const input = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    expect(input.getAttribute("accept")).toBe("image/jpeg,image/png");
    expect(input.hasAttribute("capture")).toBe(false);
  });

  it("refuses a file that is not an image, at the gallery", async () => {
    const onPick = vi.fn();
    render(
      <>
        <ProofSlot label="Proof" file={null} onPick={onPick} />
        <Toaster />
      </>,
    );

    pick(fileOf("receipt.pdf", "application/pdf"));

    expect(await screen.findByText(/JPG, JPEG or PNG/)).toBeInTheDocument();
    expect(onPick).toHaveBeenCalledWith(null);
  });

  // The 5 MB rule runs on the ORIGINAL, before any re-encode: a visitor must be
  // told at the gallery rather than after an upload they cannot see.
  it("refuses a file over five megabytes, naming its size", async () => {
    const onPick = vi.fn();
    render(
      <>
        <ProofSlot label="Proof" file={null} onPick={onPick} />
        <Toaster />
      </>,
    );

    pick(fileOf("huge.jpg", "image/jpeg", PROOF_MAX_BYTES + 1));

    expect(await screen.findByText(/The limit is 5 MB/)).toBeInTheDocument();
    expect(onPick).toHaveBeenCalledWith(null);
  });

  it("hands an acceptable photo to the form", () => {
    const onPick = vi.fn();
    render(
      <>
        <ProofSlot label="Proof" file={null} onPick={onPick} />
        <Toaster />
      </>,
    );
    const chosen = fileOf("story.png", "image/png");

    pick(chosen);

    expect(onPick).toHaveBeenCalledWith(chosen);
    expect(
      document.querySelectorAll(
        '[data-sonner-toast]:not([data-removed="true"])',
      ),
    ).toHaveLength(0);
  });

  /*
    The pink note beside the label is the design's (nodes 548-2050, 548-2079)
    and it does NOT replace the accessible one: proof 3's note names a
    CONDITION — "Must tag Manjo Expo and Manjo" — and a reader who hears only that
    learns the tagging rule without learning the proof cannot be skipped.
  */
  it("shows the design's note and still announces the proof as required", () => {
    render(
      <ProofSlot
        label="Proof"
        requirement="Must tag Manjo Expo and Manjo"
        file={null}
        onPick={vi.fn()}
      />,
    );

    expect(screen.getByText("(required)")).toBeInTheDocument();
    expect(
      screen.getByText(/Must tag Manjo Expo and Manjo/),
    ).toBeInTheDocument();
  });

  it("defaults the note to Required, and carries the caller's hint", () => {
    render(
      <ProofSlot
        label="1. Proof of Following @manjo.expo"
        hint="Screenshot showing you have followed Instagram @manjo.expo."
        file={null}
        onPick={vi.fn()}
      />,
    );

    expect(screen.getByText(/\(Required\)/)).toBeInTheDocument();
    expect(
      screen.getByText(
        "Screenshot showing you have followed Instagram @manjo.expo.",
      ),
    ).toBeInTheDocument();
  });

  /*
    The target is named by its LABEL, not by the words inside it. "Select
    screenshot" appears three times on this page; a reader tabbing onto the
    second one has to know which proof they are about to replace.
  */
  it("names the drop target after the proof it belongs to", () => {
    render(
      <ProofSlot
        label="2. Proof of Following @manjoindonesia"
        file={null}
        onPick={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: /2\. Proof of Following/ }),
    ).toBeInTheDocument();
  });
});
