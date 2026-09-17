"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { PhoneInput } from "@/components/shared/phone-input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useFormErrors } from "@/hooks/useFormErrors";
import { proposePassword } from "@/lib/admin/propose-password";
import { ROLE_LABELS, needsAssignment } from "@/lib/admin/roles";
import { splitFormErrors } from "@/lib/form-errors";
import { cn } from "@/lib/utils";
import { createUser, type UserScope } from "@/services/admin/staff";

import { GeneratedPasswordField } from "./generated-password-field";
import { RoleAssignmentFields } from "./role-assignment-fields";
import { UsernameField } from "./username-field";
import { roleVisual } from "./role-visuals";
import { WizardField } from "./wizard-field";
import { WizardStepBar } from "./wizard-step-bar";

/*
  ─────────────────────────────────────────────────────────────────────────────
  THE ERROR SLOTS EACH STEP RENDERS, and only those (FR-016b, 2026-09-17).

  Create is pressed on Confirm, which renders no input, while the refusals it
  can draw are about inputs three steps back. A username taken between the
  availability check and Create came back filed under `username` and the wizard
  showed "That account could not be created." on Confirm — naming neither the
  field nor the reason.

  So the current step's names are what is rendered, and a refusal naming an
  input on an EARLIER step moves the wizard back to that step, where the
  sentence sits under the input it is about. Whatever no step renders stays in
  the alert.

  `displayName`, not `display_name`: the action maps the API's name onto the
  form's, and this list is the form's. The slot used to read `display_name`,
  which the action had already renamed, so a refused full name showed nowhere.
  ─────────────────────────────────────────────────────────────────────────────
*/
const STEP_FIELDS = {
  info: ["displayName", "username", "email", "phone"],
  role: ["role_id"],
  password: ["password"],
  confirm: [],
} as const satisfies Record<string, readonly string[]>;

/**
 * Create one staff account (design nodes 1439-3304, 1432-12785, 1432-14465,
 * 1439-1987, 1439-3886, 1439-818; spec 027 FR-190, FR-194, FR-200).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FOUR NAMED STEPS, ON BOTH SURFACES.
 *
 *   Basic Info · Role & Access · Account Settings · Confirm
 *
 * The bar across the top NAMES them and marks the ones reached, which is the
 * design's and is why the steps are a list of `{ key, label }` rather than a
 * counter: a wizard whose header says "Step 2 of 4" and whose bar highlights the
 * third segment is two facts that can disagree, and they did while the label was
 * assembled separately from the flow.
 *
 * The EVENT is a Super Admin's question alone and lives INSIDE Role & Access, as
 * a picker above the role chips that stay disabled until it is answered
 * (FR-207, superseding FR-200's fifth step). It sits above them for the reason
 * it used to sit before them: the role names a tenant or booth, and those belong
 * to the chosen event (FR-199). An Admin sees no such picker — their role names
 * exactly one event (FR-044), so the question has a single possible answer.
 *
 * AND IT ENDS AT CONFIRM (FR-210). A successful Create User closes the dialog
 * and announces the account in a toast; there is no screen after it. The one
 * that used to be there repeated the USERNAME — which the admin typed (FR-194)
 * and already knew — and warned that the password was unrecoverable. That
 * warning was the only thing on it not held elsewhere, so it moved to Account
 * Settings, where the password still is and where the reader can still act on
 * it. `reset()` therefore runs on SUCCESS rather than on a Done button: drop it
 * and the next Add user opens on Confirm holding the last person's answers.
 *
 * ACCOUNT SETTINGS GENERATES THE PASSWORD AND SHOWS IT (design node 1439-3886).
 * Until 2026-09-08 this step collected nothing and the credential appeared only
 * after creation (FR-045). It is generated in the BROWSER now, with reroll and
 * copy, and submitted with the account — the same mechanism FR-196 already ships
 * in the edit dialog, so create and edit share one generator rather than having
 * two.
 *
 * The rule that survived is the one that mattered: the creator never TYPES it.
 * The field is readonly and its only controls are reroll and copy, so this is
 * still a system-issued credential rather than a chosen one. What is genuinely
 * given up is that the password now exists before the account does — an admin
 * who abandons the wizard has seen one that was never used, which is harmless
 * but is no longer the guarantee FR-045 originally made.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * BASIC INFO CARRIES A USERNAME, WHICH THE DESIGN DOES NOT DRAW, and so does the
 * summary. FR-194 makes it typed by the admin rather than generated, so there has
 * to be somewhere to type it and something to review; the drawing is incomplete
 * here rather than authoritative.
 */
