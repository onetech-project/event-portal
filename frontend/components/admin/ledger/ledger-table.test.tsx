import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import type { Page } from "@/types/common/paging";
import type { LedgerEntry } from "@/types/points/admin";

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: mock(), push: mock(), replace: mock() }),
  // The table's search box and pager read the address too (FR-183). Mocking
  // only `useRouter` throws "Export named 'usePathname' not found" as an
  // UNHANDLED error in a NEIGHBOURING file rather than a failure here.
  usePathname: () => "/admin/ledger",
  useSearchParams: () => new URLSearchParams(),
}));

const { LedgerTable } = await import("./ledger-table");

afterEach(cleanup);

const entry = (over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  id: "e-1",
  email: "ada@example.com",
  username: "jive_04812345",
  source: "TENANT_SALE",
  delta: "20",
  balance_after: "120",
  reason: "",
  created_by: "Budi Santoso",
  created_at: "2026-09-02T10:00:00Z",
  tenant_name: "Kopi Kita",
  booth_name: "",
  applied_step_amount: "10000",
  applied_points_per_step: "10",
  ...over,
});

/** One page, as the API serves it — the shape `ServerDataTable` takes (FR-183). */
function page(items: LedgerEntry[]): Page<LedgerEntry> {
  return {
    items,
    page: 1,
    limit: 8,
    total: items.length,
    total_pages: items.length > 0 ? 1 : 0,
  };
}

describe("LedgerTable", () => {
  it("draws the six columns the design specifies, in order", () => {
    render(<LedgerTable entries={page([entry()])} query="" />);

    const headers = screen
      .getAllByRole("columnheader")
      .map((h) => h.textContent);
    expect(headers).toEqual([
      "Time",
      "Username",
      "Email",
      "Activity",
      "Created by",
      "Points",
    ]);
  });

  it("names the STAFF MEMBER under Created by, never the organisation", () => {
    /*
      FR-221. The design's placeholder for this column reads "+ VAPE SHOPPING",
      which is a tenant — and building that would drop the author FR-113
      requires every entry to name. The tenant and booth are not columns here at
      all: an organisation's own movements are read on its own page.
    */
    render(
      <LedgerTable
        entries={page([entry({ tenant_name: "Kopi Kita" })])}
        query=""
      />,
    );

    expect(screen.getByText("Budi Santoso")).toBeTruthy();
    expect(screen.queryByText("Kopi Kita")).toBeNull();
  });

  it("relabels all four sources, Story included", () => {
    render(
      <LedgerTable
        entries={page([
          entry(),
          entry({
            id: "e-2",
            source: "BOOTH_AWARD",
            applied_step_amount: null,
            applied_points_per_step: null,
          }),
          entry({
            id: "e-3",
            source: "ADMIN_ADJUSTMENT",
            applied_step_amount: null,
            applied_points_per_step: null,
          }),
          entry({
            id: "e-4",
            source: "VISITOR_SUBMISSION",
            created_by: null,
            applied_step_amount: null,
            applied_points_per_step: null,
          }),
        ])}
        query=""
      />,
    );

    expect(screen.getByText("Shopping")).toBeTruthy();
    expect(screen.getByText("Game")).toBeTruthy();
    expect(screen.getByText("Adjustment")).toBeTruthy();
    // Spec 029 FR-051: the source exists now, and so does its label.
    expect(screen.getByText("Story")).toBeTruthy();
    // No staff author: the row reads "Visitor" rather than a blank.
    expect(screen.getByText("Visitor")).toBeTruthy();
  });

  it("puts each row type's own second line under its activity, and NO OTHER row's", () => {
    /*
      THE ASSERTION THIS FILE EXISTS FOR (US6 scenarios 5 and 8).

      A sale shows the rule in force when its figure was produced; an adjustment
      shows the reason an admin typed; a booth award shows the label ALONE. All
      three on one page, because a second line rendered unconditionally looks
      completely correct against a fixture built from a single source — and that
      is the mistake this design invites.
    */
    render(
      <LedgerTable
        entries={page([
          entry({ id: "sale" }),
          entry({
            id: "award",
            source: "BOOTH_AWARD",
            applied_step_amount: null,
            applied_points_per_step: null,
          }),
          entry({
            id: "adj",
            source: "ADMIN_ADJUSTMENT",
            delta: "-5",
            reason: "Cashier keyed the wrong ticket",
            applied_step_amount: null,
            applied_points_per_step: null,
          }),
        ])}
        query=""
      />,
    );

    const rows = screen.getAllByRole("row").slice(1); // drop the header row
    expect(rows).toHaveLength(3);

    // The sale carries its rule (FR-104) and no reason.
    expect(within(rows[0]).getByText("10 per 10000")).toBeTruthy();

    // The booth award carries NEITHER — the label stands alone.
    expect(within(rows[1]).getByText("Game")).toBeTruthy();
    expect(within(rows[1]).queryByText(/per/)).toBeNull();

    // The adjustment carries its reason.
    expect(
      within(rows[2]).getByText("Cashier keyed the wrong ticket"),
    ).toBeTruthy();
    expect(within(rows[2]).queryByText(/per/)).toBeNull();
  });

  it("shows a negative delta in the brand accent, not as a refusal", () => {
    // A negative delta is an ordinary correction. Colouring it `destructive`
    // would tell an organiser something went wrong every time one is put right.
    render(
      <LedgerTable
        entries={page([
          entry({
            source: "ADMIN_ADJUSTMENT",
            delta: "-5",
            applied_step_amount: null,
            applied_points_per_step: null,
          }),
        ])}
        query=""
      />,
    );

    const points = screen.getByText("-5");
    expect(points.className).toContain("text-primary");
    expect(points.className).not.toContain("destructive");
  });

  it("carries NO control that writes and NO row action", () => {
    /*
      The absence IS the requirement (FR-221), and an absence nothing asserts is
      a regression waiting to be re-added. The only interactive things on this
      screen are the search box and the pager.
    */
    render(<LedgerTable entries={page([entry()])} query="" />);

    expect(screen.queryByRole("button", { name: /adjust/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /proof/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /proof/i })).toBeNull();

    const rows = screen.getAllByRole("row").slice(1);
    expect(within(rows[0]).queryByRole("button")).toBeNull();
  });

  it("says what fills the list when it is empty", () => {
    render(<LedgerTable entries={page([])} query="" />);

    expect(screen.getByText(/No movements yet/i)).toBeTruthy();
  });

  it("tells an admin what the search box matches", () => {
    // FR-174: a box that silently declines to match what an admin typed is
    // worse than one that never offered. It matches the handle and the address.
    render(<LedgerTable entries={page([entry()])} query="" />);

    expect(screen.getByPlaceholderText("Search by name or email")).toBeTruthy();
  });
});
