import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock } from "bun:test";

import type { Page } from "@/types/common/paging";
import type { BoothRow } from "@/types/points/admin";

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: mock(), push: mock(), replace: mock() }),
  // The table's search, filter and pager read the address too (FR-188). Mocking
  // only `useRouter` throws "Export named 'usePathname' not found" as an
  // UNHANDLED error between tests rather than a test failure, which is why it
  // does not show up in a `(fail)` grep — and `mock.module` replaces the module
  // for the whole test PROCESS, so the file it breaks is a NEIGHBOUR of this one.
  usePathname: () => "/admin/booths",
  useSearchParams: () => new URLSearchParams(),
}));
// Both actions, for the same process-wide reason: the module is replaced
// wholesale, so exporting only what this file's subject reaches would hide
// `saveTenant` from whichever tenant spec happens to run after it.
mock.module("@/services/admin/organisation", () => ({
  saveBooth: mock(),
  saveTenant: mock(),
}));

/** One page, as the API serves it — the shape `ServerDataTable` takes (FR-188). */
function page(items: BoothRow[]): Page<BoothRow> {
  return {
    items,
    page: 1,
    limit: 20,
    total: items.length,
    total_pages: items.length > 0 ? 1 : 0,
  };
}

const { BoothList } = await import("./booth-list");

afterEach(cleanup);

/**
 * A booth that OVERRIDES everything it can, deliberately.
 *
 * Every figure FR-124 removes is present in the props this component is handed
 * — an award of 25, a limit of 2 per day, four staff — so the absence test
 * below is checking a rendering decision rather than a fixture that happens to
 * have nothing to show.
 */
const booth = (over: Partial<BoothRow> = {}): BoothRow => ({
  id: "b1",
  name: "Ring Toss",
  code: "ring",
  is_active: true,
  staff_count: 4,
  // `award` is the value IN FORCE, so an override of 25 makes it 25. Setting
  // only the override would be a row the API cannot produce.
  award: "25",
  award_override: "25",
  award_limit: 2,
  award_limit_mode: "FIXED",
  award_period: "DAY",
  ...over,
});

