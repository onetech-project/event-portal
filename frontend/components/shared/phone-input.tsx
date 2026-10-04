import { Input } from "@/components/ui/input";
import { phoneDigits } from "@/lib/order/phone";

/**
 * A phone number field: digits only, tel keyboard, one rule for every audience
 * (spec 011 FR-006; spec 027 FR-181, shared 2026-09-08).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE MASK, AND WHY IT CANNOT BE LEFT TO VALIDATION.
 *
 * `type="tel"` and `inputMode="numeric"` are keyboard HINTS, not filters — a
 * physical keyboard types letters straight through both. Without the mask the
 * field accepts anything until a schema complains on blur, which is a correction
 * after the fact rather than a field that cannot go wrong.
 *
 * No country code is offered. The typist writes the whole number in whichever
 * form they think in, `62…` or `08…`, and it is stored exactly that way — the
 * guest journey settled that on 2026-08-07 and the staff form now follows it
 * rather than inventing a second convention.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * IT TAKES `value` AND `onChange`, NOT A FORM CONTROL, and that is what makes it
 * shareable. The visitor journey is react-hook-form and the admin console is
 * plain state; a component demanding a `Control` would have forced RHF into the
 * staff dialogs to reuse fifteen characters of masking. The visitor's own
 * `PhoneInput` is now a `Controller` wrapped around this.
 *
 * In `shared/` because two workspaces need it — the guest buyer form and the
 * staff create and edit dialogs. It is NOT in `visitor/`, where it began, for
 * the reason that directory exists: a phone field copied per audience is how
 * three of them end up disagreeing about what a phone number is.
 *
 * NO `"use client"`: it renders its props and holds nothing, so the boundary
 * stays with whichever caller already has one.
 */
export function PhoneInput({
  value,
  onChange,
  onBlur,
  name,
  className,
  disabled,
  ref,
}: Readonly<{
  value: string;
  /** Receives the MASKED value — digits only, capped at 15. */
  onChange: (value: string) => void;
  onBlur?: () => void;
  name?: string;
  className?: string;
  disabled?: boolean;
  ref?: React.Ref<HTMLInputElement>;
}>) {
  return (
    <Input
      className={className}
      inputMode="numeric"
      type="tel"
      // Twelve digits: the placeholder must not advertise an example the field
      // would refuse (spec 011 FR-006's floor, raised 2026-08-13).
      placeholder="081234567890"
      value={value}
      onChange={(event) => onChange(phoneDigits(event.target.value))}
      onBlur={onBlur}
      name={name}
      disabled={disabled}
      ref={ref}
    />
  );
}
