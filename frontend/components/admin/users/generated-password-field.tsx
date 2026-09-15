"use client";

import { GeneratedPasswordControl } from "@/components/shared/generated-password-control";

import { WizardField } from "./wizard-field";

/**
 * The create wizard's Account Settings step (design node 1439-3886; spec 027
 * FR-045 as revised 2026-09-08).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * READONLY, WITH TWO CONTROLS: REROLL AND COPY.
 *
 * The credential is SYSTEM-generated and shown before the account exists. The
 * creator never types it — there is no editable field here — which is the half
 * of FR-045 that survived the reversal from "issued by the server and disclosed
 * once after creation".
 *
 * COPYING IS WHAT UNLOCKS THE STEP. The password is shown once and is not
 * recoverable, so advancing without taking it creates an account nobody can sign
 * into: recoverable only by a reset, which is a different password and a second
 * conversation with the person waiting for it.
 *
 * A REFUSED clipboard unlocks anyway, and says so. `navigator.clipboard` is
 * absent in an insecure context and refusable by permission, and this is the
 * only step of the only screen that creates a staff account — blocking on it
 * would make the console unusable in a browser that says no. The value is on
 * screen and can be selected by hand. The gate is against walking PAST the
 * password without noticing, not against a hostile operator; nothing here is a
 * security control and treating it as one would trade a real dead end for an
 * imagined threat.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * REROLLING RE-LOCKS, which the CALLER does by clearing its own `taken`:
 * copying one password and then generating another would hand over a credential
 * the account does not have — the same failure, arrived at from the other
 * direction.
 *
 * This component no longer takes `taken` as a prop (2026-09-09). It stopped
 * having anything to say about it when the neutral caption became the FR-210
 * warning: the warning is unconditional, because the password is unrecoverable
 * whether or not it has been copied yet. The gate itself was always the
 * caller's — `answered.password` reads its own state.
 */
export function GeneratedPasswordField({
  password,
  error,
  onReroll,
  onTaken,
}: Readonly<{
  password: string;
  error?: string;
  onReroll: () => void;
  /** Fired once the password has been taken, successfully copied or not. */
  onTaken: () => void;
}>) {
  return (
    <WizardField label="System generated password" error={error} group>
      <GeneratedPasswordControl
        password={password}
        onReroll={onReroll}
        onTaken={onTaken}
      />
    </WizardField>
  );
}
