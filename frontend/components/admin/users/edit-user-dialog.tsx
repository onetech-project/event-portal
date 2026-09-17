"use client";

import { RefreshCw } from "lucide-react";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { GeneratedPasswordControl } from "@/components/shared/generated-password-control";
import { PhoneInput } from "@/components/shared/phone-input";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useFormErrors } from "@/hooks/useFormErrors";
import { updateUser, type UserScope } from "@/services/admin/staff";
import { proposePassword } from "@/lib/admin/propose-password";
import type { StaffRow } from "@/types/points/admin";

import { ROLE_GAME_MASTER, ROLE_TENANT } from "@/lib/admin/roles";

import { RoleAssignmentFields } from "./role-assignment-fields";

/**
 * Edit one account (design nodes 2210-2783 and 2210-3155; spec 027 FR-195).
 *
 * FOUR CONTROLS AND NOTHING ELSE: the username, the phone, the role, and the
 * password control. Full name and email are not editable here, per the design
 * and the direction that fixed this form's fields. The accepted consequence is
 * that a display name mistyped at creation is corrected by deleting the account
 * and making another — recorded in FR-195 rather than discovered later.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE IDENTIFIER FIELD IS ALWAYS "USERNAME", FOR EVERY ROLE.
 *
 * Research decision 8 made it conditional — a Username field for four roles, an
 * Email field for the Super Admin — and was SUPERSEDED the same day by FR-007,
 * which put every role on a username. There is one identifier now and no branch
 * to render.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * "Generate New Password" only PROPOSES (FR-196). The value is shown with copy
 * and regenerate controls and is not applied until Save Changes; Cancel discards
 * it and ends no session. That is the only reading under which Cancel is honest
 * — applying on Generate would lock a user out of an account the admin backed
 * out of changing.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE CONTROL IS THE CREATE WIZARD'S, AND SO IS ITS RULE (FR-196, 2026-09-15).
 *
 * This dialog drew its own until then — a readonly input, a "Generate another"
 * link, a private warning — and NO copy control, though FR-196 required one. It
 * now renders `GeneratedPasswordControl`, the value, reroll, copy and warning the
 * wizard and the profile page share, so the one sentence that must not drift
 * cannot drift here either.
 *
 * SAVE WAITS FOR THE PASSWORD TO BE TAKEN. Saving applies it at once (FR-051)
 * and it is never shown again, so a password saved but never taken locks the
 * user out until a second reset — the failure the wizard's Next gate exists
 * for. A REFUSED copy counts as taken, as it does there: the value is still on
 * screen to select by hand. Rerolling re-locks, or the account would get the
 * new password while the admin held the old. An edit that proposes nothing is
 * never gated.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A REFUSAL IS SHOWN HERE, INSIDE THE DIALOG (FR-016b, 2026-09-17). An
 * `onFailed` prop used to hand it to the roster, which rendered it on the page
 * behind this dialog — under the backdrop, so a Save refused because another
 * admin had deleted the account left the dialog open with nothing in it
 * changed. Only a save leaves the dialog now.
 */
