import { ROLE_LABELS } from "@/lib/admin/roles";
import { cn } from "@/lib/utils";

import { RoleIcon, roleVisual } from "./role-visuals";

/**
 * A role as a coloured pill on the roster (design node 2210-4643; spec 027
 * FR-205).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SAME COLOUR AND GLYPH AS THE SUMMARY CARD ABOVE IT.
 *
 * Sampled from the render, and identical to the cards to the pixel: Admin
 * `#10B981`, Tenant `#0EA5E9`, Booth Op. `#F59E0B`, each on its own colour at
 * 10%. That is the point of the change — a reader who learns "amber means Game
 * Master" from the card at the top of the page must find the same amber on the
 * row, or the colour is decoration rather than meaning.
 *
 * Both come from `role-visuals.tsx`, so they cannot drift.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE LABEL IS THE CANONICAL NAME, NOT THE DRAWING'S. The design's pill reads
 * "Booth Op."; FR-039 makes surface naming normative and FR-202 already recorded
 * that "Booth Op." denotes GAME MASTER rather than being a fifth name for it.
 * One concept, one word, in cards, pills, pickers and acceptance assertions
 * alike.
 *
 * It is keyed on the role ID and never on `role_name`. Migration 000019 gives
 * the reason: renaming a role is a display change and must not alter behaviour —
 * a pill keyed on the name would silently lose its colour the day someone edits
 * `roles.name`.
 *
 * NO `"use client"`: it renders its props and holds nothing.
 */
export function RoleBadge({
  roleID,
  name,
}: Readonly<{
  roleID: number;
  /**
   * The server's own name for the role, used ONLY when the id is outside the
   * seeded five. Rendering "" there would hide a row's role entirely, and the
   * roster must show what the server sent even when this file has no colour for
   * it.
   */
  name?: string;
}>) {
  const visual = roleVisual(roleID);

  // A role outside the seeded five has no colour the design defines. It still
  // has to render — the roster shows what the server sent — so it falls back to
  // a plain outline rather than borrowing another role's meaning.
  return (
    <span
      data-slot="role-badge"
      className={cn(
        "inline-flex w-fit items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium",
        visual ? visual.badge : "border-input text-muted-foreground",
      )}
    >
      <RoleIcon roleID={roleID} className="size-3.5" />
      {ROLE_LABELS[roleID] ?? name ?? ""}
    </span>
  );
}
