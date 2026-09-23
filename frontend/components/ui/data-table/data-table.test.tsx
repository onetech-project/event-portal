import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createColumnHelper } from "@tanstack/react-table";

import DataTable from "./data-table";
import { type DataTableFeatures } from "@/lib/data-table/features";

afterEach(cleanup);

type Row = { name: string };
const column = createColumnHelper<DataTableFeatures, Row>();

const columns = column.columns([
  column.accessor("name", {
    header: "Name",
    cell: ({ row }) => row.original.name,
  }),
  column.display({
    id: "loose",
    header: "Loose",
    cell: () => <span>scrolls</span>,
  }),
  column.display({
    id: "actions",
    header: "Actions",
    meta: { frozen: true },
    cell: () => <button type="button">Edit</button>,
  }),
]);

function renderTable() {
  return render(
    <DataTable columns={columns} data={[{ name: "Regular" }]} hidePagination />,
  );
}

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * A COLUMN OPTS IN; THE SHELL DOES NOT DECIDE FOR IT (FR-257).
 *
 * BOTH halves are asserted, and the second is the one that matters: a shell that
 * froze EVERY column would satisfy "the actions column is sticky" and be wrong —
 * every other column has to keep scrolling or there is nothing to scroll.
 * ═══════════════════════════════════════════════════════════════════════════════
 */
describe("DataTable frozen columns", () => {
  it("freezes a column that declares it, in the head and the body", () => {
    const { container } = renderTable();

    const head = [...container.querySelectorAll("th")].find(
      (th) => th.textContent?.trim() === "Actions",
    );
    const cell = screen.getByRole("button", { name: "Edit" }).closest("td");

    expect(head?.className).toContain("sticky");
    expect(cell?.className).toContain("sticky");
  });

  it("leaves a column that does not declare it scrolling", () => {
    const { container } = renderTable();

    const loose = [...container.querySelectorAll("th")].find(
      (th) => th.textContent?.trim() === "Loose",
    );
    const name = [...container.querySelectorAll("th")].find(
      (th) => th.textContent?.trim() === "Name",
    );

    expect(loose?.className).not.toContain("sticky");
    expect(name?.className).not.toContain("sticky");
  });

  /**
   * A transparent sticky cell lets the columns it is meant to float over read
   * straight through it. The two rows do not share a background: the header
   * carries `bg-card`, the body sits on the container's `bg-background`.
   */
  it("gives the frozen cells their own opaque backgrounds", () => {
    const { container } = renderTable();

    const head = [...container.querySelectorAll("th")].find(
      (th) => th.textContent?.trim() === "Actions",
    );
    const cell = screen.getByRole("button", { name: "Edit" }).closest("td");

    expect(head?.className).toContain("bg-card");
    expect(cell?.className).toContain("bg-background");
  });

  /**
   * The table is `w-full`, so when its columns do not fill the width the
   * browser shares the slack between ALL of them — the frozen one included,
   * which then carries a band of empty space beside its buttons. `w-px` is the
   * table-layout idiom for "as narrow as the content allows": a cell never
   * renders below its min-content width, so it cannot clip, and it takes none
   * of the slack. The other columns must NOT carry it, or they would all
   * collapse to their content and the slack would have nowhere to go.
   */
  it("sizes the frozen column to its content, and only that column", () => {
    const { container } = renderTable();

    const heads = [...container.querySelectorAll("th")];
    const frozenHead = heads.find((th) => th.textContent?.trim() === "Actions");
    const cell = screen.getByRole("button", { name: "Edit" }).closest("td");

    expect(frozenHead?.className.split(" ")).toContain("w-px");
    expect(cell?.className.split(" ")).toContain("w-px");
    for (const th of heads.filter((th) => th !== frozenHead)) {
      expect(th.className.split(" ")).not.toContain("w-px");
    }
  });
});
