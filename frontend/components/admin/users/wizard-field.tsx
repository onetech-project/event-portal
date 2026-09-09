/**
 * One labelled block of the create wizard (design nodes 1439-3304, 1432-12785).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NOT `components/ui/field.tsx`, AND NOT TWO COPIES OF THIS.
 *
 * `Field` draws the form label used everywhere else in the console. This dialog
 * draws its own: small, uppercase, letter-spaced, with the required marker in
 * `destructive`. It also has to wrap a GROUP — a row of role chips, a search box
 * over a list — which `Field` does not do.
 *
 * The wizard and its Role & Access step each grew their own version of this on
 * 2026-09-08 and they were already drifting on the required marker. One
 * definition, because the label treatment is the thing that must not differ
 * between two steps of the same dialog.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A real `<label>` WRAPPING its control is what associates the two. The first
 * draft used a `<p>`, which looked identical while leaving every field nameless
 * to a screen reader — and unreachable by `getByLabelText`, which is how the
 * tests caught it.
 *
 * `group` opts out for a block containing BUTTONS rather than one control: the
 * password row has a reroll and a copy, and a label wrapping a button both
 * mislabels it and turns the whole row into a click target for it.
 *
 * NO `"use client"`: it renders its props and uses no browser capability, so the
 * boundary stays below it.
 */
export function WizardField({
  label,
  required = false,
  error,
  group = false,
  children,
}: Readonly<{
  label: string;
  required?: boolean;
  error?: string;
  /** True when the block holds buttons, or several controls, rather than one. */
  group?: boolean;
  children: React.ReactNode;
}>) {
  const Tag = group ? "div" : "label";
  return (
    <Tag className="block space-y-1.5">
      <span className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {label}
        {required ? <span className="ml-0.5 text-destructive">*</span> : null}
      </span>
      {children}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </Tag>
  );
}