describe("BoothList", () => {
  it("shows a booth's identity and a way in", async () => {
    render(<BoothList booths={page([booth()])} query="" status={undefined} />);

    const table = await screen.findByRole("table");
    // TWICE, deliberately: once in the cell, and once inside the link as
    // screen-reader-only text. Eight "View" links that all announce themselves
    // as just "View" are eight identical links to a screen reader, so each one
    // names its booth.
    expect(within(table).getAllByText("Ring Toss")).toHaveLength(2);
    expect(within(table).getByText("ring")).toBeInTheDocument();
    expect(
      within(table).getByRole("link", { name: /view ring toss/i }),
    ).toHaveAttribute("href", "/admin/booths/b1");
  });

  it("shows NO award, NO limit and NO awarded-point total (FR-124)", async () => {
    /*
      The rule this pins, and the reason it is a test rather than a comment.

      The screen this replaced put the award in force, the limit with its period
      and the booth's accumulated points on every row. All three are withdrawn:
      the total because no booth surface renders one at all, the other two
      because "10, inherited" and "10, set here" render identically as a number,
      so a column of numbers cannot say the thing an admin needs to know. The
      detail header carries a flag for the fact of an override and the editor
      carries the values.

      Written as an absence because that is what regresses. Adding a column back
      is a one-line change that looks like an improvement, and nothing else in
      the suite would notice — so it has to fail here first.
    */
    render(<BoothList booths={page([booth()])} query="" status={undefined} />);

    const table = await screen.findByRole("table");
    // The award in force, and its override — the same number twice over.
    expect(within(table).queryByText("25")).toBeNull();
    // The limit, and the staff count that used to sit beside the code.
    expect(within(table).queryByText("2")).toBeNull();
    expect(within(table).queryByText("4")).toBeNull();
    // And no column that could be about to carry one of them.
    expect(table.textContent).not.toMatch(/award/i);
    expect(table.textContent).not.toMatch(/limit/i);
    expect(table.textContent).not.toMatch(/points/i);
    expect(table.textContent).not.toMatch(/daily/i);
    expect(table.textContent).not.toMatch(/staff/i);
  });

  it("offers a status filter beside the search, defaulting to all", async () => {
    /*
      FR-188. The DEFAULT is the assertion that matters: filtering narrows from
      everything. An "active only" default would make a booth vanish from the
      page an admin lands on the moment it is deactivated, reappearing only if
      they noticed a filter they never set — and a deactivated booth is exactly
      the row someone is hunting for when a game master reports that an award
      will not go through.
    */
    render(<BoothList booths={page([booth()])} query="" status={undefined} />);

    /*
      By ROLE, not by label. Two things answer to /status/i on this screen: the
      trigger's accessible name — derived from the `status` parameter, since the
      filter draws no visible label — and the table's Status COLUMN HEADER,
      which is itself evidence the filter and the badge column belong together.
      A label query matches both and reports an ambiguity that is not a defect.
    */
    const filter = await screen.findByRole("combobox", { name: /status/i });

    // Base UI renders the raw VALUE of the selected item unless `Select.Value`
    // is handed a function, in a real browser as much as here, so the sentinel
    // showing through would be the defect rather than the environment. What is
    // checked is the words an operator actually sees.
    expect(filter).toHaveTextContent("All statuses");
    expect(filter).not.toHaveTextContent(/\bactive\b/i);
    expect(filter).not.toHaveTextContent(/\binactive\b/i);
  });

  it("shows the filter the address asked for", async () => {
    render(<BoothList booths={page([booth()])} query="" status="inactive" />);

    expect(
      await screen.findByRole("combobox", { name: /status/i }),
    ).toHaveTextContent(/inactive/i);
  });

  it("badges every booth's status, in BOTH directions (FR-188)", async () => {
    /*
      The screen this replaced hung a "(deactivated)" suffix beside the name,
      which said nothing at all for an active booth — a list of running
      activities carried no status information, and "active" was
      indistinguishable from "the column failed to render". Both states are now
      badged, so the column is readable down its length, which is how a list is
      actually used.
    */
    const { rerender } = render(
      <BoothList
        booths={page([booth({ is_active: false })])}
        query=""
        status=""
      />,
    );
    expect(await screen.findByText("Inactive")).toBeInTheDocument();
    expect(screen.queryByText("Active")).toBeNull();

    rerender(
      <BoothList
        booths={page([booth({ is_active: true })])}
        query=""
        status=""
      />,
    );
    expect(await screen.findByText("Active")).toBeInTheDocument();
    expect(screen.queryByText("Inactive")).toBeNull();
  });

  it("offers to add a booth, and opens the form", async () => {
    render(<BoothList booths={page([booth()])} query="" status={undefined} />);

    await userEvent.click(screen.getByRole("button", { name: /add booth/i }));

    /*
      A MODAL, which is why the "Add booth" button is asserted ABSENT rather
      than still reachable: a modal deliberately makes the page behind inert, so
      that button leaves the accessibility tree while the dialog is open, and
      asserting it is still there would be asserting the modal is broken.

      What is checked is the pair that matters: the dialog opens, and the button
      comes back when it closes — which is what makes the form MOUNTED while
      creating rather than kept alive with `open={false}`. A form kept alive
      between openings would offer the second booth whatever was typed for the
      first.
    */
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeInTheDocument();

    /*
      FR-188's copy rule, checked from the list's side because this is where the
      dialog is opened from. The Figma design labels the name field "Tenant
      Booth" and titles the surrounding screen "Tenant Management"; both are
      tenant text left inside a booth screen, and neither is built. Asserting
      the WORD is absent catches the label, the title and the description
      together, and catches a fourth one nobody has written yet.
    */
    expect(dialog.textContent).not.toMatch(/tenant/i);

    await userEvent.click(
      within(dialog).getByRole("button", { name: /cancel/i }),
    );
    expect(
      await screen.findByRole("button", { name: /add booth/i }),
    ).toBeInTheDocument();
  });

  it("says something useful when there are no booths", () => {
    render(<BoothList booths={page([])} query="" status={undefined} />);

    expect(screen.getByText(/no booths yet/i)).toBeInTheDocument();
    // The TABLE stays and the message sits in it — `DataTable`'s convention,
    // and the better one: the column headers remain visible, so a reader can
    // see what would have been there. Only the data rows are absent.
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(2);
  });
});
