"use client";

import { useTransition } from "react";

import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { useFormErrors } from "@/hooks/useFormErrors";
import { deleteUser, type UserScope } from "@/services/admin/staff";
import type { StaffRow } from "@/types/points/admin";

/**
 * The delete confirmation (design node 1610-5384; spec 027 FR-185, FR-192).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE CONFIRM BUTTON READS "DELETE". THE DESIGN DRAWS "BLOCK", AND IT IS WRONG.
 *
 * Node 1610-5384 puts a **Block** button under a title asking "Delete User
 * Account?" — two names for one action inside one dialog. FR-185's
 * one-shared-dialog rule exists to stop exactly that, and the action settled on
 * 2026-09-08 is deletion.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * It names the account by USERNAME, not display name: the username is unique
 * (FR-009) and the display name is not, so a roster with two people called Budi
 * would otherwise ask "delete Budi?" and mean either.
 *
 * REUSES FR-185's one shared dialog. A second confirmation component for the
 * same job is what that requirement exists to prevent.
 *
 * A REFUSED DELETE IS SHOWN IN THIS DIALOG, which is still open when it arrives
 * (FR-016b, 2026-09-17). It used to go to the roster through `onFailed` and sit
 * on the page behind the backdrop.
 */
export function DeleteUserDialog({
  user,
  scope,
  onDeleted,
  onCancel,
}: Readonly<{
  /** null closes it. The dialog owns no open state of its own. */
  user: StaffRow | null;
  scope: UserScope;
  onDeleted: () => void;
  onCancel: () => void;
}>) {
  const [pending, startTransition] = useTransition();
  // No input here, so nothing is placed: the whole refusal is the alert.
  const errors = useFormErrors({ rendered: [] });

  const confirm = () => {
    if (!user) return;
    startTransition(async () => {
      errors.clear();
      const outcome = await deleteUser(user.id, scope);
      if (outcome.status === "success") {
        onDeleted();
        return;
      }
      errors.apply(outcome);
    });
  };

  // Mounted permanently — `user === null` closes it — so the refusal is
  // forgotten on the way out, or the next account's confirmation would open
  // carrying this one's.
  const cancel = () => {
    errors.clear();
    onCancel();
  };

  return (
    <ConfirmDestructiveDialog
      open={user !== null}
      title="Delete user account?"
      description={
        <>
          Delete <strong>{user?.username}</strong>? They&rsquo;ll lose access to
          the dashboard and all permissions.
        </>
      }
      confirmLabel="Delete"
      pendingLabel="Deleting…"
      pending={pending}
      error={errors.unplaced}
      onConfirm={confirm}
      onCancel={cancel}
    />
  );
}
