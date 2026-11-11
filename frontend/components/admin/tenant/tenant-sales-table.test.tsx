import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";
import type { Page } from "@/types/common/paging";
import type { TenantSale } from "@/types/points/admin";

const voidSale = vi.hoisted(() => vi.fn());
const proofsForEntry = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/admin/tenants/t1",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/services/points/void-sale", () => ({
  voidSale: (...args: unknown[]) => voidSale(...args),
}));

vi.mock("@/services/admin/ledger", () => ({
  proofsForEntry: (...args: unknown[]) => proofsForEntry(...args),
}));

const { TenantSalesTable } = await import("./tenant-sales-table");

afterEach(cleanup);
beforeEach(() => {
  voidSale.mockReset().mockResolvedValue({ status: "success" });
  // A COMPLETE `ProofLink`, not a partial one. The first version omitted `id`,
  // and React noticed before any assertion did: the carousel keys on it, so the
  // fixture was silently exercising a list with undefined keys — a shape the
  // API never returns.
  proofsForEntry.mockReset().mockResolvedValue({
    status: "success",
    proofs: [
      {
        id: "p1",
        url: "https://store/x",
        content_type: "image/png",
        expires_in_seconds: 300,
      },
    ],
  });
  toast.dismiss(); // Sonner's queue is module-global and outlives cleanup
});

const sale = (over: Partial<TenantSale> = {}): TenantSale => ({
  id: "s1",
  entry_id: "e1",
  created_at: "2026-09-04T10:00:00Z",
  amount: "320000.00",
  points: "250",
  email: "ada@example.com",
  username: "manjo_04812345",
  has_receipt: true,
  ...over,
});

function page(items: TenantSale[]): Page<TenantSale> {
  return {
    items,
    page: 1,
    limit: 20,
    total: items.length,
    total_pages: items.length > 0 ? 1 : 0,
  };
}

