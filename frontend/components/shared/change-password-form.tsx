"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { GeneratedPasswordControl } from "@/components/shared/generated-password-control";
import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useFormErrors } from "@/hooks/useFormErrors";
import { proposePassword } from "@/lib/admin/propose-password";
import { changePassword } from "@/services/auth/change-password";

/** The names this form has an error slot for, as `changePassword` files them. */
const RENDERED = ["currentPassword", "newPassword"] as const;

/**
 * Changing your own password, inside the profile's Password & Security card
 * (spec 027 FR-050, FR-225; design node `1603-3433`).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO FIELDS, AND ONLY ONE OF THEM IS TYPED.
 *
 * *Current password* is typed and MANDATORY. It matters more than it looks:
 * FR-050 ends every OTHER session and KEEPS this one, so without this field an
 * unlocked screen is a permanent account takeover rather than a temporary one.
 *
 * *New password* is READONLY and system-generated — `proposePassword` behind
 * `GeneratedPasswordControl`, which is FR-196's mechanism on its third caller
 * after the create wizard and the reset dialog. The user cannot type one. That
 * was a deliberate choice on 2026-09-11 over "typed, with a Generate button":
 * three surfaces sharing one mechanism beats a fourth rule needing its own
 * justification.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE WARNING IS LOAD-BEARING, NOT DECORATION, and the reason is the
 * combination of two decisions. A user who does not copy the value has lost the
 * account — FR-020 leaves no self-service recovery, only an admin reset
 * (FR-051) — and because THIS session survives, they will not discover it now.
 * They will discover it whenever this session expires, on a day that looks
 * unrelated. `GeneratedPasswordControl` carries that warning; nothing here may
 * soften or bury it.
 *
 * THE CONFIRMATION DIALOG MUST NOT PROMISE A RE-LOGIN. The feature request that
 * produced this screen asked for a dialog saying "you will need to login
 * again"; that describes a different system. `Service.ChangePassword` keeps the
 * caller's session and ends the others, and the reason is at the call site —
 * signing someone out of the browser they are currently typing in is a strange
 * reward for good hygiene. The wording was corrected on 2026-09-11, not the
 * behaviour, and `change-password-form.test.tsx` pins it so it cannot drift
 * back.
 */
export function ChangePasswordForm({
  onDone,
}: Readonly<{
  /** Fired after a successful change, so the collapsible can close itself. */
  onDone?: () => void;
}>) {
  const router = useRouter();
  const [currentPassword, setCurrent] = useState("");
  const [proposed, setProposed] = useState(() => proposePassword());
  const [confirming, setConfirming] = useState(false);
  /*
    THE TWO SLOTS BELOW ARE THE ONLY PLACES A REFUSAL CAN LAND (FR-016b).

    `changePassword` files a wrong current password under `currentPassword` and
    an empty proposal under `newPassword`; anything else it passes through —
    the API's own `current_password` or `new_password`, say — has no slot here,
    and used to be kept in state that nothing rendered. It is the alert's now.
  */
  const refusal = useFormErrors({ rendered: RENDERED });
  const [pending, startTransition] = useTransition();

  const submit = () => {
    startTransition(async () => {
      refusal.clear();

      const outcome = await changePassword({
        currentPassword,
        newPassword: proposed,
      });
      setConfirming(false);

      if (outcome.status === "success") {
        /*
          A TOAST, NOT AN INLINE ALERT — and that is what makes closing the
          section safe.

          An inline alert lived INSIDE the collapsible, so closing on success
          unmounted the confirmation with it: the button was pressed and the
          panel vanished, saying nothing. The toast is portalled to `<body>` by
          `StaffTheme`, so it outlives the form that raised it, and the section
          can close.

          Closing matters for a reason of its own: the form regenerates a
          proposal on mount, so a section left open after a successful change
          shows a fresh password that is NOT the one the account now has.
          Somebody would copy it.
        */
        toast.success("Password changed", {
          description:
            "Any other device you were signed in on has been signed out. You are still signed in here.",
        });
        setCurrent("");
        // A NEW proposal, so the committed one is not left on screen.
        setProposed(proposePassword());
        /*
          RE-READ, don't patch. "Last changed" sits in the card above this form
          and is rendered by a server component from `password_changed_at`.
          Writing `new Date()` into client state would show a date the database
          might not hold — if the stamp and the hash ever disagreed, the screen
          would hide it. Refreshing asks the server what actually happened.
        */
        router.refresh();
        onDone?.();
        return;
      }
      refusal.apply(outcome);
    });
  };

  return (
    <div className="space-y-4">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setConfirming(true);
        }}
        aria-label="Change password"
        className="space-y-4"
      >
        <FormErrorAlert errors={refusal.unplaced} />
        <Field label="Current password" error={refusal.placed.currentPassword}>
          <Input
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrent(e.target.value)}
            className="px-3 py-2 h-fit"
          />
        </Field>

        {/*
          DELIBERATELY NOT `Field`, and `wizard-field.tsx` explains why in its
          own `group` prop: this block holds BUTTONS — a reroll and a copy — and
          `Field` nests its children inside a `<label>`. A label wrapping a
          button both mislabels it to a screen reader and turns the whole row
          into a click target for it, so pressing anywhere near the value would
          reroll the password.

          A plain heading over the control instead. There is no form element
          here to associate a label WITH: the value is readonly text.
        */}
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">New password</span>
          <GeneratedPasswordControl
            password={proposed}
            onReroll={() => setProposed(proposePassword())}
            // The wizard uses this to gate its Next button. There is no such
            // gate here — FR-225 asks for none — so copying is offered and
            // never required.
            onTaken={() => {}}
          />
          {refusal.placed.newPassword ? (
            <span role="alert" className="text-xs text-destructive">
              {refusal.placed.newPassword}
            </span>
          ) : null}
        </div>
        <div className="flex justify-end w-full">
          <Button
            type="submit"
            className="ml-auto"
            disabled={pending || currentPassword === ""}
          >
            {pending ? "Changing…" : "Save"}
          </Button>
        </div>
      </form>

      <ConfirmDestructiveDialog
        open={confirming}
        title="Change your password?"
        description={
          <>
            Your password will be replaced with the generated one. Make sure you
            have copied it — it will not be shown again, and nobody can look it
            up.
            <br />
            <br />
            {/*
              EVERY OTHER DEVICE, and NOT this one. FR-050 ends every other
              session and keeps the one making the change. Saying "you will need
              to sign in again" here would be false, and a dialog that over-warns
              trains people to dismiss dialogs.
            */}
            Every <strong>other device</strong> signed in as you will be signed
            out. You will stay signed in here.
          </>
        }
        confirmLabel="Change password"
        pendingLabel="Changing…"
        pending={pending}
        onConfirm={submit}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
