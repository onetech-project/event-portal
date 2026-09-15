"use client";

import { useId } from "react";
import type { UseFormRegister } from "react-hook-form";

import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { EventForm } from "@/schema/event/event-form";

/**
 * The event's slug, and the toggle that decides whether it can be typed in
 * (spec 027 FR-252).
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * THE INPUT IS ALWAYS RENDERED. THE TOGGLE SETS ITS `disabled`.
 *
 * Off — the default for a new event — the input is DISABLED and shows the slug
 * derived from the Name as it is typed, so an organiser SEES the address they
 * are about to create without being able to fumble it. On, the same input
 * becomes ENABLED and holds whatever they type.
 *
 * IT IS NOT MOUNTED AND UNMOUNTED. Hiding the field until the toggle is on
 * would hide the very thing the toggle is about: an organiser turning it on
 * would be editing a value they had never seen.
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * IT DOES NOT USE THE SHARED `Field`, and the reason is the layout: the toggle
 * sits on the LABEL's line, as drawn. `Field` associates its label by NESTING
 * the control inside the `<label>`, so a switch put on that line would leave one
 * label wrapping TWO controls — clicking the word "Slug" would activate
 * whichever the browser picked, and the accessible name would cover both.
 * Associating by `htmlFor` keeps the label naming only the input.
 *
 * The derivation itself lives in the parent, which owns the Name this follows.
 */
export function EventSlugField({
  register,
  error,
  enabled,
  onEnabledChange,
}: Readonly<{
  register: UseFormRegister<EventForm>;
  error?: string;
  /** Whether the slug may be typed. */
  enabled: boolean;
  onEnabledChange: (next: boolean) => void;
}>) {
  const inputId = useId();
  const toggleLabelId = useId();

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={inputId} className="text-sm font-medium">
          Slug
        </label>
        <span className="flex shrink-0 items-center gap-2">
          <Switch
            checked={enabled}
            onCheckedChange={onEnabledChange}
            aria-labelledby={toggleLabelId}
          />
          <span
            id={toggleLabelId}
            className="text-xs whitespace-nowrap text-muted-foreground"
          >
            Custom slug
          </span>
        </span>
      </div>

      <Input
        id={inputId}
        {...register("slug")}
        disabled={!enabled}
        placeholder="jazz-night-2026"
      />

      <span className="text-xs text-muted-foreground">
        Used in the public URL.
      </span>

      {error ? (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      ) : null}
    </div>
  );
}
