"use client";

import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * The quantity control a selected row turns into.
 *
 * Decrementing from 1 returns the row to its Add state rather than sitting at 0,
 * and the ceiling is whatever the server last reported — remaining quota for a
 * ticket, whole available sets for a bundle. It can still change under us, which
 * is why checkout is the real authority.
 */
export function Stepper({
  name,
  quantity,
  max,
  onChange,
}: {
  name: string;
  quantity: number;
  max: number;
  onChange: (quantity: number) => void;
}) {
  const button =
    "aspect-square bg-transparent rounded-lg border border-brand hover:bg-brand hover:text-brand-foreground transition-all disabled:pointer-events-none disabled:opacity-40";

  return (
    <div className="flex items-center">
      <Button
        type="button"
        variant="outline"
        aria-label={`Decrease ${name}`}
        onClick={() => onChange(quantity - 1)}
        className={button}
      >
        <Minus size={20} />
      </Button>

      <span
        aria-live="polite"
        aria-label={`Quantity for ${name}`}
        className="w-8 text-center text-base text-ticket-ink"
      >
        {quantity}
      </span>

      <Button
        type="button"
        aria-label={`Increase ${name}`}
        variant="outline"
        disabled={quantity >= max}
        onClick={() => onChange(quantity + 1)}
        className={button}
      >
        <Plus size={20} />
      </Button>
    </div>
  );
}
