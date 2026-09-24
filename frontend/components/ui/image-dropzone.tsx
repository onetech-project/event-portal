"use client";

import { ImageIcon, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useDropZone } from "@/hooks/upload/useDropZone";
import { useObjectUrl } from "@/hooks/upload/useObjectUrl";
import { useToastSlot } from "@/hooks/useToastSlot";
import { cn } from "@/lib/utils";

/**
 * Choosing one image, with the one already saved shown until a new one is
 * picked (spec 027 FR-252).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE REFUSAL HAPPENS IN THE CONTROL, NOT ON SUBMIT.
 *
 * An 8 MB photo refused after the operator has filled in the rest of the form,
 * pressed Save and waited is a refusal that costs the whole form. Refusing at
 * the moment the file is chosen costs one click, and the message can name the
 * file's own size — "8.4 MB, the limit is 5 MB" sends them to a different file,
 * where "too large" sends them back to the same one.
 *
 * The refusal is a TOAST (spec 026 FR-016b, amended 2026-09-24), one per
 * control so a second bad pick replaces the first. A line under the dropzone
 * pushed the rest of the form down the moment a file was dropped.
 *
 * This is a COURTESY, not the enforcement. The store's upload policy pins the
 * content type and the size ceiling into the credential, so an oversized object
 * is refused there too, by something a browser cannot talk its way past
 * (FR-218).
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Drag-and-drop AND click-to-browse: `useDropZone` carries both, because
 * dragging is meaningless on a handset and this form is used on one.
 */

const MB = 1024 * 1024;

export function ImageDropzone({
  currentUrl,
  file,
  onFile,
  accept = ["image/jpeg", "image/png"],
  maxBytes = 5 * MB,
  disabled = false,
  label = "Image",
}: Readonly<{
  /** The image already saved, previewed until a new file is chosen. */
  currentUrl?: string | null;
  /** The chosen file. Owned by the caller so the form can submit it. */
  file: File | null;
  /** Called with an ACCEPTED file, or null when the choice is cleared. */
  onFile: (file: File | null) => void;
  accept?: readonly string[];
  maxBytes?: number;
  disabled?: boolean;
  label?: string;
}>) {
  const rejection = useToastSlot();
  const chosenUrl = useObjectUrl(file);
  // The NEW file wins over the saved one: once something is picked, that is
  // what Save is about to write, and showing the old image would be a lie.
  const preview = chosenUrl ?? currentUrl ?? null;

  const take = (candidate: File) => {
    const reason = rejectionFor(candidate, accept, maxBytes);
    if (reason) {
      toast.error(reason, { id: rejection.next() });
      // The previous choice is DROPPED. Keeping it beside a refusal message
      // would leave the operator unsure which of the two Save would use.
      onFile(null);
      return;
    }
    rejection.dismiss();
    onFile(candidate);
  };

  const { dropProps, inputProps, browse, isOver } = useDropZone(take);

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={browse}
        disabled={disabled}
        {...dropProps}
        className={cn(
          "flex w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-lg border-2 border-dashed border-input bg-muted/20 px-4 py-6 transition-colors",
          isOver && "border-primary bg-primary/5",
          disabled && "opacity-50",
        )}
      >
        {preview ? (
          /*
            A plain <img>, not next/image: the source is either a `blob:` URL
            for a file that has not been uploaded yet or an object-store address
            on a host the image optimiser is not configured for. Neither can be
            optimised, and next/image would refuse the first outright.
          */
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={preview}
            alt={file ? `${label} to be uploaded` : `Current ${label}`}
            className="max-h-40 w-auto rounded-md object-contain"
          />
        ) : (
          <ImageIcon aria-hidden className="size-8 text-muted-foreground" />
        )}
        <span className="text-xs text-muted-foreground">
          {file
            ? file.name
            : `Drag an image here, or click to choose. Up to ${Math.round(maxBytes / MB)} MB.`}
        </span>
      </button>

      <input
        type="file"
        aria-label={label}
        accept={accept.join(",")}
        disabled={disabled}
        className="sr-only"
        {...inputProps}
      />

      {file ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start"
          onClick={() => {
            rejection.dismiss();
            onFile(null);
          }}
        >
          <X aria-hidden className="size-3.5" />
          Remove
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Why this file cannot be used, or null.
 *
 * The message names the constraint AND the file's own value, for the reason in
 * the header: an operator told only "too large" photographs the same screen
 * again.
 */
function rejectionFor(
  file: File,
  accept: readonly string[],
  maxBytes: number,
): string | null {
  if (!accept.includes(file.type)) {
    const kinds = accept
      .map((type) => type.replace("image/", "").toUpperCase())
      .join(" or ");
    return `Choose a ${kinds} image. That file is a different kind.`;
  }
  if (file.size > maxBytes) {
    return `That image is ${(file.size / MB).toFixed(1)} MB. The limit is ${Math.round(maxBytes / MB)} MB — pick a smaller one.`;
  }
  // An empty file uploads successfully and stores nothing, so the banner would
  // silently become a broken image rather than fail.
  if (file.size === 0) {
    return "That file is empty. Choose the image again.";
  }
  return null;
}