export function EditUserDialog({
  user,
  scope,
  onSaved,
  onCancel,
}: Readonly<{
  /** null closes it. The dialog owns no open state of its own. */
  user: StaffRow | null;
  scope: UserScope;
  onSaved: (password?: string) => void;
  onCancel: () => void;
}>) {
  /*
    ─────────────────────────────────────────────────────────────────────────
    SEEDED FROM THE ROW, AND THE CALLER MUST REMOUNT THIS PER USER.

    `useState(initial)` reads its argument on the FIRST render only. This dialog
    is mounted permanently — `user === null` is what closes it — so every field
    initialised from `null` once and then ignored the row that arrived when an
    admin pressed Edit. The form opened EMPTY, which read as "this account has no
    username" rather than as a state bug.

    The fix is a `key` on the caller (see `user-management.tsx`), which is React's
    own answer to "reset state when a prop changes". It is stated here as well
    because this file is where the damage shows.
    ─────────────────────────────────────────────────────────────────────────
  */
  const [username, setUsername] = useState(user?.username ?? "");
  const [phone, setPhone] = useState(user?.phone ?? "");
  // The role and its scope are seeded too, now that the row carries `role_id`
  // (FR-205). They could not be before: the row named the role and nothing else,
  // and resolving a display name back to an id is exactly what migration 000019
  // forbids.
  const [roleID, setRoleID] = useState<number | null>(user?.role_id ?? null);
  const [eventID, setEventID] = useState(user?.event_id ?? "");
  const [tenantID, setTenantID] = useState(user?.tenant_id ?? "");
  const [boothID, setBoothID] = useState(user?.booth_id ?? "");
  const [proposed, setProposed] = useState<string | null>(null);
  // Whether the PROPOSED password has been taken — copied, or a copy attempted
  // and refused. Meaningless while nothing is proposed.
  const [taken, setTaken] = useState(false);
  // The three inputs that show an error. A refusal naming anything else — the
  // tenant or booth a move targets, or no field at all — is the dialog's alert.
  // No `clear()` on reopening: the caller's `key` remounts this per opening.
  const errors = useFormErrors({ rendered: ["username", "phone", "role_id"] });
  const [pending, startTransition] = useTransition();

  const superAdmin = scope === "super-admin";

  // A tenant-or-booth role needs somewhere to go (FR-195). The dialog cannot be
  // submitted without it, and the API refuses the same shape regardless of what
  // this screen drew — hiding the control is not enforcement (Principle X).
  const needsTenant = roleID === ROLE_TENANT && tenantID === "";
  const needsBooth = roleID === ROLE_GAME_MASTER && boothID === "";
  const incomplete = username.trim() === "" || needsTenant || needsBooth;

  const submit = () => {
    if (!user) return;
    /*
      A MOVE is sent only when the placement actually CHANGED (FR-193).

      The fields are seeded from the row now, so `roleID` is no longer "null
      means unchanged" — it is the account's current role. Sending it every time
      would revoke and re-grant an identical assignment on every save, rewriting
      `user_roles` for an edit that only corrected a phone number.
    */
    const moved =
      roleID !== (user.role_id ?? null) ||
      tenantID !== (user.tenant_id ?? "") ||
      boothID !== (user.booth_id ?? "") ||
      (superAdmin && eventID !== (user.event_id ?? ""));

    startTransition(async () => {
      errors.clear();
      const outcome = await updateUser(
        {
          id: user.id,
          username,
          phone,
          password: proposed ?? undefined,
          roleID: moved ? (roleID ?? undefined) : undefined,
          tenantID: moved ? tenantID || undefined : undefined,
          boothID: moved ? boothID || undefined : undefined,
          eventID: moved && superAdmin ? eventID || undefined : undefined,
        },
        scope,
      );
      if (outcome.status === "success") {
        // The proposed password is only real once the dialog commits (FR-196).
        onSaved(proposed ?? undefined);
        return;
      }
      errors.apply(outcome);
    });
  };

  /*
    PROPOSES a password. It does NOT apply one (FR-196).

    Generated HERE rather than by calling the reset endpoint, and that is the
    whole point: `POST /admin/users/:id/reset-password` applies immediately by
    design (FR-051), so wiring this button to it would lock the user out the
    instant an admin pressed Generate — even if they then pressed Cancel. The
    value travels with `Save changes` and the API commits it there.
  */
  const propose = () => {
    setProposed(proposePassword());
    // A new value has not been taken, whatever happened to the last one.
    setTaken(false);
  };

  return (
    <Dialog open={user !== null} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit user details</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <FormErrorAlert errors={errors.unplaced} />

          <Field label="Username" error={errors.placed.username} required>
            <Input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="off"
            />
          </Field>

          {/*
            The SAME control the guest buyer form uses (2026-09-08): digits only,
            capped at 15. An account created through the wizard and one corrected
            here must not end up storing the number two different ways.
          */}
          <Field label="Phone number" error={errors.placed.phone}>
            <PhoneInput value={phone} onChange={setPhone} />
          </Field>

          {/*
            The EVENT picker lives inside this now (FR-207), above the roles,
            exactly as the create wizard has it. This dialog drew its own until
            2026-09-08 — two controls for one question, which is how they end up
            clearing different things when the event changes.
          */}
          <RoleAssignmentFields
            superAdmin={superAdmin}
            roleID={roleID}
            tenantID={tenantID}
            boothID={boothID}
            eventID={superAdmin ? eventID || undefined : undefined}
            onEvent={(id) => {
              setEventID(id);
              // The organisations belong to the OLD event; keeping one submits a
              // cross-event pairing the database refuses (FR-201).
              setTenantID("");
              setBoothID("");
            }}
            onRole={setRoleID}
            onTenant={setTenantID}
            onBooth={setBoothID}
            error={errors.placed.role_id}
          />

          <div className="space-y-2 border-t pt-4">
            {proposed ? (
              /*
                DELIBERATELY NOT `Field`, for the reason `change-password-form`
                gives: `Field` nests its children in a `<label>`, and this control
                holds BUTTONS — a reroll and a copy. A label around them mislabels
                both and turns the whole row into a click target, so pressing near
                the value would reroll it. A plain heading in `Field`'s label type.
              */
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium">
                  New auto-generated password
                </span>
                <GeneratedPasswordControl
                  password={proposed}
                  onReroll={propose}
                  onTaken={() => setTaken(true)}
                />
              </div>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  User forgot their password?
                </p>
                <Button
                  type="button"
                  variant="link"
                  className="px-0 text-primary"
                  disabled={pending}
                  onClick={propose}
                >
                  <RefreshCw aria-hidden className="size-4" />
                  Generate new password
                </Button>
              </>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={submit}
            // A proposed password must be taken before it is saved (FR-196).
            disabled={pending || incomplete || (proposed !== null && !taken)}
          >
            {pending ? "Saving…" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
