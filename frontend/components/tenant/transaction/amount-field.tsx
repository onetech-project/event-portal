"use client";

import { CurrencyInput } from "@/components/ui/currency-input";
import { Field } from "@/components/ui/field";
import { amountProblem } from "@/schema/points/transaction";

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
      {/*
       * WHOLE RUPIAH, the same entry every other money box in the product uses.
       *
       * This was cents-first for a card terminal: digits shifted in from the
       * right, so `1000000` read as `10.000,00` and the last two places were
       * always a `,00` nobody typed. Nothing on this counter has cents —
       * `formatCurrency` has rendered amounts without them since spec 015, the
       * ticket and package price boxes dropped them in spec 027, and the
       * confirmation dialog beside this field already says `Rp50.000`. The till
       * was the last surface spelling the same number a different way.
       *
       * What made the cents defensible is kept: digits still go in one at a
       * time under the formatter, so there is no decimal key to mis-key and the
       * 100x slip a stray comma produces still cannot be made. Sales in cents
       * were never enterable here anyway — every keystroke landed on `,00`.
       */}
      <CurrencyInput
        value={value}
        onChange={onChange}
        disabled={disabled}
        className="text-lg"
      />
    </Field>
  );
}