describe("TenantSalesTable", () => {
  it("shows each sale's own amount beside the points it awarded", async () => {
    render(<TenantSalesTable tenantID="t1" sales={page([sale()])} query="" />);

    const table = await screen.findByRole("table");
    expect(within(table).getByText(/320\.000/)).toBeInTheDocument();
    expect(within(table).getByText("+250")).toBeInTheDocument();
    expect(within(table).getByText("manjo_04812345")).toBeInTheDocument();
  });

  it("shows NO aggregate over amounts, which is what the amendment left standing", () => {
    /*
      Constitution Principle XI v8.0.0 admits a per-sale amount on this screen
      and nothing more. A total, a sum or an average here would make merchant
      revenue visible, which the principle still forbids — and since the
      protection is now the SHAPE of this screen rather than the absence of a
      column, this assertion is a real part of it rather than a formality.
    */
    const { container } = render(
      <TenantSalesTable
        tenantID="t1"
        sales={page([sale(), sale({ id: "s2", email: "bo@example.com" })])}
        query=""
      />,
    );

    expect(container.textContent).not.toMatch(
      /total|revenue|takings|sum|average/i,
    );
  });

  it("offers a receipt only for a sale that has one", async () => {
    render(
      <TenantSalesTable
        tenantID="t1"
        sales={page([sale({ has_receipt: false })])}
        query=""
      />,
    );

    // A dead button is worse than an honest absence: an operator may record a
    // sale without attaching anything.
    expect(screen.queryByRole("button", { name: /view receipt/i })).toBeNull();
    expect(screen.getByText(/no receipt/i)).toBeInTheDocument();
  });

  it("voids the row it was pressed on, naming the tenant and the sale", async () => {
    const user = userEvent.setup();
    render(
      <TenantSalesTable
        tenantID="t1"
        sales={page([sale(), sale({ id: "s2", username: "other_1" })])}
        query=""
      />,
    );

    await user.click(
      screen.getByRole("button", { name: /void the sale of other_1/i }),
    );

    // ASKS FIRST (FR-185). A void reverses points and the only way back is to
    // append another adjustment, so the bin icon must not act on one click.
    expect(voidSale).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: /yes, void it/i }),
    );

    expect(voidSale).toHaveBeenCalledTimes(1);
    // The row it was pressed on, not the first row on screen.
    expect(voidSale).toHaveBeenCalledWith("t1", "s2");
  });

  it("abandons the void when the dialog is cancelled", async () => {
    const user = userEvent.setup();
    render(<TenantSalesTable tenantID="t1" sales={page([sale()])} query="" />);

    await user.click(screen.getByRole("button", { name: /void the sale of/i }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /cancel/i }));

    expect(voidSale).not.toHaveBeenCalled();
  });

  it("toasts the API's refusal rather than swallowing it (FR-016b, amended 2026-09-24)", async () => {
    voidSale.mockResolvedValue({
      status: "error",
      message:
        "That sale has already been voided. Its points were reversed then.",
    });
    const user = userEvent.setup();
    render(
      <>
        <TenantSalesTable tenantID="t1" sales={page([sale()])} query="" />
        <Toaster />
      </>,
    );

    await user.click(screen.getByRole("button", { name: /void the sale of/i }));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: /yes, void it/i }),
    );

    // An admin who clicked twice must be told the first click worked (FR-184).
    expect(await screen.findByText(/already been voided/i)).toBeInTheDocument();
  });

  it("toasts a refusal that carries only a field error (FR-016b, amended 2026-09-24)", async () => {
    // No message, and a name no input here renders. This read the message alone
    // and showed nothing: the void was refused and the table looked unchanged.
    voidSale.mockResolvedValue({
      status: "error",
      fieldErrors: { sale_id: "That sale belongs to another tenant." },
    });
    const user = userEvent.setup();
    render(
      <>
        <TenantSalesTable tenantID="t1" sales={page([sale()])} query="" />
        <Toaster />
      </>,
    );

    await user.click(screen.getByRole("button", { name: /void the sale of/i }));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: /yes, void it/i }),
    );

    expect(
      await screen.findByText("That sale belongs to another tenant."),
    ).toBeInTheDocument();
  });

  it("labels the action VOID, not delete, because nothing is removed", async () => {
    render(<TenantSalesTable tenantID="t1" sales={page([sale()])} query="" />);

    const action = await screen.findByRole("button", {
      name: /void the sale of/i,
    });
    expect(action).toBeInTheDocument();
    // Principle XI: the sale and its ledger entry both survive a void. A label
    // promising deletion would describe something the system never does.
    expect(screen.queryByRole("button", { name: /delete/i })).toBeNull();
  });

  it("mints a receipt link only when asked, and opens it in a DIALOG (FR-094, FR-180)", async () => {
    /*
      THIS TEST ASSERTED `window.open` AND NOW ASSERTS A DIALOG.

      The receipt used to open in a new tab. A receipt is checked against the
      row beside it, and a tab takes the reader away from what they were
      comparing it to — so the assertion inverts. The half that did NOT change
      is the one that matters most: nothing is minted by RENDERING, only by
      asking, because a presigned read is time-limited and a link per row would
      expire before anyone clicked.
    */
    const opened = vi.fn();
    globalThis.window.open = opened as unknown as typeof window.open;
    const user = userEvent.setup();
    render(<TenantSalesTable tenantID="t1" sales={page([sale()])} query="" />);

    expect(proofsForEntry).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: /view receipt/i }));

    // Asked for by LEDGER ENTRY, which is the path FR-094 already established.
    expect(proofsForEntry).toHaveBeenCalledWith("e1");
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    // And no tab was opened — the whole point of the change.
    expect(opened).not.toHaveBeenCalled();
  });

  it("shows EVERY proof a sale carries, not just the first (FR-180)", async () => {
    /*
      The defect this pins. A sale may own several proofs and the API returns
      them all; an earlier version rendered `proofs[0]`, so a sale with two
      photos was indistinguishable from a sale with one and an admin settling a
      dispute could be reading partial evidence.
    */
    proofsForEntry.mockResolvedValue({
      status: "success",
      proofs: [
        {
          id: "p1",
          url: "https://store/1",
          content_type: "image/png",
          expires_in_seconds: 300,
        },
        {
          id: "p2",
          url: "https://store/2",
          content_type: "image/jpeg",
          expires_in_seconds: 300,
        },
      ],
    });
    const user = userEvent.setup();
    render(<TenantSalesTable tenantID="t1" sales={page([sale()])} query="" />);

    await user.click(screen.getByRole("button", { name: /view receipt/i }));
    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getAllByRole("img")).toHaveLength(2);
    // And the reader is TOLD there are two, before deciding they have seen
    // enough — a second image below the fold is not a disclosure.
    expect(within(dialog).getByText(/of 2/i)).toBeInTheDocument();
  });

  it("offers no paging for a single proof", async () => {
    const user = userEvent.setup();
    render(<TenantSalesTable tenantID="t1" sales={page([sale()])} query="" />);

    await user.click(screen.getByRole("button", { name: /view receipt/i }));
    const dialog = await screen.findByRole("dialog");

    // Dead arrows on a one-proof receipt invite a reader to hunt for a second.
    expect(
      within(dialog).queryByRole("button", { name: /previous/i }),
    ).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /next/i })).toBeNull();
  });

  it("toasts when a sale's proof is no longer stored", async () => {
    proofsForEntry.mockResolvedValue({ status: "success", proofs: [] });
    const user = userEvent.setup();
    render(
      <>
        <TenantSalesTable tenantID="t1" sales={page([sale()])} query="" />
        <Toaster />
      </>,
    );

    await user.click(screen.getByRole("button", { name: /view receipt/i }));

    // An empty dialog would read as a broken viewer rather than a missing file.
    expect(await screen.findByText(/no longer stored/i)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says something useful when the tenant has recorded nothing", () => {
    render(<TenantSalesTable tenantID="t1" sales={page([])} query="" />);

    expect(screen.getByText(/no sales recorded/i)).toBeInTheDocument();
  });
});
