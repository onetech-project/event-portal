import type { ColumnHelper } from "@tanstack/react-table";

import { initialsOf } from "@/lib/points/visitor-name";

import type { DataTableFeatures } from "./features";

/**
 * The visitor identity pair every admin list leads with: the avatar-and-username
 * cell, and the email beside it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FOUR TABLES CARRIED A BYTE-IDENTICAL COPY OF THIS.
 *
 * Leaderboard, Visitor History, Booth Activity and Tenant Sales each spelled out
 * the same two `column.accessor` blocks — the same disc, the same ring, the same
 * `username || email` fallback. That is how four screens end up showing the same
 * visitor four slightly different ways: a fix lands in the one that was open.
 *
 * It is a FACTORY over the caller's own column helper rather than a pair of
 * constants, because the helper is typed to each table's row and a shared
 * constant would have to erase that. The row only has to carry a username and
 * an email; everything else about it stays the caller's business.
 *
 * Not a component: these are column DEFINITIONS, and the tables that spread them
 * decide what comes after. `lib/` rather than `components/` for the same reason
 * — nothing here renders on its own.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function identityColumns<
  TRow extends { username: string; email: string },
>(column: ColumnHelper<DataTableFeatures, TRow>) {
  return [
    // An accessor FUNCTION with an explicit id, not the `"username"` key form
    // the four copies used. A key is typed `DeepKeys<TData>`, which TypeScript
    // cannot resolve for a row type that is still generic here; the function
    // form infers cleanly and needs no cast. The id is what the table keys a
    // column by, so naming it keeps these columns identical to what they
    // replaced.
    column.accessor((row) => row.username, {
      id: "username",
      header: "Username",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="flex items-center gap-3">
          <span
            aria-hidden
            className="flex size-8 shrink-0 items-center justify-center rounded-full border border-primary/20 bg-primary/10 text-xs font-bold text-primary"
          >
            {initialsOf(row.original.username || row.original.email)}
          </span>
          <span className="truncate font-medium">{row.original.username}</span>
        </span>
      ),
    }),
    column.accessor((row) => row.email, {
      id: "email",
      header: "Email",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="truncate text-muted-foreground">
          {row.original.email}
        </span>
      ),
    }),
  ];
}
