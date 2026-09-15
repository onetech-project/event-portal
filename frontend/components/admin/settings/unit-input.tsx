"use client";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * A number field with its UNIT built into the control (FR-217).
 *
 * The design draws every figure on Point Management as one bordered box split by
 * a divider: `[ 200 │ PTS ]`, `[ 5 │ Visit ]`, `[ 200 │ TIMES ]`, and money the
 * other way round as `[ Rp │ 50000 ]`.
 *
 * ## Why the unit is not hint text
 *
 * It used to sit under the box as a sentence. A unit read after the number has
 * already been typed is a unit read too late — an admin entering "5" into a
 * points field and "5" into a visits field is making two very different
 * decisions, and the box should say which before the keystroke, not after.
 *
 * ## The label is the caller's, and it is not optional
 *
 * `PTS` is a chip, not a name: three of these can sit on one screen and a screen
 * reader would announce them identically. So `label` is required and becomes the
 * `aria-label` — a chip is never the only thing naming a field.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ## TWO AFFIX TREATMENTS, BOTH DRAWN (FR-220)
 *
 * `divided` is the settings-row look and the DEFAULT: a bordered cell filled
 * with `bg-muted/40`, split from the value by a rule, at 44px. Activity, Social
 * and `MULTIPLY` all draw it (`2144-1396`, `2347-1498`, `2157-3818`).
 *
 * `inline` is the TABLE-ROW look (`2157-3121`): the affix sits inside the field
 * with no divider and no fill, at a compact height, so five columns fit a row.
 *
 * Neither supersedes the other and neither is newer — they are different
 * densities for different containers. Carrying both here rather than
 * re-implementing the field beside the rule table is what keeps the `label`
 * rule above in ONE place; a second copy of it is the one that drifts.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function UnitInput({
  label,
  value,
  onChange,
  unit,
  prefix,
  disabled = false,
  affix = "divided",
  size = "default",
  tone = "default",
  className,
}: Readonly<{
  /** Names the field for assistive technology. The chip never does this job. */
  label: string;
  value: string;
  onChange: (next: string) => void;
  /** The trailing chip: `PTS`, `Visit`, `TIMES`. */
  unit?: string;
  /** The leading chip, for money: `Rp`. */
  prefix?: string;
  disabled?: boolean;
  /** How the affix is drawn. See the note above; `divided` is the default. */
  affix?: "divided" | "inline";
  /** `default` is the 44px settings row; `compact` is the 38px table row. */
  size?: "default" | "compact";
  /**
   * `primary` tints fill, border, value and chip with the EVENT'S BRAND.
   *
   * Deliberately `primary` and never `destructive`: the rule table renders a
   * refusal as text directly beneath the row, so a permanently red-tinted field
   * would be indistinguishable from the thing that means something is wrong.
   */
  tone?: "default" | "primary";
  className?: string;
}>) {
  const inline = affix === "inline";
  const accent = tone === "primary";

  return (
    <div
      className={cn(
        "flex items-stretch overflow-hidden border",
        size === "compact" ? "h-[38px] rounded-md" : "h-11 rounded-lg",
        accent
          ? "border-primary/30 bg-primary/5"
          : "border-input bg-background",
        disabled && "opacity-50",
        className,
      )}
    >
      {prefix ? (
        <Chip side="start" inline={inline} accent={accent}>
          {prefix}
        </Chip>
      ) : null}

      <Input
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        inputMode="numeric"
        /*
          The border and rounding live on the WRAPPER, so the input gives up
          both — two borders one pixel apart is what an inset control looks
          like, and it is not what the design draws. `h-full` rather than the
          input's own height so the divider runs the full height of the box.
        */
        className={cn(
          "h-full min-w-0 flex-1 rounded-none border-0 bg-transparent font-medium shadow-none focus-visible:ring-0",
          // The inline treatment pads tightly against its affix; the divided
          // one is spaced away from a rule that already separates them.
          inline ? "px-1 text-sm" : "px-4 text-base",
          accent && "font-semibold text-primary",
        )}
      />

      {unit ? (
        <Chip side="end" inline={inline} accent={accent}>
          {unit}
        </Chip>
      ) : null}
    </div>
  );
}

/**
 * The cell carrying the unit — divided from the value, or sitting inside it.
 *
 * `aria-hidden` on purpose, in BOTH treatments: the field is already named by
 * its `aria-label`, and announcing "PTS" after the value would read as part of
 * the value — "200 PTS" is a number no admin typed.
 */
function Chip({
  side,
  inline,
  accent,
  children,
}: Readonly<{
  side: "start" | "end";
  inline: boolean;
  accent: boolean;
  children: string;
}>) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center text-xs font-medium uppercase tracking-wide",
        inline
          ? "px-3"
          : cn(
              "bg-muted/40 px-4",
              side === "end"
                ? "border-l border-input"
                : "border-r border-input",
            ),
        accent ? "font-bold text-primary/60" : "text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}
