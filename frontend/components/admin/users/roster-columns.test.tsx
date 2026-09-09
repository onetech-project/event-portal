import { describe, expect, it, mock } from "bun:test";

import { columnsFor } from "./roster-columns";

/**
 * The roster's table shape (spec 027 FR-191).
 *
 * Asserted as a COLUMN LIST rather than through a render, because that is what
 * this module is: the surface's own test already renders the rows and reads the
 * cells. What cannot be seen there is the order, or the fact that exactly one
 * column differs between the two permission sets — a second Super Admin-only
 * column added by hand would pass every rendering assertion.
 */

/** The columns' ids, flattened out of the grouped definition. */
function idsOf(superAdmin: boolean): string[] {
  return columnsFor(superAdmin, mock(), mock()).map(
    (column) =>
      (column as { accessorKey?: string; id?: string }).accessorKey ??
      (column as { id?: string }).id ??
      "",
  );
}

describe("columnsFor", () => {
  it("draws the roster in the order the design does", () => {
    expect(idsOf(false)).toEqual([
      "display_name",
      "username",
      "role_name",
      "assignment",
      "email",
      "phone",
      "last_login_at",
      "is_active",
      "actions",
    ]);
  });

  /**
   * FR-191: the EVENT column is the ONE structural difference between the two
   * renderings. An Admin's list is single-event by definition, so carrying it
   * there would be a column with one value repeated down it.
   */
  it("adds the event column, and only that, for a super admin", () => {
    const admin = idsOf(false);
    const superAdmin = idsOf(true);

    expect(superAdmin.filter((id) => !admin.includes(id))).toEqual([
      "event_name",
    ]);
    expect(superAdmin.indexOf("event_name")).toBe(admin.indexOf("email"));
  });
});
