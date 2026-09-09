import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock } from "bun:test";

import * as actualStaffService from "@/services/admin/staff";

import type { StaffRow } from "@/types/points/admin";

const deleteUser = mock(async () => ({ status: "success" as const }));
/*
  SPREAD THE REAL MODULE, never replace it — `mock.module` is PROCESS-WIDE, so a
  factory returning only this file's symbol deletes every other export for every
  other test file in the run.
*/
mock.module("@/services/admin/staff", () => ({
  ...actualStaffService,
  deleteUser,
}));

const { DeleteUserDialog } = await import("./delete-user-dialog");

afterEach(cleanup);

const user: StaffRow = {
  id: "u1",
  username: "budi_884201",
  email: "budi@example.com",
  phone: "",
  display_name: "Budi Santoso",
  role_id: 1,
  role_name: "Tenant",
  is_active: true,
  tenant_id: "t1",
  booth_id: null,
  assignment: "Kopi Kita",
  last_login_at: null,
  event_id: "e1",
  event_name: "JIVE",
  can_edit: true,
  can_delete: true,
};

describe("DeleteUserDialog", () => {
  /**
   * The design (node 1610-5384) draws a **Block** button under a title asking
   * "Delete User Account?" — two names for one action inside one dialog. FR-185
   * exists to stop exactly that, and the action settled on is deletion.
   */
  it("labels the confirm button Delete, never Block", () => {
    render(
      <DeleteUserDialog
        user={user}
        scope="admin"
        onDeleted={() => {}}
        onCancel={() => {}}
        onFailed={() => {}}
      />,
    );

    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Block" })).toBeNull();
  });

  /**
   * Named by USERNAME, which is unique (FR-009); a display name is not, so a
   * roster with two people called Budi would ask "delete Budi?" and mean either.
   */
  it("names the account by its username", () => {
    render(
      <DeleteUserDialog
        user={user}
        scope="admin"
        onDeleted={() => {}}
        onCancel={() => {}}
        onFailed={() => {}}
      />,
    );

    expect(screen.getByText("budi_884201")).toBeTruthy();
  });

  /** null closes it: the list owns the one piece of state. */
  it("renders nothing without a user", () => {
    render(
      <DeleteUserDialog
        user={null}
        scope="admin"
        onDeleted={() => {}}
        onCancel={() => {}}
        onFailed={() => {}}
      />,
    );

    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("reports the deletion once the action succeeds", async () => {
    const onDeleted = mock();
    render(
      <DeleteUserDialog
        user={user}
        scope="admin"
        onDeleted={onDeleted}
        onCancel={() => {}}
        onFailed={() => {}}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect(deleteUser).toHaveBeenCalledWith("u1", "admin");
    expect(onDeleted).toHaveBeenCalled();
  });
});
