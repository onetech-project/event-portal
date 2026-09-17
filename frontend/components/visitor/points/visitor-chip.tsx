"use client";

import { Pencil } from "lucide-react";

import { initialsOf } from "@/lib/points/visitor-name";
import type { VisitorStanding } from "@/types/points/visitor";

/**
 * The recognised visitor's chip, at the top right of the board (spec 029
 * FR-022, FR-028, design node 1493-53).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * "Rank N" APPEARS ONLY WHEN THERE IS A RANK.
 *
 * Outside the Top 20 the standing carries NO rank — the key is absent from the
 * response, not null (FR-026) — so this renders the name alone. Nothing here
 * invents a placeholder: "Rank —" or "Unranked" would both be statements about
 * a position the product refuses to disclose.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function VisitorChip({
  standing,
  onEdit,
}: Readonly<{
  standing: VisitorStanding;
  /**
   * Opens Change Username. OPTIONAL, and the pencil appears only when it is
   * given: the dialog arrives with User Story 5, and a control that does
   * nothing is worse than one that is not there yet.
   */
  onEdit?: () => void;
}>) {
  return (
    <div className="flex items-center gap-3 rounded-full border bg-card py-1.5 pr-4 pl-1.5">
      <span
        aria-hidden
        className="flex size-8 items-center justify-center rounded-2xl border-2 border-primary bg-linear-to-br from-primary to-[#8a0f30] text-xs font-extrabold text-primary-foreground uppercase"
      >
        {initialsOf(standing.username)}
      </span>

      <span className="flex flex-col items-start">
        <span className="flex items-center gap-1.5">
          <span className="text-[13px] font-bold text-foreground">
            {standing.username}
          </span>
          {onEdit ? (
            <button
              type="button"
              onClick={onEdit}
              // Names what it changes: a bare "Edit" beside a name is ambiguous.
              aria-label="Change username"
              className="text-muted-foreground transition hover:text-foreground"
            >
              <Pencil aria-hidden className="size-3" />
            </button>
          ) : null}
        </span>
        {standing.rank !== undefined ? (
          <span className="text-[11px] font-semibold text-[#ff4785]">
            Rank {standing.rank}
          </span>
        ) : null}
      </span>
    </div>
  );
}
