import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { ProofDialog, type ProofSlide } from "./proof-dialog";

afterEach(cleanup);

const slide = (key: string, caption?: string): ProofSlide => ({
  key,
  url: `https://store.example/${key}`,
  caption,
});

function open(slides: ProofSlide[], extra: Record<string, unknown> = {}) {
  render(
    <ProofDialog
      open
      slides={slides}
      title="Receipt"
      description="The proof attached to this sale."
      onClose={mock()}
      {...extra}
    />,
  );
}

/**
 * The viewer two audiences share (spec 027 FR-180, spec 029 FR-066).
 *
 * It was `tenant/receipt-dialog.tsx` until 2026-09-16, when Story Management
 * needed the same carousel. These assertions are the ones that made it worth
 * extracting rather than copying: EVERY image rather than the first, and a
 * reader told how many there are.
 */
describe("ProofDialog", () => {
  it("stays shut with nothing to show", () => {
    render(
      <ProofDialog
        open={false}
        slides={[]}
        title="Receipt"
        description="…"
        onClose={mock()}
      />,
    );

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows EVERY image, and says how many there are", async () => {
    /*
      THE ASSERTION THIS COMPONENT EXISTS FOR. The till's dialog once rendered
      `proofs[0]` and discarded the rest, so a sale with two photographs looked
      identical to one with a single photograph — an admin settling a dispute
      could be reading partial evidence with nothing on screen to say more
      existed.
    */
    open([slide("a"), slide("b"), slide("c")]);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByRole("img")).toHaveLength(3);
    expect(within(dialog).getByText("Proof 1 of 3")).toBeInTheDocument();
    // Somewhere to go, so the controls are there.
    expect(
      within(dialog).getByRole("button", { name: /previous/i }),
    ).toBeInTheDocument();
  });

  it("keeps the paging controls INSIDE the frame", async () => {
    /*
      shadcn hangs its arrows 48px outside the carousel (`-left-12`), which is
      right for a carousel on a page and wrong for one in a dialog: this dialog
      is `overflow-hidden` and only as wide as its content, so both controls
      were clipped away entirely and a three-proof set looked like a one-proof
      set with a counter.
    */
    open([slide("a"), slide("b")]);

    const dialog = await screen.findByRole("dialog");
    for (const name of [/previous/i, /next/i]) {
      const control = within(dialog).getByRole("button", { name });
      expect(control.className).not.toContain("-left-12");
      expect(control.className).not.toContain("-right-12");
    }
  });

  it("gives every slide the same height, so the arrows do not move", async () => {
    // Proofs are a receipt in portrait and a screenshot in whatever a phone
    // took. Slides sized to their own image made the dialog jump on every
    // press and put the arrows — which centre on the content's height —
    // somewhere other than the middle of the picture.
    open([slide("a"), slide("b")]);

    const dialog = await screen.findByRole("dialog");
    const slides = dialog.querySelectorAll('[data-slot="carousel-item"]');
    expect(slides).toHaveLength(2);
    for (const item of slides) {
      expect(item.className).toContain("items-center");
      expect(item.className).toMatch(/h-\[60vh\]/);
    }
  });

  it("offers no paging controls for a single image", async () => {
    // A pair of dead arrows invites a reader to look for a second proof.
    open([slide("only")]);

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).queryByRole("button", { name: /previous/i }),
    ).toBeNull();
    expect(
      within(dialog).getByAltText("The proof attached to this sale."),
    ).toBeInTheDocument();
  });

  it("labels each image with its caption where the set is mixed", async () => {
    // Story Management's three proofs are three DIFFERENT things, and a reader
    // checking a follow against a story has to know which they are looking at.
    open([slide("a", "Event account"), slide("b", "Story")]);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByAltText("Event account")).toBeInTheDocument();
    expect(within(dialog).getByAltText("Story")).toBeInTheDocument();
  });

  it("shows a shell while the links are still being fetched", async () => {
    // A caller that mints presigned links on open has nothing to draw yet. A
    // box where the image will be keeps the dialog from jumping when it lands.
    open([], { loading: true });

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("img")).toBeNull();
    expect(dialog.querySelector(".animate-pulse")).not.toBeNull();
  });

  it("says so when the images could not be opened", async () => {
    open([], { failure: "The proofs could not be opened. Please try again." });

    expect(await screen.findByText(/could not be opened/i)).toBeInTheDocument();
  });

  it("renders the presigned URL directly, never through the image optimiser", async () => {
    // The source expires; `next/image` would fetch and cache it server-side,
    // which is caching a private object behind a public address (FR-094).
    open([slide("a")]);

    const image = await screen.findByRole("img");
    expect(image.getAttribute("src")).toBe("https://store.example/a");
  });

  it("closes from the footer button as well as the header control", async () => {
    const onClose = mock();
    render(
      <ProofDialog
        open
        slides={[slide("a")]}
        title="Receipt"
        description="…"
        onClose={onClose}
      />,
    );

    const dialog = await screen.findByRole("dialog");
    const closers = within(dialog).getAllByRole("button", { name: /close/i });
    expect(closers.length).toBeGreaterThan(1);
    await userEvent.click(closers[closers.length - 1]!);

    expect(onClose).toHaveBeenCalled();
  });
});
