"use client";

import { useState } from "react";
import { toast } from "sonner";

import { ProofDropZone } from "@/components/operator/proof-drop-zone";
import { useObjectUrl } from "@/hooks/upload/useObjectUrl";
import { useToastSlot } from "@/hooks/useToastSlot";

import { proofRejection } from "@/schema/points/transaction";

/**
 * "Select Document" — CHOOSES the payment proof. It does not send it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PICKING A FILE TALKS TO NOTHING (changed 2026-09-03).
 *
 * This used to mint an upload credential and push the bytes to the object store
 * the instant a file was chosen. Two things were wrong with that. Every
 * abandoned till session left an `uploads` intent row and an object for a sale
 * that never happened — the exact orphan the sweeper exists to clean up,
 * manufactured on purpose. And an operator who picked the wrong photo had
 * already spent the upload before they could look at it.
 *
 * The upload now happens when the sale is confirmed, in `uploadProof`, which
 * the till calls. This component's whole job is: take a file, refuse it if the
 * API would, and hand it up.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The file is checked HERE, before anything is minted or sent (FR-082). The
 * credential carries the same limits into the store, which is what actually
 * enforces them — this check exists so the operator is told what is wrong while
 * they are still holding the phone. It is TOLD IN A TOAST (spec 026 FR-016b,
 * amended 2026-09-24), one per uploader so a second bad pick replaces the first.
 */
export function ProofUploader({
  onChange,
  disabled = false,
}: Readonly<{
  /** Called with the chosen file, or null when there is no usable one. */
  onChange: (file: File | null) => void;
  disabled?: boolean;
}>) {
  const rejectionToast = useToastSlot();
  const [name, setName] = useState<string | null>(null);
  const [rejection, setRejection] = useState<string | null>(null);
  // The accepted file, kept ONLY to render its preview (FR-158). The till holds
  // its own copy for the upload; this one never leaves the component.
  const [preview, setPreview] = useState<File | null>(null);
  const previewUrl = useObjectUrl(preview);

  const choose = (file: File) => {
    setName(file.name);

    // Before anything is minted and before a byte is sent (FR-082).
    const refusal = proofRejection(file);
    if (refusal) {
      setRejection(refusal);
      toast.error(refusal, { id: rejectionToast.next() });
      setPreview(null);
      onChange(null);
      return;
    }
    setRejection(null);
    rejectionToast.dismiss();
    setPreview(file);
    onChange(file);
  };

  return (
    <ProofDropZone
      fileName={rejection ? null : name}
      attachedName={rejection ? null : name}
      previewUrl={previewUrl}
      disabled={disabled}
      onFile={choose}
    />
  );
}
