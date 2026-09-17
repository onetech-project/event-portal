import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock } from "bun:test";

import type { ProofLink } from "@/types/points/admin";

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: mock(), replace: mock(), push: mock() }),
  usePathname: () => "/admin/tenants/t1",
  useSearchParams: () => new URLSearchParams(),
}));

const { ReceiptDialog } = await import("./receipt-dialog");

afterEach(cleanup);

const proof = (id: string): ProofLink => ({
  id,
  url: `https://store/${id}`,
  content_type: "image/png",
  expires_in_seconds: 300,
});

describe("ReceiptDialog", () => {
  it("is closed until an admin has asked for a receipt", () => {
    render(<ReceiptDialog proofs={null} onClose={() => {}} />);

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stays closed when the sale has no stored proof", () => {
    // An empty dialog reads as a broken viewer rather than a missing file, so
    // the caller reports the absence instead and this never opens.
    render(<ReceiptDialog proofs={[]} onClose={() => {}} />);

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the single proof without paging controls", async () => {
    render(<ReceiptDialog proofs={[proof("p1")]} onClose={() => {}} />);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByRole("img")).toHaveLength(1);
    // Dead arrows on a one-proof receipt invite a hunt for a second.
    expect(
      within(dialog).queryByRole("button", { name: /previous/i }),
    ).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /next/i })).toBeNull();
    expect(within(dialog).getByText(/the proof attached/i)).toBeInTheDocument();
  });

  it("shows EVERY proof, and says how many there are (FR-180)", async () => {
    /*
      The defect this exists for: a sale may own several proofs, and rendering
      only the first makes a partial record look complete. The COUNT matters as
      much as the images — a second photo below the fold that nobody is told
      about is not a disclosure.
    */
    render(
      <ReceiptDialog
        proofs={[proof("p1"), proof("p2"), proof("p3")]}
        onClose={() => {}}
      />,
    );

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByRole("img")).toHaveLength(3);
    expect(within(dialog).getByText(/proof 1 of 3/i)).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: /previous/i }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: /next/i }),
    ).toBeInTheDocument();
  });

  it("labels each image so the set is navigable without sight", async () => {
    render(
      <ReceiptDialog proofs={[proof("p1"), proof("p2")]} onClose={() => {}} />,
    );

    // "Proof N of M" since the viewer moved to `shared/proof-dialog.tsx`
    // (2026-09-16): one component now labels the till's receipts and Story
    // Management's screenshots, and it cannot call both a receipt.
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByAltText("Proof 1 of 2")).toBeInTheDocument();
    expect(within(dialog).getByAltText("Proof 2 of 2")).toBeInTheDocument();
  });

  it("offers a Close button in the footer as well as the header control", async () => {
    /*
      Node 2149-2459 draws BOTH: an X at the right of the header bar and a
      Close button in the footer. The footer one is the reachable target — the
      header X is 32px in a corner — and a dialog whose only dismiss is that
      corner is a dialog some people cannot close comfortably.
    */
    render(<ReceiptDialog proofs={[proof("p1")]} onClose={() => {}} />);

    const dialog = await screen.findByRole("dialog");
    const closes = within(dialog).getAllByRole("button", { name: /close/i });
    expect(closes.length).toBeGreaterThanOrEqual(2);
  });

  it("closes when the FOOTER button is pressed", async () => {
    /*
      Scoped to the footer slot, not "the last close button on screen". The
      first version did the latter and a mutation proved it worthless: delete
      the footer's button and the query simply found the header's X, which also
      closes — so the test passed while the thing it named was gone.
    */
    const onClose = mock();
    const user = userEvent.setup();
    const { container } = render(
      <ReceiptDialog proofs={[proof("p1")]} onClose={onClose} />,
    );

    const footer = document.querySelector('[data-slot="dialog-footer"]');
    expect(footer).not.toBeNull();
    await user.click(
      within(footer as HTMLElement).getByRole("button", { name: /close/i }),
    );

    expect(onClose).toHaveBeenCalled();
    expect(container).toBeDefined();
  });

  it("titles the dialog without a visible description for a single proof", async () => {
    // The design shows the title alone. The sentence is still in the
    // accessibility tree — `sr-only`, not deleted — so a screen reader is told
    // what the image is.
    render(<ReceiptDialog proofs={[proof("p1")]} onClose={() => {}} />);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Receipt")).toBeInTheDocument();
    const description = within(dialog).getByText(
      /the proof attached to this sale/i,
    );
    expect(description).toHaveClass("sr-only");
  });

  it("renders the presigned URL directly, never through the image optimiser", async () => {
    /*
      A presigned read is a time-limited credential for a PRIVATE object
      (FR-094). Routing it through `next/image` would have the server fetch and
      cache it, which is a public address for a private file — exactly what the
      requirement avoids. So the src must be the store URL verbatim.
    */
    render(<ReceiptDialog proofs={[proof("p1")]} onClose={() => {}} />);

    const image = within(await screen.findByRole("dialog")).getByRole("img");
    expect(image).toHaveAttribute("src", "https://store/p1");
  });
});
