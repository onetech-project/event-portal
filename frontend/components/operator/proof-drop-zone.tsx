"use client";

import { Check, UploadCloud } from "lucide-react";

import { useDropZone } from "@/hooks/upload/useDropZone";
import { cn } from "@/lib/utils";

/**
 * Where the cashier attaches the payment proof (FR-081).
 *
 * Drag-and-drop AND click-to-browse, because the till is a phone as often as a
 * laptop: dragging is meaningless on a handset, and a hidden `<input>` behind
 * the whole panel is what makes the same target work for both. The `accept`
 * attribute filters the system picker to the types the API will take, which is
 * a courtesy — `proofRejection` is what actually refuses, and the store's
 * upload policy refuses again after that.
 *
 * It renders NO refusal. A rejected file is toasted by the caller (spec 026
 * FR-016b, amended 2026-09-24): a line appearing under the panel pushed the
 * confirm button down under the cashier's thumb.
 *
 * The drag state is not decoration. Without a highlight there is no feedback
 * that the pointer is over a valid target, and a file dropped an inch outside
 * navigates the browser away from a half-finished sale.
 */
export function ProofDropZone({
  fileName,
  attachedName,
  previewUrl,
  disabled,
  onFile,
}: Readonly<{
  /** What the panel shows — a name, or progress while it uploads. */
  fileName: string | null;
  /**
   * The name of a file that has actually LANDED in the store.
   *
   * Separate from `fileName` because they answer different questions: the panel
   * shows something the moment a file is chosen, while this is only set once
   * the upload succeeded. Announcing the first would tell an operator the proof
   * was attached while it was still in flight.
   */
  attachedName: string | null;
  /**
   * A `blob:` URL for the chosen image, shown in place of the upload icon
   * (FR-158).
   *
   * The operator is photographing someone else's phone screen at arm's length
   * in a crowd, and a filename like `IMG_20260903_103114.jpg` tells them
   * nothing about whether they caught the screen or their own thumb. This is
   * the only check available before the sale is committed.
   */
  previewUrl?: string | null;
  disabled: boolean;
  onFile: (file: File) => void;
}>) {
  const { dropProps, inputProps, browse, isOver } = useDropZone(onFile);

  return (
    <div className="rounded-[12px] border border-border bg-card p-4">
      <h2 className="text-sm font-semibold text-foreground">
        Upload Payment Proof (QRIS Manjo)
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        Please take a photo of the visitor&apos;s phone screen showing the
        successful payment proof using QRIS Manjo, or take it from your
        phone&apos;s gallery.
      </p>

      <button
        type="button"
        onClick={browse}
        disabled={disabled}
        {...dropProps}
        className={cn(
          "mt-3 flex w-full flex-col items-center justify-center gap-2 rounded-[12px] border border-dashed border-border bg-input px-4 py-8 transition-colors",
          isOver && "border-primary bg-primary/5",
          disabled && "opacity-50",
        )}
      >
        {previewUrl ? (
          /*
            A plain <img>, and it has to be: the source is a `blob:` URL for a
            file that exists only in this tab, so there is nothing for
            next/image's loader to fetch or optimise.

            `alt=""` because the thumbnail is not information a screen-reader
            user can act on — the live region below already announces WHICH
            file is attached, and describing an unread photo would be an
            invention.
          */
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={previewUrl}
            alt=""
            className="max-h-32 w-auto rounded-[8px] object-contain"
          />
        ) : fileName ? (
          <Check aria-hidden className="size-5 text-highlight" />
        ) : (
          <UploadCloud aria-hidden className="size-5 text-muted-foreground" />
        )}
        <span className="max-w-full truncate text-xs text-muted-foreground">
          {fileName ?? "Select Document"}
        </span>
      </button>

      {/*
        Hidden rather than absent: the panel above is the visible target, and
        this is what actually opens the system picker. `sr-only` instead of
        `hidden`, so assistive technology can still reach the real control.
      */}
      <input
        type="file"
        /*
          `image/*` with `capture`, decided 2026-09-03 after the alternative
          was tried and rejected (FR-081).

          The tradeoff is stated rather than left to be discovered: `capture`
          asks the browser for the CAMERA, and on most Android builds that
          opens the camera directly instead of a picker offering the gallery
          beside it. Photographing the visitor's phone screen is the actual job
          — it is what this panel's own instructions describe — and this makes
          it one tap. An operator who already has the photo has to back out of
          the camera to reach the gallery.

          `image/*` rather than the extension list because `capture` makes the
          extension names moot: the camera produces what the camera produces.
          `proofRejection` still checks the real type and size before anything
          is sent, so the narrower list is not the enforcement and never was.
        */
        accept="image/*"
        capture="environment"
        className="sr-only"
        // Named for what the operator SEES on the panel. An accessible name
        // that differs from the visible label breaks "speak what you see" for
        // voice control — a person saying "click Select Document" would find
        // nothing.
        aria-label="Select Document"
        disabled={disabled}
        {...inputProps}
      />

      {/*
        The design shows the file's name inside the panel and nothing else,
        which is silent to a screen reader: the name simply replaces the prompt,
        and nothing announces that the upload SUCCEEDED. A live region says so
        without adding anything to the picture.
      */}
      <p aria-live="polite" className="sr-only">
        {attachedName ? `Attached: ${attachedName}` : ""}
      </p>
    </div>
  );
}
