"use client";

import { Check, UploadCloud } from "lucide-react";
import { useId, useRef } from "react";
import { toast } from "sonner";

import {
  PROOF_CONTENT_TYPES,
  proofRejection,
} from "@/schema/points/transaction";
import { useToastSlot } from "@/hooks/useToastSlot";
import { cn } from "@/lib/utils";

/**
 * One of the mission's three proofs (spec 029 FR-044, design nodes 548-1793 and
 * 551-2139).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO `capture` ATTRIBUTE, DELIBERATELY.
 *
 * `capture="environment"` opens the camera and nothing else. Two of the three
 * proofs are SCREENSHOTS of a profile the visitor already follows, which are in
 * the gallery — so forcing the camera would make the mission impossible to
 * complete on the phone it is designed for. Without it, a phone offers both.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE DROP AREA IS THE CONTROL (redrawn 2026-09-16 to the design). It was a
 * small dashed pill beside a marker in the corner of a card; the design gives
 * each proof a 100px target that says what to pick and carries its own state in
 * the bottom right. On a phone that is the difference between a tap and a
 * squint, and the two states — cyan and dashed while empty, green with the
 * file's name once attached — are readable without reading a word.
 *
 * The type and 5 MB checks run HERE, at pick time, on the ORIGINAL file and
 * with the till's own rule (`proofRejection`) — a visitor must be told at the
 * gallery, not after three uploads. The browser re-encodes afterwards, which
 * shrinks what is sent but never widens what may be picked.
 *
 * They are told in a TOAST naming the slot (spec 026 FR-016b, amended
 * 2026-09-24): a line under the drop area pushed the next proof down the page
 * the moment a file was picked. One toast per slot, so a second bad pick
 * replaces the first.
 */
export function ProofSlot({
  label,
  requirement = "Required",
  hint,
  file,
  onPick,
  disabled = false,
}: Readonly<{
  label: string;
  /**
   * The design's pink note beside the label — "Required" for the two following
   * proofs, "Must tag <event> and Manjo" for the story (FR-043). It never replaces
   * the accessible one below: a proof whose note names a CONDITION is still
   * required, and a screen reader must hear that as well.
   */
  requirement?: string;
  /** The grey line under the label, in the caller's words. */
  hint?: string;
  /** The chosen file, or null while the slot is empty. */
  file: File | null;
  onPick: (file: File | null) => void;
  disabled?: boolean;
}>) {
  const inputId = useId();
  const labelId = useId();
  const input = useRef<HTMLInputElement>(null);
  const rejection = useToastSlot();

  function choose(picked: File | undefined) {
    if (picked === undefined) return;
    const refusal = proofRejection(picked);
    if (refusal === null) {
      rejection.dismiss();
    } else {
      toast.error(refusal, { id: rejection.next(), description: label });
    }
    onPick(refusal === null ? picked : null);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-2">
        <label
          id={labelId}
          htmlFor={inputId}
          className="text-sm font-bold text-foreground"
        >
          {label}
        </label>
        <span className="text-xs font-medium text-primary">
          ({requirement})<span className="sr-only">(required)</span>
        </span>
      </div>

      {hint !== undefined ? (
        <p className="text-[11px] text-muted-foreground">{hint}</p>
      ) : null}

      <button
        type="button"
        disabled={disabled}
        // NAMED BY THE LABEL ABOVE. "Select screenshot" repeats three times on
        // this page and identifies nothing on its own — the one thing a reader
        // must be sure of is WHICH proof they are about to replace.
        aria-labelledby={labelId}
        onClick={() => input.current?.click()}
        className={cn(
          "relative flex h-25 w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed px-4 transition disabled:opacity-50",
          file === null
            ? "border-highlight/30 bg-black/40 text-muted-foreground hover:border-highlight hover:text-foreground"
            : // Attached: the same dashed frame in the confirming green, so the
              // state is legible before the words are read (node 1536-30679).
              "border-success/40 bg-success/5 hover:border-success",
        )}
      >
        {file === null ? (
          <>
            <UploadCloud aria-hidden className="size-6" />
            <span className="text-[13px] font-medium">Select screenshot</span>
          </>
        ) : (
          <>
            <span
              aria-hidden
              className="flex size-8 items-center justify-center rounded-full bg-success/20 text-success"
            >
              <Check className="size-4" />
            </span>
            {/* Replaceable: picking again simply replaces what is attached,
                which is what a visitor who chose the wrong screenshot expects. */}
            <span className="max-w-full truncate text-[13px] font-medium text-success">
              {file.name}
            </span>
          </>
        )}

        {/* The design's state marker, bottom right INSIDE the target. Literal
            capitals and brackets: the acceptance scenarios assert these exact
            strings, and FR-044 names them. */}
        <span
          className={cn(
            "absolute right-2.5 bottom-2.5 text-[9px] font-extrabold tracking-[0.45px]",
            file === null ? "text-muted-foreground/70" : "text-success",
          )}
        >
          {file === null ? "[ PENDING ]" : "[ UPLOADED ]"}
        </span>
      </button>

      <input
        id={inputId}
        ref={input}
        type="file"
        accept={PROOF_CONTENT_TYPES.join(",")}
        className="sr-only"
        disabled={disabled}
        onChange={(event) => choose(event.target.files?.[0])}
      />
    </div>
  );
}
