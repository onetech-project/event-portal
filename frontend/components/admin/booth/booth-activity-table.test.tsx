import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import type { Page } from "@/types/common/paging";
import type { BoothAward } from "@/types/points/admin";

const reverseBoothAward = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  // The table's search box and pager read the address too (FR-183). Mocking
  // only `useRouter` throws "Export named 'usePathname' not found" as an
  // UNHANDLED error in a NEIGHBOURING file rather than a failure here, so it
  // never shows up in a `(fail)` grep of this file's output.
  usePathname: () => "/admin/booths/b1",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/services/points/reverse-booth-award", () => ({
  reverseBoothAward: (...args: unknown[]) => reverseBoothAward(...args),
}));

const { BoothActivityTable } = await import("./booth-activity-table");

afterEach(cleanup);
beforeEach(() => {
  reverseBoothAward.mockReset().mockResolvedValue({ status: "success" });
  refresh.mockReset();
  toast.dismiss(); // Sonner's queue is module-global and outlives cleanup
});

const award = (over: Partial<BoothAward> = {}): BoothAward => ({
  id: "a1",
  created_at: "2026-09-05T10:00:00Z",
  points: "250",
  email: "ada@example.com",
  username: "manjo_04812345",
  ...over,
});

/** One page, as the API serves it — the shape `ServerDataTable` takes (FR-183). */
function page(items: BoothAward[]): Page<BoothAward> {
  return {
    items,
    page: 1,
    limit: 20,
    total: items.length,
    total_pages: items.length > 0 ? 1 : 0,
  };
}

