"use client";

import { Input } from "@/components/ui/input";
import { formatPriceEntry } from "@/lib/format/rupiah";
import { cn } from "@/lib/utils";

/**
 * A Rupiah amount, reformatted on every keystroke (spec 027 FR-246, FR-249).
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * THE INPUT, NOT THE FIELD.
 *
 * The till's `AmountField` hard-codes the label "Amount", the required marker
 * and a sentence about matching the money paid. None of that belongs on a
 * ticket's Price, so what is shared is the ENTRY BEHAVIOUR and nothing else —
 * the caller brings its own `Field`, label and error.
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * Digits shift in from the right, card-terminal style: `1000000` reads as
 * `10.000,00` as it is typed. There is no decimal key, and therefore no decimal
 * to mis-key — the 100x slip a stray comma produces cannot happen.
 *
 * It uses `formatPriceEntry`, not the till's `formatAmountEntry`: a price of
 * ZERO is a real value here, and the till's version renders it as an empty box.
 */
export function CurrencyInput({
  value,
  onChange,
  disabled = false,
  id,
  className,
}: Readonly<{
  /** The DISPLAYED amount, e.g. `150.000,00`. `""` means unset. */
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  id?: string;
  className?: string;
}>) {
  return (
    <Input
      id={id}
      value={value}
      onChange={(event) => onChange(formatPriceEntry(event.target.value))}
      disabled={disabled}
      // `inputMode` and not `type="number"`: a numeric input would strip the
      // grouping this field inserts, and its spinner is a hazard. `decimal`
      // rather than `numeric` so the phone keypad carries the separator.
      inputMode="decimal"
      autoComplete="off"
      placeholder="0,00"
      className={cn("tabular-nums", className)}
    />
  );
}