export function CreateUserWizard({
  open,
  scope,
  onCreated,
  onCancel,
}: Readonly<{
  open: boolean;
  scope: UserScope;
  onCreated: () => void;
  onCancel: () => void;
}>) {
  const [step, setStep] = useState(0);
  const [eventID, setEventID] = useState("");
  // The chosen event's NAME, for the Confirm summary. Held beside the id for the
  // same reason the assignment's is: the summary shows a name, not a UUID, and
  // the list that knows it belongs to the step below.
  const [eventName, setEventName] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [roleID, setRoleID] = useState<number | null>(null);
  const [tenantID, setTenantID] = useState("");
  const [boothID, setBoothID] = useState("");
  // The chosen organisation's NAME, for the Confirm step. Held beside the id
  // because the summary shows "Trick Shot Zone", not a UUID, and the list that
  // knows the name is three components away by then.
  const [assignment, setAssignment] = useState("");
  const [password, setPassword] = useState("");
  /*
    Whether the admin has been GIVEN the password — which is not the same as
    whether the clipboard took it. A refused clipboard still counts, because the
    value is on screen and can be selected by hand; `GeneratedPasswordField`
    holds that reasoning and reports the outcome here.
  */
  const [taken, setTaken] = useState(false);
  const [pending, startTransition] = useTransition();

  const superAdmin = scope === "super-admin";

  /*
    The steps, DERIVED — key and label together, because the bar and the header
    must not be able to disagree about which screen is on.
  */
  const steps = [
    { key: "info", label: "Basic Info" },
    { key: "role", label: "Role & Access" },
    { key: "password", label: "Account Settings" },
    { key: "confirm", label: "Confirm" },
  ] as const;
  const current = steps[step];
  const last = steps.length - 1;

  const errors = useFormErrors({ rendered: STEP_FIELDS[current.key] });

  // Each step's own completeness. A wizard that lets you walk past an unanswered
  // question only fails at the end, by which point the answer is three screens
  // behind you.
  const answered: Record<(typeof steps)[number]["key"], boolean> = {
    info: displayName.trim() !== "" && username.trim() !== "",
    // The EVENT is part of this step now (FR-207), so it is part of what makes
    // the step answered — a Super Admin cannot walk past it any more than they
    // could walk past the step it used to be.
    role:
      (!superAdmin || eventID !== "") &&
      roleID !== null &&
      (!needsAssignment(roleID) || tenantID !== "" || boothID !== ""),
    // COPIED, not merely generated (2026-09-08). The password is shown once and
    // is not recoverable, so advancing without taking it creates an account
    // nobody can sign into — recoverable only by a reset, which is a different
    // password and a second conversation with the person waiting for it.
    password: taken,
    confirm: true,
  };

  /*
    Forward one step, minting the password on ARRIVAL at Account Settings.

    In the CLICK rather than in an effect, and not merely because
    `react-hooks/set-state-in-effect` refuses the latter: generating on arrival
    is an event, and an effect watching the step would also have to re-decide on
    every unrelated render. Guarded on emptiness so stepping Back and forward
    again does not silently replace a password the admin has already copied —
    and opening the wizard and cancelling on step 1 mints nothing at all.
  */
  const advance = () => {
    const to = step + 1;
    if (steps[to]?.key === "password" && password === "") {
      setPassword(proposePassword());
    }
    setStep(to);
  };

  const reset = () => {
    setStep(0);
    setEventID("");
    setEventName("");
    setDisplayName("");
    setUsername("");
    setEmail("");
    setPhone("");
    setRoleID(null);
    setTenantID("");
    setBoothID("");
    setAssignment("");
    setPassword("");
    setTaken(false);
    errors.clear();
  };

  const submit = () => {
    startTransition(async () => {
      errors.clear();
      const outcome = await createUser(
        {
          username,
          displayName,
          email: email || undefined,
          phone: phone || undefined,
          password,
          roleID: roleID as number,
          tenantID: tenantID || undefined,
          boothID: boothID || undefined,
          eventID: eventID || undefined,
        },
        scope,
      );
      if (outcome.status === "success" && outcome.credential) {
        /*
          The SERVER's username, not the `username` state. They should be
          identical — the admin typed it and the API echoes it — but the create
          path may normalise, and announcing the form's copy would name an
          account that does not exist under that spelling. That is worst exactly
          when it matters: the reader hands over a name that will not sign in.
        */
        const created = outcome.credential.username;
        // RESET BEFORE `onCreated`, which closes the dialog. Without it the next
        // open lands on Confirm carrying this account's answers and a password
        // that already belongs to somebody.
        reset();
        onCreated();
        toast.success("User created", {
          description: `${created} can sign in now.`,
        });
        return;
      }
      // A success with no credential cannot be announced, and must not leave
      // Confirm looking as though nothing happened.
      const refusal =
        outcome.status === "error"
          ? outcome
          : {
              status: "error" as const,
              message: "That account could not be created.",
            };
      errors.apply(refusal);
      const owner = steps.findIndex(
        ({ key }) =>
          Object.keys(splitFormErrors(refusal, STEP_FIELDS[key]).placed)
            .length > 0,
      );
      if (owner !== -1 && owner < step) setStep(owner);
    });
  };

  const dismiss = () => {
    reset();
    onCancel();
  };

  // A PLAIN HYPHEN for an unanswered value, matching the roster (2026-09-08).
  // One placeholder glyph across the feature: two would read as two different
  // kinds of nothing.
  const assignmentLabel = assignment || "-";

  return (
    <Dialog open={open} onOpenChange={(next) => !next && dismiss()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-xl">Add New User</DialogTitle>
          <p className="text-sm text-muted-foreground">
            Step {step + 1} of {steps.length} — {current.label}
          </p>
        </DialogHeader>

        <div className="space-y-4">
          <WizardStepBar steps={steps} at={step} />

          <FormErrorAlert errors={errors.unplaced} />

          {current.key === "info" ? (
            <>
              <WizardField
                label="Full name"
                error={errors.placed.displayName}
                required
              >
                <Input
                  value={displayName}
                  placeholder="e.g. Ahmad Bin Ali"
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="h-auto px-3 py-4"
                />
              </WizardField>
              {/*
                Not in the design, and required anyway: FR-194 makes the
                username TYPED rather than generated, so there has to be
                somewhere to type it — and, being unique across every event,
                somewhere to learn it is taken before the last step (FR-204).
              */}
              <UsernameField
                value={username}
                onChange={setUsername}
                superAdmin={superAdmin}
                error={errors.placed.username}
              />
              <WizardField label="Email address" error={errors.placed.email}>
                <Input
                  type="email"
                  value={email}
                  placeholder="user@example.com"
                  onChange={(e) => setEmail(e.target.value)}
                  className="h-auto px-3 py-4"
                />
              </WizardField>
              {/*
                The SAME control the guest buyer form uses (2026-09-08):
                digits only, capped at 15, no country code offered. A staff
                phone and a buyer phone are the same kind of value, and two
                fields with two rules is how they end up stored two ways.
              */}
              <WizardField label="Phone number" error={errors.placed.phone}>
                <PhoneInput
                  value={phone}
                  onChange={setPhone}
                  className="h-auto px-3 py-4"
                />
              </WizardField>
            </>
          ) : null}

          {current.key === "role" ? (
            <RoleAssignmentFields
              superAdmin={superAdmin}
              roleID={roleID}
              tenantID={tenantID}
              boothID={boothID}
              eventID={eventID || undefined}
              onEvent={(id, name) => {
                setEventID(id);
                setEventName(name);
                // The organisations belong to the OLD event. Keeping one would
                // submit a cross-event pairing that
                // `user_roles_scope_columns_match_kind` refuses at the
                // database, after a form that looked complete (FR-201).
                setTenantID("");
                setBoothID("");
                setAssignment("");
              }}
              onRole={(next) => {
                setRoleID(next);
                // A role change abandons the old destination: leaving a booth
                // id set while the role became Tenant would submit a pairing
                // the CHECK constraint refuses.
                setTenantID("");
                setBoothID("");
                setAssignment("");
              }}
              onTenant={(id, name) => {
                setTenantID(id);
                setAssignment(name);
              }}
              onBooth={(id, name) => {
                setBoothID(id);
                setAssignment(name);
              }}
              error={errors.placed.role_id}
            />
          ) : null}

          {current.key === "password" ? (
            <GeneratedPasswordField
              password={password}
              error={errors.placed.password}
              onReroll={() => {
                setPassword(proposePassword());
                setTaken(false);
              }}
              onTaken={() => setTaken(true)}
            />
          ) : null}

          {current.key === "confirm" ? (
            <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Access summary
              </p>
              <dl className="divide-y divide-border text-sm">
                <Summary label="Name" value={displayName} />
                <Summary label="Username" value={username} />
                <Summary label="Email" value={email || "-"} />
                <Summary label="Phone Number" value={phone || "-"} />
                <Summary
                  label="Role"
                  value={roleID === null ? "-" : (ROLE_LABELS[roleID] ?? "-")}
                  // The role wears its own colour here, as it does on the chip
                  // and on the roster's cards (FR-202).
                  className={roleVisual(roleID)?.text}
                />
                <Summary label="Assignment" value={assignmentLabel} />
                {superAdmin ? (
                  <Summary label="Event" value={eventName || "-"} />
                ) : null}
              </dl>
            </div>
          ) : null}

          {current.key === "confirm" ? (
            <p className="text-center text-xs text-muted-foreground">
              Review the details above before creating the account.
            </p>
          ) : null}
        </div>

        <DialogFooter className="sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            onClick={() => (step === 0 ? dismiss() : setStep(step - 1))}
          >
            {step === 0 ? "Cancel" : "Back"}
          </Button>
          {step < last ? (
            <Button
              type="button"
              disabled={!answered[current.key]}
              onClick={() => advance()}
            >
              Next
            </Button>
          ) : (
            <Button type="button" disabled={pending} onClick={submit}>
              {pending ? "Creating…" : "Create User"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** One reviewed answer on the Confirm step. */
function Summary({
  label,
  value,
  className,
}: Readonly<{ label: string; value: string; className?: string }>) {
  return (
    <div className="flex justify-between gap-4 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("font-medium", className)}>{value}</dd>
    </div>
  );
}
