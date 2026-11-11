import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";
import * as actualStaffService from "@/services/admin/staff";

import type { StaffRow } from "@/types/points/admin";

/*
  Typed as the service's own result, so a FAILURE implementation type-checks —
  inferred from the success shape, Bun pins the mock to it.
*/
const deleteUser = vi.hoisted(() =>
  vi.fn(async (): ReturnType<typeof actualStaffService.deleteUser> => ({
    status: "success",
  })),
);
/*
  SPREAD THE REAL MODULE, never replace it — `mock.module` is PROCESS-WIDE, so a
  factory returning only this file's symbol deletes every other export for every
  other test file in the run.
*/
vi.mock("@/services/admin/staff", async () => {
  const actual = await vi.importActual<typeof actualStaffService>(
    "@/services/admin/staff",
  );
  return {
    ...actual,
    deleteUser,
  };
});

const { DeleteUserDialog } = await import("./delete-user-dialog");

afterEach(cleanup);
beforeEach(() => {
  toast.dismiss(); // Sonner's queue is module-global and outlives cleanup
});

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
  event_name: "MANJO",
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
      />,
    );

    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("reports the deletion once the action succeeds", async () => {
    const onDeleted = vi.fn();
    render(
      <DeleteUserDialog
        user={user}
        scope="admin"
        onDeleted={onDeleted}
        onCancel={() => {}}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect(deleteUser).toHaveBeenCalledWith("u1", "admin");
    expect(onDeleted).toHaveBeenCalled();
  });

  /*
    A REFUSED DELETE IS TOASTED, WHILE THE DIALOG THAT ASKED STAYS OPEN
    (FR-016b, amended 2026-09-24). It used to be handed to the roster through
    `onFailed`, which rendered it behind this dialog's backdrop; then it moved
    into an alert inside the dialog itself. A field error arrives with no
    message beside it, and there is no input here to carry one — so the toast
    must.
  */
  it("toasts a refused delete and leaves the dialog open", async () => {
    deleteUser.mockImplementationOnce(async () => ({
      status: "error",
      fieldErrors: { id: "That account authored sales and cannot be deleted." },
    }));
    const onDeleted = vi.fn();
    render(
      <>
        <DeleteUserDialog
          user={user}
          scope="admin"
          onDeleted={onDeleted}
          onCancel={() => {}}
        />
        <Toaster />
      </>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect(
      await screen.findByText(
        "That account authored sales and cannot be deleted.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onDeleted).not.toHaveBeenCalled();
  });
});
