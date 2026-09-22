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
 * Digits go in left to right as WHOLE RUPIAH: `150000` reads as `150.000` as it
 * is typed. There is no decimal key and no cents, so the 100x slip a stray
 * comma produces cannot happen, and the box agrees with `formatCurrency`, which
 * has rendered prices without a `,00` since spec 015.
 *
 * THE TILL USES THIS TOO, as of the change that deleted `formatAmountEntry`.
 * That formatter entered cents-first, card-terminal style, so a till amount
 * carried a `,00` nobody typed and rendered a zero as an empty box. Nothing on
 * that counter has cents, so there is one entry behaviour now and one place it
 * is decided.
 *
 * Zero shows as a bare `0`, so ONE BACKSPACE CLEARS IT. While it rendered
 * `0,00` the box could not be emptied once it had shown zero: a backspace left
 * `0,0`, whose digits are `00`, which padded straight back.
 *
 * A caller seeding this from the API must use `priceEntryFromApi` and not this
 * formatter — a dot is cents there and grouping here, so `"150000.00"` typed
 * through the keystroke path opens at `15.000.000`.
 */
export function CurrencyInput({
  value,
  onChange,
  disabled = false,
  id,
  className,
}: Readonly<{
  /** The DISPLAYED amount, e.g. `150.000`. `""` means unset. */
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
      // rather than `numeric` so the phone keypad carries the separator — a
      // pasted `Rp 50.000,00` still has to land on `50.000`.
      inputMode="decimal"
      autoComplete="off"
      placeholder="0"
      className={cn("tabular-nums", className)}
    />
  );
}
