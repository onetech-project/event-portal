import { Gamepad2, Shield, ShieldUser, Store, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import {
  ROLE_ADMIN,
  ROLE_GAME_MASTER,
  ROLE_GATE_KEEPER,
  ROLE_SUPER_ADMIN,
  ROLE_TENANT,
} from "@/lib/admin/roles";
import { cn } from "@/lib/utils";

/**
 * How a role LOOKS — its glyph and its colour (spec 027 FR-202).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE DEFINITION, BECAUSE TWO SURFACES MUST AGREE.
 *
 * The summary cards (node 2215-8224) and the create wizard's role chips (node
 * 1432-12785) both colour a role. A reader who learns "amber means Game Master"
 * from the cards must find the same amber on the chip, or the colour is
 * decoration rather than meaning. Two copies drift on exactly that.
 *
 * The three the design draws are sampled from the render: Admin `#10B981`
 * (emerald-500), Tenant `#0EA5E9` (sky-500), Game Master `#F59E0B` (amber-500).
 * The two it does not draw are chosen — Super Admin `destructive`, asked for as
 * "red, destructive like" and taken as the project token so it matches the
 * Inactive badge and the delete action; Gate Keeper violet-500, because the
 * other four take emerald, sky, amber and red. Its glyph is `ShieldUser`, the
 * guard that was asked for: a plain second `Shield` would read as a Super Admin
 * variant rather than as its own role.
 *
 * WHOLE CLASS STRINGS, NEVER INTERPOLATED. Tailwind scans source text, so a
 * `bg-${colour}-500/10` assembled at runtime is a class that exists in this file
 * and not in the stylesheet — it renders as no colour at all, and only in a
 * production build.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * NO `"use client"`: this renders its props and uses no browser capability, so
 * the boundary stays below it and both callers may be server or client.
 */
type RoleVisual = {
  Glyph: LucideIcon;
  /** Tile fill and glyph colour, for the icon's rounded square. */
  tile: string;
  /** Text colour alone, for a value rendered in the role's colour. */
  text: string;
  /** Fill, border and text, for a chip that is currently CHOSEN. */
  chosen: string;
  /**
   * Fill, border and text for the roster's ROLE PILL (design node 2210-4643).
   *
   * A lighter border than `chosen`: a chip's outline says "this one is
   * selected", while a badge's only separates the pill from the row it sits in.
   */
  badge: string;
};

const ROLE_VISUAL: Record<number, RoleVisual> = {
  [ROLE_SUPER_ADMIN]: {
    Glyph: Shield,
    tile: "bg-destructive/10 text-destructive",
    text: "text-destructive",
    chosen: "border-destructive/40 bg-destructive/10 text-destructive",
    badge: "border-destructive/20 bg-destructive/10 text-destructive",
  },
  [ROLE_ADMIN]: {
    Glyph: Users,
    tile: "bg-emerald-500/10 text-emerald-500",
    text: "text-emerald-500",
    chosen: "border-emerald-500/40 bg-emerald-500/10 text-emerald-500",
    badge: "border-emerald-500/20 bg-emerald-500/10 text-emerald-500",
  },
  [ROLE_TENANT]: {
    Glyph: Store,
    tile: "bg-sky-500/10 text-sky-500",
    text: "text-sky-500",
    chosen: "border-sky-500/40 bg-sky-500/10 text-sky-500",
    badge: "border-sky-500/20 bg-sky-500/10 text-sky-500",
  },
  [ROLE_GAME_MASTER]: {
    Glyph: Gamepad2,
    tile: "bg-amber-500/10 text-amber-500",
    text: "text-amber-500",
    chosen: "border-amber-500/40 bg-amber-500/10 text-amber-500",
    badge: "border-amber-500/20 bg-amber-500/10 text-amber-500",
  },
  [ROLE_GATE_KEEPER]: {
    Glyph: ShieldUser,
    tile: "bg-violet-500/10 text-violet-500",
    text: "text-violet-500",
    chosen: "border-violet-500/40 bg-violet-500/10 text-violet-500",
    badge: "border-violet-500/20 bg-violet-500/10 text-violet-500",
  },
};

/** One role's look, or undefined for an id outside the seeded five. */
export function roleVisual(roleID: number | null): RoleVisual | undefined {
  return roleID === null ? undefined : ROLE_VISUAL[roleID];
}

/**
 * A role's glyph, optionally in its tinted tile.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WITHOUT `tile`, THE GLYPH CARRIES NO COLOUR OF ITS OWN — it inherits.
 *
 * That is deliberate: inside the role pill and the wizard's chips the parent
 * already sets `text-<colour>`, so a colour here would be redundant and would
 * fight the "unavailable" and "not chosen" states those controls have.
 *
 * It is also a trap, and it caught this codebase once: dropped into a table cell
 * the glyph inherited the cell's grey and the assignment icon shipped
 * uncoloured. A caller that is NOT inside something already tinted must pass
 * `roleVisual(id)?.text` as the className (FR-205).
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Nothing renders for a role outside the seeded five. A fallback glyph would
 * quietly draw a role the design has no colour for rather than making the
 * omission visible.
 */
export function RoleIcon({
  roleID,
  tile = false,
  className,
}: Readonly<{ roleID: number; tile?: boolean; className?: string }>) {
  const visual = roleVisual(roleID);
  if (!visual) return null;

  if (!tile) {
    return <visual.Glyph aria-hidden className={cn("size-4", className)} />;
  }

  return (
    <span
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-lg",
        visual.tile,
        className,
      )}
    >
      <visual.Glyph aria-hidden className="size-4" />
    </span>
  );
}
