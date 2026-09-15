"use client";

import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { amountProblem, formatAmountEntry } from "@/schema/points/transaction";

/**
 * The Rupiah amount, and the reason it is not yet acceptable (FR-079).
 *
 * A client component for one reason: the reason has to appear WHILE the
 * operator types, not after they press a dead button. A server-rendered field
 * could only report it on submit, which is the interaction FR-079 exists to
 * avoid.
 *
 * The figure typed here is the one the system deliberately never stores
 * (FR-090). It travels to the API, becomes points, and is gone — so this
 * component holds no history, offers no recall, and its value is not carried
 * back into anything after a sale.
 */
export function AmountField({
  value,
  onChange,
  error,
  disabled = false,
}: Readonly<{
  value: string;
  onChange: (next: string) => void;
  /** The API's own objection, which outranks the local one. */
  error?: string | null;
  disabled?: boolean;
}>) {
  /*
   * The `minimum` prop is GONE (FR-068 and FR-079, withdrawn).
   *
   * It came from the scan so the till could refuse a sale below the event's
   * floor before spending a round trip. There is no floor: the tenant rule
   * expresses any an organiser wants, and a small sale is recorded at zero
   * points rather than refused (FR-087).
   *
   * The server's word still wins: it saw the submission, and its message names
   * the rule in force rather than what this browser inferred.
   */
  const message = error ?? amountProblem(value);

  return (
    <Field
      label="Amount"
      required
      error={message ?? undefined}
      hint="*Make sure the amount matches the money paid."
    >
      <Input
        value={value}
        // Reformatted on EVERY keystroke, card-terminal style: digits shift in
        // from the right and the separators are placed for the operator, so
        // `1000000` reads as `10.000,00` as they go. There is no decimal key,
        // and therefore no decimal to mis-key — the 100× slip that a stray
        // comma produces cannot happen.
        onChange={(event) => onChange(formatAmountEntry(event.target.value))}
        disabled={disabled}
        // `inputMode` and not `type="number"`: a numeric input would strip the
        // grouping this field inserts, and its spinner is a hazard on a
        // counter device. `decimal` rather than `numeric` so the phone keypad
        // is the one with the separator on it.
        inputMode="decimal"
        autoComplete="off"
        placeholder="0,00"
        className="text-lg tabular-nums"
      />
    </Field>
  );
}