describe("BoothActivityTable", () => {
  it("lists ONE ROW PER AWARD, not one per visitor", async () => {
    /*
      The aggregation trap this pins (FR-188). `booth_ticket_awards` counts
      awards per ticket per period, so a per-visitor list would collapse three
      awards to one row with a count — and there would be no single award left
      for the remove action to point at. Same visitor, three awards, three rows.
    */
    render(
      <BoothActivityTable
        boothID="b1"
        query=""
        awards={page([
          award(),
          award({ id: "a2", points: "100" }),
          award({ id: "a3", points: "50" }),
        ])}
      />,
    );

    const table = await screen.findByRole("table");
    // The header row is a row too, hence four.
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(within(table).getByText("+250")).toBeInTheDocument();
    expect(within(table).getByText("+100")).toBeInTheDocument();
    expect(within(table).getByText("+50")).toBeInTheDocument();
  });

  it("shows the visitor's handle and address on each row", async () => {
    render(
      <BoothActivityTable boothID="b1" query="" awards={page([award()])} />,
    );

    const table = await screen.findByRole("table");
    expect(within(table).getByText("manjo_04812345")).toBeInTheDocument();
    expect(within(table).getByText("ada@example.com")).toBeInTheDocument();
  });

  it("names the visitor in the remove control's accessible name", async () => {
    // Otherwise a page of these is a page of identically-announced bins, and
    // the one thing a reader must be certain of before pressing is whose points
    // are about to move.
    render(
      <BoothActivityTable
        boothID="b1"
        query=""
        awards={page([award(), award({ id: "a2", username: "other_1" })])}
      />,
    );

    expect(
      await screen.findByRole("button", {
        name: "Remove the award for manjo_04812345",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove the award for other_1" }),
    ).toBeInTheDocument();
  });

  it("falls back to the address when a visitor has no handle", async () => {
    render(
      <BoothActivityTable
        boothID="b1"
        query=""
        awards={page([award({ username: "" })])}
      />,
    );

    // A control announced as "Remove the award for" and nothing else names
    // nobody, which is the failure the name exists to prevent.
    expect(
      await screen.findByRole("button", {
        name: "Remove the award for ada@example.com",
      }),
    ).toBeInTheDocument();
  });

  it("ASKS before removing, and removes the row it was pressed on", async () => {
    const user = userEvent.setup();
    render(
      <BoothActivityTable
        boothID="b1"
        query=""
        awards={page([award(), award({ id: "a2", username: "other_1" })])}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Remove the award for other_1" }),
    );

    // FR-185. The bin only SETS the pending row; the undo for a removal is yet
    // another ledger entry, so it must not fire on one click.
    expect(reverseBoothAward).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Yes, remove it" }),
    );

    expect(reverseBoothAward).toHaveBeenCalledTimes(1);
    // The row it was pressed on, not the first row on screen — and the booth
    // travels with it so the API can scope the lookup (FR-186).
    expect(reverseBoothAward).toHaveBeenCalledWith("b1", "a2");
  });

  it("tells the reader how many points and whose, before they confirm", async () => {
    const user = userEvent.setup();
    render(
      <BoothActivityTable
        boothID="b1"
        query=""
        awards={page([award({ points: "250", username: "manjo_04812345" })])}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: /remove the award for/i }),
    );
    const dialog = await screen.findByRole("dialog");

    // A confirmation that says only "are you sure?" asks the reader to trust
    // they pressed the right bin. This one restates the consequence.
    expect(dialog.textContent).toContain("250");
    expect(dialog.textContent).toContain("manjo_04812345");
    expect(dialog.textContent).toContain("deducts");
  });

  it("abandons the removal when the dialog is cancelled", async () => {
    const user = userEvent.setup();
    render(
      <BoothActivityTable boothID="b1" query="" awards={page([award()])} />,
    );

    await user.click(
      screen.getByRole("button", { name: /remove the award for/i }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(reverseBoothAward).not.toHaveBeenCalled();
  });

  it("never asks through `window.confirm`", async () => {
    /*
      THE REASON THIS ASSERTION EXISTS (FR-185).

      Playwright DISMISSES a native dialog by default, and the acceptance suite
      registers no `page.on("dialog")` handler anywhere. A guard built on
      `window.confirm` therefore cannot be clicked through by a browser test and
      cannot be proven to refuse either — it is untestable at the tier that
      matters. So the confirmation must be a real dialog in the document, and
      this pins the ABSENCE that keeps it that way.
    */
    const confirm = vi.fn(() => true);
    globalThis.window.confirm = confirm as unknown as typeof window.confirm;
    const user = userEvent.setup();
    render(
      <BoothActivityTable boothID="b1" query="" awards={page([award()])} />,
    );

    await user.click(
      screen.getByRole("button", { name: /remove the award for/i }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Yes, remove it" }),
    );

    expect(confirm).not.toHaveBeenCalled();
    expect(reverseBoothAward).toHaveBeenCalledTimes(1);
  });

  it("refetches the page once the removal succeeds", async () => {
    const user = userEvent.setup();
    render(
      <BoothActivityTable boothID="b1" query="" awards={page([award()])} />,
    );

    await user.click(
      screen.getByRole("button", { name: /remove the award for/i }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Yes, remove it" }),
    );

    // The row, the visitor's balance and the leaderboard all move together and
    // the server owns all three. Patching this table's own copy is how they
    // drift apart.
    expect(refresh).toHaveBeenCalled();
  });

  it("shows the API's refusal rather than swallowing it", async () => {
    reverseBoothAward.mockResolvedValue({
      status: "error",
      message:
        "That award has already been removed. Its points were reversed then.",
    });
    const user = userEvent.setup();
    render(
      <>
        <BoothActivityTable boothID="b1" query="" awards={page([award()])} />
        <Toaster />
      </>,
    );

    await user.click(
      screen.getByRole("button", { name: /remove the award for/i }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Yes, remove it" }),
    );

    // A second removal is refused by a UNIQUE index, not by this component
    // having looked first — so the API's own sentence is the only thing that
    // can tell an admin their first click worked (FR-186), now as a toast.
    expect(
      await screen.findByText(/already been removed/i),
    ).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("toasts a refusal that carries only a field error (FR-016b)", async () => {
    // No message, and a name nothing here renders. This read the message alone
    // and showed nothing — a refused removal looked like a bin that did nothing.
    // The bin renders no input for `award_id`, so `rendered: []` sends it to
    // the toast rather than an input.
    reverseBoothAward.mockResolvedValue({
      status: "error",
      fieldErrors: { award_id: "That award belongs to another booth." },
    });
    const user = userEvent.setup();
    render(
      <>
        <BoothActivityTable boothID="b1" query="" awards={page([award()])} />
        <Toaster />
      </>,
    );

    await user.click(
      screen.getByRole("button", { name: /remove the award for/i }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Yes, remove it" }),
    );

    expect(
      await screen.findByText("That award belongs to another booth."),
    ).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("shows NO awarded-point total anywhere on the surface (FR-124)", () => {
    /*
      Revised 2026-09-07: `BoothRow` lost its `points` field and no booth
      surface shows an awarded total any more. Each row carries its own figure
      and nothing sums them — an "awarded so far" line added here would be the
      regression, and it would look like a helpful summary rather than a rule
      broken.
    */
    const { container } = render(
      <BoothActivityTable
        boothID="b1"
        query=""
        awards={page([award(), award({ id: "a2", points: "100" })])}
      />,
    );

    expect(container.textContent).not.toMatch(
      /total|awarded so far|sum|average/i,
    );
  });

  it("uses BOOTH words, and does not claim to be a Super Admin view (FR-188)", () => {
    /*
      Three pieces of the Figma copy name the wrong organisation and the wrong
      role. Built as drawn, this card would tell an event Admin they are looking
      at a TENANT's team through a SUPER ADMIN's eyes — two false statements in
      one sentence, on a screen whose whole job is showing whose points moved.
    */
    const { container } = render(
      <BoothActivityTable boothID="b1" query="" awards={page([award()])} />,
    );

    expect(
      screen.getByRole("heading", { name: "Visitor activity" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Every award this booth has granted."),
    ).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/tenant/i);
    expect(container.textContent).not.toMatch(/super admin/i);
  });

  it("says what fills the list when the booth has awarded nothing", () => {
    render(<BoothActivityTable boothID="b1" query="" awards={page([])} />);

    // "No awards yet" alone reads as a failed load. Naming the role that fills
    // it tells an admin on day one that they are waiting on game masters.
    expect(
      screen.getByText(
        "No awards yet. They appear here as game masters credit visitors at this booth.",
      ),
    ).toBeInTheDocument();
  });

  it("offers a search box that names what to type into it", () => {
    render(
      <BoothActivityTable boothID="b1" query="ada" awards={page([award()])} />,
    );

    // It draws no visible label (FR-183), so the placeholder is the accessible
    // name — a box announced as nothing is a box a screen reader cannot use.
    // The role is `searchbox`, not `textbox`: `SearchParamInput` renders
    // `type="search"`, and querying for a textbox finds nothing at all.
    const box = screen.getByRole("searchbox", {
      name: "Search visitors by name or email",
    });
    expect(box).toHaveValue("ada");
  });
});
