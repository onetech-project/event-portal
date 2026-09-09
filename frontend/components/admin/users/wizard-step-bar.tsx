import { cn } from "@/lib/utils";

/**
 * The named step bar across the top of the create wizard (design nodes
 * 1439-3304, 1432-8572).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE RULE IS ABOVE ITS LABEL, NOT BELOW IT.
 *
 * Drawn the other way round — the first implementation — each bar reads as an
 * underline belonging to the text above it, so the LAST reached segment looks
 * like the active one and the reader is told they are a step further along than
 * they are. Corrected 2026-09-08 against node 1432-8572.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Reached steps take the brand colour and upcoming ones are muted, so the bar
 * answers "how far am I" without the reader counting.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ON A PHONE THE LABELS GO AND THE RULES STAY.
 *
 * Four labels will not fit a 375px screen, and `truncate` does not rescue them:
 * measured at 336px, the row held the dialog's grid track open at 314px inside a
 * 269px content box — 45px of overflow — and the labels it did render read
 * "Role & A…" and "Account …", which name nothing.
 *
 * Nothing is lost by hiding them. The header directly above already reads
 * "Step 1 of 4 — Basic Info", so the step is still named, once, where there is
 * room for it. What the bar contributes on a phone is the part that still fits:
 * how many steps there are and how far along this one is.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * It is deliberately NOT pressable. Going back is the Back button's job; a bar
 * that jumped forward would skip the completeness check each step guards, which
 * is the whole reason those checks are per-step rather than only at submit.
 *
 * NO `"use client"`: it renders its props and holds nothing.
 */
export function WizardStepBar({
  steps,
  at,
}: Readonly<{
  steps: readonly { key: string; label: string }[];
  /** The index of the step on screen. */
  at: number;
}>) {
  return (
    <ol className="flex gap-2">
      {steps.map((step, index) => (
        <li key={step.key} className="min-w-0 flex-1">
          <span
            aria-hidden
            className={cn(
              "block h-0.5 rounded-full",
              index <= at ? "bg-primary" : "bg-border",
            )}
          />
          {/*
            `hidden sm:block`, not a truncate: a label clipped to "Account …" is
            worse than no label, because it looks like information and is not.
            The step's name is in the header line above on every viewport.
          */}
          <p
            className={cn(
              "hidden truncate pt-1.5 text-xs font-medium sm:block",
              index <= at ? "text-primary" : "text-muted-foreground",
            )}
          >
            {step.label}
          </p>
        </li>
      ))}
    </ol>
  );
}
