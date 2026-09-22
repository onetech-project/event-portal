import { createColumnHelper } from "@tanstack/react-table";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { identityColumns } from "./identity-columns";
import type { DataTableFeatures } from "./features";

/**
 * The visitor identity pair — the avatar-and-username cell and the email beside
 * it — as four admin tables all draw it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Leaderboard, Visitor History, Booth Activity and Tenant Sales each carried a
 * byte-identical copy of these two column definitions. Four copies of a cell is
 * how four tables end up rendering the same visitor differently, and the
 * initials fallback is exactly the kind of detail that gets fixed in one.
 *
 * Tested here through the definitions' own render functions rather than through
 * a mounted table: the thing worth pinning is what a cell puts on screen, and a
 * table around it would be scaffolding that proves nothing extra.
 * ─────────────────────────────────────────────────────────────────────────────
 */
type Row = { username: string; email: string };

const column = createColumnHelper<DataTableFeatures, Row>();

/**
 * Renders a definition's cell for one row, the way the table would.
 *
 * The cast is to `unknown` first because a real cell context carries the table,
 * the column and the value accessors too; these cells read `row.original` and
 * nothing else, so a stub of exactly that is what the test supplies.
 */
function renderCell(index: 0 | 1, original: Row) {
  const def = identityColumns(column)[index] as unknown as {
    cell: (ctx: { row: { original: Row } }) => React.ReactNode;
  };
  return render(<>{def.cell({ row: { original } })}</>);
}

describe("the visitor identity columns", () => {
  it("heads the pair the way every table that uses it does", () => {
    const [username, email] = identityColumns(column) as unknown as {
      header: string;
    }[];

    expect(username.header).toBe("Username");
    expect(email.header).toBe("Email");
  });

  it("shows the username beside its initials", () => {
    renderCell(0, { username: "Budi Santoso", email: "budi@example.com" });

    expect(screen.getByText("Budi Santoso")).toBeTruthy();
    expect(screen.getByText("BS")).toBeTruthy();
  });

  it("falls back to the email for initials when there is no username", () => {
    renderCell(0, { username: "", email: "rahmat@example.com" });

    // The fallback is what keeps the avatar from rendering as an empty disc for
    // a visitor who has not named themselves yet. Two characters, not one — a
    // single letter in the circle reads as an error rather than an initial.
    expect(screen.getByText("RA")).toBeTruthy();
  });

  it("marks the avatar decorative so it is not read out twice", () => {
    const { container } = renderCell(0, {
      username: "Budi Santoso",
      email: "budi@example.com",
    });

    expect(container.querySelector("[aria-hidden]")).not.toBeNull();
  });

  it("shows the email in its own column", () => {
    renderCell(1, { username: "Budi Santoso", email: "budi@example.com" });

    expect(screen.getByText("budi@example.com")).toBeTruthy();
  });
});
